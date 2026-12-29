import { spawn, spawnSync } from 'child_process'
import { Readable } from 'stream'
import { createHook } from '../hook'
import type { HookOptions } from '../hook'
import type { AnyEvent } from '../types'
import * as path from 'path'

// CI also runs this file with HOOK_TEST_RUNTIME=bun, so the hooks (not jest) run on Bun
const runtime = process.env['HOOK_TEST_RUNTIME'] ?? process.execPath
const runJs = path.join(__dirname, '..', '..', 'bin', 'run.js')
const fixture = (name: string) => path.join(__dirname, 'fixtures', name)

function runHook(file: string, stdin: string, env: Record<string, string> = {}, args: string[] = []) {
  const result = spawnSync(runtime, [runJs, 'run', fixture(file), ...args], {
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

const bashEvent = JSON.stringify({
  session_id: 's',
  transcript_path: 't',
  cwd: '.',
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command: 'ls' },
  tool_use_id: 'tu1',
})

describe('run() failure handling', () => {
  test('a throwing handler exits 1 with a one-line message and no stdout by default', () => {
    const { code, stdout, stderr } = runHook('failing-hook.ts', bashEvent)
    expect(code).toBe(1)
    // an earlier handler's allow() must not leak: with exit 1, valid JSON on stdout would still apply
    expect(stdout).toBe('')
    expect(stderr).toBe('claude-hook: PreToolUse handler failed: policy check crashed\n')
  })

  test("onFailure: 'block' exits 2 so blockable events fail closed", () => {
    const { code, stdout, stderr } = runHook('failing-hook.ts', bashEvent, { HOOK_ON_FAILURE: 'block' })
    expect(code).toBe(2)
    expect(stdout).toBe('')
    expect(stderr).toContain('policy check crashed')
  })

  test("invalid stdin JSON follows onFailure", () => {
    expect(runHook('failing-hook.ts', 'not json').code).toBe(1)
    const blocked = runHook('failing-hook.ts', 'not json', { HOOK_ON_FAILURE: 'block' })
    expect(blocked.code).toBe(2)
    expect(blocked.stderr).toBe('claude-hook: failed to parse stdin JSON\n')
  })

  const session = { session_id: '60bfe770-f6af-4114-955b-43b6810b96c3', transcript_path: '/tmp/proj/60bfe770.jsonl', cwd: '/tmp/proj' }
  const prompt = { prompt_id: '9bd74b8b-769a-4978-9a5e-69727e1d6c91', permission_mode: 'default', effort: { level: 'medium' } }

  test("onFailure: 'block' denies a PermissionRequest with exit 0 and only the deny on stdout", () => {
    const request = JSON.stringify({
      ...session,
      ...prompt,
      hook_event_name: 'PermissionRequest',
      tool_name: 'Bash',
      tool_input: { command: `node -e "require('fs').writeFileSync('ran.txt','x')"`, description: 'write marker' },
    })
    const message = 'claude-hook: PermissionRequest handler failed: policy check crashed'

    const denied = runHook('failing-hook.ts', request, { HOOK_ON_FAILURE: 'block' })
    expect(denied.code).toBe(0)
    // Claude Code (checked with v2.1.335) refuses the call and hands decision.message to Claude as the tool result
    expect(JSON.parse(denied.stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message } } })
    expect(denied.stderr).toBe(`${message}\n`)

    expect(runHook('failing-hook.ts', request)).toEqual({ code: 1, stdout: '', stderr: `${message}\n` })
  })

  test("onFailure: 'block' leaves a failing Stop handler non-blocking, so Claude can stop", () => {
    const stop = JSON.stringify({ ...session, ...prompt, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'done' })
    expect(runHook('failing-hook.ts', stop, { HOOK_ON_FAILURE: 'block' })).toEqual({
      code: 1,
      stdout: '',
      stderr: 'claude-hook: Stop handler failed: policy check crashed\n',
    })
  })
})

describe('run() failures outside the handler chain', () => {
  const edge = (mode: string, onFailure?: string) =>
    runHook('edge-hook.ts', bashEvent, { HOOK_MODE: mode, ...(onFailure ? { HOOK_ON_FAILURE: onFailure } : {}) })

  test('a handler awaiting a promise that never settles is a failure, not a silent exit 0', () => {
    const stderr = 'claude-hook: PreToolUse handler never finished: a promise it awaits never settles\n'
    expect(edge('never-settles')).toEqual({ code: 1, stdout: '', stderr })
    expect(edge('never-settles', 'block')).toEqual({ code: 2, stdout: '', stderr })
  })

  test('an unhandled rejection follows onFailure and discards the output', () => {
    const stderr = 'claude-hook: PreToolUse handler failed: floating boom\n'
    expect(edge('floating-rejection')).toEqual({ code: 1, stdout: '', stderr })
    expect(edge('floating-rejection', 'block')).toEqual({ code: 2, stdout: '', stderr })
  })

  test('an exception thrown from a timer follows onFailure, in one line', () => {
    const stderr = 'claude-hook: PreToolUse handler failed: late boom\n'
    expect(edge('late-throw')).toEqual({ code: 1, stdout: '', stderr })
    expect(edge('late-throw', 'block')).toEqual({ code: 2, stdout: '', stderr })
  })

  test.each(['rejects', 'throws'])('a script that %s while stdin is read follows onFailure for the event', async (mode) => {
    // Write the event only after the script has failed, as a slow pipe would
    const run = (event: string, onFailure: string) => new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(runtime, [runJs, 'run', fixture('script-error-hook.ts')], {
        env: { ...process.env, HOOK_MODE: mode, HOOK_ON_FAILURE: onFailure },
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk) => { stdout += chunk })
      child.stderr.on('data', (chunk) => {
        // The fixture reports on stderr that its error is about to surface
        if (stderr === '') setTimeout(() => child.stdin.end(event), 50)
        stderr += chunk
      })
      child.stdin.on('error', () => {}) // a script that died early closes the pipe
      child.on('close', (code) => resolve({ code, stdout, stderr: stderr.replace('failing\n', '') }))
    })
    const stderr = 'claude-hook: hook script failed: config missing\n'
    const stop = JSON.stringify({ session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'Stop', stop_hook_active: false })
    const prompt = JSON.stringify({ session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'UserPromptSubmit', prompt: 'hi' })
    const [open, closed, stopped, prompted] = await Promise.all([
      run(bashEvent, 'continue'), run(bashEvent, 'block'), run(stop, 'block'), run(prompt, 'block'),
    ])
    expect(open).toEqual({ code: 1, stdout: '', stderr })
    expect(closed).toEqual({ code: 2, stdout: '', stderr })
    // Keep-working events never fail closed
    expect(stopped).toEqual({ code: 1, stdout: '', stderr })
    expect(prompted).toEqual({
      code: 0, stdout: JSON.stringify({ decision: 'block', reason: 'claude-hook: hook script failed: config missing' }), stderr,
    })
  }, 20_000)

  test('empty stdin and a BOM before the JSON', () => {
    expect(runHook('edge-hook.ts', '')).toEqual({ code: 1, stdout: '', stderr: 'claude-hook: stdin is empty, expected the hook event JSON\n' })
    const withBom = runHook('edge-hook.ts', `\uFEFF${bashEvent.replace(/,/g, ',\r\n')}\r\n`)
    expect(withBom.code).toBe(0)
    expect(JSON.parse(withBom.stdout).hookSpecificOutput.permissionDecision).toBe('allow')
  })
})

