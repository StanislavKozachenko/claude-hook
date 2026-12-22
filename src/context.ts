import * as fs from 'fs'
import type {
  AnyEvent,
  PreToolUseEvent,
  PostToolUseEvent,
  PostToolUseFailureEvent,
  PostToolBatchEvent,
  PostToolBatchToolCall,
  UserPromptSubmitEvent,
  UserPromptAttachment,
  UserPromptExpansionEvent,
  PreSkillShellCommandEvent,
  SessionStartEvent,
  SessionEndEvent,
  ExitReason,
  StopEvent,
  StopFailureEvent,
  InterruptEvent,
  SDKAssistantMessageError,
  BackgroundTaskSummary,
  SessionCronSummary,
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
  NotificationType,
  InstructionsLoadedEvent,
  SetupEvent,
  DirectoryAddedEvent,
  MessageDisplayEvent,
  PreModelSwitchEvent,
  PostModelSwitchEvent,
  TaskCreatedEvent,
  TaskCompletedEvent,
  WorktreeCreateEvent,
  WorktreeRemoveEvent,
  HookOutput,
  HookEventName,
  ToolInput,
  PermissionUpdate,
  PermissionRequestEvent,
  PermissionDeniedEvent,
  McpServerProvenance,
  PermissionMode,
  PermissionDecision,
  PermissionRequestDecision,
} from './types.js'

// Claude Code runs CLAUDE_ENV_FILE as shell code before each Bash command, and (v2.1.296+)
// copies it into PowerShell commands only if every line is a plain assignment — so values
// outside the plain-unquoted set are single-quoted, with ' written as '"'"'
function appendEnvVar(key: string, value: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
    throw new Error(`claude-hook: invalid environment variable name: ${JSON.stringify(key)}`)
  }
  // Claude Code reads CLAUDE_ENV_FILE line by line (v2.1.296+ also copies it into PowerShell
  // commands) and drops the file when a line is not a plain assignment. A value spanning lines
  // produces such a line and breaks every variable in the file; NUL cannot be represented at all.
  // The single-quote escaping below already keeps the value inside its quotes
  if (/[\r\n\0]/.test(value)) {
    throw new Error('claude-hook: environment variable value must be a single line: CLAUDE_ENV_FILE is read line by line, so a newline or NUL breaks every variable in the file')
  }
  const envFile = process.env['CLAUDE_ENV_FILE']
  if (!envFile) return
  const quoted = /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'"'"'`)}'`
  fs.appendFileSync(envFile, `export ${key}=${quoted}\n`)
}

// Claude Code resolves conflicting decisions from several hooks as deny > defer > ask > allow
// (deny is block(), which ends the chain). Handlers on one ctx follow the same rule, so a
// later handler's allow() can't override an earlier handler's ask()
const DECISION_RANK: Record<PermissionDecision, number> = { allow: 0, ask: 1, defer: 2, deny: 3 }

function outranks(current: PermissionDecision | undefined, next: PermissionDecision): boolean {
  return current !== undefined && DECISION_RANK[current] > DECISION_RANK[next]
}

export class BaseContext {
  readonly event: AnyEvent
  protected _output: HookOutput = {}
  protected _blocked = false
  protected _blockReason = ''
  // Plain-text stdout for events that read it instead of JSON (PreCompact instructions)
  protected _plainOutput: string | undefined

  constructor(event: AnyEvent) {
    this.event = event
  }

  get sessionId(): string { return this.event.session_id }
  get cwd(): string { return this.event.cwd }
  get transcriptPath(): string { return this.event.transcript_path }
  get hookEventName(): HookEventName { return this.event.hook_event_name }
  /** Present only when the hook fires inside a subagent or an in-process teammate — use it to tell their calls from main-thread calls. */
  get agentId(): string | undefined { return this.event.agent_id }
  /** Present inside a subagent, or on the main thread of a `--agent` session. */
  get agentType(): string | undefined { return this.event.agent_type }
  get promptId(): string | undefined { return this.event.prompt_id }
  get effort(): { level: string } | undefined { return this.event.effort }
  get scratchpadDir(): string | undefined { return this.event.scratchpad_dir }
  get permissionMode(): PermissionMode | undefined { return this.event.permission_mode }
  /** ID of the model in use, e.g. `claude-opus-4-6[1m]`; inside a subagent, the subagent's model. Present on tool, permission and Stop events (Claude Code v2.1.345+), and on `SessionStart` when known. */
  get model(): string | undefined { return this.event.model }
  /** Size of the model's context window in tokens. Present on the same events as `model`, except `SessionStart`. */
  get contextWindow(): { context_window_size: number } | undefined { return this.event.context_window }

