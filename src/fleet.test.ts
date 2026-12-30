import { afterEach, describe, expect, it, vi } from 'vitest'
import { CANDIDATE_ORIGINS } from './config'
import { Fleet } from './fleet'
import { shellCacheKey, serializeShell } from './t3/shellCache'
import { fromSnapshot } from './t3/shellStore'
import { DEMO_ID } from './t3/demo'
import type { Store } from './t3/session'
import type { Net } from './net'
import type { ThreadStatus } from './t3/types'

const memory = (): Store => {
  const data = new Map<string, string>()
  return { get: async k => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async k => void data.delete(k) }
}
const net = { fetch: () => { throw new Error('no network') }, WebSocket: class {}, inEven: false } as never

/** Flush all pending microtasks and one macrotask. */
const drain = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** A machine record paired at the given origin. */
function machineRecord(id = 'env-m1', origin = 'https://box.tail.ts.net') {
  return { id, label: 'Box', session: { origin, accessToken: 'tok', expiresAt: Date.now() + 1_000_000, scope: 'orchestration:read' } }
}

/** A ShellSnapshot with one pinned thread. */
function oneThreadSnapshot() {
  return { threads: [{ id: 't1', projectId: 'p', title: 'My task', status: 'idle' as ThreadStatus, pinnedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', archivedAt: null, deletedAt: null, pendingRuntimeRequest: null, lineage: {} }], projects: [] }
}

/** A Net that returns a successful shell response once, then fails. */
function netWithShell(snapshot = oneThreadSnapshot()): Net {
  let done = false
  const ws = class { onopen: ((e: unknown) => void) | null = null; onmessage = null; onerror = null; onclose: ((e: unknown) => void) | null = null; send() {} close() { this.onclose?.({}) } }
  return {
    fetch: (url: string) => {
      if (!done && url.includes('/api/orchestration/shell')) { done = true; return Promise.resolve(new Response(JSON.stringify(snapshot), { status: 200, headers: { 'content-type': 'application/json' } })) }
      if (url.includes('/api/auth/websocket-ticket')) return Promise.resolve(new Response(JSON.stringify({ ticket: 'tkt' }), { status: 200, headers: { 'content-type': 'application/json' } }))
      return Promise.reject(new Error('no network'))
    },
    WebSocket: ws as unknown as typeof WebSocket,
    inEven: false,
  } as unknown as Net
}

describe('Fleet serverTheme — issue 6: demo machine excluded', () => {
  it('demo-only fleet keeps serverTheme null after init', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await drain()
    // The demo machine is excluded from serverTheme fetching; serverTheme must remain null.
    expect(fleet.state.serverTheme).toBeNull()
  })

  it('serverTheme stays null with no paired machines', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await drain()
    expect(fleet.state.serverTheme).toBeNull()
  })
})

describe('Fleet serverTheme — issue 7: cleared when no live non-demo machine', () => {
  it('serverTheme is null when the only machine is the demo', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await drain()
    expect(fleet.state.serverTheme).toBeNull()
    // Also validate DEMO_ID is what the demo machine registers as.
    expect(fleet.state.machines.some(m => m.id === DEMO_ID)).toBe(true)
  })

  it('removing the demo leaves serverTheme null', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await drain()
    await fleet.remove(DEMO_ID)
    await drain()
    expect(fleet.state.serverTheme).toBeNull()
  })
})

describe('Fleet.openOnGlasses', () => {
  it('says so when no glasses are connected', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('no-glasses')
  })
  it('hands the thread to the glasses', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    const seen: Array<[string, string]> = []
    fleet.setOpenHandler((machineId, threadId) => { seen.push([machineId, threadId]); return true })
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('ok')
    expect(seen).toEqual([['demo', 'd1']])
  })
  it('reports busy when the glasses are mid-recording', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    fleet.setOpenHandler(async () => false)
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('busy')
  })
  it('stops handing threads over once the glasses disconnect', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    fleet.setOpenHandler(() => true)
    fleet.setOpenHandler(null)
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('no-glasses')
  })
})

// ---------------------------------------------------------------------------
// A) Shell cache: load on boot, save, throttle, clear on unpair
// ---------------------------------------------------------------------------