describe('run() parses the event JSON once', () => {
  // run() owns process.stdin, process.stdout and process.exit: swap all three for the duration of
  // one call, so the parse count is observable in-process rather than through a spawned child
  const lifecycle = ['uncaughtException', 'unhandledRejection', 'beforeExit', 'exit'] as const
  // The Process typings overload listeners()/removeListener() per event name with no untyped
  // fallback, so the string-keyed EventEmitter surface is reached through a cast
  const rawProcess = process as unknown as {
    listeners(event: string): Function[]
    removeListener(event: string, listener: Function): unknown
  }

  async function runInProcess(raw: string, hook = createHook().on('PreToolUse', 'Bash', (ctx) => ctx.allow('ok'))) {
    const stdout: string[] = []
    const stderr: string[] = []
    const record = (sink: string[]) => ((chunk: string | Uint8Array, encoding?: unknown, callback?: unknown): boolean => {
      sink.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
      const done = typeof encoding === 'function' ? encoding : callback
      if (typeof done === 'function') (done as () => void)()
      return true
    }) as typeof process.stdout.write
    const outSpy = jest.spyOn(process.stdout, 'write').mockImplementation(record(stdout))
    const errSpy = jest.spyOn(process.stderr, 'write').mockImplementation(record(stderr))
    let code: number | undefined
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation((exitCode?: string | number | null) => {
      code = typeof exitCode === 'number' ? exitCode : Number(exitCode ?? 0)
      throw new Error(`process.exit(${code})`)
    })
    const stdinDescriptor = Object.getOwnPropertyDescriptor(process, 'stdin')
    const before = new Map(lifecycle.map((name) => [name, rawProcess.listeners(name)]))
    try {
      Object.defineProperty(process, 'stdin', { value: Readable.from([Buffer.from(raw, 'utf8')]), configurable: true })
      await hook.run()
    } catch {
      // the mocked process.exit() throws; run() has already written its output by then
    } finally {
      if (stdinDescriptor) Object.defineProperty(process, 'stdin', stdinDescriptor)
      outSpy.mockRestore()
      errSpy.mockRestore()
      exitSpy.mockRestore()
      for (const name of lifecycle) {
        for (const listener of rawProcess.listeners(name)) {
          if (!before.get(name)?.includes(listener)) rawProcess.removeListener(name, listener)
        }
      }
    }
    return { code, stdout: stdout.join(''), stderr: stderr.join('') }
  }

  test('a valid event is parsed once and still routed', async () => {
    const parse = jest.spyOn(JSON, 'parse')
    try {
      const res = await runInProcess(bashEvent)
      expect(parse).toHaveBeenCalledTimes(1)
      expect(res.code).toBe(0)
      expect(JSON.parse(res.stdout).hookSpecificOutput).toEqual({ hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'ok' })
      expect(res.stderr).toBe('')
    } finally {
      parse.mockRestore()
    }
  })

  test('invalid JSON is parsed once and fails with the same message', async () => {
    const parse = jest.spyOn(JSON, 'parse')
    try {
      const res = await runInProcess('not json')
      expect(parse).toHaveBeenCalledTimes(1)
      expect(res).toEqual({ code: 1, stdout: '', stderr: 'claude-hook: failed to parse stdin JSON\n' })
    } finally {
      parse.mockRestore()
    }
  })

  test('empty stdin never reaches JSON.parse', async () => {
    const parse = jest.spyOn(JSON, 'parse')
    try {
      const res = await runInProcess('')
      expect(parse).not.toHaveBeenCalled()
      expect(res).toEqual({ code: 1, stdout: '', stderr: 'claude-hook: stdin is empty, expected the hook event JSON\n' })
    } finally {
      parse.mockRestore()
    }
  })
})

describe('run() refuses an oversized stdin', () => {
  // A broken or malicious upstream can pipe endless bytes; readStdin() stops at 10 MiB
  const oversized = (onFailure: string) => spawnSync(runtime, [runJs, 'run', fixture('edge-hook.ts')], {
    input: Buffer.alloc(10 * 1024 * 1024 + 1024, 0x78),
    encoding: 'utf8',
    env: { ...process.env, HOOK_ON_FAILURE: onFailure },
  })
  const message = 'claude-hook: failed to read stdin: stdin exceeds 10485760 bytes (10 MiB), expected a hook event JSON\n'

  test('exits 1 with a one-line read error, not an OOM', () => {
    const { status, stdout, stderr } = oversized('continue')
    expect(status).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toBe(message)
  })

  test("the read error follows onFailure: 'block' exits 2", () => {
    const { status, stdout, stderr } = oversized('block')
    expect(status).toBe(2)
    expect(stdout).toBe('')
    expect(stderr).toBe(message)
  })
})

describe('run() when a handler prints to stdout', () => {
  const moved = 'claude-hook: handler output on stdout moved to stderr to keep the hook output valid:\n'

  test('the JSON output stays alone on stdout, so the decision still applies', () => {
    const { code, stdout, stderr } = runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'prints-and-asks' })
    expect(code).toBe(0)
    expect(JSON.parse(stdout).hookSpecificOutput).toEqual({ hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'please confirm' })
    expect(stderr).toBe(`${moved}debug: checking Bash\n`)
  })

  test('every console method that prints to stdout is held back', () => {
    const { code, stdout, stderr } = runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'prints-every-way-and-asks' })
    expect(code).toBe(0)
    expect(JSON.parse(stdout).hookSpecificOutput.permissionDecision).toBe('ask')
    for (const text of ['info', 'debug', '{ a: 1 }', '(index)', 'count: 1', 'group', 'write']) expect(stderr).toContain(text)
  })

  test('with no output of its own, the text passes through as plain stdout', () => {
    const start = JSON.stringify({ session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'SessionStart', source: 'startup' })
    expect(runHook('edge-hook.ts', start)).toEqual({ code: 0, stdout: 'plain context for Claude\n', stderr: '' })
  })

  test('a failure keeps stdout empty', () => {
    expect(runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'prints-and-throws' })).toEqual({
      code: 1,
      stdout: '',
      stderr: `claude-hook: PreToolUse handler failed: policy check crashed\n${moved}debug: about to crash\n`,
    })
  })

  test('a handler that prints and exits by itself keeps its stdout', () => {
    expect(runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'prints-and-exits' })).toEqual({
      code: 0,
      stdout: '{"systemMessage":"printed by hand"}\n',
      stderr: '',
    })
  })

  test('a character split between two writes, as in piped child output, stays whole', () => {
    expect(runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'prints-split-characters' })).toEqual({ code: 0, stdout: 'жук €\n', stderr: '' })
  })

  test('text printed while stdin is read never reaches stdout', () => {
    const { code, stdout, stderr } = runHook('stdout-at-import-hook.ts', bashEvent)
    expect(code).toBe(0)
    expect(stdout).toBe(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'checked by hook',
      },
    }))
    expect(stderr).toBe(`${moved}loaded module\n`)
  })
})

