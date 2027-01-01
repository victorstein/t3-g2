import type { ShellSnapshot, ThreadMessage } from '../t3/types'
import type { WidgetThread } from './status'

// Spoken to the glasses' assistant, which passes it on through T3's tools, so T3 takes an agent for its author.
const SPOKEN = '[Glasses]'

/** One id per line of the file `own-threads`: threads an agent opened for the person, who talks there like in any of their own. */
export const ownThreads = (file: string) => file.split('\n').map(line => line.trim()).filter(Boolean)

const isSpoken = (message: ThreadMessage) => message.role === 'user' && message.createdBy === 'agent' && message.text.startsWith(SPOKEN)

/** When the person last spoke there, or '' when these messages hold nothing spoken. */
export const lastSpoken = (messages: ThreadMessage[]) => messages.filter(isSpoken).map(message => message.createdAt).sort().at(-1) ?? ''

/** The snapshot as if the person had opened their threads and typed what they spoke. */
export function asOwn(snapshot: ShellSnapshot, own: string[], spoken: ReadonlyMap<string, string>): ShellSnapshot {
  return {
    ...snapshot,
    threads: (snapshot.threads as WidgetThread[]).map(t => {
      if (!own.includes(t.id)) return t
      const written = [t.latestUserAuthoredMessageAt ?? '', spoken.get(t.id) ?? ''].sort().at(-1)
      return { ...t, createdBy: 'user', latestUserAuthoredMessageAt: written || null }
    }),
  }
}
