import * as fs from 'fs'
import * as nodeConsole from 'console'
import type {
  AnyEvent,
  HookEventName,
  PreToolUseEvent,
  PostToolUseEvent,
  PostToolUseFailureEvent,
  PostToolBatchEvent,
  PermissionRequestEvent,
  PermissionDeniedEvent,
  UserPromptSubmitEvent,
  UserPromptExpansionEvent,
  PreSkillShellCommandEvent,
  SessionStartEvent,
  SessionEndEvent,
  StopEvent,
  StopFailureEvent,
  InterruptEvent,
  SubagentStartEvent,
  SubagentStopEvent,
  FileChangedEvent,
  CwdChangedEvent,
  ConfigChangeEvent,
  TeammateIdleEvent,
  PreCompactEvent,
  PostCompactEvent,
  ElicitationEvent,
  ElicitationResultEvent,
  NotificationEvent,
  InstructionsLoadedEvent,
  TaskCreatedEvent,
  TaskCompletedEvent,
  WorktreeCreateEvent,
  WorktreeRemoveEvent,
  SetupEvent,
  DirectoryAddedEvent,
  MessageDisplayEvent,
  PreModelSwitchEvent,
  PostModelSwitchEvent,
  ToolInputMap,
  HookOutput,
} from './types.js'
import {
  BaseContext,
  PreToolUseContext,
  PermissionRequestContext,
  PermissionDeniedContext,
  PostToolUseContext,
  PostToolBatchContext,
  UserPromptSubmitContext,
  UserPromptExpansionContext,
  PreSkillShellCommandContext,
  StopContext,
  SessionStartContext,
  SessionEndContext,
  InterruptContext,
  SubagentStartContext,
  FileChangedContext,
  CwdChangedContext,
  ConfigChangeContext,
  TeammateIdleContext,
  PreCompactContext,
  PostCompactContext,
  ElicitationContext,
  StopFailureContext,
  ElicitationResultContext,
  NotificationContext,
  InstructionsLoadedContext,
  TaskCreatedContext,
  TaskCompletedContext,
  WorktreeCreateContext,
  WorktreeRemoveContext,
  SetupContext,
  DirectoryAddedContext,
  MessageDisplayContext,
  PreModelSwitchContext,
  PostModelSwitchContext,
  GenericContext,
} from './context.js'
import { matchMatcher, getMatcherValue, ignoresMatcher } from './router.js'

type Handler<T extends BaseContext> = (ctx: T) => void | Promise<void>

interface Registration {
  eventName: string
  matcher: string
  handler: Handler<BaseContext>
}

function createContext(event: AnyEvent): BaseContext {
  switch (event.hook_event_name) {
    case 'PreToolUse':
      return new PreToolUseContext(event as PreToolUseEvent)
    case 'PermissionRequest':
      return new PermissionRequestContext(event as PermissionRequestEvent)
    case 'PermissionDenied':
      return new PermissionDeniedContext(event as PermissionDeniedEvent)
    case 'PostToolUse':
    case 'PostToolUseFailure':
      return new PostToolUseContext(event as PostToolUseEvent | PostToolUseFailureEvent)
    case 'PostToolBatch':
      return new PostToolBatchContext(event as PostToolBatchEvent)
    case 'UserPromptSubmit':
      return new UserPromptSubmitContext(event as UserPromptSubmitEvent)
    case 'UserPromptExpansion':
      return new UserPromptExpansionContext(event as UserPromptExpansionEvent)
    case 'PreSkillShellCommand':
      return new PreSkillShellCommandContext(event as PreSkillShellCommandEvent)
    case 'Stop':
    case 'SubagentStop':
      return new StopContext(event as StopEvent | SubagentStopEvent)
    case 'StopFailure':
      return new StopFailureContext(event as StopFailureEvent)
    case 'SubagentStart':
      return new SubagentStartContext(event as SubagentStartEvent)
    case 'SessionStart':
      return new SessionStartContext(event as SessionStartEvent)
    case 'SessionEnd':
      return new SessionEndContext(event as SessionEndEvent)
    case 'Interrupt':
      return new InterruptContext(event as InterruptEvent)
    case 'FileChanged':
      return new FileChangedContext(event as FileChangedEvent)
    case 'CwdChanged':
      return new CwdChangedContext(event as CwdChangedEvent)
    case 'ConfigChange':
      return new ConfigChangeContext(event as ConfigChangeEvent)
    case 'TeammateIdle':
      return new TeammateIdleContext(event as TeammateIdleEvent)
    case 'PreCompact':
      return new PreCompactContext(event as PreCompactEvent)
    case 'PostCompact':
      return new PostCompactContext(event as PostCompactEvent)
    case 'Elicitation':
      return new ElicitationContext(event as ElicitationEvent)
    case 'ElicitationResult':
      return new ElicitationResultContext(event as ElicitationResultEvent)
    case 'Notification':
      return new NotificationContext(event as NotificationEvent)
    case 'InstructionsLoaded':
      return new InstructionsLoadedContext(event as InstructionsLoadedEvent)
    case 'TaskCreated':
      return new TaskCreatedContext(event as TaskCreatedEvent)
    case 'TaskCompleted':
      return new TaskCompletedContext(event as TaskCompletedEvent)
    case 'WorktreeCreate':
      return new WorktreeCreateContext(event as WorktreeCreateEvent)
    case 'WorktreeRemove':
      return new WorktreeRemoveContext(event as WorktreeRemoveEvent)
    case 'Setup':
      return new SetupContext(event as SetupEvent)
    case 'DirectoryAdded':
      return new DirectoryAddedContext(event as DirectoryAddedEvent)
    case 'MessageDisplay':
      return new MessageDisplayContext(event as MessageDisplayEvent)
    case 'PreModelSwitch':
      return new PreModelSwitchContext(event as PreModelSwitchEvent)
    case 'PostModelSwitch':
      return new PostModelSwitchContext(event as PostModelSwitchEvent)
    default:
      return new GenericContext(event)
  }
}

