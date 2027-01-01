import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Net } from '../net'
import { fetchShell, fetchThread } from '../t3/http'
import type { Session } from '../t3/session'
import type { ShellSnapshot } from '../t3/types'
import { withQuestions } from './questions'

const T3_ORIGIN = 'http://127.0.0.1:3773'
const net = { fetch } as Net

export const file = (name: string) => join(homedir(), '.config/t3-g2-widget', name)
export const read = (name: string) => readFileSync(file(name), 'utf8').trim()

const session = () => ({ origin: T3_ORIGIN, accessToken: read('t3-token') }) as Session

export const readShell = () => fetchShell(net, session())

export const readMessages = async (threadId: string) => (await fetchThread(net, session(), threadId)).projection.messages

export const addQuestions = (shell: ShellSnapshot) => withQuestions(shell, new Date(), readMessages)

export const readThreads = async () => addQuestions(await readShell())
