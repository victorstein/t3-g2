// Answers one widget request and exits. launchd holds the port and starts this per connection, with the
// connection as stdin, stdout and stderr, so nothing here may print: it would reach the phone.
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Socket } from 'node:net'
import { answer } from './answer'
import type { Wardrobe } from './looks'
import { file, read, readThreads } from './mac'
import { recall, remember } from './memory'

const EVEN_APP_TIMEOUT_MS = 15_000

process.on('uncaughtException', () => process.exit(1))
setTimeout(() => process.exit(1), EVEN_APP_TIMEOUT_MS).unref()

const server = createServer(async (request, response) => {
  // The owner's own pictures lie beside this file and never in the repository, so they can be missing.
  const wardrobe: Wardrobe = { art: recall(new URL('desks.json', import.meta.url)) }
  const { status, body } = await answer(
    { method: request.method, url: request.url, version: request.headers['x-evenhub-plugin-version'] },
    read('secret'),
    async () => {
      const threads = await readThreads()
      // Only now: T3 can take seconds, and another request may dress somebody meanwhile.
      wardrobe.worn = recall(file('looks.json'))
      return threads
    },
    undefined,
    wardrobe,
  )
  if (wardrobe.wearing) remember(file('looks.json'), wardrobe.wearing)
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close' })
  response.end(body && JSON.stringify(body), () => {
    if (body) writeFileSync(file('last-fetch'), `${new Date().toISOString()} from ${request.headers['x-forwarded-for']} ${body.version} ${body.counts.split('\n')[0]}\n`)
  })
})

server.emit('connection', new Socket({ fd: 0 }))
