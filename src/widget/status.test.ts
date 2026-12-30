import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { textWidth } from '../glasses/font'
import { duration, problemView, ROWS, statusView, type WidgetThread } from './status'

const now = new Date(2026, 11, 29, 20, 51)
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()

const thread = (title: string, over: Partial<WidgetThread> = {}): WidgetThread => ({
  id: title, projectId: 'p', title, status: 'completed', createdAt: ago(500), updatedAt: ago(5), archivedAt: null, deletedAt: null,
  pendingRuntimeRequest: null, lineage: {}, ...over,
})
const running = (title: string, minutes: number, over: Partial<WidgetThread> = {}) =>
  thread(title, { status: 'running', activityRunStatus: 'running', activityRunStartedAt: ago(minutes), ...over })
const asks = (title: string, minutes: number, kind = 'user_input', over: Partial<WidgetThread> = {}) =>
  running(title, minutes + 1, { pendingRuntimeRequest: { kind, createdAt: ago(minutes) }, ...over })
const child = { lineage: { relationshipToParent: 'subagent' } }
const show = (...threads: WidgetThread[]) => statusView({ threads, projects: [] }, now)

describe('what the widget shows', () => {
  it('counts both groups and names the one that has waited longest', () => {
    const view = show(running('Build', 45), asks('New question', 3), asks('Old approval', 130, 'command'))
    expect(view.counts).toBe('★ 2 need you\n▶ 1 working')
    expect(view.longest).toBe('Waiting longest\nOld approval\nApproval 2 h')
    expect(view.titles).toBe('★ Old approval\n★ New question\n▶ Build')
    expect(view.states).toBe('Approval 2 h\nQuestion 3 min\nWorking 45 min')
    expect(view.readAt).toBe('As of 20:51')
  })
  it('says so when nothing runs, and when agents work without needing anyone', () => {
    expect(show(thread('Done')).counts).toBe('Nothing running')
    expect(show(running('Build', 1)).counts).toBe('Nothing needs you\n▶ 1 working')
    expect(show(running('Build', 1)).longest).toBe('')
  })
  it('keeps titles and states on the same rows when there are too many', () => {
    const view = show(...Array.from({ length: 9 }, (_, i) => running(`T${i}`, 90 - i)))
    expect(view.titles.split('\n')).toHaveLength(ROWS)
    expect(view.titles.endsWith('4 more')).toBe(true)
    expect(view.states.split('\n')).toHaveLength(ROWS - 1)
  })
  it('never repeats a message, only titles', () => {
    const leaky = { ...running('Title', 1), latestVisibleMessage: { text: 'SECRET' }, lastError: 'SECRET' } as WidgetThread
    expect(JSON.stringify(show(leaky))).not.toContain('SECRET')
  })
})

describe("T3's rules for who is waited for", () => {
  const counts = (t: WidgetThread) => show(t).counts
  it('a run that T3 calls waiting is working, not asking', () => {
    expect(counts(running('x', 1, { activityRunStatus: 'waiting' }))).toBe('Nothing needs you\n▶ 1 working')
  })
  it('a finished run with a subagent still going is working', () => {
    const t = (tasks: WidgetThread['pendingBackgroundTasks']) => thread('x', { pendingBackgroundTasks: tasks })
    expect(counts(t([{ taskId: 'a', kind: 'subagent' }]))).toContain('1 working')
    expect(counts(t([{ taskId: 'a', kind: 'command', awaited: true }]))).toContain('1 working')
    expect(counts(t([{ taskId: 'a', kind: 'command' }]))).toBe('Nothing running')
  })
  it('a sign-in only the person can do counts as needing them', () => {
    const view = show(thread('x', { pendingBackgroundTasks: [{ taskId: 'a', kind: 'command', needsUserAction: true, needsUserActionAt: ago(7) }] }))
    expect(view.states).toBe('Your step 7 min')
  })
  it('a login refresh does not', () => {
    expect(counts(asks('x', 1, 'auth_refresh'))).toBe('Nothing needs you\n▶ 1 working')
  })
  it('subagents count only when they need an approval; their questions go to the parent', () => {
    expect(counts(running('x', 1, child))).toBe('Nothing running')
    expect(counts(asks('x', 1, 'user_input', child))).toBe('Nothing running')
    expect(counts(asks('x', 1, 'command', child))).toContain('1 needs you')
    expect(counts(asks('x', 1, 'command', { ...child, activityRunStatus: null }))).toBe('Nothing running')
  })
  it('skips archived, deleted and snoozed threads', () => {
    for (const over of [{ archivedAt: ago(1) }, { deletedAt: ago(1) }, { snoozedUntil: ago(-60) }]) expect(counts(running('x', 1, over))).toBe('Nothing running')
  })
})

