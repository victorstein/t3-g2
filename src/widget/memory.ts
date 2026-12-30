import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'

const textOf = (path: string | URL) => { try { return readFileSync(path, 'utf8') } catch { return undefined } }

/** What a JSON file holds, or undefined when it is missing or damaged. */
export function recall(path: string | URL): unknown {
  try {
    return JSON.parse(textOf(path) ?? '')
  } catch {
    return undefined
  }
}

/** Renamed into place, so a request at the same moment never reads half a file. The answer matters more: it never throws. */
export function remember(path: string, value: object): void {
  const text = JSON.stringify(value)
  if (textOf(path) === text) return
  const draft = `${path}.${process.pid}`
  try {
    writeFileSync(draft, text, { mode: 0o600 })
    renameSync(draft, path)
  } catch {
    try { rmSync(draft, { force: true }) } catch { /* the folder is gone or read-only */ }
  }
}
