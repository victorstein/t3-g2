// Runs all the time under launchd and tells Home Assistant when a Claude needs the person, failed or finished long work.
// Home Assistant notifies the phone, and the Even app shows that on the glasses. It also hears a sign of life every
// two minutes, sent only when T3 answered: without one for ten minutes it says so itself, or silence would look like "all fine".
// While the file `alerts-off` exists it tells nothing and takes away what it told before. Only the sign of life goes on.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ShellSnapshot } from '../t3/types'
import { alertsDue, type Moment, type Told } from './alerts'
import { addQuestions, file, read, readMessages, readShell } from './mac'
import { recall, remember } from './memory'
import { asOwn, lastSpoken, ownThreads } from './own'
import type { WidgetThread } from './status'

const LOOK_EVERY_MS = 5_000
const SEND_TIMEOUT_MS = 5_000
const SIGN_OF_LIFE_MS = 120_000
const SILENT_TOO_LONG_MS = 10 * 60_000
// A new message restarts the automation, so the one before needs time to leave.
const BETWEEN_MS = 3_000

const fingerprint = (shell: ShellSnapshot) => JSON.stringify((shell.threads as WidgetThread[]).map(t => [t.id, t.status, t.latestRunCompletedAt, t.latestUserAuthoredMessageAt, t.latestUserMessageAt]))

let known = ''
let questions = new Map<string, string | undefined>()
const spoken = new Map<string, string>()
let lastSign = (recall(file('alert-sign.json')) as { at?: number } | undefined)?.at ?? 0
let lastWarning = 0
let held: Moment[] = []

const isOff = () => existsSync(file('alerts-off'))

async function send(body: object) {
  const answer = await fetch(read('alert-webhook'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(SEND_TIMEOUT_MS) })
  if (!answer.ok) throw new Error('refused')
  if (lastSign && Date.now() - lastSign > SILENT_TOO_LONG_MS) {
    signed()
    await sleep(BETWEEN_MS)
    if (!isOff()) await send({ tag: 'watch', title: 'Claude alerts work again', message: 'You may have missed some while they were off.' })
  }
  signed()
  await sleep(BETWEEN_MS)
}

function signed() {
  lastSign = Date.now()
  remember(file('alert-sign.json'), { at: lastSign })
}

async function look() {
  const seen = await readShell()
  if (isOff()) return tell({ ...seen, threads: [] })
  const own = existsSync(file('own-threads')) ? ownThreads(read('own-threads')) : []
  const state = fingerprint(seen)
  // Reading messages is the slow part, and only a message or the end of a turn changes what it finds.
  if (state !== known) {
    for (const id of own.filter(id => seen.threads.some(t => t.id === id))) {
      const last = lastSpoken(await readMessages(id))
      if (last > (spoken.get(id) ?? '')) spoken.set(id, last)
    }
    questions = new Map(((await addQuestions(asOwn(seen, own, spoken))).threads as WidgetThread[]).map(t => [t.id, t.askedAt]))
    known = state
  }
  const shell = asOwn(seen, own, spoken)
  await tell({ ...shell, threads: shell.threads.map(t => ({ ...t, askedAt: questions.get(t.id) })) })
}

async function tell(shell: ShellSnapshot) {
  const { alerts, told, waiting } = alertsDue(shell, (recall(file('told.json')) ?? {}) as Told, new Date(), held)
  for (const { tag, title = '', message = 'clear_notification' } of alerts) {
    await send({ tag: createHash('sha256').update(tag).digest('hex').slice(0, 12), title, message })
    // To judge a day: how many came, and how long after the moment itself.
    appendFileSync(file('alerts.log'), `${new Date().toISOString()} ${tag} ${title ? `${title} | ${message} | since ${new Date(told[tag].since).toISOString()}` : 'taken away'}\n`, { mode: 0o600 })
  }
  remember(file('told.json'), told)
  held = waiting
  if (Date.now() - lastSign > SIGN_OF_LIFE_MS) await send({})
}

for (;;) {
  try {
    await look()
  } catch (error) {
    // Only the kind of error: its text could hold an address. What was not sent is still due next time.
    if (Date.now() - lastWarning > SILENT_TOO_LONG_MS) {
      console.error(new Date().toISOString(), error instanceof Error ? error.name : 'error')
      lastWarning = Date.now()
      if (Date.now() - lastSign > SILENT_TOO_LONG_MS) execFile('/usr/bin/osascript', ['-e', 'display notification "No alerts reach the phone or the glasses." with title "Claude alerts are down"'], () => {})
    }
  }
  await sleep(LOOK_EVERY_MS)
}