// Pipe writes are asynchronous on POSIX: exiting right after write() drops whatever didn't fit
// the pipe buffer (64 KB on Linux), so exit only once the output has been flushed
function write(stream: NodeJS.WriteStream, data: string): Promise<void> {
  return new Promise((resolve) => {
    if (!data) return resolve()
    stream.write(data, () => resolve())
  })
}

// The same from an 'exit' listener, where nothing asynchronous runs any more. The pipe is
// non-blocking, so one writeSync() writes only what fits its buffer, and a full one throws EAGAIN
function writeAllSync(fd: number, text: string): void {
  const data = Buffer.from(text)
  let written = 0
  while (written < data.length) {
    try {
      written += fs.writeSync(fd, data, written)
    } catch (err) {
      // Anything else means the stream is gone: nothing left to do while exiting
      if ((err as NodeJS.ErrnoException).code !== 'EAGAIN') return
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1)
    }
  }
}

async function exit(code: number, stdout = '', stderr = ''): Promise<never> {
  await Promise.all([write(process.stdout, stdout), write(process.stderr, stderr)])
  process.exit(code)
}

// Claude Code pipes one JSON event; a broken or malicious upstream can pipe endless bytes.
// Refuse past this instead of buffering until the process dies: the largest real events are
// a few hundred KB, so 10 MiB leaves orders of magnitude of headroom
const STDIN_LIMIT_BYTES = 10 * 1024 * 1024

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    const stdin = process.stdin
    const onData = (chunk: Buffer | string): void => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      total += buffer.length
      if (total > STDIN_LIMIT_BYTES) {
        // Stop reading: the data is unusable anyway, the process fails right after. The error
        // listener stays attached, so the destroy can't surface as an unhandled 'error' event
        stdin.removeListener('data', onData).removeListener('end', onEnd)
        stdin.destroy()
        reject(new Error(`stdin exceeds ${STDIN_LIMIT_BYTES} bytes (10 MiB), expected a hook event JSON`))
        return
      }
      chunks.push(buffer)
    }
    const onEnd = (): void => {
      stdin.removeListener('data', onData).removeListener('end', onEnd).removeListener('error', onError)
      resolve(Buffer.concat(chunks).toString('utf8'))
    }
    const onError = (err: Error): void => {
      stdin.removeListener('data', onData).removeListener('end', onEnd).removeListener('error', onError)
      reject(err)
    }
    stdin.on('data', onData).on('end', onEnd).on('error', onError)
  })
}

// stdin is one JSON event, and both the name and the routing need it: parse it once here, so
// run() and dispatch() never read the same bytes twice
type ParsedInput = { event: unknown } | { error: string }