describe('claude-hook run', () => {
  const context = (text: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } })

  test('runs an ES module script with top-level await as the entry point', () => {
    expect(runHook('esm-hook.mts', bashEvent)).toEqual({ code: 0, stdout: context('argv1=true'), stderr: '' })
  })

  test('runs a CommonJS script as the main module', () => {
    expect(runHook('cjs-hook.ts', bashEvent)).toEqual({ code: 0, stdout: context('argv1=true'), stderr: '' })
  })

  test('arguments after the script path reach the script', () => {
    const args = ['--strict', 'two words', '--level=3']
    expect(runHook('args-hook.ts', bashEvent, {}, args)).toEqual({ code: 0, stdout: context(`args=${JSON.stringify(args)}`), stderr: '' })
    expect(runHook('args-hook.ts', bashEvent)).toEqual({ code: 0, stdout: context('args=[]'), stderr: '' })
  })

  test('a missing hook script is reported in one line, as a non-blocking error', () => {
    const { code, stdout, stderr } = runHook('no-such-hook.ts', bashEvent)
    expect(code).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toBe(`claude-hook: hook script not found: ${fixture('no-such-hook.ts')}\n`)
  })
})

const event = (fields: Record<string, unknown>) =>
  JSON.stringify({ session_id: 's', transcript_path: 't', cwd: '.', tool_use_id: 'tu1', ...fields })
const toolEvent = (tool_name: string, tool_input: Record<string, unknown>) =>
  event({ hook_event_name: 'PreToolUse', tool_name, tool_input })

describe('run() routing, blocking and output', () => {
  test('handlers matching the same event merge into one JSON object on stdout', () => {
    const { code, stdout, stderr } = runHook('routing-hook.ts', toolEvent('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }))
    expect(code).toBe(0)
    expect(stderr).toBe('')
    expect(JSON.parse(stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: 'edit-or-write:Edit',
        permissionDecision: 'allow',
        permissionDecisionReason: 'edits are fine',
      },
    })
  })

  test('a pipe-list matcher routes each listed tool', () => {
    const { stdout } = runHook('routing-hook.ts', toolEvent('Write', { file_path: 'a.ts', content: '' }))
    expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toBe('edit-or-write:Write')
  })

  test('block exits 2 with the reason on stderr, skips later handlers, prints no JSON', () => {
    const { code, stdout, stderr } = runHook('routing-hook.ts', toolEvent('Bash', { command: 'rm -rf /' }))
    expect(code).toBe(2)
    expect(stderr).toBe('no rm\n')
    expect(stdout).toBe('')
  })

  test('a UserPromptSubmit block leaves as decision JSON with exit 0, next to the output handlers set', () => {
    const { code, stdout, stderr } = runHook('routing-hook.ts', event({ hook_event_name: 'UserPromptSubmit', prompt: 'my secret' }))
    expect(code).toBe(0)
    expect(stderr).toBe('')
    expect(JSON.parse(stdout)).toEqual({
      continue: false,
      stopReason: 'stopped by policy',
      hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true },
      decision: 'block',
      reason: 'prompt rejected',
    })
  })

  test('handlers after a non-blocking handler still run', () => {
    const { code, stdout } = runHook('routing-hook.ts', toolEvent('Bash', { command: 'ls' }))
    expect(code).toBe(0)
    expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toBe('second bash handler ran')
  })

  test('a matching handler that sets nothing prints nothing', () => {
    const { code, stdout } = runHook('routing-hook.ts', toolEvent('Read', { file_path: 'a.ts' }))
    expect(code).toBe(0)
    expect(stdout).toBe('')
  })

  test('no matching handler exits 0 with empty stdout', () => {
    const { code, stdout, stderr } = runHook('routing-hook.ts', toolEvent('Glob', { pattern: '*' }))
    expect(code).toBe(0)
    expect(stdout).toBe('')
    expect(stderr).toBe('')
  })

  test('non-tool events route on their own matcher field', () => {
    expect(JSON.parse(runHook('routing-hook.ts', event({ hook_event_name: 'SessionStart', source: 'resume' })).stdout))
      .toEqual({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'resumed' } })
    expect(runHook('routing-hook.ts', event({ hook_event_name: 'SessionStart', source: 'startup' })).stdout).toBe('')
  })

  test('addContext from several matching handlers is joined, not overwritten', () => {
    const { stdout } = runHook('routing-hook.ts', event({ hook_event_name: 'SessionStart', source: 'compact' }))
    expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toBe('fresh context\nafter compaction')
  })

  test('PermissionDenied handlers get a typed PermissionDeniedContext that can only retry', () => {
    const denied = (command: string) =>
      event({ hook_event_name: 'PermissionDenied', tool_name: 'Bash', tool_input: { command }, reason: '[Irreversible Local Destruction]' })
    const retried = runHook('routing-hook.ts', denied('rm -rf ./dist'))
    expect(retried.code).toBe(0)
    expect(JSON.parse(retried.stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionDenied', retry: true } })
    expect(runHook('routing-hook.ts', denied('rm -rf /')).stdout).toBe('')
  })

  test('PreCompact instructions go to stdout as plain text, not JSON', () => {
    const { code, stdout } = runHook('routing-hook.ts', event({ hook_event_name: 'PreCompact', trigger: 'manual', custom_instructions: null }))
    expect(code).toBe(0)
    expect(stdout).toBe('Keep the list of open TODOs\nTrigger: manual')
  })

  test("events without matcher support ignore the matcher, except on '*' registrations", () => {
    const { code, stdout, stderr } = runHook('routing-hook.ts', event({ hook_event_name: 'Stop', stop_hook_active: false }))
    expect(code).toBe(0)
    expect(stderr).toBe('')
    expect(JSON.parse(stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: 'stop handler ran' } })
  })

  test("a '*' event registration receives every event", () => {
    const { stdout } = runHook('routing-hook.ts', event({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'm' }))
    expect(JSON.parse(stdout)).toEqual({ terminalSequence: '\x07' })
  })
})

describe('run() on PreSkillShellCommand', () => {
  // The payload Claude Code v2.1.335 sent for /hook-test, a project skill whose SKILL.md holds two injected commands (ids and paths shortened)
  const injected = (command: string, n: number) =>
    JSON.stringify({
      session_id: '6dbf4127-6f61-4561-aecb-6cee422c0858',
      transcript_path: '/tmp/proj/6dbf4127.jsonl',
      cwd: '/tmp/proj',
      prompt_id: '9bd74b8b-769a-4978-9a5e-69727e1d6c91',
      permission_mode: 'default',
      effort: { level: 'medium' },
      hook_event_name: 'PreSkillShellCommand',
      tool_name: 'Bash',
      tool_input: { command },
      tool_use_id: `b45d1100-3eac-4580-89a9-27db65a49794:inner:preamble-${n}`,
      command_name: 'hook-test',
      command_source: 'projectSettings',
      invoked_by: 'user',
    })

  test('block() exits 2 with the reason on stderr; Claude reads "[not run: blocked by hook: <reason>]"', () => {
    expect(runHook('routing-hook.ts', injected("echo 'rm -rf'", 0))).toEqual({
      code: 2,
      stdout: '',
      stderr: 'Destructive command blocked in /hook-test\n',
    })
  })

  test('other injected commands run: exit 0 and nothing printed', () => {
    expect(runHook('routing-hook.ts', injected('echo harmless', 1))).toEqual({ code: 0, stdout: '', stderr: '' })
  })
})

