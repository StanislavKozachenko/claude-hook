// Compile-time checks of the public typings, enforced by `npm run lint` (tsc -p tsconfig.test.json).
// Handlers are only registered, never run — the jest test just keeps this a valid suite.
import { createHook } from '../index'
import type { ExitReason, HookOutput, HookSpecificOutput, McpServerProvenance, NotificationType } from '../index'

const hook = createHook()

// A matcher naming one tool types ctx.input on every tool event
hook.on('PreToolUse', 'Bash', (ctx) => { const command: string = ctx.input.command; void command })
hook.on('PostToolUse', 'Edit', (ctx) => { const path: string = ctx.input.file_path; void path })
hook.on('PostToolUseFailure', 'Read', (ctx) => { const pages: string | undefined = ctx.input.pages; void pages })
hook.on('PermissionRequest', 'WebFetch', (ctx) => { const url: string = ctx.input.url; void url })
hook.on('PermissionDenied', 'Monitor', (ctx) => { const ms: number = ctx.input.timeout_ms; void ms })
hook.on('PreToolUse', 'AskUserQuestion', (ctx) => { ctx.input.questions.map((q) => q.options[0].label) })

// @ts-expect-error — Bash input has no file_path
hook.on('PreToolUse', 'Bash', (ctx) => { ctx.input.file_path })
// @ts-expect-error — Read input has no command
hook.on('PermissionRequest', 'Read', (ctx) => { ctx.input.command })

// Multi-tool or regex matchers fall back to the untyped ToolInput
hook.on('PreToolUse', 'Edit|Write', (ctx) => { const name: string = ctx.toolName; void name })
hook.on('PreToolUse', 'mcp__.*', (ctx) => { ctx.allow() })

// Each context only exposes what its event honors
// @ts-expect-error — PermissionDenied happens after the denial: nothing to block
hook.on('PermissionDenied', '*', (ctx) => { ctx.block('x') })
// @ts-expect-error — PermissionDenied can't allow either
hook.on('PermissionDenied', '*', (ctx) => { ctx.allow() })
// @ts-expect-error — FileChanged is non-blocking
hook.on('FileChanged', '*', (ctx) => { ctx.block('x') })
// @ts-expect-error — CwdChanged is non-blocking
hook.on('CwdChanged', '*', (ctx) => { ctx.block('x') })
// @ts-expect-error — removed: Setup discards JSON output
hook.on('Setup', '*', (ctx) => { ctx.addContext('x') })
// @ts-expect-error — removed: suppressOutput has no effect
hook.on('Stop', '*', (ctx) => { ctx.suppress() })
// @ts-expect-error — retry() belongs to PermissionDeniedContext now
hook.on('PreToolUse', '*', (ctx) => { ctx.retry() })
hook.on('PreSkillShellCommand', 'Bash|PowerShell', (ctx) => { const command: string = ctx.command; ctx.block(command) })
// @ts-expect-error — command_source is optional in the payload
hook.on('PreSkillShellCommand', '*', (ctx) => { const source: string = ctx.commandSource; void source })
// @ts-expect-error — PreSkillShellCommand can only block: nothing to allow
hook.on('PreSkillShellCommand', '*', (ctx) => { ctx.allow() })
// @ts-expect-error — nor can it rewrite the command
hook.on('PreSkillShellCommand', '*', (ctx) => { ctx.modify({ command: 'true' }) })
hook.on('Stop', '*', (ctx) => { const active: boolean = ctx.stopHookActive; if (!active) ctx.block('not done yet') })
hook.on('SubagentStop', '*', (ctx) => { const active: boolean = ctx.stopHookActive; void active })
hook.on('UserPromptSubmit', '*', (ctx) => {
  for (const attachment of ctx.attachments ?? []) {
    const type: string = attachment.type
    const mediaType: string | undefined = attachment.media_type
    const filePath: string | undefined = attachment.file_path
    if (attachment.type === 'image' || attachment.type === 'document' || attachment.type === 'a-future-type') void type
    void mediaType; void filePath
  }
})
// @ts-expect-error — attachments is absent before Claude Code v2.1.348
hook.on('UserPromptSubmit', '*', (ctx) => { ctx.attachments.length })
hook.on('WorktreeRemove', '*', (ctx) => { ctx.block('keep it') })
hook.on('PostToolUse', 'Edit', (ctx) => { ctx.block(`lint failed in ${ctx.input.file_path}`) })
hook.on('PreCompact', '*', (ctx) => { ctx.addInstructions('keep TODOs') })
hook.on('Interrupt', '*', (ctx) => {
  const source: 'user' | 'session' | 'system' = ctx.source
  const reason: 'stop' | 'permission_denied' | 'rewind' | 'other' = ctx.reason
  const via: 'terminal' | 'client' | undefined = ctx.via
  void source; void reason; void via
})
// @ts-expect-error — Interrupt's output is ignored: nothing to block
hook.on('Interrupt', '*', (ctx) => { ctx.block('x') })

