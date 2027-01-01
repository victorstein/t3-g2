import { describe, expect, it } from 'vitest'
import { castOfTheDay, dress, looksIn, type Wardrobe } from './looks'
import { problemView, statusView, type WidgetThread } from './status'

const art = (hats: number, items: number) => Array.from({ length: hats * items }, (_, i) => ({ hat: `hat${Math.floor(i / items)}`, item: `item${i % items}` }))
const looks = looksIn(art(8, 8))
const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `thread-${from + i}`)
const hatOf = (look: string) => look.split('+')[0]
const itemOf = (look: string) => look.split('+')[1]

describe('the look of a thread', () => {
  it('stays when it moves to another desk, others come and others go', () => {
    const start = dress(ids(4), looks, {})
    const moved = dress([...ids(4)].reverse(), looks, start)
    expect(moved).toEqual(start)
    const joined = dress([...ids(30, 100), ...ids(4)], looks, start)
    expect(joined).toMatchObject(start)
    const alone = dress(['thread-3'], looks, joined)
    expect(alone).toEqual({ 'thread-3': start['thread-3'] })
  })
  it('is never the same for two at once, up to as many as there are looks', () => {
    for (let round = 0; round < 200; round++) {
      const four = Object.values(dress(ids(4, round * 10), looks, {}))
      expect(new Set(four.map(hatOf)).size).toBe(4)
      expect(new Set(four.map(itemOf)).size).toBe(4)
    }
    expect(new Set(Object.values(dress(ids(64), looks, {}))).size).toBe(64)
    expect(Object.keys(dress(ids(90), looks, {}))).toHaveLength(64)
  })
  it('draws the hat and the desk item apart, and uses all of both', () => {
    const alone = ids(600).map(id => dress([id], looks, {})[id])
    expect(new Set(alone.map(hatOf)).size).toBe(8)
    expect(new Set(alone.map(itemOf)).size).toBe(8)
    expect(new Set(alone).size).toBe(64)
  })
  it('is the same again without the memory, unless another one has a piece of it', () => {
    const own = (id: string) => dress([id], looks, undefined)[id]
    const twin = ids(1000, 1).find(id => own(id) === own('thread-0'))!
    const pair = dress(['thread-0', twin], looks, undefined)
    expect(pair['thread-0']).toBe(own('thread-0'))
    expect(hatOf(pair[twin])).not.toBe(hatOf(own(twin)))
  })
  it('does not change when hats and items are added', () => {
    const start = dress(ids(4), looks, {})
    expect(dress(ids(4), looksIn(art(9, 11)), start)).toEqual(start)
  })
  it.each([['nothing', undefined], ['null', null], ['text', 'x'], ['numbers', { 'thread-0': 7, 'thread-1': null }], ['a look that is gone', { 'thread-0': 'crown+axe' }],
    ['the same look twice', { 'thread-0': 'hat1+item1', 'thread-1': 'hat1+item1' }]])('survives a memory with %s', (_, memory) => {
    const four = Object.values(dress(ids(4), looks, memory))
    expect(new Set(four).size).toBe(4)
    for (const look of four) expect(looks.map(l => l.name)).toContain(look)
  })
})