describe('run() output over the pipe buffer', () => {
  // Pipe writes are async on POSIX — exiting before they flush cut output at 64 KB on Linux
  const size = 1_000_000

  test('large JSON output reaches stdout in full', () => {
    const { code, stdout } = runHook('large-output-hook.ts', toolEvent('Read', { file_path: 'a.ts' }), { HOOK_OUTPUT_SIZE: String(size) })
    expect(code).toBe(0)
    expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toHaveLength(size)
  })

  test('a large block reason reaches stderr in full', () => {
    const { code, stderr } = runHook('large-output-hook.ts', toolEvent('Bash', { command: 'ls' }), { HOOK_OUTPUT_SIZE: String(size) })
    expect(code).toBe(2)
    expect(stderr).toHaveLength(size + 1)
  })

  test('output still pending when the handler calls process.exit() is written in full', () => {
    const printed = runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'prints-a-lot-and-exits' })
    expect(printed.code).toBe(0)
    expect(JSON.parse(printed.stdout).systemMessage).toHaveLength(512 * 1024)

    const request = bashEvent.replace('PreToolUse', 'PermissionRequest')
    const denied = runHook('edge-hook.ts', request, { HOOK_MODE: 'denies-with-a-lot-then-exits' })
    expect(denied.code).toBe(0)
    expect(JSON.parse(denied.stdout).hookSpecificOutput.decision.behavior).toBe('deny')
  })
})