  /** OSC 0/1/2/9/99/777 or BEL only — anything else is dropped by Claude Code. Works even on events that discard systemMessage (e.g. Notification, StopFailure). */
  setTerminalSequence(sequence: string): void {
    this._output.terminalSequence = sequence
  }

  /** Warning shown to the user. Discarded by some events (e.g. Setup, SessionEnd, PreCompact, ConfigChange). */
  setSystemMessage(message: string): void {
    this._output.systemMessage = message
  }

  /**
   * Sets `continue: false` — Claude stops processing after the hook runs; `stopReason` is shown to the user.
   * It doesn't block a `PreToolUse` call: also call `block()` for that. On `TeammateIdle`/`TaskCompleted`
   * the teammate goes idle instead (ignored when a `TaskUpdate` call fired `TaskCompleted`).
   */
  halt(stopReason?: string): void {
    this._output.continue = false
    if (stopReason !== undefined) this._output.stopReason = stopReason
  }

  // The output is a discriminated union on hookEventName: reading a field back means narrowing to
  // the members that carry it first
  protected currentAdditionalContext(): string | undefined {
    const output = this._output.hookSpecificOutput
    return output !== undefined && 'additionalContext' in output ? output.additionalContext : undefined
  }

  protected currentPermissionDecision(): PermissionDecision | undefined {
    const output = this._output.hookSpecificOutput
    return output !== undefined && 'permissionDecision' in output ? output.permissionDecision : undefined
  }

  protected currentDecision(): PermissionRequestDecision | undefined {
    const output = this._output.hookSpecificOutput
    return output !== undefined && 'decision' in output ? output.decision : undefined
  }

  protected currentAction(): 'accept' | 'decline' | 'cancel' | undefined {
    const output = this._output.hookSpecificOutput
    return output !== undefined && 'action' in output ? output.action : undefined
  }

  // Every handler matching an event shares one ctx — append so each one's context survives
  protected appendContext(text: string): string {
    const previous = this.currentAdditionalContext()
    return previous === undefined ? text : `${previous}\n${text}`
  }

  _isBlocked(): boolean { return this._blocked }
  _getBlockReason(): string { return this._blockReason }
  _getOutput(): HookOutput { return this._output }
  _getPlainOutput(): string | undefined { return this._plainOutput }
}

export class PreToolUseContext<T extends ToolInput = ToolInput> extends BaseContext {
  declare readonly event: PreToolUseEvent

  constructor(event: PreToolUseEvent) { super(event) }

  get toolName(): string { return this.event.tool_name }
  get input(): T { return this.event.tool_input as T }
  get permissionSuggestions(): PermissionUpdate[] | undefined {
    return (this.event as unknown as { permission_suggestions?: PermissionUpdate[] }).permission_suggestions
  }

  get toolUseId(): string { return this.event.tool_use_id }
  get mcpServer(): McpServerProvenance | undefined { return this.event.mcp_server }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  /** Skip the permission prompt. `reason` goes to the debug log only. */
  allow(reason?: string): void {
    this.setPermissionDecision('allow', reason)
  }

  /** Force the permission prompt. `reason` is shown to the user in the prompt. */
  ask(reason?: string): void {
    this.setPermissionDecision('ask', reason)
  }

  /** End the turn with `stop_reason: "tool_deferred"` so a `claude -p` host can resume later. Ignored in interactive sessions. */
  defer(reason?: string): void {
    this.setPermissionDecision('defer', reason)
  }

  private setPermissionDecision(decision: PermissionDecision, reason: string | undefined): void {
    if (outranks(this.currentPermissionDecision(), decision)) return
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: this.event.hook_event_name,
      permissionDecision: decision,
      permissionDecisionReason: reason,
    }
  }

  modify(newInput: Record<string, unknown>): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: this.event.hook_event_name,
      updatedInput: newInput,
    }
  }

  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: this.event.hook_event_name,
      additionalContext: this.appendContext(text),
    }
  }
}

