# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.10.4] - 2026-12-29

### Fixed

- keep characters split between two stdout writes (#383)
- write all pending output when the handler calls process.exit() (#381)

### Changed

- warn that the yarn command loses the hook's JSON on yarn 1 (#385)

---


## [1.10.3] - 2026-12-28

### Fixed

- keep a block() or a denial when the handler calls process.exit() (#379)

---


## [1.10.2] - 2026-12-28

### Fixed

- hold back console.log() on Bun so the JSON output stays valid (#374)
- start the script directly when claude-hook run is on Bun (#373)

### Changed

- replace the pnpm dlx and yarn dlx commands, which lose the hook's JSON (#375)
- add the start-up time of a hook run with bun (#377)

---


## [1.10.1] - 2026-12-23

### Fixed

- keep a block() when the hook output can't be written as JSON (#365)

### Changed

- warn that a child process with inherited stdio breaks the JSON output (#369)
- quote the project path in the settings.json commands (#368)

---


## [1.10.0] - 2026-12-22

### Added

- add model and contextWindow (#361)

### Fixed

- deprecate addContext(), which Claude Code ignores (#362)
- keep overlapping dispatch() calls apart when a handler fails (#360)
- apply onFailure to a script error raised while stdin is read (#359)

### Changed

- warn that console.log() before run() breaks the JSON output (#363)

---


## [1.9.2] - 2026-12-18

### Fixed

- keep a deny() or decline made before the handler fails (#353)

---


## [1.9.1] - 2026-12-18

### Fixed

- keep a block() made before the handler fails (#349)
- keep a decline when a later overrideAction() accepts or cancels (#347)

### Changed

- warn that handler stdout shaped like JSON is not read as plain text (#351)

---


## [1.9.0] - 2026-12-18

### Added

- add attachments (#341)
- add stopHookActive to StopContext (#339)

### Fixed

- pass the arguments after the script path on to the script (#343)

### Changed

- correct the Task event, SessionEnd timeout, session title and agentId notes (#345)
- describe the JSON decisions of onFailure: 'block' in the fail-closed table (#337)

---


## [1.8.0] - 2026-12-14

### Added

- UserPromptSubmit blocks exit 0 with decision JSON instead of exit 2, also in dispatch() results (#335)

### Fixed

- drop accepted content when cancel() follows accept() (#331)

### Changed

- say an MCP server requests the input in the Elicitation rows (#333)

---


## [1.7.1] - 2026-12-14

### Fixed

- keep a UserPromptSubmit block that reads like a missing script (#329)
- match the matcher against source (#327)

---


## [1.7.0] - 2026-12-10

### Added

- discriminate HookSpecificOutput on hookEventName (#323)
- add JSON deny/ask/defer decisions to PreSkillShellCommand (#319)

### Changed

- correct when MessageDisplay fires (#325)
- parse the stdin event once in run() (#321)

---


## [1.6.0] - 2026-12-10

### Added

- add deny() to PreModelSwitch (#305)

### Fixed

- cap stdin at 10 MiB (#309)

### Changed

- anchor the FileChanged .env matcher example (#317)
- describe OIDC trusted publishing in CONTRIBUTING (#315)
- cache compiled matcher regexes (#307)

---


## [1.5.1] - 2026-12-09

### Fixed

- add McpServerProvenance.built_in (#303)
- block keep-working events with JSON (#301)

---


## [1.5.0] - 2026-12-09

### Added

- add the Interrupt event (#277)

### Fixed

- build dist before packing (#299)
- capture stdout before reading stdin (#297)
- ignore the matcher until documented (#295)
- coerce non-string matcher fields to empty (#293)
- keep CLI-provided enums open (#291)
- guard non-string matcher fields (#287)
- reject newlines in setEnv values (#285)
- type Notification.notification_type as a union (#281)
- type SessionEnd reason as ExitReason (#279)

### Changed

- explain why setEnv rejects newlines (#289)
- add read-only permissions to the workflow (#283)

---


## [1.4.0] - 2026-12-08

### Added

- add block() to send feedback to Claude (#273)

### Fixed

- keep a deny() when a later handler calls allow() (#272)
- a handler that hangs, crashes outside the chain, or prints to stdout no longer loses the decision (#271)

### Changed

- package metadata for npm and README intro links (#275)
- start the hook with node --import tsx instead of the tsx CLI (#274)

---


## [1.3.1] - 2026-12-03

### Fixed

- PreSkillShellCommand command_source is optional (#264)
- report a missing hook script in one line (#263)

---


## [1.3.0] - 2026-11-30

### Added

- add the PreSkillShellCommand event (#257)

### Fixed

- onFailure: 'block' denies a PermissionRequest and no longer traps Claude on Stop (#259)

---


## [1.2.1] - 2026-11-23

### Changed

- bump release workflow actions to v7 (#255)

---


## [1.2.0] - 2026-11-23

### Added

- add dispatch() to run handlers in-process for unit tests (#251)
- add addContext() (#243)

### Fixed

- point ESM consumers at index.d.mts (#249)
- deprecate setTitle(), which Claude Code ignores (#245)
- print provideWorktreePath() as plain stdout, not JSON (#241)

### Changed

- bump actions/checkout and actions/setup-node to v7 (#253)
- fix README claims that contradict the hooks docs (#247)

---


## [1.1.0] - 2026-11-20

### Added

- match model switches on the canonical model name (#231)

### Fixed

- keep JSON output on block() since Claude Code reads it on exit 2 (#233)
- ignore the matcher on events without matcher support (#229)
- match Elicitation/ElicitationResult on mcp_server_name (#227)

### Changed

- test on Windows and Node 18-24 (#237)
- halt() doesn't block PreToolUse; PostToolUse-only setters on PostToolUseFailure (#235)

---


## [1.0.0] - 2026-11-12

### Breaking

- remove deprecated suppress() and SetupContext.addContext() (#217)
- remove no-op block() from FileChangedContext and CwdChangedContext (#215)
- PermissionDenied handlers get a dedicated PermissionDeniedContext (#211)

### Added

- typed ctx.input on PermissionRequest via ToolInputMap overloads (#221)
- add WorktreeRemoveContext.block() to keep a worktree (#219)

### Changed

- add upgrade guide for 1.0 (#225)
- type-check tests and add compile-time checks of the public typings (#223)
- collect breaking (!) commits into a Breaking CHANGELOG section (#213)

---


## [0.11.0] - 2026-11-12

### Added

- add PreCompactContext.addInstructions() to steer the compaction summary (#207)
- typed inputs for Monitor, AskUserQuestion and ExitPlanMode (#203)

### Fixed

- resolve conflicting handler decisions with Claude Code's precedence (#205)
- add mode to WebSearchToolInput (#201)
- addContext() appends so every matching handler's context is kept (#199)
- flush hook output before exit so it isn't cut at 64 KB on POSIX (#197)

### Changed

- use CLAUDE_PROJECT_DIR in settings examples and document onFailure: block (#209)

---


## [0.10.0] - 2026-10-27

### Added

- type and document the '*' event wildcard in hook.on() (#195)
- catch handler errors in run() and add onFailure option (#191)
- typed tool inputs and on() overloads for PowerShell, Glob, Grep, WebFetch, WebSearch, Agent (#189)

### Fixed

- align BashToolInput and ReadToolInput with real tool schemas (#187)

---


## [0.9.0] - 2026-10-23

### Added

- add transcriptPath, agentId, agentType getters to BaseContext (#183)
- add ask()/defer() and decision reasons to PreToolUse and PreModelSwitch contexts (#181)
- add setSystemMessage() and halt() to BaseContext (#179)

### Fixed

- setEnv() shell-quotes values and validates keys (#177)

### Changed

- deprecate no-op suppress() and SetupContext.addContext() (#185)

---


## [0.8.1] - 2026-10-05

### Changed

- make release version bump commits Verified (#175)

---


## [0.8.0] - 2026-09-30

### Added

- add setEnv() to SetupContext (#173)
- add permissionMode getter to BaseContext, tighten permission_mode type (#165)
- add scratchpad_dir to BaseEvent (#163)

### Fixed

- PreModelSwitch/PostModelSwitch matcher routes on to_model, not source (#171)
- add PostCompact matcher routing on trigger (#169)
- matchMatcher supports comma separator and per-event character class (#167)

---


## [0.7.2] - 2026-09-30

### Added

- add terminalSequence to shared hook output (#161)

---


## [0.7.1] - 2026-09-28

### Added

- add mcp_server provenance to PreToolUse/PostToolUse/PermissionRequest events (#159)

---


## [0.7.0] - 2026-09-11

### Added

- add addContext() to StopContext (#155)
- add addContext() to SubagentStartContext (#153)
- add setClassifierContext/setUpdatedToolOutput/setUpdatedMCPToolOutput to PostToolUseContext (#151)
- add provideWorktreePath() to WorktreeCreateContext (#149)
- add addContext/setInitialUserMessage/setTitle/setWatchPaths/reloadSkills to SessionStartContext (#147)
- add overrideAction() to ElicitationResultContext (#143)
- add accept()/decline()/cancel() to ElicitationContext (#141)
- add title field to NotificationEvent, addContext() to NotificationContext (#139)
- add setWatchPaths() to CwdChangedContext (#137)
- add setWatchPaths() to FileChangedContext (#135)

### Fixed

- add background_tasks/session_crons to SubagentStopEvent (#157)
- PermissionRequest gets dedicated context with correct decision output shape (#145)
- type StopFailureEvent.error as SDKAssistantMessageError, add error_details/last_assistant_message (#133)

---


## [0.6.0] - 2026-09-03

### Added

- add is_interrupt field to PostToolUseFailureEvent (#125)
- add background_tasks/session_crons to StopEvent (#123)
- add source/sessionTitle to UserPromptSubmitEvent, suppressOriginalPrompt output (#119)
- enrich SessionStartEvent with real SDK fields (#117)
- add effort field to BaseEvent (#113)
- add PostModelSwitch hook event support (#111)
- add PreModelSwitch hook event support (#109)
- add MessageDisplay hook event support (#107)
- add DirectoryAdded hook event support (#105)
- add Setup hook event support (#103)

### Fixed

- replace loose PermissionSuggestion with the real PermissionUpdate union (#129)
- make PostToolBatchToolCall.tool_response optional, tool_input unknown (#127)
- tighten UserPromptExpansionEvent types, add suppressOriginalPrompt output (#121)
- tighten ConfigChangeEvent source union, make file_path optional (#115)

### Changed

- fix SessionEnd reason values in README (5, not 6) (#131)

---


## [0.5.2] - 2026-08-25

### Added

- expose agent_id/agent_type/agent_transcript_path on SubagentStart/SubagentStop (#97)
- add event field (change/add/unlink) to FileChangedEvent (#95)
- add trigger and compact_summary fields to PostCompactEvent (#91)
- add trigger and custom_instructions fields to PreCompactEvent (#89)

### Fixed

- TeammateIdleEvent uses teammate_name/team_name, not teammate_id (#101)
- TaskCreatedEvent/TaskCompletedEvent use task_subject/task_description, not description (#99)
- add reason field to PermissionDeniedEvent, require tool_use_id (#93)
- InstructionsLoadedEvent uses load_reason/file_path/memory_type, not reason/files (#87)
- ElicitationResultEvent uses mcp_server_name/action/content, not prompt/result (#85)
- ElicitationEvent uses message and mcp_server_name, not prompt (#83)

---


## [0.5.1] - 2026-08-18

### Added

- add tool_calls to PostToolBatchEvent and prompt_id to BaseEvent (#81)

### Fixed

- WorktreeCreateEvent uses name field, not worktree_path (#79)

---


## [0.5.0] - 2026-08-18

### Added

- add retry() to PreToolUseContext for PermissionDenied (#77)
- add block() to 8 context classes for officially blockable events (#73)
- add source and file_path fields to ConfigChangeEvent/ConfigChangeContext (#71)
- add reason field to SessionEndEvent/SessionEndContext (#69)

### Changed

- fix WorktreeRemove blockability in README (#75)

---


## [0.4.3] - 2026-08-04

### Fixed

- route matcher on command_name/reason/agent_type for 4 events
- extract FileChanged basename on both / and \ separators

### Changed

- fix FileChanged/CwdChanged blockability in README

---


## [0.4.2] - 2026-07-31

### Fixed

- read correct source field in SessionStart matcher

---


## [0.4.1] - 2026-07-30

### Fixed

- report actual event name in PreToolUseContext hookSpecificOutput

---


## [0.4.0] - 2026-07-23

### Added

- add typed context classes for remaining hook events

---


## [0.3.1] - 2026-06-29

### Fixed

- commit version bump to main before publishing to npm

### Changed

- guard against empty CHANGELOG + fix get_section regex
- fill CHANGELOG entry for v0.3.0
- fetch full git history in release workflow to resolve tags

---


## [0.3.0] - 2026-06-10

### Added

- `StopFailureContext` — dedicated context for `StopFailure` events with `error` accessor
- `ElicitationResultContext` — dedicated context for `ElicitationResult` events with `prompt` and `result` accessors
- `NotificationContext` — dedicated context for `Notification` events with `notificationType` and `message` accessors
- `InstructionsLoadedContext` — dedicated context for `InstructionsLoaded` events with `reason` and `files` accessors
- `TaskCreatedContext` / `TaskCompletedContext` — dedicated contexts for task lifecycle events with `taskId` and `description` accessors
- `WorktreeCreateContext` / `WorktreeRemoveContext` — dedicated contexts for worktree lifecycle events with `worktreePath` accessor

---


## [0.2.5] - 2026-06-01

### Changed

- Switched npm publishing to Trusted Publishers (OIDC) — removed long-lived `NPM_TOKEN`, added `--provenance` flag
- Added `CHANGELOG.md` following Keep a Changelog format with automated updates on release
- Upgraded Node.js to 24 in CI and release workflows (required for npm 11.x and Trusted Publishing support)

---


## [0.2.4] - 2026-04-28

### Added

- `UserPromptExpansionContext` — dedicated context for `UserPromptExpansion` events with `expansionType`, `commandName`, `commandArgs`, `commandSource`, and `prompt` accessors

### Fixed

- `UserPromptExpansionEvent` fields corrected to match real Claude Code events — was incorrectly typed as `{ expansion: string }`, actual fields are `expansion_type`, `command_name`, `command_args`, `command_source`, `prompt`
- LICENSE year updated to 2026

---

## [0.2.3] - 2026-04-28

### Fixed

- CI badge now triggers on `push` to `main`
- Node.js badge now sources version from the `engines` field in package.json

---

## [0.2.2] - 2026-04-28

### Added

- README badges: npm version, downloads, CI status, license, Node.js version

### Fixed

- CI workflow now triggers on version bump PRs
- Removed unused `e2e` npm script

---

## [0.2.1] - 2026-04-28

### Fixed

- `UserPromptSubmitEvent.prompt` field name corrected — Claude Code sends `prompt`, not `message`; `ctx.prompt` was always `undefined`
- Event type fields aligned with live Claude Code events; all context accessors verified with E2E tests

---

## [0.2.0] - 2026-04-27

### Fixed

- `PermissionRequest` and `PermissionDenied` events now route to `PreToolUseContext` — `ctx.toolName`, `ctx.input`, `ctx.allow()`, `ctx.block()` are now available for these events
- Package exports corrected to match actual tsup output filenames (`dist/index.js`, `dist/index.cjs`)
- `ToolInput` generics narrowed for typed `ctx.input` access per tool

---

## [0.1.1] - 2026-04-27

### Fixed

- YAML syntax error in release workflow version bump step
- Release workflow rewritten to push directly then open a version bump PR, avoiding branch protection conflicts

---

## [0.1.0] - 2026-04-27

### Added

- `createHook()` / `hook.on(eventName, matcher, handler)` / `hook.run()` — TypeScript middleware API for Claude Code hooks
- Context classes: `PreToolUseContext`, `PostToolUseContext`, `UserPromptSubmitContext`, `StopContext`, `SessionStartContext`, `FileChangedContext`, `CwdChangedContext`, `ElicitationContext`, `GenericContext`
- Full event type definitions for all 26+ Claude Code hook events
- `claude-hook run <script>` CLI — runs TypeScript hook scripts via `tsx` without a build step
- CI workflow and manual release pipeline with `patch` / `minor` / `major` input