describe('dispatch()', () => {
  const event = {
    session_id: 's',
    transcript_path: 't',
    cwd: '.',
    hook_event_name: 'PreToolUse' as const,
    tool_name: 'Bash',
    tool_input: { command: 'rm -rf /' },
    tool_use_id: 'tu1',
  }

  test('returns exit code, stdout and stderr without touching the process', async () => {
    const hook = createHook().on('PreToolUse', 'Bash', (ctx) => {
      ctx.addContext('checked')
      if (ctx.input.command.startsWith('rm')) ctx.block('no rm')
    })
    expect(await hook.dispatch(event)).toEqual({
      exitCode: 2,
      stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'checked' } }),
      stderr: 'no rm\n',
    })
  })

  test('accepts raw JSON text and returns an empty result when nothing matches', async () => {
    const hook = createHook().on('PreToolUse', 'Edit', (ctx) => ctx.allow())
    expect(await hook.dispatch(JSON.stringify(event))).toEqual({ exitCode: 0, stdout: '', stderr: '' })
  })

  test('a null matcher field coerces to an empty matcher and the handler still runs', async () => {
    let ran = 0
    const hook = createHook().on('FileChanged', '*', () => { ran += 1 })
    expect(await hook.dispatch('{"hook_event_name":"FileChanged","file_path":null,"event":"change"}'))
      .toEqual({ exitCode: 0, stdout: '', stderr: '' })
    expect(ran).toBe(1)
  })

  test('number matcher fields coerce to an empty matcher instead of failing', async () => {
    const hook = createHook().on('*', '*', () => {})
    for (const payload of [
      '{"hook_event_name":"FileChanged","file_path":123,"event":"change"}',
      '{"hook_event_name":"PreModelSwitch","to_model":123}',
      '{"hook_event_name":"PreToolUse","tool_name":123,"tool_input":{}}',
    ]) {
      expect(await hook.dispatch(payload)).toEqual({ exitCode: 0, stdout: '', stderr: '' })
    }
  })

  test('string matcher fields still route after the guard', async () => {
    const hook = createHook().on('FileChanged', '.env', (ctx) => ctx.setWatchPaths(['/project/.env']))
    const result = await hook.dispatch(JSON.stringify({ hook_event_name: 'FileChanged', file_path: '/project/.env', event: 'change' }))
    expect(result).toEqual({
      exitCode: 0,
      stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'FileChanged', watchPaths: ['/project/.env'] } }),
      stderr: '',
    })
  })

  test('allow() prints JSON with exit 0', async () => {
    const hook = createHook().on('PreToolUse', '*', (ctx) => ctx.allow('ok'))
    const result = await hook.dispatch(event)
    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe('allow')
  })

  test('handler errors and invalid JSON follow onFailure', async () => {
    const throwing = (options?: HookOptions) => createHook(options).on('PreToolUse', '*', () => { throw new Error('boom') })
    expect(await throwing().dispatch(event)).toEqual({ exitCode: 1, stdout: '', stderr: 'claude-hook: PreToolUse handler failed: boom\n' })
    expect((await throwing({ onFailure: 'block' }).dispatch(event)).exitCode).toBe(2)
    expect(await createHook().dispatch('not json')).toEqual({ exitCode: 1, stdout: '', stderr: 'claude-hook: failed to parse stdin JSON\n' })
    expect(await createHook().dispatch('null')).toEqual({ exitCode: 1, stdout: '', stderr: 'claude-hook: stdin JSON is not a hook event (no hook_event_name)\n' })
  })

  test("onFailure: 'block' denies a PermissionRequest, since exit 2 isn't a decision there", async () => {
    const request = { session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'PermissionRequest' as const, tool_name: 'Bash', tool_input: { command: 'ls' } }
    const throwing = (options?: HookOptions) =>
      createHook(options)
        .on('PermissionRequest', '*', (ctx) => ctx.allow())
        .on('PermissionRequest', '*', () => { throw new Error('boom') })

    const stderr = 'claude-hook: PermissionRequest handler failed: boom\n'
    const denied = await throwing({ onFailure: 'block' }).dispatch(request)
    expect(denied).toEqual({
      exitCode: 0,
      // the earlier handler's allow() is gone: only the deny is printed
      stdout: JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PermissionRequest',
          decision: { behavior: 'deny', message: 'claude-hook: PermissionRequest handler failed: boom' },
        },
      }),
      stderr,
    })
    expect(await throwing().dispatch(request)).toEqual({ exitCode: 1, stdout: '', stderr })
  })

  test.each(['Stop', 'SubagentStop', 'TaskCompleted', 'TeammateIdle'] as const)(
    "onFailure: 'block' still exits 1 on %s, where exit 2 would keep Claude working",
    async (hook_event_name) => {
      const hook = createHook({ onFailure: 'block' }).on('*', '*', () => { throw new Error('boom') })
      const event = { session_id: 's', transcript_path: 't', cwd: '.', hook_event_name } as Parameters<typeof hook.dispatch>[0]
      expect(await hook.dispatch(event)).toEqual({ exitCode: 1, stdout: '', stderr: `claude-hook: ${hook_event_name} handler failed: boom\n` })
    },
  )

  // A missing-script stderr ("No such file" / "can't open") turns exit 2 into a non-blocking error on
  // these events, so block() has to leave as JSON with exit 0:
  // https://code.claude.com/docs/en/hooks.md#exit-code-output
  const keepWorkingEvent = (
    hook_event_name: 'Stop' | 'SubagentStop' | 'TaskCompleted' | 'TeammateIdle',
  ): AnyEvent => {
    const base = { session_id: 's', transcript_path: 't', cwd: '.' }
    switch (hook_event_name) {
      case 'Stop':
        return { ...base, hook_event_name: 'Stop', stop_hook_active: false }
      case 'SubagentStop':
        return { ...base, hook_event_name: 'SubagentStop', stop_hook_active: false, agent_id: 'a', agent_type: 'general-purpose', agent_transcript_path: 'at' }
      case 'TaskCompleted':
        return { ...base, hook_event_name: 'TaskCompleted', task_id: 't1', task_subject: 'task' }
      case 'TeammateIdle':
        return { ...base, hook_event_name: 'TeammateIdle', teammate_name: 'tm', team_name: 'team' }
    }
  }

  test.each(['Stop', 'SubagentStop', 'TaskCompleted', 'TeammateIdle'] as const)(
    'block() on %s prints decision:"block" JSON with exit 0',
    async (hook_event_name) => {
      const reason = "can't open the policy file"
      const hook = createHook()
        .on('Stop', '*', (ctx) => ctx.block(reason))
        .on('SubagentStop', '*', (ctx) => ctx.block(reason))
        .on('TaskCompleted', '*', (ctx) => ctx.block(reason))
        .on('TeammateIdle', '*', (ctx) => ctx.block(reason))

      expect(await hook.dispatch(keepWorkingEvent(hook_event_name))).toEqual({
        exitCode: 0,
        stdout: JSON.stringify({ decision: 'block', reason }),
        stderr: '',
      })
    },
  )

  // A plugin's UserPromptSubmit hook falls under the same missing-script rule as the keep-working
  // events, and nothing in the event says whether the hook is a plugin's: every UserPromptSubmit
  // block leaves as JSON with exit 0, whatever its message
  describe('UserPromptSubmit blocks', () => {
    const prompt = { session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'UserPromptSubmit' as const, prompt: 'deploy' }

    test.each(['SQL DDL not allowed', "can't open the policy file", 'No such file: deploy-policy.json'])(
      'block(%j) prints decision:"block" JSON with exit 0 and nothing on stderr',
      async (reason) => {
        const hook = createHook().on('UserPromptSubmit', '*', (ctx) => ctx.block(reason))
        expect(await hook.dispatch(prompt)).toEqual({ exitCode: 0, stdout: JSON.stringify({ decision: 'block', reason }), stderr: '' })
      },
    )

    test('output set before the block is printed next to the decision', async () => {
      const hook = createHook().on('UserPromptSubmit', '*', (ctx) => {
        ctx.suppressOriginalPrompt()
        ctx.setSystemMessage('policy v2')
        ctx.block('not allowed')
      })
      expect(await hook.dispatch(prompt)).toEqual({
        exitCode: 0,
        stdout: JSON.stringify({
          hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true },
          systemMessage: 'policy v2',
          decision: 'block',
          reason: 'not allowed',
        }),
        stderr: '',
      })
    })

    test('block() ends the chain', async () => {
      let ran = false
      const hook = createHook()
        .on('UserPromptSubmit', '*', (ctx) => ctx.block('no'))
        .on('UserPromptSubmit', '*', () => { ran = true })
      expect((await hook.dispatch(prompt)).stdout).toBe(JSON.stringify({ decision: 'block', reason: 'no' }))
      expect(ran).toBe(false)
    })

    test.each(['boom', "ENOENT: no such file or directory, open '/repo/policy.json'"])(
      "onFailure: 'block' blocks with the failure as the reason when a handler throws %j",
      async (message) => {
        const throwing = (options?: HookOptions) =>
          createHook(options)
            .on('UserPromptSubmit', '*', (ctx) => ctx.addContext('from an earlier handler'))
            .on('UserPromptSubmit', '*', () => { throw new Error(message) })
        const stderr = `claude-hook: UserPromptSubmit handler failed: ${message}\n`

        expect(await throwing({ onFailure: 'block' }).dispatch(prompt)).toEqual({
          exitCode: 0,
          // the earlier handler's output is gone: only the block is printed
          stdout: JSON.stringify({ decision: 'block', reason: `claude-hook: UserPromptSubmit handler failed: ${message}` }),
          stderr,
        })
        // the default stays a non-blocking error
        expect(await throwing().dispatch(prompt)).toEqual({ exitCode: 1, stdout: '', stderr })
      },
    )

    test('other blockable events keep exit 2, whatever the message', async () => {
      const hook = createHook().on('PreToolUse', '*', (ctx) => ctx.block("can't open the policy file"))
      expect(await hook.dispatch(event)).toEqual({ exitCode: 2, stdout: '', stderr: "can't open the policy file\n" })
    })
  })

  test('halt() output survives a block() on Stop: continue: false and stopReason are kept', async () => {
    const hook = createHook().on('Stop', '*', (ctx) => {
      ctx.halt('bye')
      ctx.block('no stopping yet')
    })
    expect(await hook.dispatch(keepWorkingEvent('Stop'))).toEqual({
      exitCode: 0,
      stdout: JSON.stringify({ continue: false, stopReason: 'bye', decision: 'block', reason: 'no stopping yet' }),
      stderr: '',
    })
  })

  test('PreToolUse block() still exits 2 with the reason on stderr', async () => {
    const hook = createHook().on('PreToolUse', 'Bash', (ctx) => ctx.block('no rm'))
    expect(await hook.dispatch(event)).toEqual({ exitCode: 2, stdout: '', stderr: 'no rm\n' })
  })

  test('PreSkillShellCommand routes on the tool that runs the command and blocks with exit 2', async () => {
    const skillCommand = (tool_name: 'Bash' | 'PowerShell', command: string) => ({
      session_id: 's',
      transcript_path: 't',
      cwd: '.',
      hook_event_name: 'PreSkillShellCommand' as const,
      tool_name,
      tool_input: { command },
      tool_use_id: 'tu1',
      command_name: 'pr-summary',
      command_source: 'projectSettings',
      invoked_by: 'user' as const,
    })
    const hook = createHook()
      .on('PreSkillShellCommand', 'Bash', (ctx) => {
        if (ctx.command.includes('rm -rf')) ctx.block(`/${ctx.commandName} may not delete files`)
      })
      // a PreToolUse handler must not see injected commands
      .on('PreToolUse', 'Bash', (ctx) => ctx.block('wrong event'))

    expect(await hook.dispatch(skillCommand('Bash', 'rm -rf build'))).toEqual({ exitCode: 2, stdout: '', stderr: '/pr-summary may not delete files\n' })
    expect(await hook.dispatch(skillCommand('Bash', 'gh pr diff'))).toEqual({ exitCode: 0, stdout: '', stderr: '' })
    expect(await hook.dispatch(skillCommand('PowerShell', 'rm -rf build'))).toEqual({ exitCode: 0, stdout: '', stderr: '' })
  })

  test('PreSkillShellCommand deny() blocks through JSON instead: exit 0 with the decision on stdout', async () => {
    const skillCommand = (command: string) => ({
      session_id: 's',
      transcript_path: 't',
      cwd: '.',
      hook_event_name: 'PreSkillShellCommand' as const,
      tool_name: 'Bash' as const,
      tool_input: { command },
      tool_use_id: 'tu1',
      command_name: 'pr-summary',
      command_source: 'projectSettings',
      invoked_by: 'user' as const,
    })
    const hook = createHook()
      .on('PreSkillShellCommand', 'Bash', (ctx) => {
        if (ctx.command.startsWith('gh')) ctx.deny(`/${ctx.commandName} may not run gh`)
      })
      // a later, weaker decision on the same ctx must not loosen the deny above
      .on('PreSkillShellCommand', 'Bash', (ctx) => {
        if (ctx.command.startsWith('gh')) ctx.ask('confirm first?')
      })

    expect(await hook.dispatch(skillCommand('gh pr diff'))).toEqual({
      exitCode: 0,
      stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreSkillShellCommand', permissionDecision: 'deny', permissionDecisionReason: '/pr-summary may not run gh' } }),
      stderr: '',
    })
    expect(await hook.dispatch(skillCommand('git status'))).toEqual({ exitCode: 0, stdout: '', stderr: '' })
  })

  test('Interrupt matches on source, as Claude Code does, and produces no output', async () => {
    const seen: string[] = []
    const hook = createHook()
      .on('Interrupt', 'user', (ctx) => { seen.push(`user-only:${ctx.source}`) })
      .on('Interrupt', 'session|system', (ctx) => { seen.push(`other:${ctx.source}`) })
      .on('Interrupt', '*', (ctx) => { seen.push(`${ctx.reason}:${ctx.via}`) })

    const interrupt = {
      session_id: 's',
      transcript_path: 't',
      cwd: '.',
      hook_event_name: 'Interrupt' as const,
      source: 'session' as const,
      reason: 'stop' as const,
      via: 'terminal' as const,
    }

    expect(await hook.dispatch(interrupt)).toEqual({ exitCode: 0, stdout: '', stderr: '' })
    expect(seen).toEqual(['other:session', 'stop:terminal'])

    seen.length = 0
    expect(await hook.dispatch({ ...interrupt, source: 'user' })).toEqual({ exitCode: 0, stdout: '', stderr: '' })
    expect(seen).toEqual(['user-only:user', 'stop:terminal'])
  })

  test('PostToolUse block() exits 2 with the reason for Claude and keeps the JSON output', async () => {
    const hook = createHook().on('PostToolUse', 'Edit', (ctx) => {
      ctx.addContext('lint ran')
      ctx.block('lint failed: unused variable in a.ts')
    })
    const edited = { session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'PostToolUse' as const, tool_name: 'Edit', tool_input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' }, tool_use_id: 'tu1', tool_response: {} }
    expect(await hook.dispatch(edited)).toEqual({
      exitCode: 2,
      stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'lint ran' } }),
      stderr: 'lint failed: unused variable in a.ts\n',
    })
  })

  test('plain-text events return their text on stdout', async () => {
    const hook = createHook().on('WorktreeCreate', '*', (ctx) => ctx.provideWorktreePath('/wt/x'))
    const result = await hook.dispatch({ session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'WorktreeCreate', name: 'x' })
    expect(result).toEqual({ exitCode: 0, stdout: '/wt/x', stderr: '' })
  })
})