/**
 * PermissionDenied fires after auto mode has already denied the tool call: it can't block,
 * allow or rewrite anything. Its only output is `retry` — a note telling Claude it may try again.
 */
export class PermissionDeniedContext<T extends ToolInput = ToolInput> extends BaseContext {
  declare readonly event: PermissionDeniedEvent

  constructor(event: PermissionDeniedEvent) { super(event) }

  get toolName(): string { return this.event.tool_name }
  get input(): T { return this.event.tool_input as T }
  get toolUseId(): string { return this.event.tool_use_id }
  /** Why auto mode denied it, e.g. `[Data Exfiltration]` */
  get reason(): string { return this.event.reason }
  get mcpServer(): McpServerProvenance | undefined { return this.event.mcp_server }

  /** Tell Claude it may retry the call. The denial itself stands; ignored when the classifier gave no verdict. */
  retry(): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'PermissionDenied',
      retry: true,
    }
  }
}

/**
 * PermissionRequest has its own output contract: exit code 2 (`.block()`) is not honored for
 * this event, and Claude Code reads a nested `decision` object, not the flat `permissionDecision`
 * field PreToolUseContext uses — confirmed against both the SDK types and the official hooks docs.
 */
export class PermissionRequestContext<T extends ToolInput = ToolInput> extends BaseContext {
  declare readonly event: PermissionRequestEvent

  constructor(event: PermissionRequestEvent) { super(event) }

  get toolName(): string { return this.event.tool_name }
  get input(): T { return this.event.tool_input as T }
  get permissionSuggestions(): PermissionUpdate[] | undefined { return this.event.permission_suggestions }
  get mcpServer(): McpServerProvenance | undefined { return this.event.mcp_server }

  /** Grants the permission. Ignored after a `deny()`: a later handler can't loosen an earlier one's verdict. */
  allow(options?: { updatedInput?: Record<string, unknown>; updatedPermissions?: PermissionUpdate[] }): void {
    if (this.currentDecision()?.behavior === 'deny') return
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow', ...options },
    }
  }

  deny(message?: string, options?: { interrupt?: boolean }): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'deny', message, interrupt: options?.interrupt },
    }
  }
}

export class PostToolUseContext<T extends ToolInput = ToolInput> extends BaseContext {
  declare readonly event: PostToolUseEvent | PostToolUseFailureEvent

  constructor(event: PostToolUseEvent | PostToolUseFailureEvent) { super(event) }

  get toolName(): string { return this.event.tool_name }
  get input(): T { return this.event.tool_input as T }
  get output(): unknown { return 'tool_response' in this.event ? this.event.tool_response : undefined }
  get error(): string | undefined { return 'error' in this.event ? this.event.error : undefined }
  get isInterrupt(): boolean | undefined { return 'is_interrupt' in this.event ? this.event.is_interrupt : undefined }
  get durationMs(): number | undefined { return this.event.duration_ms }
  get mcpServer(): McpServerProvenance | undefined { return this.event.mcp_server }

  /**
   * Exit 2: Claude sees `reason` next to the tool result, as a hook error. The tool has already run
   * (or failed), so nothing is undone and Claude still gets the original output.
   */
  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  addContext(text: string): void {
    this.write({ additionalContext: this.appendContext(text) })
  }

  /** `PostToolUse` only — ignored on `PostToolUseFailure`. Seen by the auto-mode permission classifier. */
  setClassifierContext(text: string): void {
    this.write({ classifierContext: text })
  }

  /** Replaces the tool output sent to the model. `PostToolUse` only — a failed call's output can't be rewritten. */
  setUpdatedToolOutput(output: unknown): void {
    this.write({ updatedToolOutput: output })
  }

  /** Same as `setUpdatedToolOutput()`, MCP tools only. `PostToolUse` only. */
  setUpdatedMCPToolOutput(output: unknown): void {
    this.write({ updatedMCPToolOutput: output })
  }