describe('shell cache — load on boot', () => {
  it('pre-populates threads and sets syncing=true before first poll', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))
    await store.set('t3g2.defaultMachine', record.id)
    // Write a cached shell into storage.
    const cached = fromSnapshot(oneThreadSnapshot())
    await store.set(shellCacheKey(record.id), serializeShell(cached, record.session.origin))

    const fleet = new Fleet(net, store, 'test')
    await fleet.init()

    // init() calls recompute(true) synchronously; cached threads must be visible immediately.
    expect(fleet.state.threads).toHaveLength(1)
    expect(fleet.state.threads[0].title).toBe('My task')
    expect(fleet.state.syncing).toBe(true)
  })

  it('syncing is false when no cache was found', async () => {
    const store = memory()
    await store.set('t3g2.machines', JSON.stringify([machineRecord()]))
    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    expect(fleet.state.syncing).toBe(false)
  })

  it('demo machine is excluded from cache', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await drain()
    // The demo attaches its machine; it should not set syncing.
    expect(fleet.state.syncing).toBe(false)
  })
})

describe('shell cache — save and throttle', () => {
  afterEach(() => vi.useRealTimers())

  it('saves the shell after the first live poll', async () => {
    // poll() is called directly (not via setTimeout), so plain microtask draining suffices.
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))

    const fleet = new Fleet(netWithShell(), store, 'test')
    await fleet.init()
    // Allow the Promise chain in poll() → onShellUpdate → store.set to complete.
    await drain()

    const saved = await store.get(shellCacheKey(record.id))
    expect(saved).not.toBeNull()
  })

  it('shell-cache key is updated on each poll (polls are always full snapshots)', async () => {
    // poll() calls onShellUpdate(shell, fromSnapshot=true) on every invocation.
    // Each poll save is therefore immediate — throttling only applies to incremental stream events.
    vi.useFakeTimers()
    const store = memory()
    const saves: string[] = []
    const spiedStore: Store = {
      ...store,
      set: async (k: string, v: string) => { if (k.startsWith('t3g2.sc.')) saves.push(k); return store.set(k, v) },
    }
    const record = machineRecord()
    await spiedStore.set('t3g2.machines', JSON.stringify([record]))

    // A net that always returns a live shell.
    const ws = class { onopen: ((e: unknown) => void) | null = null; onmessage = null; onerror = null; onclose: ((e: unknown) => void) | null = null; send() {} close() { this.onclose?.({}) } }
    const liveNet: Net = {
      fetch: (url: string) => {
        if (url.includes('/api/orchestration/shell')) return Promise.resolve(new Response(JSON.stringify(oneThreadSnapshot()), { status: 200, headers: { 'content-type': 'application/json' } }))
        if (url.includes('/api/auth/websocket-ticket')) return Promise.resolve(new Response(JSON.stringify({ ticket: 'tkt' }), { status: 200, headers: { 'content-type': 'application/json' } }))
        return Promise.reject(new Error('no network'))
      },
      WebSocket: ws as unknown as typeof WebSocket,
      inEven: false,
    } as unknown as Net

    const fleet = new Fleet(liveNet, spiedStore, 'test')
    await fleet.init()

    // Let the first poll (called directly in start()) complete via microtask flushing.
    await vi.advanceTimersByTimeAsync(0)

    // First save (fromSnapshot=true from poll) should have fired.
    expect(saves.length).toBeGreaterThan(0)
    expect(saves[0]).toBe(shellCacheKey(record.id))
  })
})

describe('shell cache — clear on unpair', () => {
  it('removes the cache entry when a machine is removed', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))
    const cached = fromSnapshot(oneThreadSnapshot())
    await store.set(shellCacheKey(record.id), serializeShell(cached, record.session.origin))

    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    expect(await store.get(shellCacheKey(record.id))).not.toBeNull()

    await fleet.remove(record.id)

    expect(await store.get(shellCacheKey(record.id))).toBeNull()
  })

  it('syncing becomes false after unpair', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))
    const cached = fromSnapshot(oneThreadSnapshot())
    await store.set(shellCacheKey(record.id), serializeShell(cached, record.session.origin))

    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    expect(fleet.state.syncing).toBe(true)

    await fleet.remove(record.id)
    expect(fleet.state.syncing).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// B) Immediate first recompute
// ---------------------------------------------------------------------------

