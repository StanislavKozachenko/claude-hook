#!/usr/bin/env node
'use strict'
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

const subcommand = process.argv[2]
const file = process.argv[3]
// Everything after the script path belongs to the script: `claude-hook run hook.ts --strict`
const scriptArgs = process.argv.slice(4)

if (subcommand !== 'run' || !file) {
  process.stderr.write('Usage: claude-hook run <file> [args...]\n')
  process.exit(1)
}

// Claude Code quotes the start of stderr in its hook error notice: say what's wrong in one line
// rather than let node print a module-resolution stack trace
const script = path.resolve(file)
if (!fs.existsSync(script)) {
  process.stderr.write(`claude-hook: hook script not found: ${script}\n`)
  process.exit(1)
}

// `node --import tsx <script>` is what the tsx CLI itself starts: going there directly saves a
// node process on every hook call. Node without module.register() (< 18.19, 20.0-20.5) can't
// load tsx that way and still goes through the CLI
let args
try {
  if (process.versions.bun) {
    // Bun runs TypeScript by itself. It can't always load tsx: before 1.3 never, later not from
    // a path with a space (the preload isn't found, or Bun exits 0 without running the script)
    args = [script, ...scriptArgs]
  } else if (typeof require('module').register === 'function') {
    args = ['--import', pathToFileURL(require.resolve('tsx')).href, script, ...scriptArgs]
  } else {
    // tsx bin entry: "tsx": "dist/cli.mjs"
    args = [path.join(path.dirname(require.resolve('tsx/package.json')), 'dist', 'cli.mjs'), script, ...scriptArgs]
  }
} catch {
  process.stderr.write('tsx is not found. Try reinstalling claude-hook.\n')
  process.exit(1)
}

const result = spawnSync(process.execPath, args, {
  stdio: 'inherit',
  env: process.env,
})

process.exit(result.status ?? 1)