  // PostToolUse and PostToolUseFailure are separate members of HookSpecificOutput: an object that
  // carries the union of both names belongs to neither, so the running event picks the member.
  // Dropping the previous name keeps `hookEventName` first in the printed JSON, as it was
  private write(fields: {
    additionalContext?: string
    classifierContext?: string
    updatedToolOutput?: unknown
    updatedMCPToolOutput?: unknown
  }): void {
    const merged: { hookEventName?: string; [field: string]: unknown } = { ...this._output.hookSpecificOutput, ...fields }
    const { hookEventName: _previous, ...rest } = merged
    this._output.hookSpecificOutput = this.event.hook_event_name === 'PostToolUse'
      ? { hookEventName: 'PostToolUse', ...rest }
      : { hookEventName: 'PostToolUseFailure', ...rest }
  }
}

export class UserPromptSubmitContext extends BaseContext {
  declare readonly event: UserPromptSubmitEvent

  constructor(event: UserPromptSubmitEvent) { super(event) }

  get prompt(): string { return this.event.prompt }
  get source(): 'user' | 'sdk' | 'system' | 'loop_wakeup' | 'schedule_wakeup' | 'poll_event' | undefined { return this.event.source }
  get sessionTitle(): string | undefined { return this.event.session_title }
  /** Images and documents sent with the prompt; `undefined` before Claude Code v2.1.348. Files referenced with `@` aren't listed. */
  get attachments(): UserPromptAttachment[] | undefined { return this.event.attachments }

  /**
   * Rejects the prompt; `reason` is shown to the user. Printed as `{"decision":"block","reason":...}`
   * with exit 0, not exit 2 — `dispatch()` resolves with `exitCode: 0` and the decision in `stdout`.
   */
  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'UserPromptSubmit',
      additionalContext: this.appendContext(text),
    }
  }

  setTitle(title: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'UserPromptSubmit',
      sessionTitle: title,
    }
  }

  suppressOriginalPrompt(): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'UserPromptSubmit',
      suppressOriginalPrompt: true,
    }
  }
}

export class UserPromptExpansionContext extends BaseContext {
  declare readonly event: UserPromptExpansionEvent

  constructor(event: UserPromptExpansionEvent) { super(event) }

  get expansionType(): 'slash_command' | 'mcp_prompt' { return this.event.expansion_type }
  get commandName(): string { return this.event.command_name }
  get commandArgs(): string { return this.event.command_args }
  get commandSource(): string | undefined { return this.event.command_source }
  get prompt(): string { return this.event.prompt }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'UserPromptExpansion',
      additionalContext: this.appendContext(text),
    }
  }

  /**
   * @deprecated Claude Code ignores `sessionTitle` on `UserPromptExpansion`. `UserPromptSubmit` also
   * fires for slash commands — call `setTitle()` there. Will be removed in the next major.
   */
  setTitle(title: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'UserPromptExpansion',
      sessionTitle: title,
    }
  }

  suppressOriginalPrompt(): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'UserPromptExpansion',
      suppressOriginalPrompt: true,
    }
  }
}

/**
 * PreSkillShellCommand fires before a skill's injected shell command runs. The hook can keep the
 * command from running — via `block()` or the JSON decisions `deny()`/`ask()`/`defer()` — but
 * Claude Code has no way to approve or rewrite the command from here, so there is no `allow()`
 * or `modify()`.
 */
export class PreSkillShellCommandContext extends BaseContext {
  declare readonly event: PreSkillShellCommandEvent

  constructor(event: PreSkillShellCommandEvent) { super(event) }

  /** The tool that runs the command */
  get toolName(): 'Bash' | 'PowerShell' { return this.event.tool_name }
  /** The shell command as it would run */
  get command(): string { return this.event.tool_input.command }
  get toolUseId(): string { return this.event.tool_use_id }
  /** Skill or command that is loading, e.g. `pr-summary` or `my-plugin:deploy` */
  get commandName(): string { return this.event.command_name }
  get commandSource(): string | undefined { return this.event.command_source }
  get invokedBy(): 'user' | 'claude' | 'other' { return this.event.invoked_by }

  /** The command doesn't run; the skill still loads, and Claude reads `[not run: blocked by hook: <reason>]` in its place. */
  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  /**
   * JSON path: the command doesn't run, the skill still loads, and Claude reads
   * `[not run: blocked by hook: <reason>]` in place of the command's output. Unlike `block()`
   * (exit 2), the decision rides the JSON output, so other JSON fields survive next to it.
   */
  deny(reason?: string): void {
    this.setPermissionDecision('deny', reason)
  }

