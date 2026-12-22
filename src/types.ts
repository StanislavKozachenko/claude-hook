export type HookEventName =
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PostToolUseFailure'
  | 'PostToolBatch'
  | 'PermissionRequest'
  | 'PermissionDenied'
  | 'UserPromptSubmit'
  | 'UserPromptExpansion'
  | 'PreSkillShellCommand'
  | 'SessionStart'
  | 'SessionEnd'
  | 'Stop'
  | 'StopFailure'
  | 'Interrupt'
  | 'SubagentStart'
  | 'SubagentStop'
  | 'TaskCreated'
  | 'TaskCompleted'
  | 'WorktreeCreate'
  | 'WorktreeRemove'
  | 'FileChanged'
  | 'CwdChanged'
  | 'ConfigChange'
  | 'TeammateIdle'
  | 'PreCompact'
  | 'PostCompact'
  | 'Elicitation'
  | 'ElicitationResult'
  | 'Notification'
  | 'InstructionsLoaded'
  | 'Setup'
  | 'DirectoryAdded'
  | 'MessageDisplay'
  | 'PreModelSwitch'
  | 'PostModelSwitch'

export interface BaseEvent {
  session_id: string
  transcript_path: string
  cwd: string
  permission_mode?: PermissionMode
  hook_event_name: HookEventName
  agent_id?: string
  agent_type?: string
  prompt_id?: string
  effort?: { level: string }
  scratchpad_dir?: string
  /** ID of the model in use, e.g. `claude-opus-4-6[1m]`; inside a subagent, the subagent's model. On tool, permission and Stop events (Claude Code v2.1.345+), and on SessionStart when known */
  model?: string
  /** Context window of `model`, on the same events except SessionStart (Claude Code v2.1.345+) */
  context_window?: { context_window_size: number }
}

// Common tool inputs
export interface BashToolInput {
  command: string
  description?: string
  /** Milliseconds */
  timeout?: number
  run_in_background?: boolean
  dangerouslyDisableSandbox?: boolean
}

export interface EditToolInput {
  file_path: string
  old_string: string
  new_string: string
  replace_all?: boolean
}

export interface WriteToolInput {
  file_path: string
  content: string
}

export interface ReadToolInput {
  file_path: string
  offset?: number
  limit?: number
  /** PDF page range, e.g. "1-5" */
  pages?: string
  allow_large?: boolean
}

export interface PowerShellToolInput {
  command: string
  description?: string
  /** Milliseconds */
  timeout?: number
  run_in_background?: boolean
}

export interface GlobToolInput {
  pattern: string
  path?: string
}

export interface GrepToolInput {
  pattern: string
  path?: string
  glob?: string
  output_mode?: 'content' | 'files_with_matches' | 'count'
  '-B'?: number
  '-A'?: number
  '-C'?: number
  context?: number
  '-n'?: boolean
  '-i'?: boolean
  '-o'?: boolean
  type?: string
  head_limit?: number
  offset?: number
  multiline?: boolean
}

export interface WebFetchToolInput {
  url: string
  prompt: string
  offset?: number
}

export interface WebSearchToolInput {
  query: string
  allowed_domains?: string[]
  blocked_domains?: string[]
  /** `'standard'` is a lighter search; absent means the full search (Claude Code v2.1.282+) */
  mode?: 'standard' | 'extended'
}

export interface AgentToolInput {
  description: string
  prompt: string
  subagent_type?: string
  /** Model alias, e.g. 'sonnet' | 'opus' | 'haiku' */
  model?: string
  effort?: string
  run_in_background?: boolean
  name?: string
  team_name?: string
  mode?: PermissionMode
  isolation?: 'worktree' | 'remote'
}

export interface MonitorToolInput {
  description: string
  /** Milliseconds; capped at 1800000 */
  timeout_ms: number
  /** Shell command — each stdout line is an event. Mutually exclusive with `ws` */
  command?: string
  /** WebSocket to watch — each text frame is an event */
  ws?: { url: string; protocols?: string[] }
}

export interface AskUserQuestionOption {
  label: string
  description: string
  preview?: string
}

export interface AskUserQuestion {
  question: string
  /** Short chip label, max 12 chars */
  header: string
  /** 2–4 options */
  options: AskUserQuestionOption[]
  multiSelect: boolean
}

