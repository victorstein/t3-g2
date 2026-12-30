// Answers one widget request and exits. launchd holds the port and starts this per connection, with the
// connection as stdin, stdout and stderr, so nothing here may print: it would reach the phone.
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Net } from '../net'
import { fetchShell, fetchThread } from '../t3/http'
import type { Session } from '../t3/session'
import { answer } from './answer'
import { withQuestions } from './questions'

const T3_ORIGIN = 'http://127.0.0.1:3773'
const EVEN_APP_TIMEOUT_MS = 15_000

process.on('uncaughtException', () => process.exit(1))
setTimeout(() => process.exit(1), EVEN_APP_TIMEOUT_MS).unref()

const file = (name: string) => join(homedir(), '.config/t3-g2-widget', name)
const read = (name: string) => readFileSync(file(name), 'utf8').trim()

/** The owner's own pictures. They lie beside this file and never in the repository, so they can be missing. */
function readArt(): unknown {
  try {
    return JSON.parse(readFileSync(new URL('desks.json', import.meta.url), 'utf8'))
  } catch {
    return undefined
  }
}

async function readThreads() {
  const net = { fetch } as Net
  const session = { origin: T3_ORIGIN, accessToken: read('t3-token') } as Session
  const readMessages = async (threadId: string) => (await fetchThread(net, session, threadId)).projection.messages
  return withQuestions(await fetchShell(net, session), new Date(), readMessages)
}

const server = createServer(async (request, response) => {
  const { status, body } = await answer(
    { method: request.method, url: request.url, version: request.headers['x-evenhub-plugin-version'] },
    read('secret'),
    readThreads,
    undefined,
    readArt(),
  )
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close' })
  response.end(body && JSON.stringify(body), () => {
    if (body) writeFileSync(file('last-fetch'), `${new Date().toISOString()} from ${request.headers['x-forwarded-for']} ${body.version} ${body.counts.split('\n')[0]}\n`)
  })
})

server.emit('connection', new Socket({ fd: 0 }))
