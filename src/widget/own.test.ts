import { describe, expect, it } from 'vitest'
import type { ShellSnapshot, ThreadMessage } from '../t3/types'
import { alertsDue } from './alerts'
import { asOwn, lastSpoken, ownThreads } from './own'
import { withQuestions } from './questions'

const start = Date.parse('2027-01-01T10:00:00Z')
const at = (seconds: number) => new Date(start + seconds * 1000)
const iso = (seconds: number) => at(seconds).toISOString()
const says = (seconds: number, text: string, over: object = {}) =>
  ({ id: seconds, role: 'user', text, createdAt: iso(seconds), createdBy: 'agent', runId: 'r1', streaming: false, ...over }) as ThreadMessage
const replies = (seconds: number, text: string, runId = 'r1') => says(seconds, text, { role: 'assistant', runId })
const opened = (over: object = {}) => ({
  id: 'a', projectId: 'p', title: 'x', createdBy: 'agent', status: 'completed', lineage: { relationshipToParent: null }, archivedAt: null, deletedAt: null,
  snoozedUntil: null, pendingRuntimeRequest: null, latestRunStartedAt: iso(-10), latestRunCompletedAt: iso(0), updatedAt: iso(0), latestUserAuthoredMessageAt: null, ...over,
})

async function told(messages: ThreadMessage[], own: string[], seconds: number, over: object = {}) {
  const spoken = new Map([['a', lastSpoken(messages)]])
  const snapshot = asOwn({ threads: [opened(over)], projects: [] } as unknown as ShellSnapshot, own, spoken)
  return alertsDue(await withQuestions(snapshot, at(seconds), async () => messages), {}, at(seconds)).alerts.map(alert => alert.title)
}

describe('a thread an agent opened for the person', () => {
  const question = [says(-600, 'You take over.'), replies(0, 'Shall I go on?')]
  it('reads the setting', () => {
    expect(ownThreads('a\n\n  b \n')).toEqual(['a', 'b'])
    expect(ownThreads('')).toEqual([])
  })
  it('alerts only when the setting names it', async () => {
    expect(await told(question, ['a'], 20)).toEqual(['A Claude has a question'])
    expect(await told(question, [], 20)).toEqual([])
    expect(await told(question, ['b'], 20)).toEqual([])
  })
  it('alerts although another agent wrote after the person', async () => {
    const messages = [says(-900, 'hello', { createdBy: 'user' }), replies(-890, 'Shall I?', 'r0'), says(-5, 'Report: done'), replies(0, 'Noted.')]
    const written = { latestUserAuthoredMessageAt: iso(-900) }
    expect(await told(messages, ['a'], 20, written)).toEqual(['A Claude has a question'])
    expect(await told(messages, [], 20, written)).toEqual([])
  })
  it('takes spoken messages for theirs: one minute while chatting, and an answer settles the question', async () => {
    const chat = [says(-10, '[Glasses] How is it going?'), replies(0, 'Well. Shall I go on?')]
    expect(await told(chat, ['a'], 20)).toEqual([])
    expect(await told(chat, ['a'], 65)).toEqual(['A Claude has a question'])
    expect(await told([...chat, says(30, '[Glasses] Yes'), replies(40, 'On it.', 'r2')], ['a'], 200)).toEqual([])
  })
  it('does not take reports, quotes of the mark or its own replies for spoken ones', () => {
    expect(lastSpoken([says(1, 'Report: [Glasses] works'), replies(2, '[Glasses] is the mark'), says(3, 'Scheduled check', { createdBy: 'system' })])).toBe('')
    expect(lastSpoken([says(1, '[Glasses] a'), says(5, '[Glasses] b'), says(9, 'Report')])).toBe(iso(5))
  })
  it('alerts about long work and failures', async () => {
    const done = [says(-600, 'Report'), replies(0, 'Done.')]
    expect(await told(done, ['a'], 20, { latestRunStartedAt: iso(-400) })).toEqual(['A Claude finished'])
    expect(await told(done, [], 20, { latestRunStartedAt: iso(-400) })).toEqual([])
    expect(await told(done, ['a'], 20, { status: 'failed' })).toEqual(['A Claude failed'])
  })
})
