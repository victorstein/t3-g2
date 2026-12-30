#!/usr/bin/env node
// Puts the dashboard widget into dist/. Its address holds the owner's machine name and a secret, so it is
// read from the git-ignored .widget-url.local and never reaches the public package.
import { cpSync, readFileSync, writeFileSync } from 'node:fs'

const url = readFileSync('.widget-url.local', 'utf8').trim()
if (!/^https:\/\/[a-z0-9.-]+\.ts\.net(:\d+)?\/[A-Za-z0-9_-]{32,}$/.test(url)) throw new Error('.widget-url.local must be https://<machine>.<tailnet>.ts.net[:port]/<secret of 32 or more characters>')
cpSync('widget', 'dist/widget', { recursive: true })
const manifest = 'dist/widget/manifest.json'
writeFileSync(manifest, readFileSync(manifest, 'utf8').replaceAll('WIDGET_URL', url))
