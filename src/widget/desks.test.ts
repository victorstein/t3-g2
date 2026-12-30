import { describe, expect, it } from 'vitest'
import { textWidth } from '../glasses/font'
import { CARD_DESKS, EXPANDED_DESKS, NAME_PX } from './desks'
import { answer } from './answer'
import { problemView, statusView, type WidgetThread } from './status'

const now = new Date(2026, 11, 29, 20, 51)
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()
const running = (title: string, minutes: number, over: Partial<WidgetThread> = {}): WidgetThread => ({
  id: title, projectId: 'p', title, status: 'running', activityRunStatus: 'running', activityRunStartedAt: ago(minutes), createdAt: ago(500), updatedAt: ago(5),
  archivedAt: null, deletedAt: null, pendingRuntimeRequest: null, lineage: {}, ...over,
})
const asks = (title: string, minutes: number, kind = 'command') => running(title, minutes + 1, { pendingRuntimeRequest: { kind, createdAt: ago(minutes) } })

const PNG = 'iVBORw0KGgo'
const art = [1, 2, 3, 4].map(desk => Object.fromEntries(['work', 'ask', 'rage', 'sleep', 'away', 'free'].map(pose => [pose, `${PNG}${desk}${pose}`])))
const showWith = (pictures: unknown, threads: WidgetThread[]) => statusView({ threads, projects: [] }, now, '0.4.0', { art: pictures })
const show = (threads: WidgetThread[]) => showWith(art, threads)
const poses = (view: ReturnType<typeof show>) => [view.desk1, view.desk2, view.desk3, view.desk4].map(png => png.replace(PNG, '').replace(/^\d/, ''))

describe('the desks', () => {
  it('puts whoever waits longest at the first desk, then the others waiting, then the working ones', () => {
    const view = show([running('Build', 45), asks('New question', 3, 'user_input'), asks('Old approval', 12)])
    expect(poses(view)).toEqual(['ask', 'ask', 'work', 'free'])
    expect([view.name1, view.name2, view.name3, view.name4]).toEqual(['Old approval\n★ 12 min', 'New question\n★ 3 min', 'Build\n45 min', ''])
    expect(view.head).toBe('Old approval\nneeds approval, 12 min')
    expect(view.top).toBe('2 need you, 1 working')
    expect(view.below).toBe('2 need you, 1 working')
  })
  it('loses patience at 30 minutes, for whoever waits and never for the working ones', () => {
    expect(poses(show([asks('a', 29.99)]))[0]).toBe('ask')
    expect(poses(show([asks('a', 30), asks('b', 5), running('c', 300)]))).toEqual(['rage', 'ask', 'work', 'free'])
  })
  it('counts the threads without a desk, apart for the card and the expanded view', () => {
    const working = (n: number) => Array.from({ length: n }, (_, i) => running(`T${i}`, 90 - i))
    const hidden = (n: number) => { const view = show(working(n)); return [view.below, view.more] }
    expect(hidden(CARD_DESKS)).toEqual(['3 working', ''])
    expect(hidden(EXPANDED_DESKS)).toEqual(['4 working\n1 more not shown', ''])
    expect(hidden(7)).toEqual(['7 working\n4 more not shown', '3 more not shown'])
  })
  it('still says how many wait when they do not all have a desk', () => {
    const view = show(Array.from({ length: 6 }, (_, i) => asks(`T${i}`, 10 + i)))
    expect(view.top).toBe('6 need you')
    expect(view.below).toBe('6 need you\n3 more not shown')
    expect(poses(view)).toEqual(['ask', 'ask', 'ask', 'ask'])
  })
  it('has something to say when nobody waits, and when nothing runs', () => {
    const calm = show([running('Build', 1)])
    expect([calm.head, calm.below, calm.top]).toEqual(['Nothing needs you', '1 working', 'Nothing needs you, 1 working'])
    const idle = show([])
    expect([idle.head, idle.below, idle.top]).toEqual(['Nothing running', '', 'Nothing running'])
    expect(poses(idle)).toEqual(['sleep', 'sleep', 'sleep', 'sleep'])
  })
  it('empties the desks when T3 cannot be read', () => {
    const view = problemView('T3 not reachable', 'The Mac answers,\nT3 Code does not', now, '0.4.0', { art })
    expect(poses(view)).toEqual(['away', 'away', 'away', 'away'])
    expect(view.top).toBe('T3 not reachable. The Mac answers, T3 Code does not')
    expect(view.name1 + view.more).toBe('')
  })
  it('puts a thread with an unreadable date last, and leaves the others in order', () => {
    const view = show([asks('five', 5), running('x', 1, { title: 'odd', pendingRuntimeRequest: { kind: 'command', createdAt: 'soon' } }), asks('ninety', 90)])
    expect([view.name1, view.name2, view.name3]).toEqual(['ninety\n★ 1 h', 'five\n★ 5 min', 'odd\n★ < 1 min'])
  })
  it('is quick with an absurdly long title', () => {
    const started = performance.now()
    show([running('x'.repeat(100_000), 5)])
    expect(performance.now() - started).toBeLessThan(1_000)
  })
  it('keeps a long title to two lines, so its time never falls out of the box', () => {
    for (const title of ['Update the documentation of everything we have', 'Donaudampfschifffahrtsgesellschaftskapitän', ' a\n\nb ', '']) {
      const lines = show([running(title, 5)]).name1.split('\n')
      expect(lines.length).toBeLessThanOrEqual(3)
      expect(lines.at(-1)).toBe('5 min')
      for (const line of lines) expect(textWidth(line)).toBeLessThanOrEqual(NAME_PX)
    }
  })
})

it('sends the pictures with the answer, also when T3 is away', async () => {
  const secret = 's'.repeat(43)
  const ask = async (read: () => Promise<never>) => (await answer({ method: 'GET', url: `/${secret}` }, secret, read, () => now, { art })).body?.desk1.replace(/(?<=Ggo)\d/, '')
  expect(await ask(async () => ({ threads: [], projects: [] }) as never)).toBe(`${PNG}sleep`)
  expect(await ask(() => Promise.reject(new Error('away')))).toBe(`${PNG}away`)
})

describe('without usable pictures', () => {
  const threads = [asks('Old approval', 12), running('Build', 45)]
  const { desk1, desk2, desk3, desk4, ...texts } = show(threads)
  it.each([
    ['no file', undefined], ['null', null], ['an object', {}], ['text', 'desks'], ['too few desks', []], ['empty desks', [null, 3, {}, []]],
    ['a pose that is not a PNG', [{ ask: 'PHN2Zz4=' }, { work: 7 }]], ['a picture so large the app would drop the answer', [{ ask: PNG + 'A'.repeat(300_000) }]],
  ])('%s: the text is the same and the pictures are empty', (_, pictures) => {
    expect(showWith(pictures, threads)).toEqual({ ...texts, desk1: '', desk2: '', desk3: '', desk4: '' })
  })
  it('one broken picture does not take the others with it', () => {
    const brokenAsks = art.map(look => ({ ...look, ask: 'x' }))
    expect(poses(showWith(brokenAsks, threads))).toEqual(['', 'work', 'free', 'free'])
  })
})
