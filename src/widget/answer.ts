import { createHash, timingSafeEqual } from 'node:crypto'
import { AuthError } from '../t3/http'
import type { ShellSnapshot } from '../t3/types'
import type { Wardrobe } from './looks'
import { problemView, statusView, type WidgetView } from './status'

export interface Answer { status: number; body?: WidgetView }

interface Request { method?: string; url?: string; version?: string | string[] }

const digest = (text: string) => createHash('sha256').update(text).digest()

/** The Even app cannot send credentials, so the whole path is the secret. Anything else learns nothing. */
export async function answer(request: Request, secret: string, readThreads: () => Promise<ShellSnapshot>, now = () => new Date(), wardrobe?: Wardrobe): Promise<Answer> {
  if (secret.length < 32) throw new Error('The widget secret is too short.')
  if (request.method !== 'GET' || !timingSafeEqual(digest(request.url ?? ''), digest(`/${secret}`))) return { status: 404 }
  const version = typeof request.version === 'string' && /^[\d.]{1,12}$/.test(request.version) ? request.version : ''
  try {
    return { status: 200, body: statusView(await readThreads(), now(), version, wardrobe) }
  } catch (error) {
    const problem = error instanceof AuthError
      ? problemView('T3 login expired', 'The Mac needs a\nnew widget login', now(), version, wardrobe)
      : problemView('T3 not reachable', 'The Mac answers,\nT3 Code does not', now(), version, wardrobe)
    return { status: 200, body: problem }
  }
}
