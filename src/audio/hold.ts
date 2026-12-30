export const SEND_DELAYS = [0, 1, 3, 5, 10] as const
export const DEFAULT_SEND_DELAY = 3
/** How long a stopped countdown waits for a swipe or a hold before the recording is thrown away. */
export const WAIT_LIMIT_SECONDS = 60

/** 'expired': the countdown was stopped and nothing followed within the wait limit, so nothing is sent. */
export type HoldResult = 'sent' | 'cancelled' | 'expired'

export interface SendHold {
  /** 'sent' when the countdown ends or the user skips it, 'cancelled' if cancelled first, 'expired' if a wait ran out. */
  done: Promise<HoldResult>
  cancel(): void
  /** Skip the rest of the countdown and send now. */
  sendNow(): void
  /** Stop the clock (a notification or the Even menu is up); `resume()` carries on from the same second. */
  pause(): void
  resume(): void
  /**
   * Stop the clock for good: the message now waits for `sendNow()` or `cancel()`; `resume()` does not restart
   * it. The wait is bounded: after `waitLimit` seconds it ends as 'expired' (discard, never send).
   */
  wait(): void
  /** True once `wait()` has stopped the countdown. */
  readonly waiting: boolean
  /** True until `ready` settles: the countdown has not started. */
  readonly preparing: boolean
  readonly left: number
}

/**
 * A grace period before a voice message goes out. `onTick` fires with the seconds left so the display
 * can show the countdown. It can be cancelled, skipped, or paused while the user is busy elsewhere.
 * With `ready` (which must not reject), the countdown starts, and anything is sent, only after it settles.
 */
export function startSendHold(onTick: (left: number) => void, seconds: number, waitLimit = WAIT_LIMIT_SECONDS, ready?: Promise<unknown>): SendHold {
  let left = seconds
  let preparing = ready !== undefined
  let paused = false
  let skip = seconds <= 0
  let settled = false
  let timer: ReturnType<typeof setInterval> | undefined
  let waitTimer: ReturnType<typeof setTimeout> | undefined
  let waiting = false
  let finish: (result: HoldResult) => void = () => {}
  const done = new Promise<HoldResult>(resolve => { finish = resolve })

  const end = (result: HoldResult) => {
    if (settled) return
    settled = true
    clearInterval(timer)
    clearTimeout(waitTimer)
    finish(result)
  }
  const run = () => {
    clearInterval(timer)
    if (settled || preparing || paused || waiting) return
    timer = setInterval(() => {
      left -= 1
      if (left <= 0) return end('sent')
      onTick(left)
    }, 1000)
  }
  run()
  onTick(left)
  void ready?.then(() => {
    preparing = false
    if (settled) return
    if (skip && !waiting) return end('sent')
    run()
    onTick(left)
  })

  return {
    done,
    cancel: () => end('cancelled'),
    sendNow: () => {
      if (!preparing) return end('sent')
      skip = true
      waiting = false
      clearTimeout(waitTimer)
    },
    pause: () => { paused = true; clearInterval(timer) },
    resume: () => { paused = false; run() },
    wait: () => {
      if (settled || waiting) return // a second tap does not extend the wait
      waiting = true
      clearInterval(timer)
      waitTimer = setTimeout(() => end('expired'), waitLimit * 1000)
      onTick(left)
    },
    get waiting() { return waiting },
    get preparing() { return preparing },
    get left() { return left },
  }
}

/** What the touchpad (or the system) did while a send is counting down. */
export type HoldInput = 'tap' | 'longPress' | 'swipe' | 'foregroundExit' | 'foregroundEnter'

/**
 * Touchpad input during the grace period. The glasses' cancel gesture is tap, then hold: the tap arrives
 * first, and by the time the hold (and then the menu) lands a short countdown has often run out. So:
 * - tap: stop the countdown; the message waits for a swipe (send) or a hold / the menu (cancel), and is
 *   discarded if neither comes within the wait limit
 * - hold (long press): cancel
 * - swipe: send now
 * - something covering the screen pauses the clock; it resumes after, unless a tap already stopped it.
 */
export function holdInput(hold: SendHold, input: HoldInput): void {
  switch (input) {
    case 'tap': return hold.wait()
    case 'longPress': return hold.cancel()
    case 'swipe': return hold.sendNow()
    case 'foregroundExit': return hold.pause()
    case 'foregroundEnter': return hold.resume()
  }
}

export const normalizeSendDelay = (value: unknown): number =>
  typeof value === 'number' && (SEND_DELAYS as readonly number[]).includes(value) ? value : DEFAULT_SEND_DELAY
