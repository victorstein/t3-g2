import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { recall, remember } from './memory'

const inFolder = () => { const folder = mkdtempSync(join(tmpdir(), 'looks-')); return { folder, path: join(folder, 'looks.json') } }

describe('the memory of who wears what', () => {
  it('comes back as it was, readable only by its owner, with no draft left', () => {
    const { folder, path } = inFolder()
    remember(path, { a: 'cap+mug' })
    expect(recall(path)).toEqual({ a: 'cap+mug' })
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readdirSync(folder)).toEqual(['looks.json'])
  })
  it('is not written again when nothing changed', () => {
    const { path } = inFolder()
    remember(path, { a: 'cap+mug' })
    const { ino } = statSync(path)
    remember(path, { a: 'cap+mug' })
    expect(statSync(path).ino).toBe(ino)
    remember(path, { a: 'cap+mug', b: 'bow+lamp' })
    expect(statSync(path).ino).not.toBe(ino)
  })
  it('is empty when the file is missing or damaged, and the next save repairs it', () => {
    const { path } = inFolder()
    expect(recall(path)).toBeUndefined()
    for (const damaged of ['', '{"a": "ca', '\0\0']) {
      writeFileSync(path, damaged)
      expect(recall(path)).toBeUndefined()
      remember(path, { a: 'cap+mug' })
      expect(recall(path)).toEqual({ a: 'cap+mug' })
    }
    writeFileSync(path, '['.repeat(200_000) + ']'.repeat(200_000))
    recall(path)
    remember(path, { a: 'cap+mug' })
    expect(readFileSync(path, 'utf8')).toBe('{"a":"cap+mug"}')
  })
  it('does not throw or leave drafts when it cannot be saved', () => {
    const { folder, path } = inFolder()
    mkdirSync(path)
    remember(path, { a: 'cap+mug' })
    expect(readdirSync(folder)).toEqual(['looks.json'])
    remember(join(folder, 'missing', 'looks.json'), { a: 'cap+mug' })
  })
})
