import { fitWidth, renderable, SAFETY_PX, textWidth } from '../glasses/font'
import { castOfTheDay, dress, looksIn, type Look, type Pose, type Wardrobe } from './looks'
import { duration, type Agents, type Row } from './status'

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
  untitled: 'Untitled',
  working: (n: number) => `${n} working`,
  needYou: (n: number) => `${n} ${n === 1 ? 'needs' : 'need'} you`,
  hidden: (n: number) => `${n} more not shown`,
  others: (n: number) => (n ? `, +${n} more` : ''),
  waiting: (row: Row, time: string) => [row.kind, { Approval: 'needs approval', Question: 'has a question', 'Your step': 'needs your step', Working: 'working' }[row.state], time].filter(Boolean).join(', '),
  kinds: { personal: 'Personal: ', work: 'Work: ', other: 'Other: ' },
}

/** Without a usable picture the text stands alone. */
function picture(look: Look | undefined, pose: Pose): string {
  const png = look?.pictures[pose]
  return typeof png === 'string' && png.startsWith('iVBORw0KGgo') && png.length <= MAX_PICTURE_CHARS ? png : ''
}

const pictures = (at: (desk: number) => [Look | undefined, Pose]) => ({ desk1: picture(...at(0)), desk2: picture(...at(1)), desk3: picture(...at(2)), desk4: picture(...at(3)) })

const TITLE_CHARS = 200 // two lines hold about 60, and cutting gets slow with thousands
const titleOf = (row: Row) => renderable(row.title).replace(/\s+/g, ' ').trim().slice(0, TITLE_CHARS) || WORDS.untitled

/** Cuts the text, never what is said after it. */
const cut = (text: string, after: string, px: number) => fitWidth(text, px - textWidth(after)) + after

const fits = (line: string, px: number) => textWidth(line) <= px - SAFETY_PX

/** Breaks at a space or after a hyphen, as many names are words joined by hyphens; inside a word only when it fills the line. */
function twoLines(text: string, px: number): string[] {
  if (fits(text, px)) return [text]
  const breaks = [...text.matchAll(/ |(?<=[^\s-]-)(?=[^\s-])/g)].map(match => match.index)
  let end = breaks.findLast(at => at > 0 && fits(text.slice(0, at), px)) ?? 0
  if (!end) for (const char of text) {
    if (!fits(text.slice(0, end + char.length), px)) break
    end += char.length
  }
  return [text.slice(0, end), fitWidth(text.slice(end), px)]
}

/** As many names as fit on a line, and how many do not. */
function named(label: string, rows: Row[], px: number): string {
  const titles = rows.map(row => fitWidth(titleOf(row), px))
  for (let shown = rows.length; shown > 1; shown--) {
    const line = label + titles.slice(0, shown).join(', ') + (rows.length > shown ? `, +${rows.length - shown}` : '')
    if (fits(line, px)) return line
  }
  return cut(label + titles[0], rows.length > 1 ? `, +${rows.length - 1}` : '', px)
}

function whoWorks(busy: Row[]): string {
  const [first, second, third] = (['personal', 'work', 'other'] as const)
    .map(kind => ({ label: WORDS.kinds[kind], rows: busy.filter(row => (row.kind ?? 'other') === kind) }))
    .filter(({ rows }) => rows.length)
  if (!first) return ''
  if (!second) {
    if (first.rows.length === 1) return twoLines(first.label + titleOf(first.rows[0]), HEAD_PX).join('\n')
    const left = first.rows.findIndex((_, i) => i > 0 && !fits(first.label + first.rows.slice(0, i + 1).map(titleOf).join(', '), HEAD_PX))
    if (left > 0) return `${named(first.label, first.rows.slice(0, left), HEAD_PX)}\n${named('', first.rows.slice(left), HEAD_PX)}`
    return named(first.label, first.rows, HEAD_PX)
  }
  const last = third ? `; ${named(third.label, third.rows, HEAD_PX / 2)}` : ''
  return `${named(first.label, first.rows, HEAD_PX)}\n${named(second.label, second.rows, HEAD_PX - textWidth(last))}${last}`
}

/** The raised hand says who waits, so the narrow line under a name keeps to the kind and the time. */
function name(row: Row | undefined, time: string): string {
  if (!row) return ''
  const short = time.replace(' min', 'm').replace(' h', 'h').replace(' days', 'd')
  return [...twoLines(titleOf(row), NAME_PX), row.kind ? `${row.kind} ${short}` : short].join('\n')
}

export function desksView({ asking, busy }: Agents, now: Date, wardrobe: Wardrobe) {
  const rows = [...asking, ...busy]
  const looks = looksIn(wardrobe.art)
  const worn = dress(rows.map(row => row.id), looks, wardrobe.worn)
  if (looks.length) wardrobe.wearing = worn // without the pictures nobody was dressed, and the memory stays as it was
  const asleep = castOfTheDay(looks, now)
  const waited = (row: Row) => now.getTime() - row.since
  const time = (row: Row) => duration(waited(row))
  const nameAt = (desk: number) => name(rows[desk], rows[desk] ? time(rows[desk]) : '')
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
    head: !rows.length ? WORDS.idle : asking[0] ? `${cut(titleOf(asking[0]), WORDS.others(asking.length - 1), HEAD_PX)}\n${WORDS.waiting(asking[0], time(asking[0]))}` : `${WORDS.calm}\n${busyCount}`,
    below: whoWorks(busy),
    top: rows.length ? counts : WORDS.idle,
    name1: nameAt(0), name2: nameAt(1), name3: nameAt(2), name4: nameAt(3),
    more: rows.length > EXPANDED_DESKS ? WORDS.hidden(rows.length - EXPANDED_DESKS) : '',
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
