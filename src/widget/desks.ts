import { fitWidth, wrapWidth } from '../glasses/font'
import { MARK } from '../glasses/screens'
import { castOfTheDay, dress, looksIn, type Look, type Pose, type Wardrobe } from './looks'
import { duration, type Agents, type Row } from './status'

export const CARD_DESKS = 3
export const EXPANDED_DESKS = 4
export const HEAD_PX = 320
export const NAME_PX = 132
const OUT_OF_PATIENCE_MS = 30 * 60_000
// The Even app drops an answer over 256 KB whole, text included.
const MAX_PICTURE_CHARS = 20_000

/** The phrases of this view, apart from the two problems in answer.ts. Changing them needs a new build on the Mac only. */
const WORDS = {
  idle: 'Nothing running',
  calm: 'Nothing needs you',
  working: (n: number) => `${n} working`,
  needYou: (n: number) => `${n} ${n === 1 ? 'needs' : 'need'} you`,
  hidden: (n: number) => `${n} more not shown`,
  waiting: (row: Row, time: string) => `${{ Approval: 'needs approval', Question: 'has a question', 'Your step': 'needs your step', Working: 'working' }[row.state]}, ${time}`,
}

/** Without a usable picture the text stands alone. */
function picture(look: Look | undefined, pose: Pose): string {
  const png = look?.pictures[pose]
  return typeof png === 'string' && png.startsWith('iVBORw0KGgo') && png.length <= MAX_PICTURE_CHARS ? png : ''
}

const pictures = (at: (desk: number) => [Look | undefined, Pose]) => ({ desk1: picture(...at(0)), desk2: picture(...at(1)), desk3: picture(...at(2)), desk4: picture(...at(3)) })

const TITLE_CHARS = 200 // two lines hold about 30, and wrapping gets slow with thousands

function name(row: Row | undefined, asking: boolean, time: string): string {
  if (!row) return ''
  const lines = wrapWidth(row.title.slice(0, TITLE_CHARS).replace(/\s+/g, ' ').trim(), NAME_PX)
  const title = lines.length > 2 ? [lines[0], fitWidth(lines.slice(1).join(' '), NAME_PX)] : lines
  return [...title, asking ? `${MARK.ask} ${time}` : time].join('\n')
}

export function desksView({ asking, busy }: Agents, now: Date, wardrobe: Wardrobe) {
  const rows = [...asking, ...busy]
  const looks = looksIn(wardrobe.art)
  const worn = dress(rows.map(row => row.id), looks, wardrobe.worn)
  if (looks.length) wardrobe.wearing = worn // without the pictures nobody was dressed, and the memory stays as it was
  const asleep = castOfTheDay(looks, now)
  const waited = (row: Row) => now.getTime() - row.since
  const time = (row: Row) => duration(waited(row))
  const nameAt = (desk: number) => name(rows[desk], desk < asking.length, rows[desk] ? time(rows[desk]) : '')
  const hidden = (desks: number) => (rows.length > desks ? WORDS.hidden(rows.length - desks) : '')
  const busyCount = busy.length ? WORDS.working(busy.length) : ''
  const counts = [asking.length ? WORDS.needYou(asking.length) : WORDS.calm, busyCount].filter(Boolean).join(', ')
  const at = (desk: number): [Look | undefined, Pose] => {
    if (!rows.length) return [asleep[desk], 'sleep']
    if (!rows[desk]) return [looks[0], 'free']
    const look = looks.find(({ name }) => name === worn[rows[desk].id])
    if (desk >= asking.length) return [look, 'work']
    return [look, waited(rows[desk]) >= OUT_OF_PATIENCE_MS ? 'rage' : 'ask']
  }
  return {
    head: !rows.length ? WORDS.idle : asking[0] ? `${fitWidth(asking[0].title, HEAD_PX)}\n${WORDS.waiting(asking[0], time(asking[0]))}` : WORDS.calm,
    below: [asking.length > 1 ? counts : busyCount, hidden(CARD_DESKS)].filter(Boolean).join('\n'),
    top: rows.length ? counts : WORDS.idle,
    name1: nameAt(0), name2: nameAt(1), name3: nameAt(2), name4: nameAt(3),
    more: hidden(EXPANDED_DESKS),
    ...pictures(at),
  }
}

export function desksProblem(problem: string, advice: string, now: Date, wardrobe: Wardrobe) {
  const cast = castOfTheDay(looksIn(wardrobe.art), now)
  return {
    head: problem, below: advice, top: `${problem}. ${advice.replace('\n', ' ')}`,
    name1: '', name2: '', name3: '', name4: '', more: '',
    ...pictures(desk => [cast[desk], 'away']),
  }
}