  /** JSON path with the same effect as `deny()`: the command doesn't run. Claude Code blocks `ask` decisions here — nothing prompts the user, unlike on `PreToolUse`. */
  ask(reason?: string): void {
    this.setPermissionDecision('ask', reason)
  }

  /** JSON path with the same effect as `deny()`: the command doesn't run. Claude Code blocks `defer` decisions here — nothing is resumed later, unlike on `PreToolUse`. */
  defer(reason?: string): void {
    this.setPermissionDecision('defer', reason)
  }

  // deny > defer > ask, the same resolution Claude Code applies across hooks: a later, weaker
  // decision from another handler on the same ctx can't loosen an earlier one's verdict
  private setPermissionDecision(decision: 'deny' | 'ask' | 'defer', reason: string | undefined): void {
    if (outranks(this.currentPermissionDecision(), decision)) return
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'PreSkillShellCommand',
      permissionDecision: decision,
      permissionDecisionReason: reason,
    }
  }
}

export class StopContext extends BaseContext {
  declare readonly event: StopEvent | SubagentStopEvent

  constructor(event: StopEvent | SubagentStopEvent) { super(event) }

  get lastAssistantMessage(): string | undefined { return this.event.last_assistant_message }
  /**
   * `true` when Claude (or the subagent) is already continuing because a stop hook blocked. Check it
   * before `block()`, so a condition that never resolves doesn't keep the turn going until Claude
   * Code's cap on consecutive continuations ends it.
   */
  get stopHookActive(): boolean { return this.event.stop_hook_active }
  get agentId(): string | undefined { return (this.event as unknown as { agent_id?: string }).agent_id }
  get agentType(): string | undefined { return (this.event as unknown as { agent_type?: string }).agent_type }
  get agentTranscriptPath(): string | undefined {
    return (this.event as unknown as { agent_transcript_path?: string }).agent_transcript_path
  }
  get backgroundTasks(): BackgroundTaskSummary[] | undefined {
    return (this.event as unknown as { background_tasks?: BackgroundTaskSummary[] }).background_tasks
  }
  get sessionCrons(): SessionCronSummary[] | undefined {
    return (this.event as unknown as { session_crons?: SessionCronSummary[] }).session_crons
  }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: this.event.hook_event_name,
      additionalContext: this.appendContext(text),
    }
  }
}

export class SessionStartContext extends BaseContext {
  declare readonly event: SessionStartEvent

  constructor(event: SessionStartEvent) { super(event) }

  get source(): 'startup' | 'resume' | 'clear' | 'compact' | 'fork' { return this.event.source }
  get sessionTitle(): string | undefined { return this.event.session_title }
  get secondsSinceLastResponse(): number | undefined { return this.event.seconds_since_last_response }
  get contextTokens(): number | undefined { return this.event.context_tokens }
  get promptCacheLikelyExpired(): boolean | undefined { return this.event.prompt_cache_likely_expired }
  get estimatedCacheWriteUsd(): number | undefined { return this.event.estimated_cache_write_usd }

  setEnv(key: string, value: string): void {
    appendEnvVar(key, value)
  }

  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'SessionStart',
      additionalContext: this.appendContext(text),
    }
  }

  setInitialUserMessage(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'SessionStart',
      initialUserMessage: text,
    }
  }

  setTitle(title: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'SessionStart',
      sessionTitle: title,
    }
  }

  setWatchPaths(paths: string[]): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'SessionStart',
      watchPaths: paths,
    }
  }

  reloadSkills(): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'SessionStart',
      reloadSkills: true,
    }
  }
}

export class FileChangedContext extends BaseContext {
  declare readonly event: FileChangedEvent

  constructor(event: FileChangedEvent) { super(event) }

  get filePath(): string { return this.event.file_path }
  get changeType(): 'change' | 'add' | 'unlink' { return this.event.event }

  setEnv(key: string, value: string): void {
    appendEnvVar(key, value)
  }

  setWatchPaths(paths: string[]): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'FileChanged',
      watchPaths: paths,
    }
  }
}

export class CwdChangedContext extends BaseContext {
  declare readonly event: CwdChangedEvent

  constructor(event: CwdChangedEvent) { super(event) }

  get oldCwd(): string { return this.event.old_cwd }
  get newCwd(): string { return this.event.new_cwd }