export interface AskUserQuestionToolInput {
  /** 1–4 questions */
  questions: AskUserQuestion[]
  /** Question text → chosen label (multi-select labels comma-joined). Claude never sets it — return it via `updatedInput` with `allow` to answer programmatically */
  answers?: Record<string, string>
  annotations?: Record<string, { preview?: string; notes?: string }>
  metadata?: { source?: string }
}

export interface ExitPlanModeToolInput {
  /** Plan Markdown, injected by Claude Code from the plan file */
  plan?: string
  /** Injected by Claude Code */
  planFilePath?: string
  /** @deprecated Ignored by Claude Code since v2.1.205 */
  allowedPrompts?: { tool: 'Bash'; prompt: string }[]
}

/** Tool name → its input type, for matchers that name exactly one tool */
export interface ToolInputMap {
  Bash: BashToolInput
  PowerShell: PowerShellToolInput
  Edit: EditToolInput
  Write: WriteToolInput
  Read: ReadToolInput
  Glob: GlobToolInput
  Grep: GrepToolInput
  WebFetch: WebFetchToolInput
  WebSearch: WebSearchToolInput
  Agent: AgentToolInput
  Monitor: MonitorToolInput
  AskUserQuestion: AskUserQuestionToolInput
  ExitPlanMode: ExitPlanModeToolInput
}

export type ToolInput =
  | BashToolInput
  | EditToolInput
  | WriteToolInput
  | ReadToolInput
  | PowerShellToolInput
  | GlobToolInput
  | GrepToolInput
  | WebFetchToolInput
  | WebSearchToolInput
  | AgentToolInput
  | MonitorToolInput
  | AskUserQuestionToolInput
  | ExitPlanModeToolInput
  | Record<string, unknown>

/** Identifies the MCP server a tool call belongs to, and how that server was configured. */
export interface McpServerProvenance {
  name: string
  /** sdk | plugin | user | project | local | dynamic | managed | enterprise | claudeai | agent — open set, treat unknown values as unrecognized, never as sdk */
  source: string
  /** `true` when the server belongs to Claude Desktop or VS Code instead of the session's own configuration. */
  built_in?: true
}

// Events
export interface PreToolUseEvent extends BaseEvent {
  hook_event_name: 'PreToolUse'
  tool_name: string
  tool_input: ToolInput
  tool_use_id: string
  mcp_server?: McpServerProvenance
}

export interface PostToolUseEvent extends BaseEvent {
  hook_event_name: 'PostToolUse'
  tool_name: string
  tool_input: ToolInput
  tool_use_id: string
  tool_response: unknown
  duration_ms?: number
  mcp_server?: McpServerProvenance
}

export interface PostToolUseFailureEvent extends BaseEvent {
  hook_event_name: 'PostToolUseFailure'
  tool_name: string
  tool_input: ToolInput
  tool_use_id: string
  error: string
  is_interrupt?: boolean
  duration_ms?: number
  mcp_server?: McpServerProvenance
}

/** An image or document sent with a prompt. Files referenced by path, such as with `@`, aren't listed. */
export interface UserPromptAttachment {
  // `(string & {})` keeps autocomplete for the documented values while a newer CLI's type still compiles
  type: 'image' | 'document' | (string & {})
  /** e.g. `image/png` */
  media_type?: string
  /** Where Claude Code saved the image, when it did */
  file_path?: string
}

export interface UserPromptSubmitEvent extends BaseEvent {
  hook_event_name: 'UserPromptSubmit'
  prompt: string
  source?: 'user' | 'sdk' | 'system' | 'loop_wakeup' | 'schedule_wakeup' | 'poll_event'
  session_title?: string
  /** Images and documents sent with the prompt (Claude Code v2.1.348+) */
  attachments?: UserPromptAttachment[]
}

export interface UserPromptExpansionEvent extends BaseEvent {
  hook_event_name: 'UserPromptExpansion'
  expansion_type: 'slash_command' | 'mcp_prompt'
  command_name: string
  command_args: string
  command_source?: string
  prompt: string
}

