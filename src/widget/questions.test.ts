import { describe, expect, it, vi } from 'vitest'
import type { ThreadMessage } from '../t3/types'
import { asksSomething, withQuestions } from './questions'
import { statusView, type WidgetThread } from './status'

const now = new Date(2026, 0, 15, 12, 0)
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()

/** A thread the person started, whose last turn ended `done` minutes ago and began with a message by the person or by an agent. */
const finished = (over: Partial<WidgetThread> = {}, done = 20): WidgetThread => ({
  id: 'Thread A', projectId: 'p', title: 'Thread A', status: 'completed', activityRunStatus: null, createdBy: 'user',
  createdAt: ago(900), updatedAt: ago(done), archivedAt: null, deletedAt: null, pendingRuntimeRequest: null, lineage: {},
  latestRunCompletedAt: ago(done), latestUserAuthoredMessageAt: ago(done + 60), ...over,
})
let ids = 0
const message = (role: string, createdBy: string, minutes: number, text: string, runId: number): ThreadMessage =>
  ({ id: ++ids, role, createdBy, createdAt: ago(minutes), text, runId, streaming: false })
const person = (minutes: number, run: number) => message('user', 'user', minutes, 'Do it', run)
const agent = (minutes: number, run: number) => message('user', 'agent', minutes, 'Report: shall we?', run)
const reply = (minutes: number, run: number, text: string) => message('assistant', 'agent', minutes, text, run)

async function show(thread: WidgetThread, messages: ThreadMessage[] | (() => Promise<ThreadMessage[]>)) {
  const read = vi.fn(typeof messages === 'function' ? messages : async () => messages)
  const view = statusView(await withQuestions({ threads: [thread], projects: [] }, now, read), now)
  return { read, view, says: view.top, name: view.name1 }
}

const THREE_QUESTIONS = 'The draft is done.\n\n1. Which colour?\n2. Is Friday fine?\n3. Shall I go on?\n\nThe rest can wait until next week.'

describe('a turn that ended with a question', () => {
  it('raises a hand since the reply, also when an agent report started the turn', async () => {
    const { view } = await show(finished(), [person(80, 1), reply(79, 1, 'On it.'), agent(25, 2), reply(20, 2, THREE_QUESTIONS)])
    expect(view.top).toBe('1 needs you')
    expect(view.head).toBe('Thread A\nhas a question, 20 min')
    expect(view.counts).toBe('★ 1 needs you\n▶ 0 working')
  })
  it('stays open when a later turn only reports, and counts from the question', async () => {
    const { name } = await show(finished({}, 5), [person(80, 1), reply(50, 1, 'Shall I?'), agent(6, 2), reply(5, 2, 'The build passed.')])
    expect(name).toBe('Thread A\n★ 50 min')
  })
  it('is closed by an answer: working at once, and quiet after a reply that asks nothing', async () => {
    const answered = [reply(50, 1, 'Shall I?'), person(3, 2)]
    const running = await show(finished({ activityRunStatus: 'running', activityRunStartedAt: ago(3), latestUserAuthoredMessageAt: ago(3) }), answered)
    expect(running.says).toBe('Nothing needs you, 1 working')
    expect(running.read).not.toHaveBeenCalled()
    const done = await show(finished({ latestUserAuthoredMessageAt: ago(3) }, 1), [...answered, reply(1, 2, 'Done.')])
    expect(done.says).toBe('Nothing running')
  })
  it('is closed by an answer that is not in the list of messages', async () => {
    const answered = { latestUserAuthoredMessageAt: ago(10) }
    expect((await show(finished(answered, 5), [reply(50, 1, 'Shall I?'), reply(5, 2, 'Done.')])).says).toBe('Nothing running')
  })
  it('counts from the oldest one that is still open', async () => {
    const { name } = await show(finished({}, 5), [person(80, 1), reply(50, 1, 'Shall I?'), agent(6, 2), reply(5, 2, 'And this too?')])
    expect(name).toBe('Thread A\n★ 50 min')
  })
  it.each(['failed', 'interrupted', 'cancelled'] as const)('stays open when a later turn was %s, whose own words do not count', async status => {
    const later = { status, latestRunRequestedAt: ago(6) }
    const messages = (first: string) => [person(80, 1), reply(50, 1, first), agent(6, 2), reply(5, 2, 'What is this?')]
    expect((await show(finished(later, 5), messages('Shall I?'))).name).toBe('Thread A\n★ 50 min')
    expect((await show(finished(later, 5), messages('Done.'))).says).toBe('Nothing running')
  })
  it('comes before the background work the same turn waits for', async () => {
    const waiting = { pendingBackgroundTasks: [{ taskId: 'a', kind: 'subagent' }] }
    expect((await show(finished(waiting), [person(80, 1), reply(20, 1, 'Shall I?')])).says).toBe('1 needs you')
    expect((await show(finished(waiting), [person(80, 1), reply(20, 1, 'Wait.')])).says).toBe('Nothing needs you, 1 working')
  })
  it('after a steer, only what came after it counts', async () => {
    const steered = { latestUserAuthoredMessageAt: ago(25) }
    expect((await show(finished(steered), [person(80, 1), reply(30, 1, 'Shall I?'), person(25, 1), reply(20, 1, 'Done.')])).says).toBe('Nothing running')
  })
  it('counts only the last words of a turn, not what the agent wondered on the way', async () => {
    expect((await show(finished(), [person(30, 1), reply(29, 1, 'Where is that file?'), reply(20, 1, 'Fixed.')])).says).toBe('Nothing running')
  })
  it('is forgotten after 12 hours', async () => {
    const asked = (hours: number) => show(finished({ latestUserAuthoredMessageAt: ago(800) }, hours * 60), [person(800, 1), reply(hours * 60, 1, 'Shall I?')])
    expect((await asked(11.9)).says).toBe('1 needs you')
    const old = await asked(12.1)
    expect(old.says).toBe('Nothing running')
    expect(old.read).not.toHaveBeenCalled()
  })
  it('does not come back because a later turn keeps the thread fresh', async () => {
    expect((await show(finished({ latestUserAuthoredMessageAt: ago(900) }, 5), [person(900, 1), reply(800, 1, 'Shall I?'), agent(6, 2), reply(5, 2, 'Done.')])).says).toBe('Nothing running')
  })
})

