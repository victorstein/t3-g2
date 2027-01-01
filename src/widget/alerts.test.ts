import { describe, expect, it } from 'vitest'
import type { ShellSnapshot } from '../t3/types'
import { alertsDue, type Moment, type Told } from './alerts'

const start = Date.parse('2027-01-01T10:00:00Z')
const at = (seconds: number) => new Date(start + seconds * 1000)
const iso = (seconds: number) => at(seconds).toISOString()
const thread = (over: object = {}) => ({
  id: 'a', projectId: 'p', title: 'secret-plan', createdBy: 'user', status: 'completed', lineage: { relationshipToParent: null }, archivedAt: null, deletedAt: null,
  snoozedUntil: null, pendingRuntimeRequest: null, latestRunStartedAt: iso(-60), latestRunCompletedAt: iso(0), updatedAt: iso(0), ...over,
})
const due = (threads: object[], told: Told, seconds: number, held?: Moment[]) =>
  alertsDue({ threads, projects: [{ id: 'p', workspaceRoot: '/x/personal/y' }] } as unknown as ShellSnapshot, told, at(seconds), held)

describe('alerts', () => {
  const asks = thread({ askedAt: iso(0) })
  it('tells once about a question, after it settled, and takes it away when answered', () => {
    expect(due([asks], {}, 5).alerts).toEqual([])
    const first = due([asks], {}, 20)
    expect(first.alerts).toEqual([{ tag: 'a', title: 'A Claude has a question', message: 'Personal, just now' }])
    expect(due([asks], first.told, 25).alerts).toEqual([])
    expect(due([thread({ status: 'running', latestRunStartedAt: iso(30), latestUserAuthoredMessageAt: iso(29) })], first.told, 35)).toMatchObject({ alerts: [{ tag: 'a' }], told: {} })
  })
  it('takes everything away when switched off, which hides all threads', () => {
    const { told, waiting } = due([asks, { ...asks, id: 'b' }], {}, 20)
    expect(due([], told, 25, waiting)).toEqual({ alerts: [{ tag: 'a' }, { tag: 'b' }], told: {}, waiting: [] })
  })
  it('does not repeat a question because another agent woke the thread', () => {
    const { told } = due([asks], {}, 20)
    const woken = due([thread({ status: 'running', latestRunStartedAt: iso(30) })], told, 35)
    expect(woken).toMatchObject({ alerts: [], told })
    expect(due([{ ...asks, latestRunCompletedAt: iso(60) }], woken.told, 80).alerts).toEqual([])
  })
  it('tells again about a second question', () => {
    const { told } = due([asks], {}, 20)
    expect(due([thread({ askedAt: iso(100) })], told, 105).alerts).toEqual([])
    expect(due([thread({ askedAt: iso(100) })], told, 120).alerts).toHaveLength(1)
  })
  it('says how long it waits and what else goes on', () => {
    const other = (id: string, over: object) => ({ ...thread({ createdBy: 'agent', ...over }), id })
    const approval = { status: 'waiting', pendingRuntimeRequest: { kind: 'command', createdAt: iso(0) } }
    const busy = { status: 'running', latestRunStartedAt: iso(-5) }
    const say = (threads: object[], seconds: number) => due(threads, {}, seconds).alerts.find(alert => alert.tag === 'a')?.message
    expect(say([asks, other('b', approval), other('c', approval), other('d', busy), other('e', busy), other('f', busy)], 65)).toBe('Personal, waiting 1 min. 2 more need you, 3 working')
    expect(say([asks, other('b', approval)], 20)).toBe('Personal, just now. 1 more needs you')
    expect(say([thread({ status: 'failed' }), other('b', approval), other('d', busy)], 130)).toBe('Personal, 2 min ago. 1 needs you, 1 working')
    expect(say([{ ...asks, projectId: 'unknown' }], 20)).toBe('Just now')
  })
  it('takes an approval away as soon as it is given', () => {
    const waits = thread({ status: 'waiting', pendingRuntimeRequest: { kind: 'command', createdAt: iso(0) } })
    const { told } = due([waits], {}, 20)
    expect(due([{ ...waits, status: 'running', pendingRuntimeRequest: null }], told, 30)).toMatchObject({ alerts: [{ tag: 'a' }], told: {} })
  })
  it('never says a thread name', () => {
    expect(JSON.stringify(due([asks], {}, 20))).not.toContain('secret-plan')
  })
  it('keeps quiet about old endings, never about an open question', () => {
    expect(due([thread({ latestRunStartedAt: iso(-600) })], {}, 3600).alerts).toEqual([])
    expect(due([asks], {}, 3600).alerts).toHaveLength(1)
  })
  it('does not take the visit T3 writes at the end of a turn for a real one', () => {
    expect(due([{ ...asks, lastVisitedAt: iso(0) }], {}, 20).alerts).toHaveLength(1)
  })
  describe('while the person is chatting', () => {
    const chat = { ...asks, latestUserAuthoredMessageAt: iso(-60) }
    it('waits one minute', () => {
      expect(due([chat], {}, 55).alerts).toEqual([])
      expect(due([chat], {}, 65).alerts).toHaveLength(1)
    })
    it('is cancelled by their answer', () => {
      const { waiting } = due([chat], {}, 30)
      const answered = thread({ status: 'running', latestRunStartedAt: iso(41), latestUserAuthoredMessageAt: iso(40) })
      expect(due([answered], {}, 65, waiting)).toMatchObject({ alerts: [], waiting: [] })
    })
    it('is not lost when another agent wakes the thread', () => {
      for (const start of [chat, thread({ status: 'failed', latestUserAuthoredMessageAt: iso(-60) })]) {
        const { waiting } = due([start], {}, 30)
        const woken = { ...start, askedAt: undefined, status: 'running', latestRunStartedAt: iso(40) }
        const later = due([woken], {}, 50, waiting)
        expect(later.alerts).toEqual([])
        const told = due([woken], {}, 65, later.waiting)
        expect(told.alerts).toHaveLength(1)
        expect(due([woken], told.told, 70, told.waiting).alerts).toEqual([])
      }
    })
    it('does not hold back an approval, nor keep one that was given', () => {
      const waits = { ...chat, askedAt: undefined, status: 'waiting', pendingRuntimeRequest: { kind: 'command', createdAt: iso(0) } }
      const { waiting } = due([waits], {}, 5)
      expect(waiting).toEqual([])
      expect(due([waits], {}, 20).alerts).toHaveLength(1)
    })
  })
  it('tells about failures of threads that agents launched, not about their plans, ends or subagents', () => {
    const agents = (over: object) => due([thread({ createdBy: 'agent', ...over })], {}, 20).alerts.map(alert => alert.title)
    expect(agents({ status: 'failed' })).toEqual(['A Claude failed'])
    expect(agents({ hasActionableProposedPlan: true })).toEqual([])
    expect(agents({ latestRunStartedAt: iso(-600) })).toEqual([])
    expect(agents({ status: 'failed', lineage: { relationshipToParent: 'subagent' } })).toEqual([])
    expect(due([thread({ hasActionableProposedPlan: true })], {}, 20).alerts[0].title).toBe('A Claude has a plan to approve')
  })
  it('tells about approvals', () => {
    const waits = thread({ status: 'waiting', pendingRuntimeRequest: { kind: 'command', createdAt: iso(0) } })
    expect(due([waits], {}, 20).alerts[0].title).toBe('A Claude needs approval')
  })
  it('tells about the end of long work only', () => {
    expect(due([thread()], {}, 20).alerts).toEqual([])
    expect(due([thread({ latestRunStartedAt: iso(-600) })], {}, 20).alerts).toEqual([{ tag: 'a', title: 'A Claude finished', message: 'Personal, just now' }])
    expect(due([thread({ latestRunStartedAt: iso(-600), createdBy: 'agent' })], {}, 20).alerts).toEqual([])
  })
})
