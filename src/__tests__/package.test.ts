import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'

const repoRoot = path.join(__dirname, '..', '..')

describe('package metadata', () => {
  test('exports maps the package.json subpath for tooling', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      exports: Record<string, unknown>
    }
    expect(pkg.exports['./package.json']).toBe('./package.json')
  })

  test('require("claude-hook/package.json") resolves through exports', () => {
    // Node self-references the package by name through its exports map
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ['-e', "console.log(require('claude-hook/package.json').name)"],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    expect(stderr).toBe('')
    expect(status).toBe(0)
    expect(stdout.trim()).toBe('claude-hook')
  })
})