/** Fires before a skill's injected shell command runs (Claude Code v2.1.332+). PreToolUse doesn't fire for these. */
export interface PreSkillShellCommandEvent extends BaseEvent {
  hook_event_name: 'PreSkillShellCommand'
  /** The tool that runs the command */
  tool_name: 'Bash' | 'PowerShell'
  tool_input: { command: string }
  /** ID of this command — it names no tool call in the transcript */
  tool_use_id: string
  /** Skill or command that is loading, e.g. `pr-summary` or `my-plugin:deploy` */
  command_name: string
  /** e.g. userSettings | projectSettings | policySettings | plugin | builtin */
  command_source?: string
  invoked_by: 'user' | 'claude' | 'other'
}

export interface SessionStartEvent extends BaseEvent {
  hook_event_name: 'SessionStart'
  source: 'startup' | 'resume' | 'clear' | 'compact' | 'fork'
  session_title?: string
  seconds_since_last_response?: number
  context_tokens?: number
  prompt_cache_likely_expired?: boolean
  estimated_cache_write_usd?: number
}

// `(string & {})` keeps autocomplete for the documented values while a newer CLI's reason still compiles
export type ExitReason = 'clear' | 'resume' | 'logout' | 'prompt_input_exit' | 'bypass_permissions_disabled' | 'other' | (string & {})

export interface SessionEndEvent extends BaseEvent {
  hook_event_name: 'SessionEnd'
  reason: ExitReason
}

export interface BackgroundTaskSummary {
  id: string
  type: string
  status: string
  description: string
  command?: string
  agent_type?: string
  server?: string
  tool?: string
  name?: string
}

export interface SessionCronSummary {
  id: string
  schedule: string
  recurring: boolean
  prompt: string
}

export interface StopEvent extends BaseEvent {
  hook_event_name: 'Stop'
  stop_hook_active: boolean
  last_assistant_message?: string
  background_tasks?: BackgroundTaskSummary[]
  session_crons?: SessionCronSummary[]
}

export type SDKAssistantMessageError =
  | 'authentication_failed'
  | 'oauth_org_not_allowed'
  | 'account_on_hold'
  | 'verification_required'
  | 'billing_error'
  | 'rate_limit'
  | 'overloaded'
  | 'invalid_request'
  | 'model_not_found'
  | 'server_error'
  | 'unknown'
  | 'max_output_tokens'
  | 'cloud_credential_error'

export interface StopFailureEvent extends BaseEvent {
  hook_event_name: 'StopFailure'
  error: SDKAssistantMessageError
  error_details?: string
  last_assistant_message?: string
}

/**
 * Fires once when an interrupt ends the main conversation's turn. Its output is ignored, so
 * the context exposes the payload only. The matcher filters on `source` (Claude Code v2.1.335+).
 */
export interface InterruptEvent extends BaseEvent {
  hook_event_name: 'Interrupt'
  /** Who stopped the turn: a person, another session's Claude, or system machinery */
  source: 'user' | 'session' | 'system'
  /** What ended the turn: a stop, a denied permission, a rewind, or anything else */
  reason: 'stop' | 'permission_denied' | 'rewind' | 'other'
  /** How the stop arrived, where that is known: at this terminal, or from a client */
  via?: 'terminal' | 'client'
}

export interface SubagentStopEvent extends BaseEvent {
  hook_event_name: 'SubagentStop'
  stop_hook_active: boolean
  agent_id: string
  agent_type: string
  agent_transcript_path: string
  last_assistant_message?: string
  background_tasks?: BackgroundTaskSummary[]
  session_crons?: SessionCronSummary[]
}

export type NotificationType =
  | 'permission_prompt'
  | 'idle_prompt'
  | 'auth_success'
  | 'auth_storage_failure'
  | 'elicitation_dialog'
  | 'elicitation_url_dialog'
  | 'elicitation_complete'
  | 'elicitation_response'
  | 'agent_needs_input'
  | 'agent_completed'
  | 'quota_auto_resume_fired'
  | 'quota_auto_resume_stale'
  | 'quota_auto_resume_disabled'
  | 'plugin_notification'
  // `(string & {})` keeps autocomplete for the documented values while a newer CLI's type still compiles
  | (string & {})

export interface NotificationEvent extends BaseEvent {
  hook_event_name: 'Notification'
  notification_type: NotificationType
  message: string
  title?: string
}