  setEnv(key: string, value: string): void {
    appendEnvVar(key, value)
  }

  setWatchPaths(paths: string[]): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'CwdChanged',
      watchPaths: paths,
    }
  }
}

export class ElicitationContext extends BaseContext {
  declare readonly event: ElicitationEvent

  constructor(event: ElicitationEvent) { super(event) }

  get mcpServerName(): string { return this.event.mcp_server_name }
  get message(): string { return this.event.message }
  get mode(): 'form' | 'url' | undefined { return this.event.mode }
  get url(): string | undefined { return this.event.url }
  get elicitationId(): string | undefined { return this.event.elicitation_id }
  get requestedSchema(): Record<string, unknown> | undefined { return this.event.requested_schema }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  accept(content?: Record<string, unknown>): void {
    if (this.declined()) return
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'Elicitation',
      action: 'accept',
      content,
    }
  }

  decline(): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'Elicitation',
      action: 'decline',
      content: undefined,
    }
  }

  // Claude Code lets a decline from one hook override another's accept or cancel — handlers do the same
  private declined(): boolean {
    return this.currentAction() === 'decline'
  }

  cancel(): void {
    if (this.declined()) return
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'Elicitation',
      action: 'cancel',
      // An earlier accept() left its form values here: a cancel carries none
      content: undefined,
    }
  }
}

export class StopFailureContext extends BaseContext {
  declare readonly event: StopFailureEvent

  constructor(event: StopFailureEvent) { super(event) }

  get error(): SDKAssistantMessageError { return this.event.error }
  get errorDetails(): string | undefined { return this.event.error_details }
  get lastAssistantMessage(): string | undefined { return this.event.last_assistant_message }
}

/**
 * Interrupt fires when an interrupt ends the main conversation's turn. Its output is ignored,
 * so the context is read-only — no `block()` and no setters. The matcher filters on `source`.
 */
export class InterruptContext extends BaseContext {
  declare readonly event: InterruptEvent

  constructor(event: InterruptEvent) { super(event) }

  /** Who stopped the turn */
  get source(): 'user' | 'session' | 'system' { return this.event.source }
  /** What ended the turn */
  get reason(): 'stop' | 'permission_denied' | 'rewind' | 'other' { return this.event.reason }
  /** How the stop arrived, where that is known */
  get via(): 'terminal' | 'client' | undefined { return this.event.via }
}

export class ElicitationResultContext extends BaseContext {
  declare readonly event: ElicitationResultEvent

  constructor(event: ElicitationResultEvent) { super(event) }

  get mcpServerName(): string { return this.event.mcp_server_name }
  get elicitationId(): string | undefined { return this.event.elicitation_id }
  get mode(): 'form' | 'url' | undefined { return this.event.mode }
  get action(): 'accept' | 'decline' | 'cancel' { return this.event.action }
  get content(): Record<string, unknown> | undefined { return this.event.content }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  /**
   * Replaces the user's response before it reaches the MCP server. The last call wins, except that
   * a `'decline'` stands: a later handler's `'accept'` or `'cancel'` is ignored, the way Claude Code
   * lets a decline from one hook override another hook's accept or cancel.
   */
  overrideAction(action: 'accept' | 'decline' | 'cancel', content?: Record<string, unknown>): void {
    if (action !== 'decline' && this.currentAction() === 'decline') return
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'ElicitationResult',
      action,
      content,
    }
  }
}

export class NotificationContext extends BaseContext {
  declare readonly event: NotificationEvent

  constructor(event: NotificationEvent) { super(event) }

  get notificationType(): NotificationType { return this.event.notification_type }
  get message(): string { return this.event.message }
  get title(): string | undefined { return this.event.title }

  /**
   * @deprecated Claude Code doesn't pass `additionalContext` from a Notification hook to Claude, so
   * this has no effect. Will be removed in the next major.
   */
  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'Notification',
      additionalContext: this.appendContext(text),
    }
  }
}

export class InstructionsLoadedContext extends BaseContext {
  declare readonly event: InstructionsLoadedEvent

  constructor(event: InstructionsLoadedEvent) { super(event) }