describe('ElicitationResult decisions across handlers', () => {
  const result = { session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'ElicitationResult', mcp_server_name: 'issue-tracker', action: 'accept', content: { project_key: 'DOCS' } } as AnyEvent

  test("an earlier handler's decline is what gets printed when a later handler accepts", async () => {
    const hook = createHook()
      .on('ElicitationResult', '*', (ctx) => ctx.overrideAction('decline'))
      .on('ElicitationResult', 'issue-tracker', (ctx) => ctx.overrideAction('accept', { project_key: 'OTHER' }))
    const { exitCode, stdout } = await hook.dispatch(result)
    expect(exitCode).toBe(0)
    expect(JSON.parse(stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'ElicitationResult', action: 'decline' } })
  })
})

describe('a block() recorded before the handler fails', () => {
  const base = { session_id: 's', transcript_path: 't', cwd: '.' }
  const bash = { ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' }, tool_use_id: 'tu1' } as AnyEvent
  const boom = () => { throw new Error('audit log unavailable') }

  for (const onFailure of ['continue', 'block'] as const) {
    test(`stands on PreToolUse with onFailure: '${onFailure}'`, async () => {
      const hook = createHook({ onFailure }).on('PreToolUse', 'Bash', (ctx) => { ctx.block('destructive command'); boom() })
      expect(await hook.dispatch(bash)).toEqual({
        exitCode: 2,
        stdout: '',
        stderr: 'destructive command\nclaude-hook: PreToolUse handler failed: audit log unavailable\n',
      })
    })

    test(`stands on UserPromptSubmit as decision JSON with onFailure: '${onFailure}'`, async () => {
      const hook = createHook({ onFailure }).on('UserPromptSubmit', '*', (ctx) => { ctx.suppressOriginalPrompt(); ctx.block('contains a secret'); boom() })
      const res = await hook.dispatch({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'token=abc' } as AnyEvent)
      expect(res.exitCode).toBe(0)
      expect(JSON.parse(res.stdout)).toEqual({
        hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true },
        decision: 'block',
        reason: 'contains a secret',
      })
      expect(res.stderr).toBe('claude-hook: UserPromptSubmit handler failed: audit log unavailable\n')
    })

    test(`is dropped on the keep-working events with onFailure: '${onFailure}', so a crashing handler can't keep Claude going`, async () => {
      const events: AnyEvent[] = [
        { ...base, hook_event_name: 'Stop', stop_hook_active: false } as AnyEvent,
        { ...base, hook_event_name: 'SubagentStop', stop_hook_active: false, agent_id: 'a', agent_type: 'Explore', agent_transcript_path: 'at' } as AnyEvent,
        { ...base, hook_event_name: 'TaskCompleted', task_id: '1', task_subject: 'x' } as AnyEvent,
        { ...base, hook_event_name: 'TeammateIdle', teammate_name: 'r', team_name: 't' } as AnyEvent,
      ]
      for (const event of events) {
        const name = event.hook_event_name
        const hook = createHook({ onFailure }).on('*', '*', (ctx) => { (ctx as unknown as { block(reason: string): void }).block('not done'); boom() })
        expect(await hook.dispatch(event)).toEqual({ exitCode: 1, stdout: '', stderr: `claude-hook: ${name} handler failed: audit log unavailable\n` })
      }
    })
  }

  test('keeps the output set before it, like a block that did not fail', async () => {
    const hook = createHook()
      .on('PreToolUse', 'Bash', (ctx) => ctx.setSystemMessage('checked by policy'))
      .on('PreToolUse', 'Bash', (ctx) => { ctx.block('destructive command'); boom() })
    const res = await hook.dispatch(bash)
    expect(res.exitCode).toBe(2)
    expect(JSON.parse(res.stdout)).toEqual({ systemMessage: 'checked by policy' })
  })

  test('on Elicitation a block() stands (exit 2 declines), while accept() or cancel() before the throw is still discarded', async () => {
    const elicitation = { ...base, hook_event_name: 'Elicitation', mcp_server_name: 'srv', message: 'who?' } as AnyEvent
    const blocked = createHook().on('Elicitation', '*', (ctx) => { ctx.block('no prompts here'); boom() })
    expect(await blocked.dispatch(elicitation)).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: 'no prompts here\nclaude-hook: Elicitation handler failed: audit log unavailable\n',
    })
    for (const decide of [(ctx: { accept(c: Record<string, unknown>): void }) => ctx.accept({ a: 1 }), (ctx: { cancel(): void }) => ctx.cancel()]) {
      const hook = createHook().on('Elicitation', '*', (ctx) => { decide(ctx); boom() })
      expect(await hook.dispatch(elicitation)).toEqual({ exitCode: 1, stdout: '', stderr: 'claude-hook: Elicitation handler failed: audit log unavailable\n' })
    }
  })

  test('a failure without a block() is unchanged', async () => {
    const hook = createHook().on('PreToolUse', 'Bash', (ctx) => { ctx.allow(); boom() })
    expect(await hook.dispatch(bash)).toEqual({ exitCode: 1, stdout: '', stderr: 'claude-hook: PreToolUse handler failed: audit log unavailable\n' })
  })

  test('overlapping dispatch() calls each keep their own block', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
    const hook = createHook().on('PreToolUse', 'Bash', async (ctx) => {
      const { command } = ctx.input
      if (command === 'blocks') ctx.block('policy')
      await tick()
      if (command !== 'passes') throw new Error(command)
    })
    const run = (command: string) => hook.dispatch({ ...bash, tool_input: { command } } as AnyEvent)
    const blocked = { exitCode: 2, stdout: '', stderr: 'policy\nclaude-hook: PreToolUse handler failed: blocks\n' }
    const failed = { exitCode: 1, stdout: '', stderr: 'claude-hook: PreToolUse handler failed: throws\n' }
    expect(await Promise.all([run('throws'), run('blocks')])).toEqual([failed, blocked])
    expect(await Promise.all([run('blocks'), run('passes')])).toEqual([blocked, { exitCode: 0, stdout: '', stderr: '' }])
  })

  test('run(): stands when the handler throws, throws from a timer, or never finishes', () => {
    expect(runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'blocks-then-throws' })).toEqual({
      code: 2, stdout: '', stderr: 'destructive command\nclaude-hook: PreToolUse handler failed: audit log unavailable\n',
    })
    expect(runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'blocks-then-late-throw' })).toEqual({
      code: 2, stdout: '', stderr: 'destructive command\nclaude-hook: PreToolUse handler failed: late boom\n',
    })
    expect(runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'blocks-then-never-settles' })).toEqual({
      code: 2, stdout: '', stderr: 'destructive command\nclaude-hook: PreToolUse handler never finished: a promise it awaits never settles\n',
    })
  })

  test('run(): stands when the handler calls process.exit(0), with its printed text on stderr', () => {
    const { code, stdout, stderr } = runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'blocks-then-exits' })
    expect({ code, stdout }).toEqual({ code: 2, stdout: '' })
    expect(stderr).toBe('destructive command\nclaude-hook: handler output on stdout moved to stderr to keep the hook output valid:\ndebug: blocking\n')
  })

  test('run(): process.exit() still drops an ask(), and a block() on Stop', () => {
    const none = { code: 0, stdout: '', stderr: '' }
    expect(runHook('edge-hook.ts', bashEvent, { HOOK_MODE: 'asks-then-exits' })).toEqual(none)
    const stop = JSON.stringify({ session_id: 's', transcript_path: 't', cwd: '.', hook_event_name: 'Stop', stop_hook_active: false })
    expect(runHook('edge-hook.ts', stop, { HOOK_MODE: 'blocks-then-exits' })).toEqual(none)
  })
})

