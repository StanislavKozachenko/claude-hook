// Mirrors Claude Code's own matcher rules:
// "*" or "" → match all
// letters/digits/_/-/space/,/| → exact string, or list separated by "|"/","
// FileChanged/StopFailure use a narrower exact-match set (letters/digits/_/| only) —
// hyphen, space, and comma push them onto the regex path instead
// anything else → JavaScript regex, unanchored
const NARROW_MATCHER_EVENTS = new Set(['FileChanged', 'StopFailure'])

// Events with no matcher support: Claude Code ignores the matcher and always runs the hook
const MATCHERLESS_EVENTS = new Set([
  'UserPromptSubmit',
  'PostToolBatch',
  'Stop',
  'TeammateIdle',
  'TaskCreated',
  'TaskCompleted',
  'WorktreeCreate',
  'WorktreeRemove',
  'MessageDisplay',
  'CwdChanged',
])

const MODEL_SWITCH_EVENTS = new Set(['PreModelSwitch', 'PostModelSwitch'])

// Claude Code runs the hook regardless of matcher on events without matcher support, and on a
// model switch whose target has no canonical name (e.g. a model only an LLM gateway knows)
export function ignoresMatcher(event: Record<string, unknown>): boolean {
  const name = event['hook_event_name'] as string
  if (MATCHERLESS_EVENTS.has(name)) return true
  if (MODEL_SWITCH_EVENTS.has(name)) return canonicalModelName(event['to_model']) === undefined
  return false
}

// Model-switch matchers compare against the canonical model name, so every spelling of one model
// matches it: a [1m] suffix, a dated or -latest ID, a Bedrock ID or ARN, a Vertex ID.
// undefined when the ID doesn't resolve to a claude-* name
export function canonicalModelName(model: unknown): string | undefined {
  if (typeof model !== 'string') return undefined
  let name = model.trim().toLowerCase()
  name = name.replace(/\[[^\]]*\]$/, '') // claude-opus-5[1m]
  name = name.slice(name.lastIndexOf('/') + 1) // arn:aws:bedrock:…:inference-profile/<id>
  name = name.replace(/^(?:[a-z-]+\.)?anthropic\./, '') // Bedrock: [us.|eu.|global.]anthropic.<id>
  name = name.replace(/@.*$/, '') // Vertex: <id>@20261101
  name = name.replace(/-v\d+(?::\d+)?$/, '') // Bedrock: <id>-v1:0
  name = name.replace(/-(?:\d{8}|latest)$/, '') // claude-opus-5-20261101, claude-opus-5-latest
  return /^claude-[a-z0-9-]+$/.test(name) ? name : undefined
}

// Regex matchers compile per call; a hook script runs the same few matchers for every event,
// so keep the compiled forms. Bounded, so a pathological matcher set can't grow it without limit
const MATCHER_REGEX_CACHE_MAX = 256
const matcherRegexCache = new Map<string, RegExp | null>()

// null = the matcher is not a valid regex; cached too, so it can't throw twice
function matcherRegex(matcher: string): RegExp | null {
  const cached = matcherRegexCache.get(matcher)
  if (cached !== undefined) return cached
  let regex: RegExp | null = null
  try {
    regex = new RegExp(matcher)
  } catch {
    // an invalid matcher matches nothing
  }
  if (matcherRegexCache.size >= MATCHER_REGEX_CACHE_MAX) matcherRegexCache.clear()
  matcherRegexCache.set(matcher, regex)
  return regex
}

export function matchMatcher(value: string, matcher: string, eventName?: string): boolean {
  if (!matcher || matcher === '*') return true
  const narrow = eventName !== undefined && NARROW_MATCHER_EVENTS.has(eventName)
  const exactPattern = narrow ? /^[a-zA-Z0-9_|]+$/ : /^[a-zA-Z0-9_\- ,|]+$/
  if (exactPattern.test(matcher)) {
    const separator = narrow ? /\|/ : /[|,]/
    return matcher
      .split(separator)
      .map((part) => part.trim())
      .some((part) => part === value)
  }
  const regex = matcherRegex(matcher)
  if (regex === null) return false
  // The regex is shared across calls: reset it so a g/y flag could never make .test() resume
  // from a previous call's lastIndex instead of always matching from the start
  regex.lastIndex = 0
  return regex.test(value)
}

// Returns the value to match against for a given event. A matcher field that isn't a string
// (null, a number, an object) reads as '', the same as an absent field, so a valid event never
// loses its handlers to a wrong-typed field
export function getMatcherValue(event: Record<string, unknown>): string {
  const name = event['hook_event_name'] as string
  // Tool events, and PreSkillShellCommand (the tool that runs the injected command): match on tool_name
  if (
    name === 'PreToolUse' ||
    name === 'PostToolUse' ||
    name === 'PostToolUseFailure' ||
    name === 'PermissionRequest' ||
    name === 'PermissionDenied' ||
    name === 'PreSkillShellCommand'
  ) {
    return stringField(event, 'tool_name')
  }
  // Notification: match on notification_type
  if (name === 'Notification') return stringField(event, 'notification_type')
  // StopFailure: match on error type
  if (name === 'StopFailure') return stringField(event, 'error')
  // SessionStart: match on session source (if present)
  if (name === 'SessionStart') return stringField(event, 'source')
  // UserPromptExpansion: match on command name
  if (name === 'UserPromptExpansion') return stringField(event, 'command_name')
  // InstructionsLoaded: match on load reason
  if (name === 'InstructionsLoaded') return stringField(event, 'load_reason')
  // SubagentStart/SubagentStop: match on agent type
  if (name === 'SubagentStart' || name === 'SubagentStop') return stringField(event, 'agent_type')
  // Interrupt: match on who stopped the turn (user/session/system)
  if (name === 'Interrupt') return stringField(event, 'source')
  // SessionEnd: match on end reason
  if (name === 'SessionEnd') return stringField(event, 'reason')
  // ConfigChange: match on config source
  if (name === 'ConfigChange') return stringField(event, 'source')
  // PreCompact/PostCompact: match on compaction trigger
  if (name === 'PreCompact' || name === 'PostCompact') return stringField(event, 'trigger')
  // Setup: match on trigger (init/maintenance)
  if (name === 'Setup') return stringField(event, 'trigger')
  // DirectoryAdded: match on how the directory was added
  if (name === 'DirectoryAdded') return stringField(event, 'source')
  // Elicitation/ElicitationResult: match on the MCP server name
  if (name === 'Elicitation' || name === 'ElicitationResult') return stringField(event, 'mcp_server_name')
  // PreModelSwitch/PostModelSwitch: match on the canonical model name being switched to
  if (MODEL_SWITCH_EVENTS.has(name)) {
    const toModel = stringField(event, 'to_model')
    return canonicalModelName(toModel) ?? toModel
  }
  // FileChanged: match on filename (basename), handling both POSIX and Windows separators
  if (name === 'FileChanged') {
    const filePath = stringField(event, 'file_path')
    return filePath.split(/[/\\]/).pop() ?? filePath
  }
  return ''
}

// An absent matcher field matches nothing, and so does a non-string one: no string method sees
// it, so a wrong type can't throw. dispatch() still fails on invalid JSON or a missing event name
function stringField(event: Record<string, unknown>, field: string): string {
  const value = event[field]
  return typeof value === 'string' ? value : ''
}