export interface InstructionsLoadedEvent extends BaseEvent {
  hook_event_name: 'InstructionsLoaded'
  file_path: string
  memory_type: 'User' | 'Project' | 'Local' | 'Managed'
  load_reason: 'session_start' | 'nested_traversal' | 'path_glob_match' | 'include' | 'compact'
  globs?: string[]
  trigger_file_path?: string
  parent_file_path?: string
}

export interface PermissionRuleValue {
  toolName: string
  ruleContent?: string
}

export type PermissionBehavior = 'allow' | 'deny' | 'ask'
export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto'
export type PermissionUpdateDestination = 'userSettings' | 'projectSettings' | 'localSettings' | 'session' | 'cliArg'

export type PermissionUpdate =
  | { type: 'addRules'; rules: PermissionRuleValue[]; behavior: PermissionBehavior; destination: PermissionUpdateDestination }
  | { type: 'replaceRules'; rules: PermissionRuleValue[]; behavior: PermissionBehavior; destination: PermissionUpdateDestination }
  | { type: 'removeRules'; rules: PermissionRuleValue[]; behavior: PermissionBehavior; destination: PermissionUpdateDestination }
  | { type: 'setMode'; mode: PermissionMode; destination: PermissionUpdateDestination }
  | { type: 'addDirectories'; directories: string[]; destination: PermissionUpdateDestination }
  | { type: 'removeDirectories'; directories: string[]; destination: PermissionUpdateDestination }

export type PermissionRequestDecision =
  | { behavior: 'allow'; updatedInput?: Record<string, unknown>; updatedPermissions?: PermissionUpdate[] }
  | { behavior: 'deny'; message?: string; interrupt?: boolean }

export interface PermissionRequestEvent extends BaseEvent {
  hook_event_name: 'PermissionRequest'
  tool_name: string
  tool_input: ToolInput
  tool_use_id?: string
  permission_suggestions?: PermissionUpdate[]
  mcp_server?: McpServerProvenance
}

export interface PermissionDeniedEvent extends BaseEvent {
  hook_event_name: 'PermissionDenied'
  tool_name: string
  tool_input: ToolInput
  tool_use_id: string
  reason: string
  mcp_server?: McpServerProvenance
}

export interface PostToolBatchToolCall {
  tool_name: string
  tool_input: unknown
  tool_response?: unknown
  tool_use_id: string
}

export interface PostToolBatchEvent extends BaseEvent {
  hook_event_name: 'PostToolBatch'
  tool_calls: PostToolBatchToolCall[]
}

export interface SubagentStartEvent extends BaseEvent {
  hook_event_name: 'SubagentStart'
  agent_id: string
  agent_type: string
}

export interface TaskCreatedEvent extends BaseEvent {
  hook_event_name: 'TaskCreated'
  task_id: string
  task_subject: string
  task_description?: string
  teammate_name?: string
  /** @deprecated Sessions have a single implicit team; this will be removed in a future release. */
  team_name?: string
}

export interface TaskCompletedEvent extends BaseEvent {
  hook_event_name: 'TaskCompleted'
  task_id: string
  task_subject: string
  task_description?: string
  teammate_name?: string
  /** @deprecated Sessions have a single implicit team; this will be removed in a future release. */
  team_name?: string
}

export interface WorktreeCreateEvent extends BaseEvent {
  hook_event_name: 'WorktreeCreate'
  name: string
}

export interface WorktreeRemoveEvent extends BaseEvent {
  hook_event_name: 'WorktreeRemove'
  worktree_path: string
}

export interface FileChangedEvent extends BaseEvent {
  hook_event_name: 'FileChanged'
  file_path: string
  event: 'change' | 'add' | 'unlink'
}

export interface CwdChangedEvent extends BaseEvent {
  hook_event_name: 'CwdChanged'
  old_cwd: string
  new_cwd: string
}

export interface ConfigChangeEvent extends BaseEvent {
  hook_event_name: 'ConfigChange'
  source: 'user_settings' | 'project_settings' | 'local_settings' | 'policy_settings' | 'skills'
  file_path?: string
}

export interface TeammateIdleEvent extends BaseEvent {
  hook_event_name: 'TeammateIdle'
  teammate_name: string
  /** @deprecated Sessions have a single implicit team; this will be removed in a future release. */
  team_name: string
}

