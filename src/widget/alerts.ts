import type { ShellSnapshot } from '../t3/types'
import { agentsIn, duration, kindOf, type Kind, type Row, type WidgetThread } from './status'

/** An alert without a message takes the one with the same tag away. */
export interface Alert { tag: string; title?: string; message?: string }

/** Per thread, the moment it was last told about, and whether only a message from the person settles it (a request is settled by a click). */
export type Told = Record<string, { since: number; byMessage: boolean }>

const SETTLE_MS = 15_000
// Whoever wrote just before the agent stopped is probably still there. A thread that waits for a click cannot wait for that.
const CHATTING_MS = 5 * 60_000
const CHAT_SETTLE_MS = 60_000
const AT_ONCE = ['Approval', 'Your step', 'Plan']
const TOO_OLD_MS = 30 * 60_000
const LONG_WORK_MS = 5 * 60_000
// T3's `lastVisitedAt` is no reason to keep quiet: it often gets the very moment a turn ends, with nobody there.

// No thread names: an alert reaches the phone through Google's servers.
const TITLES = {
  Question: 'A Claude has a question', Approval: 'A Claude needs approval', 'Your step': 'A Claude needs your step', Working: '',
  Plan: 'A Claude has a plan to approve', Failed: 'A Claude failed', Finished: 'A Claude finished',
}
const KINDS: Record<Kind, string> = { personal: 'Personal', work: 'Work' }

export interface Moment { id: string; what: keyof typeof TITLES; since: number; kind?: Kind }

const time = (date: string | null | undefined) => Date.parse(date ?? '') || 0

/** How a turn ended. Of threads that agents launched, only a failure: finished work is reported to whoever launched them. */
function endings(threads: WidgetThread[], projects: ShellSnapshot['projects'], still: Set<string>): Moment[] {
  return threads.flatMap(t => {
    const byPerson = t.createdBy === 'user'
    const ended = time(t.latestRunCompletedAt)
    if (still.has(t.id) || t.archivedAt || t.deletedAt || t.lineage.relationshipToParent === 'subagent' || !ended) return []
    const started = time(t.latestRunStartedAt)
    const theirs = byPerson || Boolean(t.latestUserAuthoredMessageAt)
    const long = ended - started >= LONG_WORK_MS && (byPerson || Math.abs(started - time(t.latestUserAuthoredMessageAt)) < 60_000)
    const what = t.status === 'failed' ? 'Failed' : t.status !== 'completed' ? undefined : theirs && t.hasActionableProposedPlan ? 'Plan' : long ? 'Finished' : undefined
    return what ? [{ id: t.id, what, since: ended, kind: kindOf(t, projects) } as Moment] : []
  })
}

/** "Personal, waiting 1 min. 2 more need you, 3 working" */
function describe({ id, what, kind }: Moment, age: number, asking: Row[], busy: Row[]): string {
  const ended = what === 'Finished' || what === 'Failed'
  const when = age < 60_000 ? 'just now' : ended ? `${duration(age)} ago` : `waiting ${duration(age)}`
  const others = asking.filter(row => row.id !== id).length
  const working = busy.filter(row => row.id !== id).length
  const rest = [others && `${others}${ended ? '' : ' more'} ${others === 1 ? 'needs' : 'need'} you`, working && `${working} working`].filter(Boolean).join(', ')
  const first = kind ? `${KINDS[kind]}, ${when}` : when[0].toUpperCase() + when.slice(1)
  return rest ? `${first}. ${rest}` : first
}

/**
 * What to tell now, what has been told once that is sent, and what is still waiting for its time.
 * Pass the waiting ones back in: another agent may wake the thread meanwhile, and only the person's own message settles them.
 */
export function alertsDue(snapshot: ShellSnapshot, told: Told, now: Date, held: Moment[] = []): { alerts: Alert[]; told: Told; waiting: Moment[] } {
  const { asking, busy } = agentsIn(snapshot, now)
  const threads = new Map((snapshot.threads as WidgetThread[]).map(t => [t.id, t]))
  const wrote = (id: string) => time(threads.get(id)?.latestUserAuthoredMessageAt)
  const current: Moment[] = [
    ...asking.map(row => ({ id: row.id, what: row.state, since: row.since, kind: row.kind })),
    ...endings(snapshot.threads as WidgetThread[], snapshot.projects, new Set([...asking, ...busy].map(row => row.id))),
  ]
  const stillHeld = held.filter(({ id, since }) => {
    const thread = threads.get(id)
    return thread && !thread.archivedAt && !thread.deletedAt && wrote(id) <= since && !current.some(moment => moment.id === id)
  })
  const alerts: Alert[] = []
  const waiting: Moment[] = []
  const next: Told = {}
  for (const moment of [...current, ...stillHeld]) {
    const { id, what, since } = moment
    if (told[id]?.since === since) { next[id] = told[id]; continue }
    // Answering a request is a click, not a message, so only what a message answers is held.
    const byMessage = !threads.get(id)!.pendingRuntimeRequest && !AT_ONCE.includes(what)
    const age = now.getTime() - since
    const chatting = !AT_ONCE.includes(what) && since - wrote(id) < CHATTING_MS
    if (age < (chatting ? CHAT_SETTLE_MS : SETTLE_MS)) {
      if (told[id]) next[id] = told[id]
      if (byMessage) waiting.push(moment)
      continue
    }
    next[id] = { since, byMessage }
    if (age > TOO_OLD_MS && ['Finished', 'Failed'].includes(what)) continue
    alerts.push({ tag: id, title: TITLES[what], message: describe(moment, age, asking, busy) })
  }
  for (const [id, before] of Object.entries(told)) {
    if (id in next) continue
    // Another agent woke the thread, and its question is still open when that turn ends.
    if (before.byMessage && busy.some(row => row.id === id) && wrote(id) <= before.since) next[id] = before
    else alerts.push({ tag: id })
  }
  return { alerts, told: next, waiting }
}
