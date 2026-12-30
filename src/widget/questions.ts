import { isOpenThread } from '../t3/pinned'
import type { ShellSnapshot, ThreadMessage } from '../t3/types'
import type { WidgetThread } from './status'

const FORGOTTEN_AFTER_MS = 12 * 60 * 60_000
const THREADS_READ = 8
// Even's app gives up after 15 s and reading the thread list may take 8 of them.
const READ_TIMEOUT_MS = 3_000

// The final replies of real turns stay far below this; it keeps the patterns quick on anything else.
const TEXT_READ = 20_000

const ELSEWHERE = [
  /(```|~~~)[\s\S]*?(\1|$)/g, /`[^`\n]*`/g, /https?:\/\/[^\s)]*[^\s)?]/g,
  /(?<![\w"])"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g,
  /^[ \t]*[>|].*$/gm, // quotes and tables
  /^[ \t\-*\d.]*@[^\s/]+[ \t].*$/gm, // a draft for someone else
]

/** T3 has no mark for a reply that asks something, so this looks for a question outside code, quotes and drafts. */
export function asksSomething(text: string): boolean {
  return /\?(?!\w)/.test(ELSEWHERE.reduce((rest, part) => rest.replace(part, ' '), text.slice(-TEXT_READ)))
}

const isRecent = (date: string | null | undefined, now: Date) => now.getTime() - Date.parse(date ?? '') < FORGOTTEN_AFTER_MS

const ENDED = ['completed', 'failed', 'interrupted', 'cancelled']

const mayBeAsking = (t: WidgetThread, now: Date) =>
  ENDED.includes(t.status) && !t.activityRunStatus && isOpenThread(t, now.getTime()) && isRecent(t.latestRunCompletedAt, now) &&
  (t.createdBy === 'user' || Boolean(t.latestUserAuthoredMessageAt))

/** When the oldest question since the person last wrote was asked. Only the last message of a turn counts. */
function openQuestion(t: WidgetThread, messages: ThreadMessage[], now: Date): string | undefined {
  const written = Date.parse(t.latestUserAuthoredMessageAt ?? '') || 0
  const since = messages.filter(m => Date.parse(m.createdAt) > written)
  // A thread that an agent launched reports to that agent, once it writes there after the person.
  if (t.createdBy !== 'user' && since.some(m => m.role === 'user' && m.createdBy === 'agent')) return undefined
  const cutShort = t.status === 'completed' ? Infinity : Date.parse(t.latestRunRequestedAt ?? '') || 0
  const replies = since.filter(m => m.role === 'assistant' && Date.parse(m.createdAt) < cutShort)
  return replies.find((m, i) => (!replies[i + 1] || m.runId !== replies[i + 1].runId) && isRecent(m.createdAt, now) && asksSomething(m.text))?.createdAt
}

/** Marks the threads whose agent is waiting for an answer. The messages are read here and go no further. */
export async function withQuestions(snapshot: ShellSnapshot, now: Date, readMessages: (threadId: string) => Promise<ThreadMessage[]>): Promise<ShellSnapshot> {
  const candidates = (snapshot.threads as WidgetThread[])
    .filter(t => mayBeAsking(t, now))
    .sort((a, b) => Date.parse(b.latestRunCompletedAt!) - Date.parse(a.latestRunCompletedAt!))
    .slice(0, THREADS_READ)
  const askedAt = new Map(await Promise.all(candidates.map(async t => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const tooLate = new Promise<ThreadMessage[]>(resolve => { timer = setTimeout(resolve, READ_TIMEOUT_MS, []) })
    const asked = await Promise.race([readMessages(t.id), tooLate]).then(messages => openQuestion(t, messages, now)).catch(() => undefined)
    clearTimeout(timer)
    return [t.id, asked] as const
  })))
  return { ...snapshot, threads: snapshot.threads.map(t => (askedAt.get(t.id) ? { ...t, askedAt: askedAt.get(t.id) } : t)) }
}