  get filePath(): string { return this.event.file_path }
  get memoryType(): 'User' | 'Project' | 'Local' | 'Managed' { return this.event.memory_type }
  get loadReason(): 'session_start' | 'nested_traversal' | 'path_glob_match' | 'include' | 'compact' { return this.event.load_reason }
  get globs(): string[] | undefined { return this.event.globs }
  get triggerFilePath(): string | undefined { return this.event.trigger_file_path }
  get parentFilePath(): string | undefined { return this.event.parent_file_path }
}

export class SetupContext extends BaseContext {
  declare readonly event: SetupEvent

  constructor(event: SetupEvent) { super(event) }

  get trigger(): 'init' | 'maintenance' { return this.event.trigger }

  setEnv(key: string, value: string): void {
    appendEnvVar(key, value)
  }
}

export class DirectoryAddedContext extends BaseContext {
  declare readonly event: DirectoryAddedEvent

  constructor(event: DirectoryAddedEvent) { super(event) }

  get directory(): string { return this.event.directory }
  get source(): 'slash_command' | 'register_repo_root' { return this.event.source }
}

export class MessageDisplayContext extends BaseContext {
  declare readonly event: MessageDisplayEvent

  constructor(event: MessageDisplayEvent) { super(event) }

  get turnId(): string { return this.event.turn_id }
  get messageId(): string { return this.event.message_id }
  get index(): number { return this.event.index }
  get final(): boolean { return this.event.final }
  get delta(): string { return this.event.delta }

  setDisplayContent(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'MessageDisplay',
      displayContent: text,
    }
  }
}

export class PreModelSwitchContext extends BaseContext {
  declare readonly event: PreModelSwitchEvent

  constructor(event: PreModelSwitchEvent) { super(event) }

  get fromModel(): string { return this.event.from_model }
  get toModel(): string { return this.event.to_model }
  get requestedModel(): string | null { return this.event.requested_model }
  get source(): 'command' | 'picker' | 'sdk' { return this.event.source }
  get contextTokens(): number { return this.event.context_tokens }
  get promptCacheWarm(): boolean { return this.event.prompt_cache_warm }
  get cacheTtl(): '5m' | '1h' { return this.event.cache_ttl }
  get estimatedCacheWriteUsd(): number { return this.event.estimated_cache_write_usd }
  get pricing(): 'configured' | 'catalog' | 'default' { return this.event.pricing }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  /** Skip the interactive cache-miss confirm. */
  allow(reason?: string): void {
    this.setPermissionDecision('allow', reason)
  }

  /** Force the confirm prompt. `reason` is shown to the user. */
  ask(reason?: string): void {
    this.setPermissionDecision('ask', reason)
  }

  /** Deny the switch: it doesn't happen. `reason` is shown to the user; a later `allow()`/`ask()` can't undo it. */
  deny(reason?: string): void {
    this.setPermissionDecision('deny', reason)
  }

  private setPermissionDecision(decision: 'allow' | 'ask' | 'deny', reason: string | undefined): void {
    if (outranks(this.currentPermissionDecision(), decision)) return
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'PreModelSwitch',
      permissionDecision: decision,
      permissionDecisionReason: reason,
    }
  }
}

export class PostModelSwitchContext extends BaseContext {
  declare readonly event: PostModelSwitchEvent

  constructor(event: PostModelSwitchEvent) { super(event) }

  get fromModel(): string { return this.event.from_model }
  get toModel(): string { return this.event.to_model }
  get requestedModel(): string | null { return this.event.requested_model }
  get source(): 'command' | 'picker' | 'sdk' | 'auto' | 'resume' { return this.event.source }
  get contextTokens(): number { return this.event.context_tokens }
  get promptCacheWarm(): boolean { return this.event.prompt_cache_warm }
  get cacheTtl(): '5m' | '1h' { return this.event.cache_ttl }
  get estimatedCacheWriteUsd(): number { return this.event.estimated_cache_write_usd }
  get pricing(): 'configured' | 'catalog' | 'default' { return this.event.pricing }

  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'PostModelSwitch',
      additionalContext: this.appendContext(text),
    }
  }
}

export class TaskCreatedContext extends BaseContext {
  declare readonly event: TaskCreatedEvent

  constructor(event: TaskCreatedEvent) { super(event) }

  get taskId(): string { return this.event.task_id }
  get taskSubject(): string { return this.event.task_subject }
  get taskDescription(): string | undefined { return this.event.task_description }
  get teammateName(): string | undefined { return this.event.teammate_name }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }
}