function parseInput(raw: string): ParsedInput {
  // A BOM (PowerShell pipes add one) isn't JSON whitespace
  const text = raw.replace(/^\uFEFF/, '')
  if (text.trim() === '') return { error: 'stdin is empty, expected the hook event JSON' }
  try {
    return { event: JSON.parse(text) }
  } catch {
    return { error: 'failed to parse stdin JSON' }
  }
}

// The event name for the failure message and the per-event onFailure rules, before the event is
// validated: a scalar, null or a payload without a string hook_event_name names no event
function eventNameOf(event: unknown): string | undefined {
  const name = (event as { hook_event_name?: unknown } | null | undefined)?.hook_event_name
  return typeof name === 'string' ? name : undefined
}

// Bun's console writes to stdout natively, past process.stdout.write. Point the methods that print
// there at a Console that goes through it. A method the script replaced itself is left alone
const STDOUT_CONSOLE_METHODS = [
  'log', 'info', 'debug', 'table', 'dir', 'dirxml', 'group', 'groupCollapsed', 'groupEnd', 'count', 'countReset', 'time', 'timeEnd', 'timeLog',
] as const

function routeConsoleThroughStdout(): () => void {
  // Bun 1.0 has no Console
  if (!process.versions['bun'] || typeof nodeConsole.Console !== 'function') return () => {}
  const routed = new nodeConsole.Console(process.stdout, process.stderr)
  const native = STDOUT_CONSOLE_METHODS
    .map((name) => [name, console[name]] as const)
    .filter(([, method]) => Function.prototype.toString.call(method).includes('[native code]'))
  for (const [name] of native) console[name] = routed[name].bind(routed)
  return () => {
    for (const [name, method] of native) Object.assign(console, { [name]: method })
  }
}

