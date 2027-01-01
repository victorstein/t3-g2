import type { Net } from '../net'
import type { PairingTarget } from './pairing'
import type { Session } from './session'
import type { ShellSnapshot, ThreadBounded } from './types'

const PROTOCOL = { 'x-t3-orchestration-protocol': '2' }

const FETCH_TIMEOUT_MS = 8_000

/**
 * Returns an AbortSignal that fires after `ms` milliseconds.
 * Falls back to a manual AbortController for WebView runtimes that do not implement
 * AbortSignal.timeout (some older Android system WebViews). Those have no AbortSignal.any either, so
 * `cancel`, which ends the request early, is joined by hand.
 */
function fetchTimeout(ms = FETCH_TIMEOUT_MS, cancel?: AbortSignal): AbortSignal {
  if (!cancel && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms)
  const ctrl = new AbortController()
  if (cancel?.aborted) ctrl.abort(cancel.reason)
  cancel?.addEventListener('abort', () => ctrl.abort(cancel.reason), { signal: ctrl.signal })
  setTimeout(() => ctrl.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms)
  return ctrl.signal
}

export class AuthError extends Error {
  constructor(message = 'Session expired. Pair again.') {
    super(message)
    this.name = 'AuthError'
  }
}

/** The server answered, but not with what was asked. */
export class ServerError extends Error {
  constructor(readonly status: number) {
    super(`T3 server returned ${status}.`)
    this.name = 'ServerError'
  }
}