describe('a denial recorded before the handler fails', () => {
  const base = { session_id: 's', transcript_path: 't', cwd: '.' }
  const boom = () => { throw new Error('audit log unavailable') }
  const failure = (name: string) => `claude-hook: ${name} handler failed: audit log unavailable\n`
  const request = { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf /' } } as AnyEvent
  const skill = { ...base, hook_event_name: 'PreSkillShellCommand', tool_name: 'Bash', tool_input: { command: 'rm -rf /' }, tool_use_id: 'c1', command_name: 'deploy', invoked_by: 'user' } as AnyEvent
  const modelSwitch = { ...base, hook_event_name: 'PreModelSwitch', from_model: 'claude-sonnet-5', to_model: 'claude-opus-5', requested_model: 'opus', source: 'command', context_tokens: 1, prompt_cache_warm: true, cache_ttl: '5m', estimated_cache_write_usd: 0.1, pricing: 'catalog' } as AnyEvent
  const elicitation = { ...base, hook_event_name: 'Elicitation', mcp_server_name: 'srv', message: 'who?' } as AnyEvent
  const elicitationResult = { ...base, hook_event_name: 'ElicitationResult', mcp_server_name: 'srv', action: 'accept', content: { token: 'secret' } } as AnyEvent

  for (const onFailure of ['continue', 'block'] as const) {
    test(`PermissionRequest deny() stands with onFailure: '${onFailure}'`, async () => {
      const hook = createHook({ onFailure }).on('PermissionRequest', 'Bash', (ctx) => { ctx.deny('destructive command', { interrupt: true }); boom() })
      const res = await hook.dispatch(request)
      expect(res.exitCode).toBe(0)
      expect(JSON.parse(res.stdout)).toEqual({
        hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'destructive command', interrupt: true } },
      })
      expect(res.stderr).toBe(failure('PermissionRequest'))
    })

    test(`PreSkillShellCommand deny() stands with onFailure: '${onFailure}'`, async () => {
      const hook = createHook({ onFailure }).on('PreSkillShellCommand', 'Bash', (ctx) => { ctx.deny('destructive command'); boom() })
      const res = await hook.dispatch(skill)
      expect(res.exitCode).toBe(0)
      expect(JSON.parse(res.stdout)).toEqual({
        hookSpecificOutput: { hookEventName: 'PreSkillShellCommand', permissionDecision: 'deny', permissionDecisionReason: 'destructive command' },
      })
      expect(res.stderr).toBe(failure('PreSkillShellCommand'))
    })

    test(`PreModelSwitch deny() stands with onFailure: '${onFailure}'`, async () => {
      const hook = createHook({ onFailure }).on('PreModelSwitch', '*', (ctx) => { ctx.deny('Opus is off for this project'); boom() })
      const res = await hook.dispatch(modelSwitch)
      expect(res.exitCode).toBe(0)
      expect(JSON.parse(res.stdout)).toEqual({
        hookSpecificOutput: { hookEventName: 'PreModelSwitch', permissionDecision: 'deny', permissionDecisionReason: 'Opus is off for this project' },
      })
      expect(res.stderr).toBe(failure('PreModelSwitch'))
    })

    test(`Elicitation decline() and ElicitationResult overrideAction('decline') stand with onFailure: '${onFailure}'`, async () => {
      const declined = createHook({ onFailure }).on('Elicitation', '*', (ctx) => { ctx.decline(); boom() })
      const res = await declined.dispatch(elicitation)
      expect(res.exitCode).toBe(0)
      expect(JSON.parse(res.stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'Elicitation', action: 'decline' } })
      expect(res.stderr).toBe(failure('Elicitation'))

      const withheld = createHook({ onFailure }).on('ElicitationResult', '*', (ctx) => { ctx.overrideAction('decline'); boom() })
      const result = await withheld.dispatch(elicitationResult)
      expect(result.exitCode).toBe(0)
      expect(JSON.parse(result.stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'ElicitationResult', action: 'decline' } })
      expect(result.stderr).toBe(failure('ElicitationResult'))
    })
  }

  test("an earlier handler's deny() stands when a later handler fails, with the other output set before it", async () => {
    const hook = createHook()
      .on('PermissionRequest', '*', (ctx) => { ctx.setSystemMessage('checked by policy'); ctx.deny('destructive command') })
      .on('PermissionRequest', 'Bash', (ctx) => { ctx.allow(); boom() })
    const res = await hook.dispatch(request)
    expect(res.exitCode).toBe(0)
    expect(JSON.parse(res.stdout)).toEqual({
      systemMessage: 'checked by policy',
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'destructive command' } },
    })
  })

  test('allow(), ask(), defer(), accept() and cancel() before a failure are still discarded', async () => {
    const tool = { ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'tu1' } as AnyEvent
    const cases: [AnyEvent, ReturnType<typeof createHook>][] = [
      [request, createHook().on('PermissionRequest', '*', (ctx) => { ctx.allow(); boom() })],
      [tool, createHook().on('PreToolUse', '*', (ctx) => { ctx.ask('sure?'); boom() })],
      [tool, createHook().on('PreToolUse', '*', (ctx) => { ctx.defer(); boom() })],
      [skill, createHook().on('PreSkillShellCommand', '*', (ctx) => { ctx.ask('sure?'); boom() })],
      [modelSwitch, createHook().on('PreModelSwitch', '*', (ctx) => { ctx.allow(); boom() })],
      [elicitation, createHook().on('Elicitation', '*', (ctx) => { ctx.accept({ a: 1 }); boom() })],
      [elicitation, createHook().on('Elicitation', '*', (ctx) => { ctx.cancel(); boom() })],
      [elicitationResult, createHook().on('ElicitationResult', '*', (ctx) => { ctx.overrideAction('cancel'); boom() })],
    ]
    for (const [event, hook] of cases) {
      expect(await hook.dispatch(event)).toEqual({ exitCode: 1, stdout: '', stderr: failure(event.hook_event_name) })
    }
  })

  test('run(): a PermissionRequest deny() stands when the handler throws, throws from a timer, or never finishes', () => {
    const stdin = JSON.stringify(request)
    const denied = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'destructive command' } } })
    for (const onFailure of ['continue', 'block']) {
      const env = { HOOK_ON_FAILURE: onFailure }
      expect(runHook('edge-hook.ts', stdin, { ...env, HOOK_MODE: 'denies-then-throws' })).toEqual({
        code: 0, stdout: denied, stderr: 'claude-hook: PermissionRequest handler failed: audit log unavailable\n',
      })
      expect(runHook('edge-hook.ts', stdin, { ...env, HOOK_MODE: 'denies-then-late-throw' })).toEqual({
        code: 0, stdout: denied, stderr: 'claude-hook: PermissionRequest handler failed: late boom\n',
      })
      expect(runHook('edge-hook.ts', stdin, { ...env, HOOK_MODE: 'denies-then-exits' })).toEqual({ code: 0, stdout: denied, stderr: '' })
      expect(runHook('edge-hook.ts', stdin, { ...env, HOOK_MODE: 'denies-then-never-settles' })).toEqual({
        code: 0, stdout: denied, stderr: 'claude-hook: PermissionRequest handler never finished: a promise it awaits never settles\n',
      })
    }
  })
})