export interface PreCompactEvent extends BaseEvent {
  hook_event_name: 'PreCompact'
  trigger: 'manual' | 'auto'
  custom_instructions: string | null
}

export interface PostCompactEvent extends BaseEvent {
  hook_event_name: 'PostCompact'
  trigger: 'manual' | 'auto'
  compact_summary: string
}

export interface ElicitationEvent extends BaseEvent {
  hook_event_name: 'Elicitation'
  mcp_server_name: string
  message: string
  mode?: 'form' | 'url'
  url?: string
  elicitation_id?: string
  requested_schema?: Record<string, unknown>
}

export interface ElicitationResultEvent extends BaseEvent {
  hook_event_name: 'ElicitationResult'
  mcp_server_name: string
  elicitation_id?: string
  mode?: 'form' | 'url'
  action: 'accept' | 'decline' | 'cancel'
  content?: Record<string, unknown>
}

export interface SetupEvent extends BaseEvent {
  hook_event_name: 'Setup'
  trigger: 'init' | 'maintenance'
}

export interface DirectoryAddedEvent extends BaseEvent {
  hook_event_name: 'DirectoryAdded'
  directory: string
  source: 'slash_command' | 'register_repo_root'
}

export interface MessageDisplayEvent extends BaseEvent {
  hook_event_name: 'MessageDisplay'
  turn_id: string
  message_id: string
  index: number
  final: boolean
  delta: string
}

export interface PreModelSwitchEvent extends BaseEvent {
  hook_event_name: 'PreModelSwitch'
  from_model: string
  to_model: string
  requested_model: string | null
  source: 'command' | 'picker' | 'sdk'
  context_tokens: number
  prompt_cache_warm: boolean
  cache_ttl: '5m' | '1h'
  estimated_cache_write_usd: number
  pricing: 'configured' | 'catalog' | 'default'
}

export interface PostModelSwitchEvent extends BaseEvent {
  hook_event_name: 'PostModelSwitch'
  from_model: string
  to_model: string
  requested_model: string | null
  source: 'command' | 'picker' | 'sdk' | 'auto' | 'resume'
  context_tokens: number
  prompt_cache_warm: boolean
  cache_ttl: '5m' | '1h'
  estimated_cache_write_usd: number
  pricing: 'configured' | 'catalog' | 'default'
}

export type AnyEvent =
  | PreToolUseEvent
  | PostToolUseEvent
  | PostToolUseFailureEvent
  | PostToolBatchEvent
  | PermissionRequestEvent
  | PermissionDeniedEvent
  | UserPromptSubmitEvent
  | UserPromptExpansionEvent
  | PreSkillShellCommandEvent
  | SessionStartEvent
  | SessionEndEvent
  | StopEvent
  | StopFailureEvent
  | InterruptEvent
  | SubagentStartEvent
  | SubagentStopEvent
  | TaskCreatedEvent
  | TaskCompletedEvent
  | WorktreeCreateEvent
  | WorktreeRemoveEvent
  | FileChangedEvent
  | CwdChangedEvent
  | ConfigChangeEvent
  | TeammateIdleEvent
  | PreCompactEvent
  | PostCompactEvent
  | ElicitationEvent
  | ElicitationResultEvent
  | NotificationEvent
  | InstructionsLoadedEvent
  | SetupEvent
  | DirectoryAddedEvent
  | MessageDisplayEvent
  | PreModelSwitchEvent
  | PostModelSwitchEvent

// Output
export type PermissionDecision = 'allow' | 'deny' | 'ask' | 'defer'

// One shape per event, copied from the SDK's *HookSpecificOutput types. Claude Code reads only
// these fields for a given event, so a field another event honors is a compile error here:
// `displayContent` on PreToolUse, `permissionDecision` on MessageDisplay, `updatedInput` on Stop.
// Events with an identical shape share one member; the rest carry no hookSpecificOutput at all
// (PreCompact, WorktreeCreate and WorktreeRemove print plain text, the others only block or
// continue through top-level fields).

export interface PreToolUseHookSpecificOutput {
  hookEventName: 'PreToolUse'
  permissionDecision?: PermissionDecision
  permissionDecisionReason?: string
  updatedInput?: Record<string, unknown>
  additionalContext?: string
}

