# claude-hook

![claude-hook](https://raw.githubusercontent.com/StanislavKozachenko/claude-hook/main/assets/social-preview.png)

[![npm version](https://img.shields.io/npm/v/claude-hook)](https://www.npmjs.com/package/claude-hook)
[![npm downloads](https://img.shields.io/npm/dm/claude-hook)](https://www.npmjs.com/package/claude-hook)
[![CI](https://img.shields.io/github/actions/workflow/status/StanislavKozachenko/claude-hook/ci.yml?branch=main&label=CI)](https://github.com/StanislavKozachenko/claude-hook/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/StanislavKozachenko/claude-hook/blob/main/LICENSE)
[![Node.js](https://img.shields.io/node/v/claude-hook)](https://nodejs.org)

TypeScript middleware framework for [Claude Code](https://code.claude.com/docs/en/overview) command [hooks](https://code.claude.com/docs/en/hooks).

Instead of writing raw shell scripts that parse JSON with `jq` and manage exit codes manually, you write typed TypeScript handlers: one script, a handler per event, with every hook event's input and output typed.

```ts
import { createHook } from 'claude-hook'

const hook = createHook()

hook.on('PreToolUse', 'Bash', (ctx) => {
  if (ctx.input.command.includes('rm -rf'))
    ctx.block('destructive commands are not allowed')
})

hook.on('UserPromptSubmit', '*', (ctx) => {
  if (ctx.prompt.toLowerCase().includes('drop table'))
    ctx.block('SQL DDL not allowed in this project')
})

hook.run()
```

## Installation

```bash
# npm
npm install claude-hook

# pnpm
pnpm add claude-hook

# yarn
yarn add claude-hook

# bun
bun add claude-hook
```

Requires Node.js 18+ or Bun 1.2+ (on older Bun versions an error outside a handler, such as an unhandled rejection, does not follow `onFailure`).

## How it works

Claude Code invokes your script as a subprocess and pipes a JSON event to stdin. Your script reads it, decides what to do, writes JSON to stdout (optional), and exits with code `0` (continue) or `2` (block).

`claude-hook` handles all of that plumbing. You just register handlers.

## Quick start

1. Create `.claude/hooks/index.ts`:

```ts
import { createHook } from 'claude-hook'

const hook = createHook()

hook.on('PreToolUse', 'Bash', (ctx) => {
  if (ctx.input.command.startsWith('curl'))
    ctx.block('outbound requests require review')
})

hook.run()
```

2. Point Claude Code at your script in `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "npx claude-hook run \"${CLAUDE_PROJECT_DIR}/.claude/hooks/index.ts\"" }]
      }
    ]
  }
}
```

With bun, replace `npx` with `bunx`. With pnpm or yarn, start the installed package directly (this works with npm and bun too, and is [faster](#performance) than `npx`); only yarn with Plug'n'Play, which has no `node_modules`, needs `yarn` itself:

```json
{ "type": "command", "command": "bunx claude-hook run \"${CLAUDE_PROJECT_DIR}/.claude/hooks/index.ts\"" }
{ "type": "command", "command": "node \"${CLAUDE_PROJECT_DIR}/node_modules/claude-hook/bin/run.js\" run \"${CLAUDE_PROJECT_DIR}/.claude/hooks/index.ts\"" }
{ "type": "command", "command": "yarn --cwd \"${CLAUDE_PROJECT_DIR}\" claude-hook run \"${CLAUDE_PROJECT_DIR}/.claude/hooks/index.ts\"" }
```

With yarn 1, use the `node` command, not the `yarn` one: yarn 1 prints its own log to stdout around the hook's JSON, so Claude Code reads the output as plain text and an `ask()`, a `deny()` or a blocked prompt is lost. If you do need `yarn` there, `yarn --silent --cwd ...` prints only the JSON.

Don't use `pnpm dlx` or `yarn dlx`: they download a separate copy instead of using the installed version. `yarn dlx` also prints its install log to stdout in front of the JSON, with the same result; yarn 1 has no `dlx` at all.

`${CLAUDE_PROJECT_DIR}` is the project root, so the script is still found after Claude changes directory during the session. Keep the escaped quotes around the path: without them a project path with a space is split, the script isn't found, and the hook lets everything through.

One script can handle multiple event types — register as many `hook.on()` calls as you need.

### Fail closed

**The default is fail open.** When a hook fails, Claude Code goes ahead with the action, and so does claude-hook: a handler that throws exits 1, a non-blocking error. A broken policy script then lets everything through. For policy hooks, turn on both switches:

```json
{ "type": "command", "command": "npx claude-hook run \"${CLAUDE_PROJECT_DIR}/.claude/hooks/index.ts\"", "onFailure": "block" }
```

```ts
createHook({ onFailure: 'block' })
```

`"onFailure": "block"` in settings.json (Claude Code v2.1.295+) makes Claude Code treat any failed run as a block; [`createHook({ onFailure: 'block' })`](#createhookoptions) makes claude-hook block by itself (exit 2, or the event's JSON decision), which also works on older versions. What each one covers:

| What goes wrong | Default | `"onFailure": "block"` in settings.json | `createHook({ onFailure: 'block' })` |
|---|---|---|---|
| A handler throws or rejects, also from a timer or a promise nobody awaited | exit 1 — action goes ahead | blocked | blocked — exit 2, or the event's JSON decision with exit 0 |
| The script throws or rejects outside a handler once `hook.run()` was called, e.g. a config promise that fails while the event is read | exit 1 — action goes ahead | blocked | blocked — exit 2, or the event's JSON decision with exit 0 |
| A handler awaits a promise that never settles | exit 1 — action goes ahead | blocked | blocked — exit 2, or the event's JSON decision with exit 0 |
| stdin is empty, isn't a hook event, or exceeds the 10 MiB cap | exit 1 — action goes ahead | blocked | exit 2 — blocked wherever exit 2 blocks |
| The script is missing, doesn't compile, or an import fails | exit 1 — action goes ahead | blocked | not covered: your script never ran |
| The hook times out, or `npx` can't start | action goes ahead | blocked | not covered |

"Blocked" is what exit code 2 does on that event: a `PreToolUse` failure blocks the tool call, a `UserPromptSubmit` failure rejects the prompt, and a `PermissionRequest` failure denies the request. Neither switch has an effect on `Stop`, `SubagentStop`, `TaskCompleted` and `TeammateIdle` (a failure there never keeps Claude working — claude-hook still exits 1 on them), nor on events that can't block, nor on `async` hooks.

claude-hook gets there with exit 2 on most events. Two events take a JSON decision with exit 0 instead, the same output `ctx.block()` / `ctx.deny()` give there: a failed `PermissionRequest` handler prints a `deny` decision (exit 2 isn't read as a decision on that event), and a failed `UserPromptSubmit` handler prints `{"decision":"block","reason":...}`. When stdin itself is unusable the event name is unknown, so the hook can only exit 2: that blocks a tool call or a prompt, but it doesn't deny a `PermissionRequest`.

A block that was already made survives the failure. When a handler calls `ctx.block()` and then throws, rejects or never finishes, the hook still blocks, whatever `onFailure` says: the result is the one `block()` alone would give (exit 2 — or the decision JSON on `UserPromptSubmit` — with the output set before it), and the `claude-hook: ...` failure line follows the reason on stderr. `Stop`, `SubagentStop`, `TaskCompleted` and `TeammateIdle` are the exception: a failure there still exits 1 and drops the block, so a handler that blocks and crashes every time can't keep Claude working. A denial made through JSON survives the same way: after `deny()` on `PermissionRequest`, `PreSkillShellCommand` or `PreModelSwitch`, `decline()` on `Elicitation`, or `overrideAction('decline')` on `ElicitationResult`, a failing handler still leaves exit 0 with the output that carries the denial (your message, not the failure's), and the failure line goes to stderr. It also holds when an earlier handler denied and a later one failed. A handler that calls `process.exit()` after a block or such a denial doesn't lose it either: the decision is written as usual and its exit code replaces the one passed to `process.exit()`, with the same exception for those four events. Decisions that loosen or defer — `allow()`, `ask()`, `defer()`, `accept()`, `cancel()` — are discarded with the rest of the output, as any output is when nothing was blocked or denied.

An event claude-hook doesn't know yet — one a newer Claude Code adds — is not a failure: handlers registered for `'*'` get a `GenericContext`, and with no matching handler the hook exits 0.

### Performance

Claude Code starts the hook process on every matching event and waits for it, so on `PreToolUse` or `PostToolUse` the start-up time is paid on each tool call. The library itself adds a few milliseconds; nearly all of the time is how the script is launched. Median cold start of a one-handler hook (Linux, Node 22):

| Command in settings.json | Start-up |
|---|---|
| `npx claude-hook run .claude/hooks/index.ts` | ~600 ms |
| `node node_modules/claude-hook/bin/run.js run .claude/hooks/index.ts` | ~300 ms |
| `node .claude/hooks/index.ts` — Node's own type stripping, Node 22.18+ | ~90 ms |
| `node .claude/hooks/index.mjs` — plain or precompiled JavaScript | ~45 ms |
| `bun .claude/hooks/index.ts` — Bun runs TypeScript itself (measured with Bun 1.5) | ~25 ms |

`npx` is the convenient default and costs about as much again as running the hook. For hooks on hot events, call the installed package directly, with [exec form](https://code.claude.com/docs/en/hooks#exec-form-and-shell-form) so no shell starts either:

```json
{
  "type": "command",
  "command": "node",
  "args": ["${CLAUDE_PROJECT_DIR}/node_modules/claude-hook/bin/run.js", "run", "${CLAUDE_PROJECT_DIR}/.claude/hooks/index.ts"]
}
```

`claude-hook run` is only a TypeScript launcher (it runs the script through [tsx](https://tsx.is), or directly when the launcher itself runs on Bun); a hook is an ordinary Node script that imports `claude-hook` and calls `hook.run()`. Arguments after the script path are passed on to the script, so one script can serve several settings.json entries: `claude-hook run .claude/hooks/index.ts --strict` leaves `--strict` in `process.argv.slice(2)`. So `node path/to/index.ts` works on Node 22.18+ when the script sticks to erasable TypeScript syntax (no `enum`, no parameter properties, imports with their real extension), and `node path/to/index.mjs` works everywhere. On Bun, `bun path/to/index.ts` runs any TypeScript hook without the launcher.

## API

### `createHook(options?)`

Returns a `HookHandler` instance.

- **`options.onFailure`** — what happens when a handler fails (it throws, rejects, or never finishes) or stdin isn't a hook event:
  - `'continue'` (default) — exit 1, a non-blocking error: the action goes ahead
  - `'block'` — exit 2: fail closed on events that can block, e.g. a `PreToolUse` policy check that crashes blocks the tool call. Exceptions:
    - `PermissionRequest` — exit 2 isn't a decision there, so the failure prints a `deny` decision (exit 0) and the request is denied
    - `UserPromptSubmit` — the prompt is rejected through `{"decision":"block","reason":...}` with exit 0, like `ctx.block()` on this event
    - `Stop`, `SubagentStop`, `TaskCompleted`, `TeammateIdle` — still exit 1: exit 2 would send Claude back to work each time a broken handler ran

Either way a one-line `claude-hook: ...` message goes to stderr (on a denied `PermissionRequest` it is also the deny message, on a blocked `UserPromptSubmit` the block reason), and output set by earlier handlers is discarded. One exception: a `ctx.block()` made before the failure stands, with its output, on every event but those four, and so does a `deny()` or a decline — see [Fail closed](#fail-closed), which also lists what this covers and what only settings.json can.

```ts
createHook({ onFailure: 'block' })
  .on('PreToolUse', 'Bash', (ctx) => {
    if (isDangerous(ctx.input.command)) ctx.block('blocked by policy')  // if isDangerous() throws, the call is blocked too
  })
  .run()
```

### `hook.on(eventName, matcher, handler)`

Registers a handler for an event.

- **`eventName`** — one of the supported event names (see table below), or `'*'` for every event (`ctx` is typed as `BaseContext`; a matcher other than `'*'` is applied to each event's own matcher field)
- **`matcher`** — filters which tool/file/etc triggers this handler (mirrors Claude Code's own rules):
  - `'*'` — match all
  - `'Bash'` — exact match
  - `'Edit|Write'` or `'Edit, Write'` — pipe- or comma-separated OR list
  - `'mcp__.*'` — JavaScript regex (when the string contains special characters)
  - `FileChanged`/`StopFailure` use a narrower exact-match character set (letters, digits, `_`, `|` only) — a hyphen, space, or comma in their matcher is evaluated as regex instead
  - Events without matcher support ignore it, like Claude Code does: `UserPromptSubmit`, `PostToolBatch`, `Stop`, `TeammateIdle`, `TaskCreated`, `TaskCompleted`, `WorktreeCreate`, `WorktreeRemove`, `MessageDisplay`, `CwdChanged` always run (a `'*'` event registration still applies its matcher to them)
- **`handler`** — `(ctx) => void | Promise<void>`

Returns `this` for chaining.

### `hook.run()`

Reads stdin, routes to matching handlers, writes output, exits. Call once at the end of your script.

Every handler that matches an event runs in registration order on one shared `ctx`, and their output merges into a single JSON object. `ctx.block()` stops the chain; output set before it is still printed, since Claude Code reads JSON on exit 2 too — so `suppressOriginalPrompt()`, `halt()` and `setSystemMessage()` work alongside a block, but no field (not even `allow()`) lets a blocked action through. The exception runs the other way: on `Stop`, `SubagentStop`, `TeammateIdle` and `TaskCompleted`, `halt()` wins over `block()` — Claude (or the teammate) stops instead of continuing. Setters like `setTitle()` keep the last call; `addContext()` appends, so each handler's text reaches Claude (joined with newlines).

Conflicting decisions resolve the way Claude Code resolves them across separate hooks, so a later handler can't loosen an earlier one's verdict: `defer()` > `ask()` > `allow()` on `PreToolUse` (and `deny()` > `ask()` > `allow()` on `PreModelSwitch`), `deny()` > `defer()` > `ask()` on `PreSkillShellCommand`, on `PermissionRequest` a `deny()` stands against a later `allow()`, on `Elicitation` a `decline()` overrides `accept()`/`cancel()`, and on `ElicitationResult` an `overrideAction('decline')` stands against a later `'accept'` or `'cancel'`.

Don't worry about `console.log()` in a handler: Claude Code reads stdout as JSON only when the JSON object is alone there, so `run()` holds back what handlers print. If the hook has output of its own (a decision, context, a plain-text path), the printed text goes to stderr instead, where it shows up in the debug log; otherwise it passes through unchanged, as plain-text stdout. Use `console.error()` for logging.

That starts when `run()` is called. Text printed earlier, by the top level of your script or a module it imports, has already reached stdout, so Claude Code reads the whole output as plain text and ignores the JSON: an `ask()` or a `deny()` is lost (a `block()` that exits 2 still blocks). Keep `console.log()` out of the code that runs before `hook.run()`.

A child process that inherits stdio isn't held back either: `execSync('npm run lint', { stdio: 'inherit' })` in a handler writes straight to the hook's stdout, with the same result. Send the child's stdout to stderr instead with `{ stdio: ['ignore', 2, 2] }`, or leave out `stdio` and use the output `execSync()` returns.

One case to watch: when the hook has no output of its own, text that starts with `{` and ends with `}` passes through too, and Claude Code doesn't read that as plain text. `console.log(ctx.event)` (Node prints `{ session_id: 's', ... }`) or `console.log(JSON.stringify(obj))` in a handler that sets nothing leaves exactly that on stdout with exit 0. Per the [hooks docs](https://code.claude.com/docs/en/hooks#exit-code-0), stdout that "starts with `{` and ends with `}` but isn't valid JSON" is "a parse failure", and a hook that exits 0 with JSON that can't be parsed or fails schema validation is a non-blocking error — the action goes ahead under a `hook failed` notice, or is blocked when the hook entry sets `"onFailure": "block"`; valid JSON is taken as the hook's own JSON output. So a debug print of an object can turn a working hook into a failing one. Log objects with `console.error()`.

### `hook.dispatch(event)`

Runs the matching handlers for one event and resolves to what `run()` would exit with and print — `{ exitCode, stdout, stderr }` — without reading stdin, writing output or exiting. Use it to unit-test a hook: export the hook from one module and call `run()` from the script Claude Code starts.

```ts
// hook.ts
export const hook = createHook().on('PreToolUse', 'Bash', (ctx) => {
  if (ctx.input.command.includes('rm -rf')) ctx.block('blocked by policy')
})

// main.ts — the script in settings.json
import { hook } from './hook'
hook.run()

// hook.test.ts
const result = await hook.dispatch({
  session_id: 's', transcript_path: 't', cwd: '/repo',
  hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' }, tool_use_id: 'tu1',
})
expect(result).toEqual({ exitCode: 2, stdout: '', stderr: 'blocked by policy\n' })
```

`event` can also be the raw JSON text. A handler error or invalid JSON resolves to the same exit code and message `run()` would use (see `onFailure`), never a rejected promise. `setEnv()` still appends to `CLAUDE_ENV_FILE` when that variable is set; multiline values aren't supported (the file is read line by line, so a newline or NUL would break it) and are rejected.

## Context API

All contexts expose:

| Property / method | Description |
|---|---|
| `ctx.event` | Raw parsed event object |
| `ctx.sessionId` | Current session ID |
| `ctx.cwd` | Working directory |
| `ctx.transcriptPath` | Path to the conversation transcript (written asynchronously, may lag the current turn) |
| `ctx.hookEventName` | Event name |
| `ctx.agentId` | ID of the subagent or in-process teammate the hook fires in, else `undefined` (main thread) |
| `ctx.agentType` | Agent name inside a subagent or a `--agent` session, else `undefined` |
| `ctx.promptId` | Current prompt ID, if present |
| `ctx.effort` | `{ level }` for the current turn, if present |
| `ctx.scratchpadDir` | Session's scratchpad directory path, if present (Claude Code v2.1.257+) |
| `ctx.permissionMode` | `'default' \| 'plan' \| 'acceptEdits' \| 'auto' \| 'dontAsk' \| 'bypassPermissions'`, if present |
| `ctx.model` | ID of the model in use, e.g. `'claude-opus-4-6[1m]'`; inside a subagent, the subagent's model. Present on tool, permission and Stop events (Claude Code v2.1.345+), and on `SessionStart` when known |
| `ctx.contextWindow` | `{ context_window_size }` — the model's context window in tokens; same events as `ctx.model`, except `SessionStart` |
| `ctx.setTerminalSequence(seq)` | Emit a terminal escape sequence (desktop notification, window title, bell — OSC 0/1/2/9/99/777 or BEL only). Works on every event, even ones that discard `systemMessage` |
| `ctx.setSystemMessage(msg)` | Show a warning to the user (`systemMessage`). Some events discard it (e.g. `Setup`, `SessionEnd`, `PreCompact`, `ConfigChange`) |
| `ctx.halt(stopReason?)` | Set `continue: false` — Claude stops processing after the hook runs; `stopReason` is shown to the user. It doesn't block a `PreToolUse` call — add `ctx.block()` for that. On `TeammateIdle`/`TaskCompleted` the teammate goes idle instead |

### `PreToolUseContext`

```ts
hook.on('PreToolUse', 'Bash', (ctx) => {
  ctx.toolName             // 'Bash'
  ctx.input                // { command, description?, timeout?, run_in_background?, dangerouslyDisableSandbox? }
  ctx.mcpServer            // { name, source, built_in? } when the tool belongs to an MCP server, else undefined
  ctx.block('reason')      // exit 2, block the tool call
  ctx.allow('reason?')     // explicitly allow (skip permission prompt); reason goes to the debug log
  ctx.ask('reason?')       // force the permission prompt; reason is shown to the user
  ctx.defer()              // `claude -p` only: end the turn so the host can resume this tool call later
  ctx.modify({ command: 'echo safe' })  // rewrite tool input
  ctx.addContext('info for Claude')
})
```

### `PermissionDeniedContext`

Fires after auto mode has already denied a tool call, so there is nothing to block, allow or rewrite. The only output is `retry()`:

```ts
hook.on('PermissionDenied', 'Bash', (ctx) => {
  ctx.toolName    // 'Bash'
  ctx.input       // the denied call's input
  ctx.toolUseId
  ctx.reason      // e.g. '[Irreversible Local Destruction]'
  ctx.mcpServer   // { name, source, built_in? } for MCP tools, else undefined
  if (ctx.input.command.startsWith('rm -rf ./dist')) ctx.retry()  // tell Claude it may try again; the denial itself stands
})
```

### `PermissionRequestContext`

`PermissionRequest` has its own output contract, so it gets its own context class
instead of reusing `PreToolUseContext`: exit code 2 is **not** honored for this
event, and the decision is a nested `decision` object rather than a flat
`permissionDecision` field.

```ts
hook.on('PermissionRequest', '*', (ctx) => {
  ctx.toolName               // tool awaiting the permission prompt
  ctx.input                  // its tool input
  ctx.mcpServer              // { name, source, built_in? } when the tool belongs to an MCP server, else undefined
  ctx.permissionSuggestions  // e.g. [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]

  ctx.allow()                                          // skip the interactive prompt
  ctx.allow({ updatedInput: { command: 'echo safe' } }) // ...with rewritten input
  ctx.deny('too dangerous')                             // deny with a reason
  ctx.deny('too dangerous', { interrupt: true })        // ...and interrupt the current turn
})
```

### `PostToolUseContext`

```ts
hook.on('PostToolUse', 'Bash', (ctx) => {
  ctx.toolName     // 'Bash'
  ctx.input        // tool input
  ctx.output       // tool response
  ctx.error        // error string (PostToolUseFailure only)
  ctx.isInterrupt  // true if the failure was a user interrupt (PostToolUseFailure only)
  ctx.durationMs   // execution time in ms
  ctx.mcpServer    // { name, source, built_in? } when the tool belongs to an MCP server, else undefined
  ctx.addContext('feedback for Claude')
  ctx.block('lint failed: ...')  // exit 2: Claude sees the reason as a hook error next to the tool result; the tool already ran
  ctx.setClassifierContext('user confirmed this destination')  // seen by the auto-mode permission classifier
  ctx.setUpdatedToolOutput({ redacted: true })     // replaces the output sent to the model (any tool)
  ctx.setUpdatedMCPToolOutput({ redacted: true })  // same, but MCP tools only — prefer setUpdatedToolOutput
})
```

> On `PostToolUseFailure`, only `addContext()` and `block()` have an effect: Claude Code can't rewrite a failed
> call's output, so `setUpdatedToolOutput()`, `setUpdatedMCPToolOutput()` and `setClassifierContext()` are ignored.

### `UserPromptSubmitContext`

```ts
hook.on('UserPromptSubmit', '*', (ctx) => {
  ctx.prompt                    // user message text
  ctx.source                    // 'user' | 'sdk' | 'system' | 'loop_wakeup' | 'schedule_wakeup' | 'poll_event' | undefined
  ctx.sessionTitle              // undefined unless already set
  ctx.attachments               // [{ type: 'image' | 'document', media_type?, file_path? }] sent with the prompt (Claude Code v2.1.348+), else undefined
  ctx.block('reason')           // rejects the prompt: {"decision":"block","reason":...} with exit 0; reason is shown to the user
  ctx.addContext('extra context injected before Claude sees the prompt')
  ctx.setTitle('Session title')
  ctx.suppressOriginalPrompt()  // when blocking, omit the original prompt from the block message
})
```

### `UserPromptExpansionContext`

```ts
hook.on('UserPromptExpansion', '*', (ctx) => {
  ctx.prompt                    // original slash command input, e.g. '/compact'
  ctx.commandName                // command name, e.g. 'compact'
  ctx.commandArgs                // arguments string (empty if none)
  ctx.commandSource              // e.g. 'projectSettings' | undefined
  ctx.expansionType              // 'slash_command' | 'mcp_prompt'
  ctx.block('reason')
  ctx.addContext('extra context')
  ctx.suppressOriginalPrompt()  // when blocking, omit the original prompt from the block message
})
```

> `setTitle()` is deprecated here — Claude Code ignores `sessionTitle` on this event. `UserPromptSubmit`
> also fires for slash commands, so set the title from a `UserPromptSubmit` handler instead.

### `PreSkillShellCommandContext`

Fires before a skill's injected shell command (`` !`cmd` `` or a ` ```! ` block) runs while the skill or command loads (Claude Code v2.1.332+). `PreToolUse` doesn't fire for these commands, so a policy that checks Bash calls needs a handler on both events:

```ts
const policy = (command: string) => command.includes('rm -rf') ? 'destructive commands are not allowed' : undefined

hook.on('PreToolUse', 'Bash', (ctx) => {
  const reason = policy(ctx.input.command)
  if (reason) ctx.block(reason)
})

hook.on('PreSkillShellCommand', 'Bash|PowerShell', (ctx) => {
  ctx.toolName       // 'Bash' | 'PowerShell' — the tool that runs the command (what the matcher filters on)
  ctx.command        // the shell command as it would run
  ctx.toolUseId      // ID of this command (it names no tool call in the transcript)
  ctx.commandName    // skill or command that is loading, e.g. 'pr-summary' or 'my-plugin:deploy'
  ctx.commandSource  // e.g. 'userSettings' | 'projectSettings' | 'policySettings' | 'plugin' | 'builtin', may be undefined
  ctx.invokedBy      // 'user' | 'claude' | 'other'
  const reason = policy(ctx.command)
  if (reason) ctx.deny(reason)  // JSON decision: the command doesn't run, the skill loads without its output
})
```

> Claude Code can't approve or rewrite an injected command from a hook, so there is no `allow()` or `modify()`. `block(reason)` (exit 2) and the JSON decisions `deny(reason?)` / `ask(reason?)` / `defer(reason?)` all keep the command from running, with `reason` in `permissionDecisionReason` — `ask` and `defer` block exactly like `deny` here: nothing prompts the user and nothing is resumed later, the skill simply loads without the command's output.
> `halt()` fails the whole skill invocation — none of its injected commands runs. Register the event in settings.json
> with `"matcher": "Bash|PowerShell"`, in a settings file or a plugin rather than the skill's own frontmatter.

### `StopContext`

```ts
hook.on('Stop', '*', (ctx) => {
  ctx.lastAssistantMessage  // last message Claude produced
  ctx.stopHookActive        // true when Claude is already continuing because a stop hook blocked
  ctx.backgroundTasks       // in-flight background work, e.g. [{ id, type, status, description, ... }]
  ctx.sessionCrons          // scheduled wakeups (CronCreate/ScheduleWakeup/loop) that will wake this session
  if (!ctx.stopHookActive) ctx.block('not done yet') // JSON decision: "block" with exit 0 — prevents Claude from stopping
  ctx.addContext('non-error feedback')  // conversation continues so the model can act on it
})

hook.on('SubagentStop', '*', (ctx) => {
  ctx.agentId              // subagent identifier
  ctx.agentType            // e.g. 'Explore'
  ctx.agentTranscriptPath  // path to the subagent's transcript
  ctx.stopHookActive       // true when the subagent is already continuing because a stop hook blocked
  ctx.backgroundTasks       // in-flight background work of the parent session
  ctx.sessionCrons          // scheduled wakeups that will wake the parent session
  ctx.addContext('non-error feedback')  // delivered to the subagent, which continues
})
```

> A handler that blocks on every call keeps the turn going: check `ctx.stopHookActive` (or a condition that
> can become true) before `ctx.block()`. Claude Code ends the turn anyway after eight continuations in a
> row; the count resets when Claude calls a tool, and `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` raises the cap.
>
> On `SubagentStop`, `backgroundTasks`/`sessionCrons` are scoped to the parent session, not the subagent.

### `SessionStartContext`

```ts
hook.on('SessionStart', '*', (ctx) => {
  ctx.source                       // 'startup' | 'resume' | 'clear' | 'compact' | 'fork'
  ctx.model                        // e.g. 'claude-sonnet-4-6'
  ctx.sessionTitle                 // the session's custom title (--name, /rename, a hook's setTitle()), undefined when none is set
  ctx.secondsSinceLastResponse     // resume/fork only
  ctx.contextTokens                // resume/fork only
  ctx.promptCacheLikelyExpired     // resume/fork only
  ctx.estimatedCacheWriteUsd       // resume/fork only
  ctx.setEnv('NODE_ENV', 'production')     // persists to CLAUDE_ENV_FILE; value is shell-quoted, read literally
  ctx.addContext('info for Claude')
  ctx.setInitialUserMessage('Continue where we left off')  // seeds the first turn
  ctx.setTitle('Fix login bug')
  ctx.setWatchPaths([`${ctx.cwd}/.env`])  // absolute file paths that trigger future FileChanged events
  ctx.reloadSkills()                       // re-scan skill/command dirs after this hook runs
})
```

> `setEnv()` writes one `export KEY=value` line to `CLAUDE_ENV_FILE`. Multiline values
> aren't supported: Claude Code reads that file line by line and discards it when a
> line isn't a plain assignment, so a newline or NUL is rejected.

### `FileChangedContext`

```ts
hook.on('FileChanged', '^\\.env$|^\\.envrc$', (ctx) => {
  ctx.filePath   // absolute path to changed file
  ctx.changeType // 'change' | 'add' | 'unlink'
  ctx.setEnv('UPDATED', '1')
  ctx.setWatchPaths([`${ctx.cwd}/.env`])  // absolute file paths; replaces the watch list
  ctx.setSystemMessage('env file changed, session restart recommended')  // brief terminal notification
})
```

> A matcher with a `.` in it is a regex, and `.` is a metacharacter: the naive `'.env|.envrc'`
> also matches `myenv` or `xenvrc`. Escape and anchor it, like above, to match only the
> literal names.

> `FileChanged` fires after the file has already changed on disk, so there is no
> `block()` — to tell the user something, use `ctx.setSystemMessage()`.

### `CwdChangedContext`

```ts
hook.on('CwdChanged', '*', (ctx) => {
  ctx.oldCwd  // previous working directory
  ctx.newCwd  // new working directory
  ctx.setWatchPaths([`${ctx.newCwd}/.env`])  // absolute file paths; replaces the watch list
})
```

> `CwdChanged` fires after the directory has already changed, so there is no
> `block()` — to tell the user something, use `ctx.setSystemMessage()`.

### `ElicitationContext`

```ts
hook.on('Elicitation', '*', (ctx) => {
  ctx.mcpServerName  // which MCP server is asking
  ctx.message        // the question shown to the user
  ctx.mode           // 'form' | 'url' | undefined
  ctx.block('automated sessions do not support interactive prompts')
})

hook.on('Elicitation', 'my-server', (ctx) => {
  // matcher filters on ctx.mcpServerName
  // Auto-respond instead of showing the interactive dialog
  ctx.accept({ answer: '42' })  // or ctx.decline() / ctx.cancel()
})
```

### `ElicitationResultContext`

```ts
hook.on('ElicitationResult', '*', (ctx) => {
  ctx.mcpServerName  // which MCP server asked
  ctx.action         // 'accept' | 'decline' | 'cancel'
  ctx.content        // the user's answer, if accepted
  // Override the already-given answer before it's sent to the MCP server
  ctx.overrideAction('decline')  // stands: a later handler's 'accept' or 'cancel' can't undo it
})
```

### `StopFailureContext`

```ts
hook.on('StopFailure', '*', (ctx) => {
  ctx.error                // SDKAssistantMessageError, e.g. 'rate_limit' | 'overloaded' | 'server_error' | ...
  ctx.errorDetails         // string | undefined — additional detail, when available
  ctx.lastAssistantMessage // string | undefined — last assistant text before the failure
})
```

### `InterruptContext`

```ts
hook.on('Interrupt', '*', (ctx) => {
  ctx.source  // 'user' | 'session' | 'system' — who stopped the turn
  ctx.reason  // 'stop' | 'permission_denied' | 'rewind' | 'other' — what ended it
  ctx.via     // 'terminal' | 'client' | undefined — how the stop arrived, when known
})

hook.on('Interrupt', 'user', (ctx) => {
  // matcher filters on ctx.source: runs only when a person stopped the turn
})
```

> Read-only notification — Claude Code ignores `Interrupt`'s output, so there is
> no `block()` and no setters, and the hook always exits 0. Requires Claude Code
> v2.1.335 or later.

### `NotificationContext`

```ts
hook.on('Notification', '*', (ctx) => {
  ctx.notificationType  // e.g. 'permission_prompt' | 'idle_prompt' | 'auth_success' | 'elicitation_dialog'
  ctx.message           // notification text
  ctx.title             // string | undefined — notification title, when present
})
```

> `addContext()` is deprecated here — Claude Code doesn't pass a Notification hook's `additionalContext` to
> Claude. Use the hook for side effects, or `setTerminalSequence()` for a desktop notification.

### `InstructionsLoadedContext`

```ts
hook.on('InstructionsLoaded', '*', (ctx) => {
  ctx.filePath    // absolute path to the loaded file
  ctx.memoryType  // 'User' | 'Project' | 'Local' | 'Managed'
  ctx.loadReason  // 'session_start' | 'nested_traversal' | 'path_glob_match' | 'include' | 'compact'
})

hook.on('InstructionsLoaded', 'session_start', (ctx) => {
  // matcher filters on ctx.loadReason
})
```

### `TaskCreatedContext` / `TaskCompletedContext`

```ts
hook.on('TaskCreated', '*', (ctx) => {
  ctx.taskId          // unique task identifier
  ctx.taskSubject     // short task title
  ctx.taskDescription // longer task description, if given
  ctx.teammateName    // teammate creating the task, if any (agent teams)
  ctx.block('reason') // exit 2, rolls back the task creation
})
```

> `TaskCompleted`'s `ctx.block()` keeps the task open by printing `{"decision":"block","reason":...}` with exit 0, like `Stop` — the model gets `reason` and keeps working.
>
> `TaskCreated`/`TaskCompleted` fire in any session that has the Task tools (`TaskCreate`, `TaskUpdate`) —
> agent teams aren't required. With agent teams (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`), `TaskCompleted`
> also fires when a teammate finishes its turn with tasks still in progress.

### `WorktreeCreateContext` / `WorktreeRemoveContext`

```ts
hook.on('WorktreeCreate', '*', (ctx) => {
  ctx.name  // requested worktree name (e.g. 'feature-x')
  ctx.block('worktree creation not allowed here')
  // To allow it, create the worktree yourself and report its path:
  ctx.provideWorktreePath('/home/user/worktrees/feature-x')
})

hook.on('WorktreeRemove', '*', (ctx) => {
  ctx.worktreePath  // absolute path to the worktree
  // Delete it yourself (Claude Code reads nothing else from the hook), or keep it:
  if (hasUnsavedWork(ctx.worktreePath)) ctx.block('uncommitted work in a non-git checkout')
})
```

> Configuring a `WorktreeCreate` hook makes Claude Code delegate worktree
> creation to it entirely (even inside a git repo) — `.block()` still works
> to reject the request, but to *allow* it your hook must create the
> worktree itself and report its absolute path via `ctx.provideWorktreePath()`,
> which prints the path as plain stdout — Claude Code reads a command hook's
> stdout as the path, so JSON setters (`setSystemMessage()`, ...) are not
> printed on this event.
>
> On `WorktreeRemove`, `ctx.block()` (exit 2) fails the removal as long as the
> directory still exists — the worktree stays on disk with no git fallback. The
> reason goes to the debug log; Claude Code discards the hook's JSON output.

### `SessionEndContext`

```ts
hook.on('SessionEnd', '*', (ctx) => {
  ctx.reason  // 'clear' | 'resume' | 'logout' | 'prompt_input_exit' | 'other'
})

hook.on('SessionEnd', 'logout', (ctx) => {
  // matcher filters on ctx.reason
})
```

> Claude Code gives `SessionEnd` hooks 1.5 seconds by default, far less than other events, so
> slow-starting commands (e.g. `npx`) can get killed before they run. To get more time, set
> `timeout` on the hook entry in a settings file — the budget rises to the highest such `timeout`,
> up to 60 seconds; a plugin hook's `timeout` doesn't raise it — or set the
> `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS` environment variable.

### `SubagentStartContext`

```ts
hook.on('SubagentStart', '*', (ctx) => {
  ctx.agentId    // subagent identifier
  ctx.agentType  // e.g. 'Explore'
  ctx.addContext('extra briefing for the subagent')
})
```

### `ConfigChangeContext`

```ts
hook.on('ConfigChange', '*', (ctx) => {
  ctx.source    // 'user_settings' | 'project_settings' | 'local_settings' | 'policy_settings' | 'skills'
  ctx.filePath  // absolute path to the changed config file, may be undefined
  ctx.block('settings changes need approval')  // exit 2, skips the reload that follows the change
})

hook.on('ConfigChange', 'user_settings', (ctx) => {
  // matcher filters on ctx.source
})
```

> `block()` skips the settings or skill reload; the change stays on disk. Claude Code ignores it for
> `policy_settings` and never shows the reason — it only goes to the debug log.

### `TeammateIdleContext`

```ts
hook.on('TeammateIdle', '*', (ctx) => {
  ctx.teammateName     // name of the teammate agent that went idle
  ctx.block('reason')  // JSON decision: "block" with exit 0 — keeps the teammate working
})
```

> Requires the experimental Agent Teams feature
> (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`).

### `PreCompactContext` / `PostCompactContext`

```ts
hook.on('PreCompact', '*', (ctx) => {
  ctx.trigger            // 'manual' | 'auto'
  ctx.customInstructions // string | null
  ctx.block('not now')   // exit 2, blocks compaction
  ctx.addInstructions('Keep the list of open TODOs and exact file paths')
  // ↑ steers the compaction summary: printed as plain-text stdout (cut at 10,000 chars),
  //   repeated calls append; other JSON output (e.g. setTerminalSequence) is then not printed
})

hook.on('PreCompact', 'manual', (ctx) => {
  // matcher filters on ctx.trigger
})

hook.on('PostCompact', '*', (ctx) => {
  ctx.trigger        // 'manual' | 'auto'
  ctx.compactSummary // the conversation summary produced by compaction
})
```

### `PostToolBatchContext`

```ts
hook.on('PostToolBatch', '*', (ctx) => {
  ctx.toolCalls  // [{ tool_name, tool_input, tool_response, tool_use_id }, ...]
  ctx.addContext('2 files changed, run the tests')  // injected once before the next model call
  ctx.block('reason')  // exit 2, stops the loop before the next model call
})
```

### `SetupContext`

```ts
hook.on('Setup', '*', (ctx) => {
  ctx.trigger       // 'init' | 'maintenance'
  ctx.setEnv('MY_VAR', 'value')       // persists an env var for subsequent Bash commands
  // no addContext(): Claude Code discards all Setup JSON output — use SessionStart for that
})
```

### `DirectoryAddedContext`

```ts
hook.on('DirectoryAdded', '*', (ctx) => {
  ctx.directory  // absolute path of the directory that was added
  ctx.source     // 'slash_command' (/add-dir) | 'register_repo_root' (SDK control_request)
})
```

> Read-only notification — no output or blocking is supported for this event.

### `MessageDisplayContext`

```ts
hook.on('MessageDisplay', '*', (ctx) => {
  ctx.turnId      // UUID of the current turn
  ctx.messageId   // UUID of the assistant message, stable across every flush
  ctx.index       // zero-based delta index within the message
  ctx.final       // true on the message's last flush
  ctx.delta       // newly completed lines since the prior flush
  ctx.setDisplayContent('rewritten text')  // replaces the displayed delta on screen only
})
```

> Display-only — `setDisplayContent` changes what's shown, not the stored message.
> Non-blocking: it fires for every batch of lines an assistant message flushes to the screen, and only for messages that stream text — a message with no text, such as a tool-call-only response, never triggers it. In non-interactive runs (`claude -p`, the Agent SDK) it fires once per assistant message instead of once per flush, with `index` 0, `final` true and the whole message in `delta`.

### `PreModelSwitchContext`

```ts
hook.on('PreModelSwitch', '*', (ctx) => {
  ctx.fromModel               // resolved model id before the switch
  ctx.toModel                 // resolved model id after the switch
  ctx.requestedModel          // what was asked for (alias, full id, or null for "default")
  ctx.source                  // 'command' | 'picker' | 'sdk'
  ctx.contextTokens           // prompt tokens the next request re-sends
  ctx.promptCacheWarm         // whether the current model's cache is likely still warm
  ctx.cacheTtl                // '5m' | '1h'
  ctx.estimatedCacheWriteUsd  // estimated cost of re-caching on the new model
  ctx.pricing                 // 'configured' | 'catalog' | 'default'
  ctx.allow('reason?')        // skips the interactive cache-miss confirm
  ctx.ask('reason?')          // forces the confirm prompt; reason is shown to the user
  ctx.deny('reason?')         // refuses the switch; a later allow()/ask() can't undo it
  ctx.block('reason')         // exit 2, cancels the switch
})

hook.on('PreModelSwitch', 'claude-opus-5', (ctx) => {
  // matcher filters on the canonical name of ctx.toModel, not ctx.source: like Claude Code,
  // 'claude-opus-5' also matches claude-opus-5[1m], dated IDs, and Bedrock/Vertex IDs.
  // A target with no canonical name (e.g. a gateway-only model ID) runs every handler
  // regardless of matcher, so a handler that blocks should check ctx.toModel itself
})
```

### `PostModelSwitchContext`

```ts
hook.on('PostModelSwitch', '*', (ctx) => {
  ctx.fromModel               // resolved model id before the switch
  ctx.toModel                 // resolved model id after the switch
  ctx.requestedModel          // what was asked for (alias, full id, or null for "default")
  ctx.source                  // 'command' | 'picker' | 'sdk' | 'auto' | 'resume'
  ctx.contextTokens           // prompt tokens the next request re-sends
  ctx.promptCacheWarm         // whether the current model's cache is likely still warm
  ctx.cacheTtl                // '5m' | '1h'
  ctx.estimatedCacheWriteUsd  // estimated cost of re-caching on the new model
  ctx.pricing                 // 'configured' | 'catalog' | 'default'
  ctx.addContext('note')      // reaches the model with the next request the new model serves
})
```

For all other events, the handler receives a `GenericContext` with `ctx.block(reason)` and base properties.

## Supported events

| Event | When it fires | Blockable | Context class |
|---|---|---|---|
| `PreToolUse` | Before any tool call | yes | `PreToolUseContext` |
| `PostToolUse` | After successful tool call | no — `block()` sends feedback to Claude | `PostToolUseContext` |
| `PostToolUseFailure` | After failed tool call | no — `block()` sends feedback to Claude | `PostToolUseContext` |
| `PostToolBatch` | After a batch of tool calls | yes | `PostToolBatchContext` |
| `PermissionRequest` | When permission dialog shows | via `decision`, not exit code | `PermissionRequestContext` |
| `PermissionDenied` | After auto mode denies a tool call | no | `PermissionDeniedContext` |
| `UserPromptSubmit` | Before Claude sees your message | yes | `UserPromptSubmitContext` |
| `UserPromptExpansion` | When a slash command expands | yes | `UserPromptExpansionContext` |
| `PreSkillShellCommand` | Before a skill's injected shell command runs | yes | `PreSkillShellCommandContext` |
| `SessionStart` | Session begins or resumes | no | `SessionStartContext` |
| `SessionEnd` | Session ends | no | `SessionEndContext` |
| `Stop` | Claude finishes a turn | yes | `StopContext` |
| `StopFailure` | Claude turn ended with error | no | `StopFailureContext` |
| `Interrupt` | An interrupt ends the main conversation's turn | no | `InterruptContext` |
| `SubagentStart` | Subagent spawned | no | `SubagentStartContext` |
| `SubagentStop` | Subagent finished | yes | `StopContext` |
| `TaskCreated` | Task created | yes | `TaskCreatedContext` |
| `TaskCompleted` | Task completed | yes | `TaskCompletedContext` |
| `WorktreeCreate` | Git worktree created | yes | `WorktreeCreateContext` |
| `WorktreeRemove` | Hook-created worktree being removed | yes | `WorktreeRemoveContext` |
| `FileChanged` | Watched file changed on disk | no | `FileChangedContext` |
| `CwdChanged` | Working directory changed | no | `CwdChangedContext` |
| `ConfigChange` | Claude Code config changed | yes | `ConfigChangeContext` |
| `TeammateIdle` | Teammate agent went idle | yes | `TeammateIdleContext` |
| `PreCompact` | Before context compaction | yes | `PreCompactContext` |
| `PostCompact` | After context compaction | no | `PostCompactContext` |
| `Elicitation` | An MCP server requests user input | yes | `ElicitationContext` |
| `ElicitationResult` | The user answered an MCP server's request, before the answer is sent back | yes | `ElicitationResultContext` |
| `InstructionsLoaded` | CLAUDE.md / rules loaded | no | `InstructionsLoadedContext` |
| `Notification` | System notification | no | `NotificationContext` |
| `Setup` | Session init/maintenance setup phase | no | `SetupContext` |
| `DirectoryAdded` | Directory added (`/add-dir` or SDK) | no | `DirectoryAddedContext` |
| `MessageDisplay` | Assistant message flushed to screen | no | `MessageDisplayContext` |
| `PreModelSwitch` | Before the active model changes | yes | `PreModelSwitchContext` |
| `PostModelSwitch` | After the active model changes | no | `PostModelSwitchContext` |

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Continue normally, or a decision carried by the JSON on stdout (a `UserPromptSubmit`/`Stop`/... block, a `PermissionRequest` deny) |
| `1` | A handler failed or stdin wasn't a hook event (default `onFailure: 'continue'`), or `claude-hook run` didn't find the script — non-blocking error |
| `2` | Block the action (stderr message shown in transcript); also a handler failure with `onFailure: 'block'` (see [`createHook`](#createhookoptions) for the exceptions) |

`ctx.block(reason)` sets exit code 2 automatically, except on `UserPromptSubmit`, `Stop`, `SubagentStop`, `TaskCompleted` and `TeammateIdle`: there it prints `{"decision":"block","reason":...}` with exit 0, the form Claude Code documents for them. Exit 2 with blank stdout can be read as a non-blocking error on these events when stderr looks like a missing script (`No such file` / `can't open`; on `UserPromptSubmit` this applies to a plugin's hook), so the block would be lost. Output set before the block (`suppressOriginalPrompt()`, `halt()`'s `continue: false` and `stopReason`, `setSystemMessage()`) is printed alongside the decision. Claude Code shows `reason` to the user the same way it shows the stderr of an exit-2 block. See [Exit code output](https://code.claude.com/docs/en/hooks.md#exit-code-output).

> **Since 1.8.0** a `UserPromptSubmit` block exits 0 with the decision on stdout; up to 1.7.x it exited 2 with the reason on stderr. A test that asserts on `dispatch()` for a blocked prompt should expect `{ exitCode: 0, stdout: '{"decision":"block","reason":"..."}', stderr: '' }` instead of `exitCode: 2`.

## TypeScript

All event payloads and context classes are fully typed. Import types directly:

```ts
import type { PreToolUseEvent, BashToolInput } from 'claude-hook'
```

For `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest` and `PermissionDenied`, a matcher naming exactly one tool types `ctx.input` for `Bash`, `PowerShell`, `Edit`, `Write`, `Read`, `Glob`, `Grep`, `WebFetch`, `WebSearch`, `Agent`, `Monitor`, `AskUserQuestion`, and `ExitPlanMode` (the keys of the exported `ToolInputMap`). Any other matcher — `Edit|Write`, `mcp__.*` — falls back to the untyped `ToolInput`:

```ts
hook.on('PreToolUse', 'WebFetch', (ctx) => {
  ctx.input.url  // string — typed as WebFetchToolInput
})

// Answer AskUserQuestion without showing the dialog: updatedInput paired with allow
hook.on('PreToolUse', 'AskUserQuestion', (ctx) => {
  const answers = Object.fromEntries(ctx.input.questions.map((q) => [q.question, q.options[0].label]))
  ctx.modify({ ...ctx.input, answers })
  ctx.allow()
})
```

> **Monitor commands:** on `PreToolUse` and `PermissionRequest`, a `Bash` matcher (also `Bash|PowerShell`, `^Bash$`, `Bash.*`) runs for shell commands Claude starts with the Monitor tool too (Claude Code v2.1.314+). The handler then sees a Bash call and can `block()` or `ask()`, but `allow()` and `modify()` have no effect on it. To allow or rewrite Monitor commands, match `Monitor` (or `Bash|Monitor`) — the handler then gets the Monitor call's own input (`MonitorToolInput`).
>
> Which of the two arrives depends on the matcher in **settings.json**, not on the one in `hook.on()`: with `"matcher": "Bash"` Claude Code sends a `Bash` call, so a `hook.on('PreToolUse', 'Monitor', ...)` handler never runs; with `"Bash|Monitor"`, `".*"` or no matcher it sends a `Monitor` call, which a `hook.on('PreToolUse', 'Bash', ...)` handler doesn't match. To cover Monitor commands from one script, use `Bash|Monitor` in both places.

## Upgrading to 1.0

1.0 removes methods that type-checked but did nothing on their event. TypeScript points at each call site:

| 0.x | 1.0 |
|---|---|
| `PermissionDenied` handler gets `PreToolUseContext` | It gets `PermissionDeniedContext`: `toolName`, `input`, `toolUseId`, `reason`, `mcpServer`, `retry()`. Drop `block()`/`allow()`/`ask()`/`defer()`/`modify()`/`addContext()` calls — the denial had already happened, so they had no effect |
| `PreToolUseContext.retry()` / `.reason` | Only on `PermissionDeniedContext`, the one event that uses them |
| `FileChangedContext.block()` / `CwdChangedContext.block()` | `ctx.setSystemMessage(text)` — shows the same notice, and doesn't discard `setWatchPaths()` like exit 2 did |
| `ctx.suppress()` | Remove it — Claude Code ignored `suppressOutput` |
| `SetupContext.addContext()` | Use `SessionStartContext.addContext()` — Claude Code discards Setup's JSON output |

## License

MIT