describe('output that JSON cannot carry', () => {
  const event = (hook_event_name: string, extra: Record<string, unknown> = {}) =>
    ({ session_id: 's', transcript_path: 't', cwd: '.', hook_event_name, tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'tu1', ...extra }) as unknown as AnyEvent
  const circular = () => {
    const value: Record<string, unknown> = {}
    value.self = value
    return value
  }

  for (const onFailure of ['continue', 'block'] as const) {
    test(`a block() stands without the unusable field with onFailure: '${onFailure}'`, async () => {
      const hook = createHook({ onFailure }).on('PreToolUse', '*', (ctx) => {
        ctx.modify({ n: BigInt(1) })
        ctx.setSystemMessage('note')
        ctx.block('policy')
      })
      const { exitCode, stdout, stderr } = await hook.dispatch(event('PreToolUse'))
      expect(exitCode).toBe(2)
      expect(JSON.parse(stdout)).toEqual({ systemMessage: 'note', hookSpecificOutput: { hookEventName: 'PreToolUse' } })
      expect(stderr).toMatch(/^policy\nclaude-hook: PreToolUse hook output can't be written as JSON: /)
    })

    test(`a decline stands without the unusable field with onFailure: '${onFailure}'`, async () => {
      const hook = createHook({ onFailure }).on('ElicitationResult', '*', (ctx) => ctx.overrideAction('decline', circular()))
      const { exitCode, stdout } = await hook.dispatch(event('ElicitationResult', { mcp_server_name: 'm', action: 'accept' }))
      expect(exitCode).toBe(0)
      expect(JSON.parse(stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'ElicitationResult', action: 'decline' } })
    })
  }

  test('without a block or a denial it is a handler failure, never a rejected promise', async () => {
    const failing = (options?: HookOptions) =>
      createHook(options).on('PostToolUse', '*', (ctx) => ctx.setUpdatedToolOutput(circular())).dispatch(event('PostToolUse'))
    expect(await failing()).toMatchObject({ exitCode: 1, stdout: '', stderr: expect.stringContaining("claude-hook: PostToolUse hook output can't be written as JSON: ") })
    expect(await failing({ onFailure: 'block' })).toMatchObject({ exitCode: 2, stdout: '' })
  })

  test('run(): a block() still exits 2 (it used to crash with exit 7, which lets the call through)', () => {
    const { code, stderr } = runHook('unserializable-output-hook.ts', bashEvent)
    expect(code).toBe(2)
    expect(stderr).toMatch(/^policy\n/)
  })
})
