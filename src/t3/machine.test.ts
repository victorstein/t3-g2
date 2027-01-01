import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Net } from '../net'
import { Machine } from './machine'
import type { PinnedThread } from './types'

const DOWNLOAD_MS = 6_000

/** A link where a thread takes a while to arrive and no socket ever opens. */
function slowMachine(downloadMs = DOWNLOAD_MS) {
  const downloads = { started: 0, active: 0, peak: 0 }
  const net = {
    inEven: false,
    WebSocket: class { send() {} close() {} },
    fetch: (url: string, init?: RequestInit) => {
      if (!url.includes('/threads/')) return Promise.reject(new Error('offline'))
      downloads.started++
      downloads.peak = Math.max(downloads.peak, ++downloads.active)
      return new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => {
          downloads.active--
          resolve(new Response(JSON.stringify({ snapshotSequence: 1, projection: { messages: [], visibleTurnItems: [] } })))
        }, downloadMs)
        init?.signal?.addEventListener('abort', () => { clearTimeout(timer); downloads.active--; reject(init.signal!.reason) }, { once: true })
      })
    },
  } as unknown as Net
  const onChange = vi.fn()
  const session = { origin: 'https://box.example', accessToken: 'tok', expiresAt: Number.MAX_SAFE_INTEGER, scope: '' }
  return { downloads, onChange, machine: new Machine(net, { id: 'm1', label: 'Box', session }, onChange, () => {}) }
}

const thread = (status: PinnedThread['status']): PinnedThread => ({
  machineId: 'm1', machineLabel: 'Box', id: 't1', title: 'T', project: '', status, needsInput: false,
  updatedAt: '2026-12-05T10:00:00.000Z', runStartedAt: null,
})

describe('following threads on a slow link', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it.each(['running', 'idle'] as const)('cancels the download of a %s thread that left the list', async status => {
    const { machine, downloads, onChange } = slowMachine()
    machine.watch([thread(status)], { activity: true, reply: true })
    expect(downloads.active).toBe(1)
    machine.watch([], { activity: true, reply: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(downloads.active).toBe(0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(downloads.started).toBe(1)
    expect(machine.error).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('does not start a second download of a thread while the first is still coming', async () => {
    const { machine, downloads } = slowMachine()
    const open = machine.openThread('t1', () => {})
    await vi.advanceTimersByTimeAsync(40_000)
    expect(downloads.started).toBeGreaterThan(2)
    expect(downloads.peak).toBe(1)
    open.close()
  })

  it('lets a big thread take 25 seconds to arrive', async () => {
    const { machine, downloads } = slowMachine(25_000)
    const onLive = vi.fn()
    const open = machine.openThread('t1', onLive)
    await vi.advanceTimersByTimeAsync(25_000)
    expect(onLive).toHaveBeenCalledOnce()
    expect(downloads.started).toBe(1)
    open.close()
  })

  it('hands out what the list already has of a thread, and nothing once it left the list', async () => {
    const { machine } = slowMachine()
    machine.watch([thread('running')], { activity: true, reply: false })
    expect(machine.loaded('t1')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(DOWNLOAD_MS)
    expect(machine.loaded('t1')?.sequence).toBe(1)
    machine.watch([], { activity: false, reply: false })
    expect(machine.loaded('t1')).toBeUndefined()
  })
})