// SessionEnd.reason is ExitReason: documented values complete, a future CLI reason still compiles
hook.on('SessionEnd', '*', (ctx) => {
  const reason: ExitReason = ctx.reason
  const documented: ExitReason = 'bypass_permissions_disabled'
  const future: ExitReason = 'a_future_cli_reason'
  void reason; void documented; void future
})

// Notification.notification_type is NotificationType: documented values complete, a future type still compiles
hook.on('Notification', '*', (ctx) => {
  const type: NotificationType = ctx.notificationType
  const documented: NotificationType = 'quota_auto_resume_fired'
  const future: NotificationType = 'a_future_cli_notification'
  void type; void documented; void future
})

// '*' gets the shared BaseContext
hook.on('*', '*', (ctx) => { ctx.setSystemMessage('hi') })

// McpServerProvenance.built_in marks a Claude Desktop / VS Code server: the literal `true` when present
hook.on('PreToolUse', '*', (ctx) => {
  const builtIn: true | undefined = ctx.mcpServer?.built_in
  const provenance: McpServerProvenance = { name: 'github', source: 'sdk', built_in: true }
  void builtIn; void provenance
})
// @ts-expect-error — built_in is `true` when present, never `false`
hook.on('PreToolUse', '*', (ctx) => { const provenance: McpServerProvenance = { name: 'github', source: 'sdk', built_in: false }; void provenance })

// HookSpecificOutput is a discriminated union on hookEventName: each event accepts only the
// fields Claude Code reads for it
const preToolOutput: HookSpecificOutput = { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { command: 'ls' } }
const skillCommandOutput: HookSpecificOutput = { hookEventName: 'PreSkillShellCommand', permissionDecision: 'deny', permissionDecisionReason: 'no gh' }
const permissionRequestOutput: HookSpecificOutput = { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'no' } }
const messageDisplayOutput: HookSpecificOutput = { hookEventName: 'MessageDisplay', displayContent: 'plain text' }
const stopOutput: HookSpecificOutput = { hookEventName: 'Stop', additionalContext: 'non-error feedback' }
const sessionStartOutput: HookSpecificOutput = { hookEventName: 'SessionStart', sessionTitle: 'Fix login', watchPaths: ['src/**'], reloadSkills: true }
void preToolOutput; void skillCommandOutput; void permissionRequestOutput
void messageDisplayOutput; void stopOutput; void sessionStartOutput

// @ts-expect-error — displayContent belongs to MessageDisplay
const displayContentOnPreToolUse: HookSpecificOutput = { hookEventName: 'PreToolUse', displayContent: 'x' }
// @ts-expect-error — permissionDecision belongs to PreToolUse, PreSkillShellCommand and PreModelSwitch
const decisionOnMessageDisplay: HookSpecificOutput = { hookEventName: 'MessageDisplay', permissionDecision: 'allow' }
// @ts-expect-error — updatedInput belongs to PreToolUse and PreSkillShellCommand
const updatedInputOnStop: HookSpecificOutput = { hookEventName: 'Stop', updatedInput: {} }
// @ts-expect-error — PermissionRequest carries a decision and nothing else
const contextOnPermissionRequest: HookSpecificOutput = { hookEventName: 'PermissionRequest', additionalContext: 'x' }
// @ts-expect-error — defer never reaches a model switch, which has no later resume
const deferOnPreModelSwitch: HookSpecificOutput = { hookEventName: 'PreModelSwitch', permissionDecision: 'defer' }
void displayContentOnPreToolUse; void decisionOnMessageDisplay; void updatedInputOnStop
void contextOnPermissionRequest; void deferOnPreModelSwitch

// Every context's own output is a HookSpecificOutput, and the union narrows on hookEventName
hook.on('PreToolUse', '*', (ctx) => {
  const out: HookSpecificOutput | undefined = ctx._getOutput().hookSpecificOutput
  void out
})
hook.on('PostToolUse', '*', (ctx) => {
  const out: HookOutput = ctx._getOutput()
  void out
})

function describeOutput(output: HookSpecificOutput): string | undefined {
  switch (output.hookEventName) {
    case 'PreToolUse': return output.permissionDecisionReason
    case 'Stop': return output.additionalContext
    case 'MessageDisplay': return output.displayContent
    default: return undefined
  }
}
void describeOutput

test('typings compile (checked by tsc, not at runtime)', () => {
  expect(hook).toBeDefined()
})