describe('no two equal ones on a screen, over long random days', () => {
  const PNG = 'iVBORw0KGgo'
  const drawnArt = (hats: number, items: number) => art(hats, items).map(look => ({ ...look, ...Object.fromEntries(['work', 'ask', 'rage', 'sleep', 'away', 'free'].map(pose => [pose, `${PNG}|${look.hat}+${look.item}|${pose}`])) }))
  const randomFrom = (seed: number) => () => { // mulberry32: the same days on every run
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  const start = new Date(2026, 0, 5, 9).getTime()
  const thread = (id: string, asks: boolean, since: number): WidgetThread => ({
    id, projectId: 'p', title: id, status: 'running', activityRunStatus: 'running', activityRunStartedAt: new Date(since).toISOString(), lineage: {},
    createdAt: '', updatedAt: '', archivedAt: null, deletedAt: null, pendingRuntimeRequest: asks ? { kind: 'command', createdAt: new Date(since).toISOString() } : null,
  })

  it.each([[8, 8, 20], [4, 4, 16], [2, 3, 6], [1, 4, 4], [4, 1, 4]])('%i hats by %i items, up to %i threads', (hats, items, most) => {
    const pictures = drawnArt(hats, items)
    const crowds = new Set<number>()
    for (let day = 0; day < 100; day++) {
      const random = randomFrom(day)
      const wardrobe: Wardrobe = { art: pictures, worn: {} }
      let threads: WidgetThread[] = []
      let lastLooks = new Map<string, string>()
      for (let minute = 0; minute < 60; minute++) {
        const now = start + minute * 60_000
        threads = threads.filter(() => random() > 0.15).map(t => (random() < 0.3 ? thread(t.id, random() < 0.5, now - random() * 3_600_000) : t))
        while (threads.length < most && random() < 0.5) threads.push(thread(`${day}-${Math.floor(random() * 1e6)}`, random() < 0.5, now - random() * 3_600_000))
        if (random() < 0.05) threads = []
        const forgot = random() < 0.05
        if (forgot) wardrobe.worn = random() < 0.5 ? undefined : { [threads[0]?.id ?? 'x']: 'gone+gone' }
        const away = random() < 0.05
        const at = new Date(now)
        wardrobe.wearing = undefined
        const view = away ? problemView('Away', 'Really', at, '', wardrobe) : statusView({ threads, projects: [] }, at, '', wardrobe)
        if (wardrobe.wearing) wardrobe.worn = wardrobe.wearing
        const shown = [view.desk1, view.desk2, view.desk3, view.desk4].map(png => png.split('|'))
        const people = shown.filter(([, , pose]) => pose !== 'free').map(([, look]) => look)
        expect(people).toHaveLength(away || !threads.length ? 4 : Math.min(4, threads.length))
        expect(new Set(people).size, `day ${day}, minute ${minute}: ${people}`).toBe(people.length)
        if (forgot) lastLooks = new Map()
        if (away) continue
        crowds.add(Math.min(4, threads.length))
        const looks = new Map(threads.length ? [view.name1, view.name2, view.name3, view.name4].flatMap((name, i) => (name ? [[name.split('\n')[0], people[i]] as const] : [])) : [])
        for (const [title, look] of looks) if (lastLooks.has(title)) expect(look, `${title} changed on day ${day}, minute ${minute}`).toBe(lastLooks.get(title))
        const stillHere = new Set(threads.map(t => t.title))
        lastLooks = new Map([...lastLooks, ...looks].filter(([title]) => stillHere.has(title)))
      }
    }
    expect([...crowds].sort()).toEqual([0, 1, 2, 3, 4])
  }, 30_000) // GitHub's machines take 4 to 6 seconds, past the usual limit of 5
})

it('nobody is forgotten when the pictures cannot be read for once, or T3 is away', () => {
  const thread = { id: 'a', projectId: 'p', title: 'a', status: 'running', activityRunStatus: 'running', lineage: {}, createdAt: '', updatedAt: '', archivedAt: null, deletedAt: null, pendingRuntimeRequest: null } as WidgetThread
  const now = new Date()
  const wearing = (art: unknown, away = false) => {
    const wardrobe: Wardrobe = { art, worn: { a: 'hat1+item1' } }
    if (away) problemView('a', 'b', now, '', wardrobe)
    else statusView({ threads: [thread], projects: [] }, now, '', wardrobe)
    return wardrobe.wearing
  }
  expect(wearing(undefined)).toBeUndefined()
  expect(wearing(art(8, 8), true)).toBeUndefined()
  expect(wearing(art(8, 8))).toEqual({ a: 'hat1+item1' })
})

it('the sleeping cast lasts a day and has no doubles', () => {
  const at = (day: number, hour: number) => castOfTheDay(looks, new Date(2026, 0, day, hour)).map(look => look?.name)
  expect(at(5, 0)).toEqual(at(5, 23))
  for (let day = 1; day <= 366; day++) expect(new Set(castOfTheDay(looks, new Date(2026, 0, day)).map(look => look!.hat)).size, 'the outlines show only the hat').toBe(4)
  expect(new Set(Array.from({ length: 14 }, (_, day) => at(day + 1, 9).join())).size).toBeGreaterThan(10)
})

it('reads only what looks like a list of looks', () => {
  expect(looksIn([{ hat: { toString: 1 }, item: 7 }]).map(look => look.name)).toEqual(['0+0'])
  for (const art of [undefined, null, {}, 'x', [], [null, 3, 'x']]) expect(looksIn(art)).toEqual([])
  expect(dress(ids(3), [], {})).toEqual({})
  expect(castOfTheDay([], new Date())).toEqual([undefined, undefined, undefined, undefined])
  expect(looksIn([{ work: 'a' }, { work: 'b' }]).map(look => look.name)).toEqual(['0+0', '1+1'])
})
