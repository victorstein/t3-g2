import { createHash } from 'node:crypto'

export type Pose = 'work' | 'ask' | 'rage' | 'sleep' | 'away' | 'free'
export interface Look { name: string; hat: string; item: string; pictures: Partial<Record<Pose, unknown>> }

/** `art` is the owner's desks.json. `worn` is who wore what, by thread id. `desksView` sets `wearing`, to be remembered. */
export interface Wardrobe { art?: unknown; worn?: unknown; wearing?: Record<string, string> }

/** One look for every pair of a hat and a desk item in the file. */
export function looksIn(art: unknown): Look[] {
  if (!Array.isArray(art)) return []
  const looks = new Map<string, Look>()
  for (const [i, pictures] of art.entries()) {
    if (typeof pictures !== 'object' || !pictures) continue
    const [hat, item] = [pictures.hat, pictures.item].map(piece => (typeof piece === 'string' ? piece : String(i)))
    looks.set(`${hat}+${item}`, { name: `${hat}+${item}`, hat, item, pictures })
  }
  return [...looks.values()]
}

const drawn = (seed: string, count: number) => createHash('sha256').update(seed).digest().readUInt32BE(0) % count

/** The pieces, starting at the one drawn for this seed and going round. */
function shuffled(pieces: string[], seed: string): string[] {
  const all = [...new Set(pieces)]
  const start = drawn(seed, all.length)
  return [...all.slice(start), ...all.slice(0, start)]
}

function choose(id: string, looks: Look[], taken: Look[]): Look {
  const hats = shuffled(looks.map(look => look.hat), `hat ${id}`)
  const items = shuffled(looks.map(look => look.item), `item ${id}`)
  const free = looks.filter(look => !taken.includes(look)).sort((a, b) => hats.indexOf(a.hat) - hats.indexOf(b.hat) || items.indexOf(a.item) - items.indexOf(b.item))
  const newHat = free.filter(look => !taken.some(other => other.hat === look.hat))
  return newHat.find(look => !taken.some(other => other.item === look.item)) ?? newHat[0] ?? free[0]
}

/**
 * Who wears what. A thread keeps the look it wore, so nobody changes when another one comes or goes;
 * a new one gets its own draw, or the next that nobody wears. Without the memory the draws are the same again.
 */
export function dress(ids: string[], looks: Look[], worn: unknown): Record<string, string> {
  const present = ids.slice(0, looks.length)
  const cast = new Map<string, Look>()
  for (const id of present) {
    const look = looks.find(({ name }) => name === (worn as Record<string, unknown> | null | undefined)?.[id])
    if (look && ![...cast.values()].includes(look)) cast.set(id, look)
  }
  for (const id of present) if (!cast.has(id)) cast.set(id, choose(id, looks, [...cast.values()]))
  return Object.fromEntries([...cast].map(([id, look]) => [id, look.name]).sort())
}

/** Four looks for when nobody works: a new cast every day, not every minute. */
export function castOfTheDay(looks: Look[], now: Date): (Look | undefined)[] {
  const ids = [1, 2, 3, 4].map(desk => `${now.toDateString()} ${desk}`)
  const cast = dress(ids, looks, undefined)
  return ids.map(id => looks.find(look => look.name === cast[id]))
}
