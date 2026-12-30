import { describe, expect, it } from 'vitest'
import { SAFETY_PX, textWidth } from '../glasses/font'
import { EXPANDED_DESKS, HEAD_PX, NAME_PX } from './desks'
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
    expect([view.name1, view.name2, view.name3, view.name4]).toEqual(['Old approval\n12m', 'New question\n3m', 'Build\n45m', ''])
    expect(view.head).toBe('Old approval, +1 more\nneeds approval, 12 min')
    expect(view.top).toBe('2 need you, 1 working')
    expect(view.below).toBe('Other: Build')
  })
  it('loses patience at 30 minutes, for whoever waits and never for the working ones', () => {
    expect(poses(show([asks('a', 29.99)]))[0]).toBe('ask')
    expect(poses(show([asks('a', 30), asks('b', 5), running('c', 300)]))).toEqual(['rage', 'ask', 'work', 'free'])
  })
  it('counts the threads without a desk', () => {
    const working = (n: number) => Array.from({ length: n }, (_, i) => running(`T${i}`, 90 - i))
    expect(show(working(EXPANDED_DESKS)).more).toBe('')
    expect(show(working(7)).more).toBe('3 more not shown')
  })
  it('still says how many wait when they do not all have a desk', () => {
    const view = show(Array.from({ length: 6 }, (_, i) => asks(`T${i}`, 10 + i)))
    expect(view.top).toBe('6 need you')
    expect(view.head).toBe('T5, +5 more\nneeds approval, 15 min')
    expect(view.below).toBe('')
    expect(poses(view)).toEqual(['ask', 'ask', 'ask', 'ask'])
  })
  it('has something to say when nobody waits, and when nothing runs', () => {
    const calm = show([running('Build', 1)])
    expect([calm.head, calm.below, calm.top]).toEqual(['Nothing needs you\n1 working', 'Other: Build', 'Nothing needs you, 1 working'])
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
    expect([view.name1, view.name2, view.name3]).toEqual(['ninety\n1h', 'five\n5m', 'odd\n< 1m'])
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
      expect(lines.at(-1)).toBe('5m')
      for (const line of lines) expect(textWidth(line)).toBeLessThanOrEqual(NAME_PX)
    }
  })
})