export interface PermissionDeniedHookSpecificOutput {
  hookEventName: 'PermissionDenied'
  retry?: boolean
}

export interface PermissionRequestHookSpecificOutput {
  hookEventName: 'PermissionRequest'
  /** Required: the event has no other output */
  decision: PermissionRequestDecision
}

export interface PostToolUseHookSpecificOutput {
  hookEventName: 'PostToolUse'
  additionalContext?: string
  classifierContext?: string
  updatedToolOutput?: unknown
  updatedMCPToolOutput?: unknown
}

/** PostToolUseFailure, PostToolBatch, Stop, SubagentStop, Notification, Setup, PostModelSwitch and SubagentStart all take `additionalContext` only. */
export interface AdditionalContextHookSpecificOutput {
  hookEventName: 'PostToolUseFailure' | 'PostToolBatch' | 'Stop' | 'SubagentStop' | 'Notification' | 'Setup' | 'PostModelSwitch' | 'SubagentStart'
  additionalContext?: string
}

export interface UserPromptSubmitHookSpecificOutput {
  hookEventName: 'UserPromptSubmit'
  additionalContext?: string
  sessionTitle?: string
  suppressOriginalPrompt?: boolean
}

export interface UserPromptExpansionHookSpecificOutput {
  hookEventName: 'UserPromptExpansion'
  additionalContext?: string
  suppressOriginalPrompt?: boolean
  /** @deprecated Ignored by Claude Code on this event, like the `setTitle()` that emits it: `UserPromptSubmit` honors it instead. */
  sessionTitle?: string
}

/** `allow` adds nothing here; deny, ask and defer all keep the command from running. */
export interface PreSkillShellCommandHookSpecificOutput {
  hookEventName: 'PreSkillShellCommand'
  permissionDecision?: PermissionDecision
  permissionDecisionReason?: string
  updatedInput?: Record<string, unknown>
}

export interface SessionStartHookSpecificOutput {
  hookEventName: 'SessionStart'
  additionalContext?: string
  initialUserMessage?: string
  sessionTitle?: string
  watchPaths?: string[]
  reloadSkills?: boolean
}

/** FileChanged and CwdChanged both take `watchPaths` only. */
export interface WatchPathsHookSpecificOutput {
  hookEventName: 'FileChanged' | 'CwdChanged'
  watchPaths?: string[]
}

/** Elicitation and ElicitationResult take the same `action` and `content`. */
export interface ElicitationHookSpecificOutput {
  hookEventName: 'Elicitation' | 'ElicitationResult'
  action?: 'accept' | 'decline' | 'cancel'
  content?: Record<string, unknown>
}

export interface MessageDisplayHookSpecificOutput {
  hookEventName: 'MessageDisplay'
  displayContent?: string
}

/** Cache-miss switches take a decision, without `defer` — a switch has no later resume. */
export interface PreModelSwitchHookSpecificOutput {
  hookEventName: 'PreModelSwitch'
  permissionDecision?: 'allow' | 'deny' | 'ask'
  permissionDecisionReason?: string
}

export type HookSpecificOutput =
  | PreToolUseHookSpecificOutput
  | PermissionDeniedHookSpecificOutput
  | PermissionRequestHookSpecificOutput
  | PostToolUseHookSpecificOutput
  | AdditionalContextHookSpecificOutput
  | UserPromptSubmitHookSpecificOutput
  | UserPromptExpansionHookSpecificOutput
  | PreSkillShellCommandHookSpecificOutput
  | SessionStartHookSpecificOutput
  | WatchPathsHookSpecificOutput
  | ElicitationHookSpecificOutput
  | MessageDisplayHookSpecificOutput
  | PreModelSwitchHookSpecificOutput

export interface HookOutput {
  continue?: boolean
  stopReason?: string
  suppressOutput?: boolean
  systemMessage?: string
  decision?: 'block'
  reason?: string
  /** OSC 0/1/2/9/99/777 or BEL only — Claude Code emits this on your behalf (desktop notification, window title, bell). Works even on events that discard systemMessage. */
  terminalSequence?: string
  hookSpecificOutput?: HookSpecificOutput
}