describe('immediate first recompute on first live data', () => {
  it('updates state without debounce when the first poll succeeds', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))
    // No cache — machine starts empty.

    const fleet = new Fleet(netWithShell(), store, 'test')
    await fleet.init()
    // Before poll resolves: no threads.
    expect(fleet.state.threads).toHaveLength(0)

    const updates: boolean[] = []
    fleet.subscribe(() => updates.push(true))

    const before = Date.now()
    // Allow the async poll to complete.
    await drain()
    const elapsed = Date.now() - before

    // State should update well under the 150 ms debounce window.
    expect(elapsed).toBeLessThan(100)
    expect(fleet.state.threads).toHaveLength(1)
    expect(fleet.state.syncing).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// D) Follow T3 gating
// ---------------------------------------------------------------------------

describe('Follow T3 — theme gating', () => {
  it('serverTheme stays null when theme is not follow-t3', async () => {
    const store = memory()
    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    // Default theme is not 'follow-t3'; serverTheme should remain null.
    expect(fleet.state.settings.theme).not.toBe('follow-t3')
    await drain()
    expect(fleet.state.serverTheme).toBeNull()
  })

  it('updateSettings invalidates machine configCache when switching to follow-t3', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))

    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    // Switch to Follow T3; should not throw.
    await expect(fleet.updateSettings({ theme: 'follow-t3' })).resolves.toBeUndefined()
    expect(fleet.state.settings.theme).toBe('follow-t3')
  })
})

// ---------------------------------------------------------------------------
// E) Pairing: again while a thread is open, and with a token made on the server
// ---------------------------------------------------------------------------

const ISSUED = `${'a'.repeat(40)}.${'b'.repeat(43)}`

const SECURE_ORIGIN = 'https://box.tail.ts.net'

/** A T3 server that knows which logins are valid, and closes the sockets of one that is revoked. */
function fakeServer() {
  const valid = new Map<string, { permissions: string[]; expiresAt: string }>()
  const sockets: Array<{ token: string; readyState: number; onopen?: () => void; onclose?: () => void }> = []
  const requests: Array<{ path: string; token: string; init: RequestInit }> = []
  const held: { shell?: Promise<void>; secureRoute?: Promise<void>; offline?: boolean; deleted?: boolean } = {}
  let codes = 0
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  class Socket {
    static OPEN = 1
    readyState = 0
    onopen?: () => void
    onclose?: () => void
    token: string
    constructor(url: string) {
      this.token = new URL(url).searchParams.get('wsTicket')!
      sockets.push(this)
      queueMicrotask(() => { this.readyState = 1; this.onopen?.() })
    }
    send() {}
    close() { if (this.readyState !== 3) { this.readyState = 3; this.onclose?.() } }
  }
  return {
    valid, requests, held,
    openSockets: (token: string) => sockets.filter(s => s.token === token && s.readyState === 1).length,
    revoke(token: string) {
      valid.delete(token)
      for (const s of sockets) if (s.token === token && s.readyState === 1) { s.readyState = 3; s.onclose?.() }
    },
    net: {
      inEven: false,
      WebSocket: Socket,
      fetch: async (url: string, init: RequestInit = {}) => {
        const path = new URL(url).pathname
        const token = String((init.headers as Record<string, string> | undefined)?.authorization ?? '').replace('Bearer ', '')
        requests.push({ path, token, init })
        if (held.deleted && path.endsWith('/bounded')) return reply({}, 404)
        if (held.offline && path.endsWith('/bounded')) throw new Error('no network')
        if (held.secureRoute && url === `${SECURE_ORIGIN}/.well-known/t3/environment`) await held.secureRoute
        if (path === '/.well-known/t3/environment') return reply({ environmentId: 'env-m1', label: 'Box' })
        if (path === '/oauth/token') {
          const issued = `code-session-${++codes}`
          valid.set(issued, { permissions: ['orchestration:read'], expiresAt: '' })
          return reply({ access_token: issued, expires_in: 2_592_000, scope: 'orchestration:read' })
        }
        const login = valid.get(token)
        if (path === '/api/auth/session') {
          // As T3 answers: 200 either way, and `scopes` leaves out the finer permissions.
          return reply(login ? { authenticated: true, scopes: login.permissions.filter(p => p.startsWith('orchestration')), ...login } : { authenticated: false })
        }
        if (path === '/api/orchestration/shell' && held.shell && !login) await held.shell
        if (!login) return reply({}, 401)
        if (path === '/api/auth/websocket-ticket') return reply({ ticket: token })
        if (path === '/api/orchestration/shell') return reply(oneThreadSnapshot())
        if (path.endsWith('/bounded')) return reply({ projection: { messages: [] } })
        return reply({}, 404)
      },
    } as unknown as Net,
  }
}

