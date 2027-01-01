import { clipWidth, fitWidth } from '../glasses/font'
import { MARK } from '../glasses/screens'
import { isSnoozed } from '../t3/pinned'
import { desksProblem, desksView } from './desks'
import type { Wardrobe } from './looks'
import type { ProjectShell, ShellSnapshot, ThreadShell } from '../t3/types'

export const ROWS = 6
export const CARD_TEXT_PX = 320
export const TITLE_PX = 352
export const STATE_PX = 176

interface BackgroundTask {
  taskId: string
  kind: string
  awaited?: boolean
  needsUserAction?: boolean
  needsUserActionAt?: string
}

export interface WidgetThread extends ThreadShell {
  pendingRuntimeRequest: { kind: string; createdAt: string; userOnly?: boolean } | null
  pendingBackgroundTasks?: BackgroundTask[]
  runningSubagentCount?: number
  latestRunStartedAt?: string | null
  latestRunBackgroundWake?: boolean
  latestRunRequestedAt?: string | null
  latestRunCompletedAt?: string | null
  /** 'agent' for a thread that another agent launched. */
  createdBy?: string
  /** Where the person put it in T3's sidebar. */
  group?: { name: string } | null
  /** Only what the person wrote: T3 leaves out agent messages and wakes here. */
  latestUserAuthoredMessageAt?: string | null
  hasActionableProposedPlan?: boolean
  latestUserMessageAt?: string | null
  /** Added by `withQuestions`: when a turn ended with a question that is still open. */
  askedAt?: string
}

export type Kind = 'personal' | 'work'
export interface Row { id: string; title: string; state: 'Approval' | 'Question' | 'Your step' | 'Working'; since: number; kind?: Kind }

/** Who waits for the person and who works, longest first. */
export interface Agents { asking: Row[]; busy: Row[] }

const isSubagent = (t: WidgetThread) => t.lineage.relationshipToParent === 'subagent'

// An unreadable date counts as just now: NaN would leave the whole list unsorted.
const timeOf = (date: string) => Date.parse(date) || Number.MAX_SAFE_INTEGER

/** From the folder of its project and its group. Undefined when neither says it, or they disagree: no label beats a wrong one. */
export function kindOf(t: WidgetThread, projects: ProjectShell[]): Kind | undefined {
  const folders = projects.find(p => p.id === t.projectId)?.workspaceRoot?.split('/') ?? []
  const said = new Set([...folders, t.group?.name ?? ''].map(name => name.toLowerCase()).filter(name => name === 'personal' || name === 'work'))
  return said.size === 1 ? ([...said][0] as Kind) : undefined
}

// The rules below follow T3's own `resolveThreadAwarenessPhaseV2` and `subagentUserWait` (T3 Code beta,
// December 2026). There a run with status `waiting` is still working: it does not wait for the person.
function needsYou(t: WidgetThread): Row | null {
  const request = t.pendingRuntimeRequest
  if (request && request.kind !== 'auth_refresh' && (!isSubagent(t) || subagentAsksThePerson(t))) {
    return { id: t.id, title: t.title, state: request.kind === 'user_input' ? 'Question' : 'Approval', since: timeOf(request.createdAt) }
  }
  const handover = t.pendingBackgroundTasks?.find(task => task.needsUserAction)
  if (handover) return { id: t.id, title: t.title, state: 'Your step', since: timeOf(handover.needsUserActionAt ?? t.updatedAt) }
  return t.askedAt ? { id: t.id, title: t.title, state: 'Question', since: timeOf(t.askedAt) } : null
}

function subagentAsksThePerson(t: WidgetThread): boolean {
  const request = t.pendingRuntimeRequest!
  if (request.userOnly) return true
  return request.kind !== 'user_input' && (t.activityRunStatus != null || (t.runningSubagentCount ?? 0) > 0)
}

const holdsCompletion = (t: WidgetThread) => (t.pendingBackgroundTasks ?? []).some(task =>
  task.awaited || task.kind === 'subagent' || task.kind === 'background_task' ||
  (task.kind === 'monitor' && t.latestRunBackgroundWake && !task.taskId.startsWith('pull-request-watch:')))