describe('who works, and for what', () => {
  const projects = [
    { id: 'w', title: 'Shop', workspaceRoot: '/home/me/code/work' }, { id: 'p', title: 'Home', workspaceRoot: '/home/me/code/personal/garden' },
    { id: 'none', title: 'Notes', workspaceRoot: '/home/me/notes' }, { id: 'both', title: 'Odd', workspaceRoot: '/home/me/personal/work' },
    { id: 'near', title: 'Near', workspaceRoot: '/home/me/workshop/personality' },
  ]
  const at = (projectId: string, t: WidgetThread, group?: string) => ({ ...t, projectId, group: group ? { name: group } : null })
  const see = (...threads: WidgetThread[]) => statusView({ threads, projects }, now, '0.4.0', { art })

  it('names a working one on the card and by its desk', () => {
    const view = see(at('w', running('checkout-page', 12)))
    expect(view.head).toBe('Nothing needs you\n1 working')
    expect(view.below).toBe('Work: checkout-page')
    expect(view.name1).toBe('checkout-\npage\nwork 12m')
  })
  it('gives each kind its own line, longest at work first', () => {
    const view = see(at('p', running('garden-lights', 5)), at('w', running('checkout-page', 12)), at('p', running('recipes', 40)))
    expect(view.below).toBe('Personal: recipes, garden-lights\nWork: checkout-page')
    expect([view.name1, view.name2, view.name3]).toEqual(['recipes\npersonal 40m', 'checkout-\npage\nwork 12m', 'garden-lights\npersonal 5m'])
  })
  it('uses both lines for names when all are of one kind', () => {
    expect(see(at('p', running('recipes', 9)), at('p', running('garden-lights', 8)), at('p', running('holiday-photo-album', 7)), at('p', running('b', 6))).below)
      .toBe('Personal: recipes, garden-lights\nholiday-photo-album, b')
  })
  it('keeps whoever needs you on top, and still says who works', () => {
    const view = see(at('w', running('checkout-page', 12)), at('p', asks('recipes', 47)), at('p', running('garden-lights', 5)))
    expect(view.head).toBe('recipes\npersonal, needs approval, 47 min')
    expect(view.below).toBe('Personal: garden-lights\nWork: checkout-page')
    expect(view.top).toBe('1 needs you, 2 working')
  })
  it.each([
    ['the folder of its project', 'w', undefined, 'work'], ['a folder further up', 'p', undefined, 'personal'], ['its group, when the folder says nothing', 'none', 'Work', 'work'],
    ['both, when they agree', 'w', 'work', 'work'], ['a group with another name', 'p', 'My stuff', 'personal'],
  ])('knows the kind from %s', (_, project, group, kind) => {
    expect(see(at(project, running('x', 1), group)).name1).toBe(`x\n${kind} 1m`)
  })
  it.each([
    ['nothing says it', 'none', undefined], ['folder and group disagree', 'w', 'Personal'], ['the folder says both', 'both', undefined],
    ['a folder only sounds like it', 'near', undefined], ['the project is not known', 'gone', undefined],
  ])('does not guess when %s', (_, project, group) => {
    const view = see(at(project, running('x', 1), group))
    expect(view.name1).toBe('x\n1m')
    expect(view.below).toBe('Other: x')
  })
  it('fits all three kinds on two lines', () => {
    const view = see(at('p', running('recipes', 3)), at('w', running('invoices', 2)), at('none', running('ideas', 1)))
    expect(view.below).toBe('Personal: recipes\nWork: invoices; Other: ideas')
    const crowded = see(at('p', running('recipes', 9)), at('w', running('customer-newsletter-archive', 8)), at('w', running('b', 7)), at('none', running('a-long-loose-idea', 6)), at('none', running('c', 5)))
    expect(crowded.below).toMatch(/^Personal: recipes\nWork: [a-z-]+…, \+1; Other: [a-z-]+…, \+1$/)
  })
  it.each([
    ['Checkout page - fix totals', 'Checkout\npage - fix to…'], ['one two three- four five', 'one two\nthree- four f…'], ['checkout-page-totals', 'checkout-\npage-totals'],
    ['Supercalifragilistic', 'Supercalifrag\nilistic'], ['--------------------------------', '-----------\n----------…'],
  ])('breaks %s under a desk without changing it', (title, shown) => {
    expect(see(running(title, 1)).name1).toBe(`${shown}\npersonal 1m`)
  })
  it('gives one long name both lines of the card', () => {
    expect(see(at('w', running('Look into the slow checkout page and its totals', 1))).below).toBe('Work: Look into the slow checkout\npage and its totals')
  })
  it('has a word for a thread without a title', () => {
    const view = see(at('w', asks(' ', 1)), at('p', running('', 1)))
    expect([view.head.split('\n')[0], view.below, view.name2]).toEqual(['Untitled', 'Personal: Untitled', 'Untitled\npersonal 1m'])
    expect(see(running(' '.repeat(300) + 'late', 1)).name1).toBe('late\npersonal 1m')
  })
  it('counts the names that do not fit, and never cuts the count', () => {
    const view = see(...Array.from({ length: 9 }, (_, i) => at('p', running(`garden-part-${i}`, 90 - i))))
    expect(view.below).toBe('Personal: garden-part-0\ngarden-part-1, garden-part-2, +6')
    const long = see(at('w', running('a-very-long-name-for-a-thread-that-goes-on-and-on', 9)), at('w', running('b', 1)))
    expect(long.below).toMatch(/^Work: a-very-long-name[a-z-]*…\nb$/)
    const waiting = see(...[1, 2, 3].map(i => at('w', asks('Another very long name for a thread that waits', i))))
    expect(waiting.head).toMatch(/^Another very long.*…, \+2 more\nwork, needs approval, 3 min$/)
  })
  it('fits its boxes, whatever the names, kinds and times', () => {
    const names = ['MMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', 'WWWW WWWW WWWW WWWW WWWW', 'x', '', '¿Qué más? 🚀🚀🚀', 'a, b; c: d', 'word '.repeat(80)]
    const minutes = [0, 59, 23 * 60 + 59, 47 * 60, 99 * 1440]
    for (const name of names) for (const time of minutes) for (const kind of ['question', 'user_input', 'command']) for (const count of [1, 3, 30]) {
      const crowd = Array.from({ length: count }, (_, i) => at(['w', 'p', 'none'][i % 3], running(name, time)))
      for (const view of [see(...crowd), see(at('p', asks(name, time, kind)), at('w', asks(name, time, kind)), ...crowd), see(at('p', { ...running(name, time), activityRunStatus: null, status: 'completed', pendingBackgroundTasks: [{ taskId: 'a', kind: 'command', needsUserAction: true, needsUserActionAt: ago(time) }] }))]) {
        for (const [text, width, lines] of [[view.head, HEAD_PX, 2], [view.below, HEAD_PX, 2], [view.name1, NAME_PX, 3], [view.name2, NAME_PX, 3]] as const) {
          expect(text.split('\n').length).toBeLessThanOrEqual(lines)
          for (const line of text.split('\n')) expect(textWidth(line), line).toBeLessThanOrEqual(width)
          if (text === view.below) for (const line of text.split('\n')) expect(textWidth(line), line).toBeLessThanOrEqual(width - SAFETY_PX)
        }
      }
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