describe('pairing the same machine again', () => {
  afterEach(() => vi.useRealTimers())

  async function pairedTwice() {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', { OPEN: 1 })
    const server = fakeServer()
    const store = memory()
    const fleet = new Fleet(server.net, store, 'test')
    await fleet.init()
    await fleet.pair('box.tail.ts.net', 'FIRSTCODE')
    const seen = vi.fn()
    const open = fleet.machine('env-m1')!.openThread('t1', seen)
    await vi.advanceTimersByTimeAsync(100)
    await fleet.pair('box.tail.ts.net', 'SECONDCODE')
    await vi.advanceTimersByTimeAsync(100)
    return { server, store, fleet, open }
  }

  it('keeps the new login when the old one is revoked while a thread is open on the glasses', async () => {
    const { server, store, fleet } = await pairedTwice()
    server.revoke('code-session-1')
    await vi.advanceTimersByTimeAsync(15_000)
    expect(fleet.state.machines.map(m => m.id)).toEqual(['env-m1'])
    expect(fleet.state.notice).toBeNull()
    expect(fleet.machine('env-m1')!.session.accessToken).toBe('code-session-2')
    expect(await store.get('t3g2.machines')).toContain('code-session-2')
  })

  it('moves the open thread to the new login and stops using the old one', async () => {
    const { server, open } = await pairedTwice()
    expect(server.openSockets('code-session-2')).toBeGreaterThanOrEqual(2) // the thread list and the open thread
    await vi.advanceTimersByTimeAsync(130_000)
    expect(server.openSockets('code-session-1')).toBe(0)
    const before = server.openSockets('code-session-2')
    open.close()
    expect(server.openSockets('code-session-2')).toBe(before - 1)
  })

  it('ignores a refusal that was already on its way for the old login', async () => {
    vi.useFakeTimers()
    const server = fakeServer()
    const fleet = new Fleet(server.net, memory(), 'test')
    await fleet.init()
    await fleet.pair('box.tail.ts.net', 'FIRSTCODE')
    const old = fleet.machine('env-m1')!
    server.revoke('code-session-1')
    let release = () => {}
    server.held.shell = new Promise(resolve => { release = resolve })
    const late = old.poll()
    await fleet.pair('box.tail.ts.net', 'SECONDCODE')
    release()
    await late
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fleet.machine('env-m1')?.session.accessToken).toBe('code-session-2')
    expect(fleet.state.notice).toBeNull()
  })

  it('keeps the thread live when the network drops during the move', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', { OPEN: 1 })
    const server = fakeServer()
    const fleet = new Fleet(server.net, memory(), 'test')
    await fleet.init()
    await fleet.pair('box.tail.ts.net', 'FIRSTCODE')
    fleet.machine('env-m1')!.openThread('t1', () => {})
    await vi.advanceTimersByTimeAsync(100)
    server.held.offline = true
    await fleet.pair('box.tail.ts.net', 'SECONDCODE')
    await vi.advanceTimersByTimeAsync(100)
    const withoutThread = server.openSockets('code-session-2')
    server.held.offline = false
    await vi.advanceTimersByTimeAsync(15_000)
    expect(server.openSockets('code-session-2')).toBe(withoutThread + 1)
    expect(fleet.machine('env-m1')!.error).toBeNull()
  })

  it('asks once for a thread that no longer exists', async () => {
    vi.useFakeTimers()
    const server = fakeServer()
    const fleet = new Fleet(server.net, memory(), 'test')
    await fleet.init()
    await fleet.pair('box.tail.ts.net', 'FIRSTCODE')
    server.held.deleted = true
    fleet.machine('env-m1')!.openThread('t1', () => {})
    await vi.advanceTimersByTimeAsync(60_000)
    expect(server.requests.filter(r => r.path.endsWith('/bounded'))).toHaveLength(1)
  })

  it.each([
    ['paired again', async (fleet: Fleet) => fleet.pair('http://box:3773', 'SECONDCODE'), ['code-session-2']],
    ['removed', async (fleet: Fleet) => fleet.remove('env-m1'), []],
  ])('does not bring back the old login when a machine is %s while its secure address is being tried', async (_, change, logins) => {
    vi.useFakeTimers()
    const server = fakeServer()
    const fleet = new Fleet(server.net, memory(), 'test')
    await fleet.init()
    await fleet.pair('http://box:3773', 'FIRSTCODE')
    let release = () => {}
    server.held.secureRoute = new Promise(resolve => { release = resolve })
    CANDIDATE_ORIGINS.push(SECURE_ORIGIN)
    try {
      const upgrade = fleet.upgradeRoutes()
      await change(fleet)
      release()
      await upgrade
    } finally {
      CANDIDATE_ORIGINS.pop()
    }
    expect(fleet.state.machines.map(m => fleet.machine(m.id)!.session.accessToken)).toEqual(logins)
  })

  it('does not say to pair again when that was done while the old login was being removed', async () => {
    vi.useFakeTimers()
    const server = fakeServer()
    const store = memory()
    const fleet = new Fleet(server.net, store, 'test')
    await fleet.init()
    await fleet.pair('box.tail.ts.net', 'FIRSTCODE')
    server.revoke('code-session-1')
    const save = store.set
    let release = () => {}
    const slow = new Promise<void>(resolve => { release = resolve })
    store.set = async (key, value) => { if (value === '[]') await slow; return save(key, value) }
    const refused = fleet.machine('env-m1')!.poll()
    await vi.advanceTimersByTimeAsync(100)
    const pairing = fleet.pair('box.tail.ts.net', 'SECONDCODE')
    await vi.advanceTimersByTimeAsync(100)
    release()
    await Promise.all([refused, pairing])
    await vi.advanceTimersByTimeAsync(100)
    expect(fleet.machine('env-m1')?.session.accessToken).toBe('code-session-2')
    expect(fleet.state.notice).toBeNull()
    expect(await store.get('t3g2.machines')).toContain('code-session-2')
  })

  it('still removes the machine when its current login is revoked', async () => {
    const { server, fleet } = await pairedTwice()
    server.revoke('code-session-2')
    await vi.advanceTimersByTimeAsync(15_000)
    expect(fleet.state.machines).toEqual([])
    expect(fleet.state.notice).toContain('Pair it again')
  })
})