it('writes durations', () => {
  expect([0, 0.5, 1, 59, 60, 47 * 60, 48 * 60].map(m => duration(m * 60_000))).toEqual(['< 1 min', '< 1 min', '1 min', '59 min', '1 h', '47 h', '2 days'])
  expect([duration(-5000), duration(NaN)]).toEqual(['< 1 min', '< 1 min'])
})

describe('widget/ files', () => {
  const file = (name: string) => JSON.parse(readFileSync(`widget/${name}`, 'utf8'))
  const layout = file('layout.json')
  const manifest = file('manifest.json')
  type Box = { containerName: string; xPosition: number; yPosition: number; width: number; height: number }
  const long = 'Wide MMMMMMMMMMMM title that goes on and on, ¿también en español?'
  const views: Record<string, string>[] = [
    show(...Array.from({ length: 12 }, (_, i) => asks(long + i, 47 * 60, 'command'))),
    show(asks(long, 47 * 60, 'command'), ...Array.from({ length: 12 }, (_, i) => running(long + i, 47 * 60))),
    show(thread('x')),
    problemView('T3 login expired', 'The Mac needs a\nnew widget login', now, '10.10.10'),
    problemView('T3 not reachable', 'The Mac answers,\nT3 Code does not', now, '10.10.10'),
    manifest.defaultData.response,
    file('fixture.json').response,
  ]
  it.each([['card', 352], ['expanded', 576]] as const)('%s: every line fits its box, and no box leaves the view or overlaps', (name, viewWidth) => {
    const boxes: Box[] = [...layout[name].textObject, ...layout[name].imageObject]
    const isText = (box: Box) => layout[name].textObject.includes(box)
    expect(layout[name].containerTotalNum).toBe(boxes.length)
    expect(layout[name].textObject.length).toBeLessThanOrEqual(8)
    expect(layout[name].imageObject.length).toBeLessThanOrEqual(4)
    for (const [i, a] of boxes.entries()) {
      if (!isText(a)) expect(Math.max(a.width, a.height)).toBeLessThanOrEqual(100)
      else for (const view of views) {
        expect(Buffer.byteLength(view[a.containerName])).toBeLessThanOrEqual(512)
        const lines = view[a.containerName].split('\n')
        expect(lines.length * 28, a.containerName).toBeLessThanOrEqual(a.height)
        for (const line of lines) expect(textWidth(line), `${a.containerName}: ${line}`).toBeLessThanOrEqual(a.width)
      }
      expect(a.xPosition + a.width).toBeLessThanOrEqual(viewWidth)
      expect(a.yPosition + a.height).toBeLessThanOrEqual(288)
      for (const b of boxes.slice(i + 1)) {
        expect(a.xPosition + a.width <= b.xPosition || b.xPosition + b.width <= a.xPosition || a.yPosition + a.height <= b.yPosition || b.yPosition + b.height <= a.yPosition, `${a.containerName} / ${b.containerName}`).toBe(true)
      }
    }
  })
  it('binds every box in the layout to a field the server sends', () => {
    const fields = Object.keys(manifest.bindings).sort()
    expect(Object.keys(show())).toEqual(expect.arrayContaining(fields))
    for (const [box, { from }] of Object.entries<{ from: string }>(manifest.bindings)) expect(from).toBe(`data.${box}`)
    for (const [field, path] of Object.entries(manifest.data.responseMap)) expect(path).toBe(`$.${field}`)
    for (const part of [manifest.bindings, manifest.data.responseMap, manifest.defaultData.response, file('fixture.json').response]) expect(Object.keys(part).sort()).toEqual(fields)
    for (const view of Object.values(layout) as { textObject: Box[]; imageObject: Box[] }[]) for (const box of [...view.textObject, ...view.imageObject]) expect(fields).toContain(box.containerName)
  })
  it('still answers version 0.3.0, which knows only these fields', () => {
    for (const view of [show(asks('x', 40)), problemView('T3 not reachable', 'The Mac answers', now)]) {
      for (const field of ['counts', 'longest', 'summary', 'titles', 'readAt', 'readAtLong'] as const) expect(view[field], field).not.toBe('')
      expect(view).toHaveProperty('states')
      expect(view).toHaveProperty('version')
    }
  })
  it('packs no picture but one empty desk', () => {
    const packed = [manifest.defaultData.response, file('fixture.json').response].flatMap(r => [r.desk1, r.desk2, r.desk3, r.desk4])
    expect(new Set(packed).size).toBe(1)
    expect(packed[0]).toMatch(/^iVBORw0KGgo/)
    expect(packed[0].length).toBeLessThan(300)
  })
  it('keeps the private address out of git', () => {
    expect(manifest.data.endpoint).toBe('WIDGET_URL')
    expect(manifest.data.request.url).toBe('WIDGET_URL')
  })
})