// Anything a handler prints on stdout (console.log) lands next to the JSON output, and Claude Code
// then reads the whole of stdout as plain text: the decision is lost. Hold it back until the result is known
function captureStdout(): () => string {
  const original = process.stdout.write
  const restoreConsole = routeConsoleThroughStdout()
  // Bytes, decoded together at the end: a chunk piped from a child process can end inside a character
  const captured: Buffer[] = []
  process.stdout.write = ((chunk: string | Uint8Array, encoding?: unknown, callback?: unknown): boolean => {
    captured.push(typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8') : Buffer.from(chunk))
    const done = typeof encoding === 'function' ? encoding : callback
    if (typeof done === 'function') process.nextTick(done as () => void)
    return true
  }) as typeof process.stdout.write
  return () => {
    process.stdout.write = original
    restoreConsole()
    return Buffer.concat(captured).toString('utf8')
  }
}

// The library's own stdout wins; what handlers printed moves to stderr. With nothing of its own to
// print, the handlers' text passes through (plain-text stdout is context on SessionStart and others)
function withHandlerOutput(res: HookResult, printed: string, failed: boolean): HookResult {
  if (!printed) return res
  if (!res.stdout && !failed) return { ...res, stdout: printed }
  return { ...res, stderr: `${res.stderr}claude-hook: handler output on stdout moved to stderr to keep the hook output valid:\n${printed}` }
}

/** What a hook run produces: the exit code and the text written to stdout and stderr. */
export interface HookResult {
  /** 0 = success, or a block or deny carried by the JSON on stdout; 1 = non-blocking error; 2 = block. */
  exitCode: 0 | 1 | 2
  /** JSON output, plain text on events that read it (PreCompact, WorktreeCreate), or ''. */
  stdout: string
  /** The block reason or failure message, or ''. */
  stderr: string
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function result(exitCode: 0 | 1 | 2, stdout = '', stderr = ''): HookResult {
  return { exitCode, stdout, stderr }
}

export interface HookOptions {
  /**
   * What happens when a handler throws or stdin isn't valid JSON.
   * `'continue'` (default): exit 1 — a non-blocking error, the action goes ahead.
   * `'block'`: exit 2 — fail closed on events that can block (e.g. PreToolUse). A PermissionRequest
   * is denied and a UserPromptSubmit is blocked through JSON with exit 0. Stop, SubagentStop,
   * TaskCompleted and TeammateIdle still exit 1.
   * Under either value, a `ctx.block()` made before the failure stands (except on those four events),
   * and so does a `deny()` or a decline. The same goes for a handler that calls `process.exit()`.
   */
  onFailure?: 'continue' | 'block'
}

// Exit 2 on these events means "keep working", so failing closed would loop on a handler that
// crashes every time — Claude Code's own onFailure: "block" has no effect on them either
const KEEP_WORKING_EVENTS = new Set(['Stop', 'SubagentStop', 'TaskCompleted', 'TeammateIdle'])

// Events whose block leaves as {"decision":"block","reason":...} with exit 0, the path the docs
// give for them. Exit 2 with blank stdout is read there as a non-blocking error when stderr looks
// like a missing script ("No such file" / "can't open", any case), so the block would be lost.
// For UserPromptSubmit the rule covers plugin hooks only, but nothing in the event says whether
// the hook belongs to a plugin; Claude Code shows `reason` to the user as it shows exit-2 stderr:
// https://code.claude.com/docs/en/hooks.md#exit-code-output
const JSON_BLOCK_EVENTS = new Set([...KEEP_WORKING_EVENTS, 'UserPromptSubmit'])

// Whether the output carries a refusal made through JSON: deny() on PermissionRequest,
// PreSkillShellCommand and PreModelSwitch, decline() on Elicitation, overrideAction('decline') on
// ElicitationResult. On each of these contexts a later handler can't loosen it, so the output that
// holds one is safe to print as it stands
function isDenied(ctx: BaseContext): boolean {
  const specific = ctx._getOutput().hookSpecificOutput
  if (specific === undefined) return false
  if ('permissionDecision' in specific && specific.permissionDecision === 'deny') return true
  if ('decision' in specific && specific.decision.behavior === 'deny') return true
  return 'action' in specific && specific.action === 'decline'
}

function isSerializable(value: unknown): boolean {
  try {
    JSON.stringify(value)
    return true
  } catch {
    return false
  }
}

// The output without the fields JSON can't carry (a BigInt, a circular object), so that one of them
// can't take down the block or denial it sits next to
function serializablePart(output: HookOutput): HookOutput {
  const keep = <T extends object>(fields: T): T =>
    Object.fromEntries(Object.entries(fields).filter(([, value]) => isSerializable(value))) as T
  const { hookSpecificOutput, ...rest } = output
  if (hookSpecificOutput === undefined) return keep(rest)
  return { ...keep(rest), hookSpecificOutput: keep(hookSpecificOutput) }
}

export class HookHandler {
  private registrations: Registration[] = []
  private readonly onFailure: 'continue' | 'block'
  // Whether the last dispatch() ended in fail(): run() then keeps handler output off stdout
  private failed = false
  // The context of the event being dispatched, so a failure run() catches outside the handler chain
  // can see a block() made before it. run() dispatches one event; overlapping dispatch() calls share
  // this field, so they pass their own context to handlerFailed()
  private current: BaseContext | undefined

  constructor(options: HookOptions = {}) {
    this.onFailure = options.onFailure ?? 'continue'
  }

  // A failure with no block() or denial recorded (handlerFailed() covers those).
  // Never prints accumulated output: with exit 1, valid JSON on stdout still applies
  // (an earlier handler's allow() would win), so failure leaves stdout empty or prints only a deny
  // or a block
  private fail(message: string, eventName?: string): HookResult {
    this.failed = true
    const stderr = `claude-hook: ${message}\n`
    if (this.onFailure !== 'block' || (eventName !== undefined && KEEP_WORKING_EVENTS.has(eventName))) {
      return result(1, '', stderr)
    }
    // Exit 2 isn't read as a decision on PermissionRequest: failing closed takes an explicit deny
    if (eventName === 'PermissionRequest') {
      const decision = { behavior: 'deny', message: `claude-hook: ${message}` }
      return result(0, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }), stderr)
    }
    // The keep-working events returned above; what is left of the JSON-block events fails closed
    // the way their block() does
    if (eventName !== undefined && JSON_BLOCK_EVENTS.has(eventName)) {
      return result(0, JSON.stringify({ decision: 'block', reason: `claude-hook: ${message}` }), stderr)
    }
    return result(2, '', stderr)
  }

  // What a block() prints and exits with. `note` is the failure message when the handler failed
  // after blocking; it follows the reason on stderr
  private blocked(ctx: BaseContext, eventName: string, output: HookOutput, note = ''): HookResult {
    if (JSON_BLOCK_EVENTS.has(eventName)) {
      return result(0, JSON.stringify({ ...output, decision: 'block', reason: ctx._getBlockReason() }), note)
    }
    // Claude Code still reads JSON stdout on exit 2 (suppressOriginalPrompt, continue: false,
    // systemMessage...), though no field can turn the block into an allow
    const json = Object.keys(output).length > 0 ? JSON.stringify(output) : ''
    return result(2, json, `${ctx._getBlockReason()}\n${note}`)
  }

  // A handler failed. A block() or a denial it (or an earlier handler) had already recorded stands: the
  // decision was made, and dropping it would let the action through. Not on the keep-working
  // events, where a handler that blocks and crashes every time would keep Claude going
  private handlerFailed(message: string, eventName: string, ctx: BaseContext | undefined): HookResult {
    const refusal = this.refusal(eventName, ctx, `claude-hook: ${message}\n`)
    if (refusal === undefined) return this.fail(message, eventName)
    this.failed = true
    return refusal
  }

  // The block() or denial recorded so far, as it would leave if the handlers had ended there
  private refusal(eventName: string, ctx: BaseContext | undefined, note = ''): HookResult | undefined {
    if (ctx === undefined) return undefined
    if (ctx._isBlocked() && !KEEP_WORKING_EVENTS.has(eventName)) {
      return this.blocked(ctx, eventName, serializablePart(ctx._getOutput()), note)
    }
    // A denial made through JSON: exit 0 with the output that carries it. None of the keep-working
    // events has one
    if (isDenied(ctx)) return result(0, JSON.stringify(serializablePart(ctx._getOutput())), note)
    return undefined
  }

  // A matcher naming exactly one tool (a key of ToolInputMap) types ctx.input for that tool
  on<K extends keyof ToolInputMap>(eventName: 'PreToolUse', matcher: K, handler: Handler<PreToolUseContext<ToolInputMap[K]>>): this
  on<K extends keyof ToolInputMap>(eventName: 'PostToolUse' | 'PostToolUseFailure', matcher: K, handler: Handler<PostToolUseContext<ToolInputMap[K]>>): this
  on<K extends keyof ToolInputMap>(eventName: 'PermissionRequest', matcher: K, handler: Handler<PermissionRequestContext<ToolInputMap[K]>>): this
  on<K extends keyof ToolInputMap>(eventName: 'PermissionDenied', matcher: K, handler: Handler<PermissionDeniedContext<ToolInputMap[K]>>): this
  on(eventName: 'PreToolUse', matcher: string, handler: Handler<PreToolUseContext>): this
  on(eventName: 'PermissionDenied', matcher: string, handler: Handler<PermissionDeniedContext>): this
  on(eventName: 'PermissionRequest', matcher: string, handler: Handler<PermissionRequestContext>): this
  on(eventName: 'PostToolUse' | 'PostToolUseFailure', matcher: string, handler: Handler<PostToolUseContext>): this
  on(eventName: 'PostToolBatch', matcher: string, handler: Handler<PostToolBatchContext>): this
  on(eventName: 'UserPromptSubmit', matcher: string, handler: Handler<UserPromptSubmitContext>): this
  on(eventName: 'UserPromptExpansion', matcher: string, handler: Handler<UserPromptExpansionContext>): this
  on(eventName: 'PreSkillShellCommand', matcher: string, handler: Handler<PreSkillShellCommandContext>): this
  on(eventName: 'Stop' | 'SubagentStop', matcher: string, handler: Handler<StopContext>): this
  on(eventName: 'SubagentStart', matcher: string, handler: Handler<SubagentStartContext>): this
  on(eventName: 'SessionStart', matcher: string, handler: Handler<SessionStartContext>): this
  on(eventName: 'SessionEnd', matcher: string, handler: Handler<SessionEndContext>): this
  on(eventName: 'Interrupt', matcher: string, handler: Handler<InterruptContext>): this
  on(eventName: 'FileChanged', matcher: string, handler: Handler<FileChangedContext>): this
  on(eventName: 'CwdChanged', matcher: string, handler: Handler<CwdChangedContext>): this
  on(eventName: 'ConfigChange', matcher: string, handler: Handler<ConfigChangeContext>): this
  on(eventName: 'TeammateIdle', matcher: string, handler: Handler<TeammateIdleContext>): this
  on(eventName: 'PreCompact', matcher: string, handler: Handler<PreCompactContext>): this
  on(eventName: 'PostCompact', matcher: string, handler: Handler<PostCompactContext>): this
  on(eventName: 'Elicitation', matcher: string, handler: Handler<ElicitationContext>): this
  on(eventName: 'ElicitationResult', matcher: string, handler: Handler<ElicitationResultContext>): this
  on(eventName: 'StopFailure', matcher: string, handler: Handler<StopFailureContext>): this
  on(eventName: 'Notification', matcher: string, handler: Handler<NotificationContext>): this
  on(eventName: 'InstructionsLoaded', matcher: string, handler: Handler<InstructionsLoadedContext>): this
  on(eventName: 'TaskCreated', matcher: string, handler: Handler<TaskCreatedContext>): this
  on(eventName: 'TaskCompleted', matcher: string, handler: Handler<TaskCompletedContext>): this
  on(eventName: 'WorktreeCreate', matcher: string, handler: Handler<WorktreeCreateContext>): this
  on(eventName: 'WorktreeRemove', matcher: string, handler: Handler<WorktreeRemoveContext>): this
  on(eventName: 'Setup', matcher: string, handler: Handler<SetupContext>): this
  on(eventName: 'DirectoryAdded', matcher: string, handler: Handler<DirectoryAddedContext>): this
  on(eventName: 'MessageDisplay', matcher: string, handler: Handler<MessageDisplayContext>): this
  on(eventName: 'PreModelSwitch', matcher: string, handler: Handler<PreModelSwitchContext>): this
  on(eventName: 'PostModelSwitch', matcher: string, handler: Handler<PostModelSwitchContext>): this
  on(eventName: HookEventName, matcher: string, handler: Handler<GenericContext>): this
  /** Every event. A matcher other than '*' is applied to each event's own matcher field. */
  on(eventName: '*', matcher: string, handler: Handler<BaseContext>): this
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(eventName: string, matcher: string, handler: (ctx: any) => void | Promise<void>): this {
    this.registrations.push({ eventName, matcher, handler })
    return this
  }

  /**
   * Runs the matching handlers for one event and returns what `run()` would print and exit with,
   * without touching stdin, stdout or the process — for unit-testing a hook.
   * Accepts the event object or its raw JSON text.
   */
  async dispatch(input: AnyEvent | string): Promise<HookResult> {
    if (typeof input === 'string') {
      const parsed = parseInput(input)
      if ('error' in parsed) return this.fail(parsed.error)
      return this.dispatchEvent(parsed.event)
    }
    return this.dispatchEvent(input)
  }

  // Routing and handlers for an event that is already parsed: run() reuses this instead of
  // handing the raw text to dispatch() and paying for a second JSON.parse
  private async dispatchEvent(parsedEvent: unknown): Promise<HookResult> {
    this.failed = false
    this.current = undefined
    const event = parsedEvent as AnyEvent
    if (typeof event !== 'object' || event === null || typeof event.hook_event_name !== 'string') {
      return this.fail('stdin JSON is not a hook event (no hook_event_name)')
    }

    // Routing reads event fields; keep an unexpected error a HookResult like invalid JSON,
    // never a rejected promise
    let matcherValue: string
    let anyMatcher: boolean
    try {
      matcherValue = getMatcherValue(event as unknown as Record<string, unknown>)
      anyMatcher = ignoresMatcher(event as unknown as Record<string, unknown>)
    } catch (err) {
      return this.fail(`invalid event: ${errorMessage(err)}`)
    }

    // A handler registered by event name ignores its matcher where Claude Code does;
    // a '*' registration keeps filtering on it
    const matching = this.registrations.filter(
      (r) =>
        (r.eventName === event.hook_event_name && anyMatcher) ||
        ((r.eventName === event.hook_event_name || r.eventName === '*') &&
          matchMatcher(matcherValue, r.matcher, event.hook_event_name)),
    )

    if (matching.length === 0) return result(0)

    const ctx = createContext(event)
    this.current = ctx

    for (const reg of matching) {
      try {
        await reg.handler(ctx)
      } catch (err) {
        return this.handlerFailed(`${event.hook_event_name} handler failed: ${errorMessage(err)}`, event.hook_event_name, ctx)
      }
      if (ctx._isBlocked()) break
    }

    try {
      const output = ctx._getOutput()
      if (ctx._isBlocked()) return this.blocked(ctx, event.hook_event_name, output)

      const plain = ctx._getPlainOutput()
      if (plain !== undefined) return result(0, plain)

      return result(0, Object.keys(output).length > 0 ? JSON.stringify(output) : '')
    } catch (err) {
      // Handlers can put any value in the output (modify(), setUpdatedToolOutput()...), also one JSON
      // can't carry: that is a handler failure like a throw, so a block() or a denial still stands
      return this.handlerFailed(`${event.hook_event_name} hook output can't be written as JSON: ${errorMessage(err)}`, event.hook_event_name, ctx)
    }
  }

  /** Reads the event from stdin, dispatches it, prints the output and exits. Call once at the end of your script. */
  async run(): Promise<void> {
    // Capture before reading stdin: anything printed while the event is read (a module-level
    // console.log, an import that logs) would otherwise reach stdout before the JSON decision
    const release = captureStdout()
    let eventName: string | undefined
    let label = 'hook'
    let finished = false
    const finish = (res: HookResult, failed: boolean): Promise<never> => {
      finished = true
      const { exitCode, stdout, stderr } = withHandlerOutput(res, release(), failed)
      return exit(exitCode, stdout, stderr)
    }
    // Failures dispatch() can't see, which would otherwise end the process with exit 0 and no output,
    // or with a stack trace and exit 1 whatever onFailure says
    const abort = (message: string): void => {
      if (!finished) void finish(eventName === undefined ? this.fail(message) : this.handlerFailed(message, eventName, this.current), true)
    }
    // The script itself can fail while stdin is still being read (a config promise that rejects, a
    // throw after run()). How to fail depends on the event, so keep the first error until it is known
    let reading = true
    let scriptError: string | undefined
    const onError = (err: unknown): void => {
      if (reading) scriptError ??= errorMessage(err)
      else abort(`${label} handler failed: ${errorMessage(err)}`)
    }
    process.on('uncaughtException', onError)
    process.on('unhandledRejection', onError)

    // A script or handler that calls process.exit() itself still gets what it printed onto stdout.
    // A block() or a denial made before that stands, whatever exit code was passed
    process.on('exit', () => {
      if (finished) return
      finished = true
      const printed = release()
      const refusal = eventName === undefined ? undefined : this.refusal(eventName, this.current)
      if (refusal !== undefined) process.exitCode = refusal.exitCode
      const { stdout, stderr } = refusal === undefined ? result(0, printed) : withHandlerOutput(refusal, printed, true)
      writeAllSync(1, stdout)
      writeAllSync(2, stderr)
      // Bun 1.2.0 ignores exitCode here. Node doesn't, and this would skip the exit listeners after this one
      if (refusal !== undefined && process.versions['bun']) process.exit(refusal.exitCode)
    })

    let raw: string
    try {
      raw = await readStdin()
    } catch (err) {
      const { exitCode, stdout, stderr } = this.fail(`failed to read stdin: ${errorMessage(err)}`)
      // Restore stdout; there is no valid output to keep, so the captured text is dropped
      finished = true
      release()
      return exit(exitCode, stdout, stderr)
    }

    // Parse once: the name feeds the failure message and the onFailure rules, and the parsed
    // event goes straight to routing — no second JSON.parse of the same text
    const parsed = parseInput(raw)
    eventName = eventNameOf('error' in parsed ? undefined : parsed.event)
    label = eventName ?? 'hook'
    reading = false
    if (scriptError !== undefined) return finish(this.fail(`hook script failed: ${scriptError}`, eventName), true)
    // The event loop ran dry while a handler was still pending: a promise it awaits never settles
    process.on('beforeExit', () => abort(`${label} handler never finished: a promise it awaits never settles`))

    const res = 'error' in parsed ? this.fail(parsed.error) : await this.dispatchEvent(parsed.event)
    // One turn of the event loop, so a rejection nobody awaited surfaces before the result is final
    await new Promise((resolve) => setImmediate(resolve))
    if (finished) return
    return finish(res, this.failed)
  }
}

export function createHook(options?: HookOptions): HookHandler {
  return new HookHandler(options)
}