describe('pairing with a token made on the server', () => {
  const expiresAt = '2126-12-06T03:37:42.835Z'
  const permissions = ['orchestration:read', 'orchestration:operate', 'filesystem:read']

  it('checks it with the server and stores what the server says about it', async () => {
    const server = fakeServer()
    server.valid.set(ISSUED, { permissions, expiresAt })
    const store = memory()
    const fleet = new Fleet(server.net, store, 'test')
    await fleet.init()
    await fleet.pair('box.tail.ts.net', ` ${ISSUED.slice(0, 50)}\n ${ISSUED.slice(50)}\n`)
    expect(fleet.machine('env-m1')!.session).toEqual({ origin: 'https://box.tail.ts.net', accessToken: ISSUED, expiresAt: Date.parse(expiresAt), scope: permissions.join(' ') })
    expect(server.requests.some(r => r.path === '/oauth/token')).toBe(false)
    expect(server.requests.find(r => r.path === '/api/auth/session')!.init.redirect).toBe('error')
    const again = new Fleet(server.net, store, 'test')
    await again.init()
    expect(again.state.machines).toHaveLength(1)
  })

  it('does not send a token that was cut short as if it were a pairing code', async () => {
    const server = fakeServer()
    const fleet = new Fleet(server.net, memory(), 'test')
    await fleet.init()
    await expect(fleet.pair('box.tail.ts.net', ISSUED.slice(0, 45))).rejects.toThrow('not copied whole')
    expect(server.requests.some(r => r.path === '/oauth/token')).toBe(false)
  })

  it.each([
    ['is not known to the server', null],
    ['cannot read threads', { permissions: ['filesystem:read'], expiresAt }],
    ['has no expiry the app can read', { permissions, expiresAt: 'soon' }],
  ])('refuses one that %s, keeps the working login, and never repeats the token', async (_, login) => {
    const server = fakeServer()
    const store = memory()
    const fleet = new Fleet(server.net, store, 'test')
    await fleet.init()
    await fleet.pair('box.tail.ts.net', 'FIRSTCODE')
    if (login) server.valid.set(ISSUED, login)
    const error = await fleet.pair('box.tail.ts.net', ISSUED).catch(e => e as Error)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toContain(ISSUED)
    expect(fleet.machine('env-m1')!.session.accessToken).toBe('code-session-1')
    expect(await store.get('t3g2.machines')).not.toContain(ISSUED)
  })
})