describe('questions that are not for the person', () => {
  const asks = [reply(20, 2, 'Shall I?')]
  it.each<[string, Partial<WidgetThread>]>([
    ['a subagent', { lineage: { relationshipToParent: 'subagent' } }],
    ['a settled thread', { settledOverride: 'settled' }], ['a snoozed one', { snoozedUntil: ago(-60) }],
    ['an archived one', { archivedAt: ago(1) }], ['a deleted one', { deletedAt: ago(1) }],
    ['a thread launched by an agent', { createdBy: 'agent', latestUserAuthoredMessageAt: null }],
    ['a thread whose launcher is not known', { createdBy: undefined, latestUserAuthoredMessageAt: null }],
  ])('%s: no hand, and its messages are not even read', async (_, over) => {
    const { says, read } = await show(finished(over), [person(80, 1), ...asks])
    expect(says).toBe('Nothing running')
    expect(read).not.toHaveBeenCalled()
  })
  it('nor one that an agent wrote to after the person', async () => {
    expect((await show(finished({ createdBy: 'agent' }), [person(65, 1), agent(25, 2), ...asks])).says).toBe('Nothing running')
  })
  it('but it is for the person when they wrote last in a thread an agent launched', async () => {
    const wroteLast = { createdBy: 'agent', latestUserAuthoredMessageAt: ago(30) }
    expect((await show(finished(wroteLast), [agent(90, 1), person(30, 2), ...asks])).says).toBe('1 needs you')
    expect((await show(finished(wroteLast), [agent(90, 1), person(30, 2), reply(29, 2, 'CI runs.'), reply(20, 3, 'Green. Merge?')])).says).toBe('1 needs you')
  })
})

describe('when the messages cannot be read', () => {
  it.each<[string, () => Promise<ThreadMessage[]>]>([
    ['refused', () => Promise.reject(new Error('404'))],
    ['too slow', () => new Promise(() => {})],
    ['malformed', async () => [{ role: 'assistant', createdAt: ago(20), runId: 1 }] as never],
  ])('%s: the rest of the widget still answers', async (_, read) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const shown = show(finished(), read)
    await vi.advanceTimersByTimeAsync(3_000)
    vi.useRealTimers()
    expect((await shown).says).toBe('Nothing running')
  })
  it('reads at most a few threads, the newest first', async () => {
    const read = vi.fn(async (_id: string) => [] as ThreadMessage[])
    await withQuestions({ threads: Array.from({ length: 30 }, (_, i) => finished({ id: `t${i}` }, 30 - i)), projects: [] }, now, read)
    expect(read.mock.calls.map(([id]) => id)).toEqual(['t29', 't28', 't27', 't26', 't25', 't24', 't23', 't22'])
  })
})

it('puts no message text in the answer', async () => {
  const { view } = await show(finished(), [person(30, 1), reply(20, 1, 'SECRET plan. Shall I SECRET?')])
  expect(view.top).toBe('1 needs you')
  expect(JSON.stringify(view)).not.toContain('SECRET')
})

describe('what reads as a question', () => {
  it.each([
    'Want me to do that?', '**Shall I start?** I would say yes.', '¿Le doy?', '¿Cuál te gusta? Dime un número.', '1. Which one?\n2. Done.',
    'Which song: "Song A" or another one?**', 'Should I run `npm test`?', 'Shall I (or you)?)', 'Really?!', 'Which one?: A or B', 'Shall I?🚀', 'Shall I?~~', '[Shall I?](https://example.com)',
    'Shall I merge https://example.com/pull/5?', 'Is the 5" one ok? Or the 6" one', '- @foo/bar is old. Should I update it?', 'Shall I?\r\nIt takes a minute.', THREE_QUESTIONS,
  ])('yes: %s', text => expect(asksSomething(text)).toBe(true))
  it.each([
    '', 'All done.', 'See https://example.com/a?b=c for more.', 'See [this](https://example.com/?q).', 'Run `what?` first.', '```\nShall I?\n```', '```sh\nunclosed?', '~~~\nShall I?\n~~~',
    '> Shall I?', '| Safe? | Yes |', '@Ana can you check the picture?', '- @Ana can you check?', 'The button says "Are you sure?".', 'Dice «¿seguro?» y “ok?”.', 'a?b',
  ])('no: %s', text => expect(asksSomething(text)).toBe(false))
  it.each([['blank lines', '\n'], ['open quotes', '“'], ['spaces', ' '], ['backticks', '`'], ['quote marks', ' "']])('is quick with a huge run of %s', (_, part) => {
    const started = performance.now()
    asksSomething(part.repeat(200_000))
    expect(performance.now() - started).toBeLessThan(3_000)
  })
})