export class TaskCompletedContext extends BaseContext {
  declare readonly event: TaskCompletedEvent

  constructor(event: TaskCompletedEvent) { super(event) }

  get taskId(): string { return this.event.task_id }
  get taskSubject(): string { return this.event.task_subject }
  get taskDescription(): string | undefined { return this.event.task_description }
  get teammateName(): string | undefined { return this.event.teammate_name }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }
}

export class WorktreeCreateContext extends BaseContext {
  declare readonly event: WorktreeCreateEvent

  constructor(event: WorktreeCreateEvent) { super(event) }

  get name(): string { return this.event.name }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  /**
   * Reports the worktree you created. Printed as plain-text stdout — a command hook can't return
   * JSON here, Claude Code reads stdout as the path. When set, JSON output such as
   * `setSystemMessage()` is not printed. Relative paths resolve against the hook's cwd.
   */
  provideWorktreePath(path: string): void {
    this._plainOutput = path
  }
}

export class WorktreeRemoveContext extends BaseContext {
  declare readonly event: WorktreeRemoveEvent

  constructor(event: WorktreeRemoveEvent) { super(event) }

  get worktreePath(): string { return this.event.worktree_path }

  /**
   * Keep the worktree: exit 2 fails the removal as long as the directory still exists, with no git fallback.
   * `reason` goes to the debug log (and is quoted in agent view when deleting a background session).
   */
  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }
}

export class SessionEndContext extends BaseContext {
  declare readonly event: SessionEndEvent

  constructor(event: SessionEndEvent) { super(event) }

  get reason(): ExitReason { return this.event.reason }
}

export class SubagentStartContext extends BaseContext {
  declare readonly event: SubagentStartEvent

  constructor(event: SubagentStartEvent) { super(event) }

  get agentId(): string { return this.event.agent_id }
  get agentType(): string { return this.event.agent_type }

  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'SubagentStart',
      additionalContext: this.appendContext(text),
    }
  }
}

export class ConfigChangeContext extends BaseContext {
  declare readonly event: ConfigChangeEvent

  constructor(event: ConfigChangeEvent) { super(event) }

  get source(): 'user_settings' | 'project_settings' | 'local_settings' | 'policy_settings' | 'skills' { return this.event.source }
  get filePath(): string | undefined { return this.event.file_path }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }
}

export class TeammateIdleContext extends BaseContext {
  declare readonly event: TeammateIdleEvent

  constructor(event: TeammateIdleEvent) { super(event) }

  get teammateName(): string { return this.event.teammate_name }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }
}

export class PreCompactContext extends BaseContext {
  declare readonly event: PreCompactEvent

  constructor(event: PreCompactEvent) { super(event) }

  get trigger(): 'manual' | 'auto' { return this.event.trigger }
  get customInstructions(): string | null { return this.event.custom_instructions }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  /**
   * Instructions for the compaction summary, e.g. what to preserve. Printed as plain-text stdout
   * (Claude Code cuts it at 10,000 characters); repeated calls append. When set, JSON output such
   * as `setTerminalSequence()` is not printed — Claude Code discards PreCompact's other JSON fields.
   */
  addInstructions(text: string): void {
    this._plainOutput = this._plainOutput === undefined ? text : `${this._plainOutput}\n${text}`
  }
}

export class PostCompactContext extends BaseContext {
  declare readonly event: PostCompactEvent

  constructor(event: PostCompactEvent) { super(event) }

  get trigger(): 'manual' | 'auto' { return this.event.trigger }
  get compactSummary(): string { return this.event.compact_summary }
}

export class PostToolBatchContext extends BaseContext {
  declare readonly event: PostToolBatchEvent

  constructor(event: PostToolBatchEvent) { super(event) }

  get toolCalls(): PostToolBatchToolCall[] { return this.event.tool_calls }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }

  /** Injected once before the next model call. */
  addContext(text: string): void {
    this._output.hookSpecificOutput = {
      ...this._output.hookSpecificOutput,
      hookEventName: 'PostToolBatch',
      additionalContext: this.appendContext(text),
    }
  }
}

export class GenericContext extends BaseContext {
  constructor(event: AnyEvent) { super(event) }

  block(reason: string): void {
    this._blocked = true
    this._blockReason = reason
  }
}