const headers = (session: Session, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${session.accessToken}`,
  ...PROTOCOL,
  ...extra,
})

async function json<T>(response: Response): Promise<T> {
  if (response.status === 401 || response.status === 403) throw new AuthError()
  if (!response.ok) throw new ServerError(response.status)
  return (await response.json()) as T
}

/** Exchange a one-time pairing credential for a long-lived bearer session. */
export async function exchangePairing(net: Net, target: PairingTarget, label: string): Promise<Session> {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: target.credential,
    subject_token_type: 'urn:t3:params:oauth:token-type:environment-bootstrap',
    requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    client_label: label,
    client_device_type: 'mobile',
  })
  const response = await net.fetch(`${target.origin}/oauth/token`, { method: 'POST', body })
  if (response.status === 400 || response.status === 401) {
    throw new Error('Pairing code rejected. Codes are single-use and expire in minutes; make a new one.')
  }
  const result = await json<{ access_token: string; expires_in: number; scope: string }>(response)
  return {
    origin: target.origin,
    accessToken: result.access_token,
    expiresAt: Date.now() + result.expires_in * 1000,
    scope: result.scope,
  }
}

/** What `t3 auth session issue` prints is two parts joined by a dot; a pairing code is 12 letters and digits. Length also catches a token cut short. */
export const isIssuedToken = (credential: string) => credential.includes('.') || credential.length > 40

/** The login a token stands for, as the server reports it. `expiresAt` is NaN when the server leaves it out. */
export async function readSession(net: Net, origin: string, accessToken: string): Promise<Session> {
  const session: Session = { origin, accessToken, expiresAt: 0, scope: '' }
  const response = await net.fetch(`${origin}/api/auth/session`, { headers: headers(session), signal: fetchTimeout(), redirect: 'error' })
  refuseRedirected(session, response)
  // T3 answers 200 for a refused token too, and its `scopes` leaves out the finer ones such as filesystem:read.
  const login = await json<{ authenticated: boolean; permissions?: string[]; scopes?: string[]; expiresAt?: string }>(response)
  if (!login.authenticated) throw new AuthError('The server refused that token: it expired, was revoked or was not copied whole.')
  return { ...session, expiresAt: Date.parse(login.expiresAt ?? ''), scope: (login.permissions ?? login.scopes ?? []).join(' ') }
}

/** Signs in with a token made on the server, which lasts as long as whoever made it chose. */
export async function acceptIssuedToken(net: Net, target: PairingTarget): Promise<Session> {
  const session = await readSession(net, target.origin, target.credential)
  if (!Number.isFinite(session.expiresAt)) throw new Error('The server did not say when that token expires.')
  if (!session.scope.split(' ').includes('orchestration:read')) throw new Error('That token cannot read threads. Make one with orchestration:read.')
  return session
}

export async function fetchShell(net: Net, session: Session): Promise<ShellSnapshot> {
  const response = await net.fetch(
    `${session.origin}/api/orchestration/shell?omitIdleSubagents=1&omitOlderSettled=1`,
    { headers: headers(session), signal: fetchTimeout() },
  )
  return json<ShellSnapshot>(response)
}

export async function fetchThread(net: Net, session: Session, threadId: string, cancel?: AbortSignal, timeoutMs = FETCH_TIMEOUT_MS): Promise<ThreadBounded> {
  const response = await net.fetch(
    `${session.origin}/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded?compactTurnItems=1&dedupeBodies=1&compactIds=1`,
    { headers: headers(session), signal: fetchTimeout(timeoutMs, cancel) },
  )
  return json<ThreadBounded>(response)
}

export async function mintSocketTicket(net: Net, session: Session): Promise<string> {
  const response = await net.fetch(`${session.origin}/api/auth/websocket-ticket`, {
    method: 'POST',
    headers: headers(session, { 'content-type': 'application/json' }),
    body: '{}',
    signal: fetchTimeout(),
  })
  return (await json<{ ticket: string }>(response)).ticket
}

/**
 * The upload target has to be a path on the paired origin. String-joining the origin and a
 * server-supplied URL would let `@other-host` send the recording somewhere else.
 */
export function uploadUrl(origin: string, relativeUrl: string): string {
  const base = new URL(origin)
  const pathOnly = relativeUrl.startsWith('/') && !relativeUrl.startsWith('//') && !/[\s\\@]/.test(relativeUrl) && !relativeUrl.includes('://')
  const target = pathOnly ? new URL(relativeUrl, base) : null
  if (!target || target.origin !== base.origin) throw new Error('Audio upload was rejected.')
  return target.toString()
}

/**
 * Uploads go to the paired origin and nowhere else, redirects included: a 307/308 would re-send the photo
 * or recording to wherever the server points. The browser transport honours `redirect: 'error'`. Inside the
 * Even app, `fetch` is the host web view's native shim, whose redirect handling this page cannot see or
 * configure, so the response is also checked: anything redirected, opaque, 3xx, or reporting a final URL
 * off the paired origin fails the upload. (A shim that reports no final URL at all can only be held to
 * `redirected`; that is the most this side can verify.)
 */
export async function uploadAttachment(net: Net, session: Session, relativeUrl: string, bytes: Uint8Array): Promise<void> {
  const url = uploadUrl(session.origin, relativeUrl)
  let response: Response
  try {
    response = await net.fetch(url, { method: 'POST', body: bytes as BodyInit, redirect: 'error' })
  } catch (error) {
    throw new Error('Upload failed: the server could not be reached or tried to redirect it.', { cause: error })
  }
  refuseRedirected(session, response)
  if (!response.ok) throw new Error(`Upload failed (${response.status}).`)
}

/** The response half of the redirect protection described on uploadAttachment, also for a token being checked. */
export function refuseRedirected(session: Session, response: Response): void {
  const offOrigin = !!response.url && new URL(response.url).origin !== new URL(session.origin).origin
  if (response.redirected || response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400) || offOrigin) {
    throw new Error('Refused: the server redirected the request.')
  }
}

export interface Descriptor {
  environmentId: string
  label: string
  platform?: { os?: string }
}

/** Public identity of a server: lets re-pairing the same machine replace it instead of duplicating it. */
export async function fetchDescriptor(net: Net, origin: string, timeoutMs = 0): Promise<Descriptor> {
  let response: Response
  try {
    response = await net.fetch(`${origin}/.well-known/t3/environment`, timeoutMs ? { signal: fetchTimeout(timeoutMs) } : undefined)
  } catch (cause) {
    throw new Error(
      'Could not reach that address. Use the Tailscale HTTPS address of a running T3 Code server your phone can reach (for example machine.your-tailnet.ts.net).',
      { cause },
    )
  }
  if (!response.ok) throw new Error('That address does not look like a T3 server.')
  let body: Partial<Descriptor>
  try {
    body = (await response.json()) as Partial<Descriptor>
  } catch {
    throw new Error('That address does not look like a T3 server.')
  }
  if (!body.environmentId) throw new Error('That address does not look like a T3 server.')
  return { environmentId: body.environmentId, label: body.label || new URL(origin).host }
}