function working(t: WidgetThread): Row | null {
  if (isSubagent(t)) return null
  const status = t.activityRunStatus ?? t.status
  const active = ['preparing', 'starting', 'running', 'waiting'].includes(status) || (status === 'completed' && holdsCompletion(t))
  return active ? { id: t.id, title: t.title, state: 'Working', since: timeOf(t.activityRunStartedAt ?? t.latestRunStartedAt ?? t.updatedAt) } : null
}

export function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (!(minutes >= 1)) return '< 1 min'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`
  return `${Math.floor(minutes / 1440)} days`
}

const clock = (now: Date) => now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** The list view, which app version 0.3.0 shows. Remove it once no phone has that version. */
function listView(now: Date, version: string, texts: Partial<Record<'counts' | 'longest' | 'summary' | 'titles' | 'states', string>>) {
  return {
    counts: '', longest: '', summary: '', titles: '', states: '', ...texts,
    readAt: `As of ${clock(now)}`,
    readAtLong: `As of ${clock(now)}, new every minute`,
    version: version && `v${version}`,
  }
}

/** Each app version picks its own fields from one answer: the list for 0.3.0, the desks since 0.4.0. */
export type WidgetView = ReturnType<typeof listView> & ReturnType<typeof desksView>

export function problemView(problem: string, advice: string, now: Date, version = '', wardrobe: Wardrobe = {}): WidgetView {
  return { ...listView(now, version, { counts: problem, longest: advice, summary: problem, titles: advice }), ...desksProblem(problem, advice, now, wardrobe) }
}

export function statusView(snapshot: ShellSnapshot, now: Date, version = '', wardrobe: Wardrobe = {}): WidgetView {
  const agents = agentsIn(snapshot, now)
  return { ...listOf(agents, now, version), ...desksView(agents, now, wardrobe) }
}

export function agentsIn(snapshot: ShellSnapshot, now: Date): Agents {
  const threads = (snapshot.threads as WidgetThread[]).filter(t => !t.archivedAt && !t.deletedAt && !isSnoozed(t, now.getTime()))
  const longestFirst = (a: Row, b: Row) => a.since - b.since
  const rowsOf = (read: (t: WidgetThread) => Row | null) => threads.flatMap(t => {
    const row = read(t)
    return row ? { ...row, kind: kindOf(t, snapshot.projects) } : []
  }).sort(longestFirst)
  const asking = rowsOf(needsYou)
  const busy = rowsOf(t => (needsYou(t) ? null : working(t)))
  return { asking, busy }
}

function listOf({ asking, busy }: Agents, now: Date, version: string) {
  if (!asking.length && !busy.length) {
    return listView(now, version, { counts: 'Nothing running', longest: 'Nothing needs you', summary: 'Nothing running', titles: 'Nothing needs you' })
  }

  const askingCount = asking.length ? `${MARK.ask} ${asking.length} ${asking.length === 1 ? 'needs' : 'need'} you` : 'Nothing needs you'
  const busyCount = `${MARK.run} ${busy.length} working`
  const howLong = (row: Row) => `${row.state} ${duration(now.getTime() - row.since)}`
  const rows = [...asking, ...busy]
  const shown = rows.length > ROWS ? rows.slice(0, ROWS - 1) : rows
  const hidden = rows.length - shown.length
  const mark = (row: Row) => (asking.includes(row) ? MARK.ask : MARK.run)

  return listView(now, version, {
    counts: `${askingCount}\n${busyCount}`,
    longest: asking[0] ? `Waiting longest\n${fitWidth(asking[0].title, CARD_TEXT_PX)}\n${howLong(asking[0])}` : '',
    summary: `${askingCount}    ${busyCount}`,
    titles: [...shown.map(row => fitWidth(`${mark(row)} ${row.title}`, TITLE_PX)), ...(hidden ? [`${hidden} more`] : [])].join('\n'),
    states: shown.map(row => clipWidth(howLong(row), STATE_PX)).join('\n'),
  })
}
