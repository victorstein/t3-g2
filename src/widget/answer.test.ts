import { describe, expect, it, vi } from 'vitest'
import { AuthError } from '../t3/http'
import { answer } from './answer'

const secret = 's'.repeat(43)
const empty = async () => ({ threads: [], projects: [] })

describe('the widget address', () => {
  it('answers only a GET of the exact secret path, and asks T3 nothing otherwise', async () => {
    const read = vi.fn(empty)
    for (const request of [
      { method: 'GET', url: '/' }, { method: 'GET', url: `/${secret}x` }, { method: 'GET', url: `/${secret}/threads` },
      { method: 'GET', url: `/${secret}?a=1` }, { method: 'POST', url: `/${secret}` }, { method: 'GET' }, {},
    ]) expect(await answer(request, secret, read)).toEqual({ status: 404 })
    expect(read).not.toHaveBeenCalled()
    expect((await answer({ method: 'GET', url: `/${secret}` }, secret, read)).body?.counts).toBe('Nothing running')
  })
  it('refuses to run with an empty or short secret', async () => {
    await expect(answer({ method: 'GET', url: '/' }, '', empty)).rejects.toThrow()
  })
  it('tells apart T3 being away and its login having expired, without the details', async () => {
    const ask = (error: Error) => answer({ method: 'GET', url: `/${secret}` }, secret, () => Promise.reject(error))
    expect((await ask(new TypeError('fetch failed 127.0.0.1 TOKEN'))).body?.counts).toBe('T3 not reachable')
    expect((await ask(new AuthError())).body?.counts).toBe('T3 login expired')
    expect(JSON.stringify(await ask(new Error('TOKEN')))).not.toContain('TOKEN')
  })
  it('shows the app version only when it looks like one', async () => {
    const version = async (value: string) => (await answer({ method: 'GET', url: `/${secret}`, version: value }, secret, empty)).body?.version
    expect(await version('0.3.0')).toBe('v0.3.0')
    expect(await version('<script>')).toBe('')
  })
})
