import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { PreToolUseContext, PermissionDeniedContext, PermissionRequestContext, UserPromptSubmitContext, UserPromptExpansionContext, PreSkillShellCommandContext, PostToolUseContext, FileChangedContext, CwdChangedContext, ElicitationContext, SessionStartContext, SessionEndContext, InterruptContext, SubagentStartContext, ConfigChangeContext, TeammateIdleContext, PreCompactContext, PostCompactContext, PostToolBatchContext, StopContext, StopFailureContext, ElicitationResultContext, NotificationContext, InstructionsLoadedContext, TaskCreatedContext, TaskCompletedContext, WorktreeCreateContext, WorktreeRemoveContext, SetupContext, DirectoryAddedContext, MessageDisplayContext, PreModelSwitchContext, PostModelSwitchContext, GenericContext } from '../context'
import type { BaseContext } from '../context'
import type { BashToolInput, ReadToolInput, WebFetchToolInput, WebSearchToolInput, AgentToolInput, MonitorToolInput, AskUserQuestionToolInput, ExitPlanModeToolInput, PreToolUseEvent, PostToolUseEvent, PostToolUseFailureEvent, UserPromptSubmitEvent, UserPromptExpansionEvent, PreSkillShellCommandEvent, FileChangedEvent, CwdChangedEvent, ElicitationEvent, SessionStartEvent, SessionEndEvent, InterruptEvent, SubagentStartEvent, ConfigChangeEvent, TeammateIdleEvent, PreCompactEvent, PostCompactEvent, PostToolBatchEvent, PermissionRequestEvent, PermissionDeniedEvent, StopEvent, SubagentStopEvent, StopFailureEvent, ElicitationResultEvent, NotificationEvent, InstructionsLoadedEvent, TaskCreatedEvent, TaskCompletedEvent, WorktreeCreateEvent, WorktreeRemoveEvent, SetupEvent, DirectoryAddedEvent, MessageDisplayEvent, PreModelSwitchEvent, PostModelSwitchEvent } from '../types'

// HookSpecificOutput is a discriminated union on hookEventName: these assertions check the JSON a
// hook prints, so they read the emitted shape instead of narrowing to one member per event
function output(ctx: BaseContext): Record<string, unknown> | undefined {
  return ctx._getOutput().hookSpecificOutput as Record<string, unknown> | undefined
}

const baseEvent = {
  session_id: 'sess1',
  transcript_path: '/tmp/t.jsonl',
  cwd: '/home/user',
  permission_mode: 'default' as const,
  tool_use_id: 'tu1',
  prompt_id: 'prompt1',
}

const preToolEvent: PreToolUseEvent = {
  ...baseEvent,
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command: 'rm -rf /tmp/foo' },
}

const postToolEvent: PostToolUseEvent = {
  ...baseEvent,
  hook_event_name: 'PostToolUse',
  tool_name: 'Bash',
  tool_input: { command: 'ls' },
  tool_response: { output: 'file.txt', exit_code: 0 },
}

const promptEvent: UserPromptSubmitEvent = {
  ...baseEvent,
  hook_event_name: 'UserPromptSubmit',
  prompt: 'DROP TABLE users',
}

describe('PreToolUseContext', () => {
  test('Bash and Read inputs expose their real optional fields', () => {
    const bash = new PreToolUseContext<BashToolInput>({
      ...preToolEvent,
      tool_input: { command: 'npm test', timeout: 60000, run_in_background: true, dangerouslyDisableSandbox: true },
    })
    expect(bash.input.timeout).toBe(60000)
    expect(bash.input.run_in_background).toBe(true)
    expect(bash.input.dangerouslyDisableSandbox).toBe(true)

    const read = new PreToolUseContext<ReadToolInput>({
      ...preToolEvent,
      tool_name: 'Read',
      tool_input: { file_path: 'spec.pdf', pages: '1-5', allow_large: true },
    })
    expect(read.input.pages).toBe('1-5')
    expect(read.input.allow_large).toBe(true)
  })

  test('WebFetch and Agent inputs are typed', () => {
    const fetch = new PreToolUseContext<WebFetchToolInput>({
      ...preToolEvent,
      tool_name: 'WebFetch',
      tool_input: { url: 'https://example.com', prompt: 'summarize', offset: 100 },
    })
    expect(fetch.input.url).toBe('https://example.com')

    const agent = new PreToolUseContext<AgentToolInput>({
      ...preToolEvent,
      tool_name: 'Agent',
      tool_input: { description: 'find bugs', prompt: 'p', subagent_type: 'Explore', isolation: 'worktree', mode: 'plan' },
    })
    expect(agent.input.subagent_type).toBe('Explore')
    expect(agent.input.isolation).toBe('worktree')
  })

  test('WebSearch input carries the search mode', () => {
    const search = new PreToolUseContext<WebSearchToolInput>({
      ...preToolEvent,
      tool_name: 'WebSearch',
      tool_input: { query: 'claude hooks', mode: 'standard' },
    })
    expect(search.input.mode).toBe('standard')
  })

  test('Monitor, AskUserQuestion and ExitPlanMode inputs are typed', () => {
    const monitor = new PreToolUseContext<MonitorToolInput>({
      ...preToolEvent,
      tool_name: 'Monitor',
      tool_input: { description: 'watch logs', timeout_ms: 60000, command: 'tail -f app.log' },
    })
    expect(monitor.input.command).toBe('tail -f app.log')

    const ask = new PreToolUseContext<AskUserQuestionToolInput>({
      ...preToolEvent,
      tool_name: 'AskUserQuestion',
      tool_input: {
        questions: [{ question: 'Which DB?', header: 'DB', multiSelect: false, options: [{ label: 'Postgres', description: 'SQL' }, { label: 'Mongo', description: 'NoSQL' }] }],
      },
    })
    ask.modify({ ...ask.input, answers: { 'Which DB?': ask.input.questions[0].options[0].label } })
    ask.allow()
    expect(ask._getOutput().hookSpecificOutput).toMatchObject({ permissionDecision: 'allow', updatedInput: { answers: { 'Which DB?': 'Postgres' } } })

    const plan = new PreToolUseContext<ExitPlanModeToolInput>({
      ...preToolEvent,
      tool_name: 'ExitPlanMode',
      tool_input: { plan: '## Plan', planFilePath: '/p/plan.md' },
    })
    expect(plan.input.planFilePath).toBe('/p/plan.md')
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.block('too dangerous')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('too dangerous')
  })

  test('promptId accessor inherited from BaseContext', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    expect(ctx.promptId).toBe('prompt1')
  })

  test('effort accessor inherited from BaseContext', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    expect(ctx.effort).toBeUndefined()

    const withEffort = new PreToolUseContext({ ...preToolEvent, effort: { level: 'high' } })
    expect(withEffort.effort).toEqual({ level: 'high' })
  })

  test('setTerminalSequence inherited from BaseContext sets terminalSequence on output', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.setTerminalSequence('\x1b]777;notify;title;body\x07')
    expect(ctx._getOutput().terminalSequence).toBe('\x1b]777;notify;title;body\x07')
  })

  test('setSystemMessage inherited from BaseContext sets systemMessage on output', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.setSystemMessage('heads up')
    expect(ctx._getOutput().systemMessage).toBe('heads up')
  })

  test('halt inherited from BaseContext sets continue: false and optional stopReason', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.halt()
    expect(ctx._getOutput()).toEqual({ continue: false })

    const withReason = new PreToolUseContext(preToolEvent)
    withReason.halt('budget exceeded')
    expect(withReason._getOutput()).toEqual({ continue: false, stopReason: 'budget exceeded' })
  })

  test('transcriptPath, agentId, agentType accessors inherited from BaseContext', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    expect(ctx.transcriptPath).toBe('/tmp/t.jsonl')
    expect(ctx.agentId).toBeUndefined()
    expect(ctx.agentType).toBeUndefined()

    const inSubagent = new TaskCreatedContext({
      ...baseEvent,
      hook_event_name: 'TaskCreated',
      task_id: 't1',
      task_subject: 'Write tests',
      agent_id: 'agent-7',
      agent_type: 'Explore',
    })
    expect(inSubagent.agentId).toBe('agent-7')
    expect(inSubagent.agentType).toBe('Explore')
  })

  test('model and contextWindow accessors inherited from BaseContext', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    expect(ctx.model).toBeUndefined()
    expect(ctx.contextWindow).toBeUndefined()

    const withModel = new PreToolUseContext({
      ...preToolEvent,
      model: 'claude-opus-4-6[1m]',
      context_window: { context_window_size: 1_000_000 },
    })
    expect(withModel.model).toBe('claude-opus-4-6[1m]')
    expect(withModel.contextWindow).toEqual({ context_window_size: 1_000_000 })
  })

  test('scratchpadDir accessor inherited from BaseContext', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    expect(ctx.scratchpadDir).toBeUndefined()

    const withScratchpad = new PreToolUseContext({ ...preToolEvent, scratchpad_dir: '/home/user/.claude/scratch/sess1' })
    expect(withScratchpad.scratchpadDir).toBe('/home/user/.claude/scratch/sess1')
  })

  test('permissionMode accessor inherited from BaseContext', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    expect(ctx.permissionMode).toBe('default')

    const planMode = new PreToolUseContext({ ...preToolEvent, permission_mode: 'plan' })
    expect(planMode.permissionMode).toBe('plan')
  })

  test('modify sets updatedInput in hookSpecificOutput', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.modify({ command: 'echo safe' })
    expect(output(ctx)?.updatedInput).toEqual({ command: 'echo safe' })
  })

  test('addContext sets additionalContext', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.addContext('extra info')
    expect(output(ctx)?.additionalContext).toBe('extra info')
  })

  test('addContext called again appends instead of replacing', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.addContext('from the first handler')
    ctx.allow()
    ctx.addContext('from the second handler')
    expect(output(ctx)?.additionalContext).toBe('from the first handler\nfrom the second handler')
    expect(output(ctx)?.permissionDecision).toBe('allow')
  })

  test('allow sets permissionDecision', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.allow()
    expect(output(ctx)?.permissionDecision).toBe('allow')
  })

  test.each(['allow', 'ask', 'defer'] as const)('%s sets permissionDecision and optional reason', (decision) => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx[decision]('because')
    expect(ctx._getOutput().hookSpecificOutput).toEqual({
      hookEventName: 'PreToolUse',
      permissionDecision: decision,
      permissionDecisionReason: 'because',
    })
  })

  test('a later decision of equal or higher precedence replaces the earlier one and its reason', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.modify({ command: 'echo safe' })
    ctx.allow('looks fine')
    ctx.ask('confirm rewritten command')
    const out = JSON.parse(JSON.stringify(ctx._getOutput()))
    expect(out.hookSpecificOutput).toEqual({
      hookEventName: 'PreToolUse',
      updatedInput: { command: 'echo safe' },
      permissionDecision: 'ask',
      permissionDecisionReason: 'confirm rewritten command',
    })
    ctx.ask()
    expect(JSON.parse(JSON.stringify(ctx._getOutput())).hookSpecificOutput.permissionDecisionReason).toBeUndefined()
  })

  test('decisions follow Claude Code precedence: a weaker decision never overrides a stronger one', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    ctx.ask('policy wants a human')
    ctx.allow('another handler is fine with it')
    expect(ctx._getOutput().hookSpecificOutput).toMatchObject({ permissionDecision: 'ask', permissionDecisionReason: 'policy wants a human' })
    ctx.defer()
    ctx.ask()
    ctx.allow()
    expect(output(ctx)?.permissionDecision).toBe('defer')
  })

  test('toolName and input accessors', () => {
    const ctx = new PreToolUseContext<BashToolInput>(preToolEvent)
    expect(ctx.toolName).toBe('Bash')
    expect(ctx.input.command).toBe('rm -rf /tmp/foo')
  })

  test('permissionSuggestions is undefined when omitted', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    expect(ctx.permissionSuggestions).toBeUndefined()
  })

  test('mcpServer accessor is undefined when omitted', () => {
    const ctx = new PreToolUseContext(preToolEvent)
    expect(ctx.mcpServer).toBeUndefined()
  })

  test('mcpServer accessor returns name/source/built_in when present', () => {
    const ctx = new PreToolUseContext({ ...preToolEvent, mcp_server: { name: 'github', source: 'user', built_in: true } })
    expect(ctx.mcpServer).toEqual({ name: 'github', source: 'user', built_in: true })
    expect(ctx.mcpServer?.built_in).toBe(true)
  })
})

describe('PermissionRequestContext', () => {
  const permissionRequestEvent: PermissionRequestEvent = {
    ...baseEvent,
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'rm -rf /tmp/foo' },
    permission_suggestions: [
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'rm -rf *' }], behavior: 'deny', destination: 'session' },
      { type: 'setMode', mode: 'plan', destination: 'localSettings' },
      { type: 'addDirectories', directories: ['/home/user/other-repo'], destination: 'cliArg' },
    ],
  }

  test('toolName and input accessors', () => {
    const ctx = new PermissionRequestContext<BashToolInput>(permissionRequestEvent)
    expect(ctx.toolName).toBe('Bash')
    expect(ctx.input.command).toBe('rm -rf /tmp/foo')
  })

  test('permissionSuggestions accessor returns the real PermissionUpdate union shape', () => {
    const ctx = new PermissionRequestContext(permissionRequestEvent)
    const suggestions = ctx.permissionSuggestions
    expect(suggestions).toHaveLength(3)
    expect(suggestions?.[0]).toEqual({ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'rm -rf *' }], behavior: 'deny', destination: 'session' })
    expect(suggestions?.[1]).toEqual({ type: 'setMode', mode: 'plan', destination: 'localSettings' })
    expect(suggestions?.[2]).toEqual({ type: 'addDirectories', directories: ['/home/user/other-repo'], destination: 'cliArg' })
  })

  test('permissionSuggestions is undefined when omitted', () => {
    const ctx = new PermissionRequestContext({ ...permissionRequestEvent, permission_suggestions: undefined })
    expect(ctx.permissionSuggestions).toBeUndefined()
  })

  test('allow emits the nested decision object, not flat permissionDecision', () => {
    const ctx = new PermissionRequestContext(permissionRequestEvent)
    ctx.allow()
    expect(ctx._getOutput().hookSpecificOutput).toEqual({
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow' },
    })
  })

  test('allow with updatedInput and updatedPermissions', () => {
    const ctx = new PermissionRequestContext(permissionRequestEvent)
    ctx.allow({ updatedInput: { command: 'echo safe' }, updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] })
    expect(output(ctx)?.decision).toEqual({
      behavior: 'allow',
      updatedInput: { command: 'echo safe' },
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    })
  })

  test('deny emits the nested decision object with behavior deny', () => {
    const ctx = new PermissionRequestContext(permissionRequestEvent)
    ctx.deny('too dangerous', { interrupt: true })
    expect(output(ctx)?.decision).toEqual({
      behavior: 'deny',
      message: 'too dangerous',
      interrupt: true,
    })
  })

  test('deny with no arguments', () => {
    const ctx = new PermissionRequestContext(permissionRequestEvent)
    ctx.deny()
    expect(output(ctx)?.decision).toEqual({
      behavior: 'deny',
      message: undefined,
      interrupt: undefined,
    })
  })

  test('mcpServer accessor is undefined when omitted', () => {
    const ctx = new PermissionRequestContext(permissionRequestEvent)
    expect(ctx.mcpServer).toBeUndefined()
  })

  test('mcpServer accessor returns name/source/built_in when present', () => {
    const ctx = new PermissionRequestContext({ ...permissionRequestEvent, mcp_server: { name: 'github', source: 'plugin', built_in: true } })
    expect(ctx.mcpServer).toEqual({ name: 'github', source: 'plugin', built_in: true })
    expect(ctx.mcpServer?.built_in).toBe(true)
  })
})

describe('PermissionRequestContext with several handlers', () => {
  const event: PermissionRequestEvent = { ...baseEvent, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }

  test('allow() after deny() keeps the deny', () => {
    const ctx = new PermissionRequestContext(event)
    ctx.deny('not in this repo')
    ctx.allow({ updatedInput: { command: 'true' } })
    expect(output(ctx)?.decision).toEqual({ behavior: 'deny', message: 'not in this repo', interrupt: undefined })
  })

  test('deny() after allow() replaces the allow', () => {
    const ctx = new PermissionRequestContext(event)
    ctx.allow()
    ctx.deny('second handler says no')
    expect(output(ctx)?.decision).toMatchObject({ behavior: 'deny', message: 'second handler says no' })
  })
})

describe('PostToolUseContext', () => {
  test('output accessor returns tool_response', () => {
    const ctx = new PostToolUseContext(postToolEvent)
    expect((ctx.output as { exit_code: number }).exit_code).toBe(0)
  })

  test('addContext sets additionalContext', () => {
    const ctx = new PostToolUseContext(postToolEvent)
    ctx.addContext('done')
    expect(output(ctx)?.additionalContext).toBe('done')
  })

  test('isInterrupt is undefined for PostToolUse', () => {
    const ctx = new PostToolUseContext(postToolEvent)
    expect(ctx.isInterrupt).toBeUndefined()
  })

  test('isInterrupt accessor for PostToolUseFailure', () => {
    const failureEvent: PostToolUseFailureEvent = {
      ...baseEvent,
      hook_event_name: 'PostToolUseFailure',
      tool_name: 'Bash',
      tool_input: { command: 'sleep 100' },
      error: 'interrupted by user',
      is_interrupt: true,
    }
    const ctx = new PostToolUseContext(failureEvent)
    expect(ctx.isInterrupt).toBe(true)
    expect(ctx.error).toBe('interrupted by user')
  })

  test('isInterrupt is undefined for PostToolUseFailure when omitted', () => {
    const failureEvent: PostToolUseFailureEvent = {
      ...baseEvent,
      hook_event_name: 'PostToolUseFailure',
      tool_name: 'Bash',
      tool_input: { command: 'ls /nonexistent' },
      error: 'no such file or directory',
    }
    const ctx = new PostToolUseContext(failureEvent)
    expect(ctx.isInterrupt).toBeUndefined()
  })

  test('setClassifierContext sets classifierContext in hookSpecificOutput', () => {
    const ctx = new PostToolUseContext(postToolEvent)
    ctx.setClassifierContext('user confirmed this destination')
    expect(output(ctx)?.classifierContext).toBe('user confirmed this destination')
  })

  test('setUpdatedToolOutput sets updatedToolOutput in hookSpecificOutput', () => {
    const ctx = new PostToolUseContext(postToolEvent)
    ctx.setUpdatedToolOutput({ redacted: true })
    expect(output(ctx)?.updatedToolOutput).toEqual({ redacted: true })
  })

  test('setUpdatedMCPToolOutput sets updatedMCPToolOutput in hookSpecificOutput', () => {
    const ctx = new PostToolUseContext(postToolEvent)
    ctx.setUpdatedMCPToolOutput({ redacted: true })
    expect(output(ctx)?.updatedMCPToolOutput).toEqual({ redacted: true })
  })

  test('mcpServer accessor is undefined when omitted', () => {
    const ctx = new PostToolUseContext(postToolEvent)
    expect(ctx.mcpServer).toBeUndefined()
  })

  test('mcpServer accessor returns name/source when present', () => {
    const ctx = new PostToolUseContext({ ...postToolEvent, mcp_server: { name: 'github', source: 'project' } })
    expect(ctx.mcpServer).toEqual({ name: 'github', source: 'project' })
  })
})

describe('PostToolUseContext.block()', () => {
  test('sets the block reason on PostToolUse and PostToolUseFailure', () => {
    const failure: PostToolUseFailureEvent = { ...baseEvent, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'exit 1' }
    for (const event of [postToolEvent, failure]) {
      const ctx = new PostToolUseContext(event)
      ctx.block('tests must pass before the next edit')
      expect(ctx._isBlocked()).toBe(true)
      expect(ctx._getBlockReason()).toBe('tests must pass before the next edit')
    }
  })
})

describe('UserPromptSubmitContext', () => {
  test('block sets _blocked', () => {
    const ctx = new UserPromptSubmitContext(promptEvent)
    ctx.block('no DDL')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('no DDL')
  })

  test('prompt accessor', () => {
    const ctx = new UserPromptSubmitContext(promptEvent)
    expect(ctx.prompt).toBe('DROP TABLE users')
  })

  test('setTitle sets sessionTitle', () => {
    const ctx = new UserPromptSubmitContext(promptEvent)
    ctx.setTitle('My Session')
    expect(output(ctx)?.sessionTitle).toBe('My Session')
  })

  test('source and sessionTitle accessors', () => {
    const ctx = new UserPromptSubmitContext({ ...promptEvent, source: 'loop_wakeup', session_title: 'Nightly check' })
    expect(ctx.source).toBe('loop_wakeup')
    expect(ctx.sessionTitle).toBe('Nightly check')
  })

  test('attachments lists the images and documents sent with the prompt', () => {
    const attachments = [
      { type: 'image', media_type: 'image/png', file_path: '/home/user/.claude/image-cache/s/1.png' },
      { type: 'document', media_type: 'application/pdf' },
    ]
    const ctx = new UserPromptSubmitContext({ ...promptEvent, attachments })
    expect(ctx.attachments).toEqual(attachments)
    expect(ctx.attachments?.filter((a) => a.type === 'image').map((a) => a.file_path)).toEqual(['/home/user/.claude/image-cache/s/1.png'])
  })

  test('attachments is undefined when Claude Code sends none', () => {
    expect(new UserPromptSubmitContext(promptEvent).attachments).toBeUndefined()
  })

  test('source and sessionTitle are undefined when omitted', () => {
    const ctx = new UserPromptSubmitContext(promptEvent)
    expect(ctx.source).toBeUndefined()
    expect(ctx.sessionTitle).toBeUndefined()
  })

  test('suppressOriginalPrompt sets suppressOriginalPrompt in hookSpecificOutput', () => {
    const ctx = new UserPromptSubmitContext(promptEvent)
    ctx.suppressOriginalPrompt()
    expect(output(ctx)?.suppressOriginalPrompt).toBe(true)
  })
})

describe('UserPromptExpansionContext', () => {
  const event: UserPromptExpansionEvent = {
    ...baseEvent,
    hook_event_name: 'UserPromptExpansion',
    expansion_type: 'slash_command',
    command_name: 'test-expansion',
    command_args: '',
    command_source: 'projectSettings',
    prompt: '/test-expansion',
  }

  test('accessors return correct fields', () => {
    const ctx = new UserPromptExpansionContext(event)
    expect(ctx.expansionType).toBe('slash_command')
    expect(ctx.commandName).toBe('test-expansion')
    expect(ctx.commandArgs).toBe('')
    expect(ctx.commandSource).toBe('projectSettings')
    expect(ctx.prompt).toBe('/test-expansion')
  })

  test('block sets _blocked', () => {
    const ctx = new UserPromptExpansionContext(event)
    ctx.block('no slash commands')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('no slash commands')
  })

  test('addContext sets additionalContext with correct hookEventName', () => {
    const ctx = new UserPromptExpansionContext(event)
    ctx.addContext('extra info')
    expect(output(ctx)?.additionalContext).toBe('extra info')
    expect(output(ctx)?.hookEventName).toBe('UserPromptExpansion')
  })

  test('setTitle sets sessionTitle', () => {
    const ctx = new UserPromptExpansionContext(event)
    ctx.setTitle('Slash Session')
    expect(output(ctx)?.sessionTitle).toBe('Slash Session')
  })

  test('suppressOriginalPrompt sets suppressOriginalPrompt in hookSpecificOutput', () => {
    const ctx = new UserPromptExpansionContext(event)
    ctx.suppressOriginalPrompt()
    expect(output(ctx)?.suppressOriginalPrompt).toBe(true)
  })

  test('commandSource is undefined when omitted', () => {
    const { command_source, ...rest } = event
    const ctx = new UserPromptExpansionContext(rest as UserPromptExpansionEvent)
    expect(ctx.commandSource).toBeUndefined()
  })

  test('expansionType accepts mcp_prompt', () => {
    const ctx = new UserPromptExpansionContext({ ...event, expansion_type: 'mcp_prompt' })
    expect(ctx.expansionType).toBe('mcp_prompt')
  })
})

describe('PreSkillShellCommandContext', () => {
  const event: PreSkillShellCommandEvent = {
    ...baseEvent,
    hook_event_name: 'PreSkillShellCommand',
    tool_name: 'Bash',
    tool_input: { command: 'gh pr diff' },
    command_name: 'pr-summary',
    command_source: 'projectSettings',
    invoked_by: 'user',
  }

  test('accessors return correct fields', () => {
    const ctx = new PreSkillShellCommandContext(event)
    expect(ctx.toolName).toBe('Bash')
    expect(ctx.command).toBe('gh pr diff')
    expect(ctx.toolUseId).toBe('tu1')
    expect(ctx.commandName).toBe('pr-summary')
    expect(ctx.commandSource).toBe('projectSettings')
    expect(ctx.invokedBy).toBe('user')
    expect(ctx.permissionMode).toBe('default')
  })

  test('commandSource is undefined when omitted', () => {
    const { command_source, ...rest } = event
    expect(new PreSkillShellCommandContext(rest).commandSource).toBeUndefined()
  })

  test('block sets _blocked and leaves the JSON output empty', () => {
    const ctx = new PreSkillShellCommandContext(event)
    ctx.block('no network in skills')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('no network in skills')
    expect(ctx._getOutput()).toEqual({})
  })

  test('deny(), ask() and defer() emit their permissionDecision with the reason, without blocking', () => {
    const denied = new PreSkillShellCommandContext(event)
    denied.deny('no network in skills')
    expect(denied._getOutput().hookSpecificOutput).toEqual({
      hookEventName: 'PreSkillShellCommand',
      permissionDecision: 'deny',
      permissionDecisionReason: 'no network in skills',
    })
    expect(denied._isBlocked()).toBe(false)

    const asked = new PreSkillShellCommandContext(event)
    asked.ask('needs a review')
    // ask blocks the command here exactly like deny: nothing prompts the user
    expect(asked._getOutput().hookSpecificOutput).toMatchObject({ permissionDecision: 'ask', permissionDecisionReason: 'needs a review' })

    const deferred = new PreSkillShellCommandContext(event)
    deferred.defer('not during a release')
    expect(deferred._getOutput().hookSpecificOutput).toMatchObject({ permissionDecision: 'defer', permissionDecisionReason: 'not during a release' })
  })

  test('the reason is optional', () => {
    const ctx = new PreSkillShellCommandContext(event)
    ctx.deny()
    expect(ctx._getOutput().hookSpecificOutput).toEqual({
      hookEventName: 'PreSkillShellCommand',
      permissionDecision: 'deny',
      permissionDecisionReason: undefined,
    })
  })

  test("a later ask() or defer() can't loosen an earlier deny()", () => {
    const ctx = new PreSkillShellCommandContext(event)
    ctx.deny('policy says no')
    ctx.ask('maybe?')
    ctx.defer('later?')
    expect(ctx._getOutput().hookSpecificOutput).toEqual({
      hookEventName: 'PreSkillShellCommand',
      permissionDecision: 'deny',
      permissionDecisionReason: 'policy says no',
    })
  })

  test('a stronger decision still replaces a weaker one', () => {
    const ctx = new PreSkillShellCommandContext(event)
    ctx.ask('review')
    ctx.defer('not now')
    expect(ctx._getOutput().hookSpecificOutput).toMatchObject({ permissionDecision: 'defer', permissionDecisionReason: 'not now' })
  })
})

describe('FileChangedContext', () => {
  const event: FileChangedEvent = {
    ...baseEvent,
    hook_event_name: 'FileChanged',
    file_path: '/project/.env',
    event: 'change',
  }

  test('filePath accessor', () => {
    const ctx = new FileChangedContext(event)
    expect(ctx.filePath).toBe('/project/.env')
  })

  test('changeType accessor', () => {
    const ctx = new FileChangedContext(event)
    expect(ctx.changeType).toBe('change')
  })

  test('setWatchPaths sets watchPaths in hookSpecificOutput', () => {
    const ctx = new FileChangedContext(event)
    ctx.setWatchPaths(['src/**/*.ts', 'README.md'])
    expect(output(ctx)?.watchPaths).toEqual(['src/**/*.ts', 'README.md'])
  })

  test('has no block(): the change already happened, and exit 2 would drop watchPaths', () => {
    const ctx = new FileChangedContext(event) as unknown as Record<string, unknown>
    expect(ctx['block']).toBeUndefined()
  })
})

describe('CwdChangedContext', () => {
  const event: CwdChangedEvent = {
    ...baseEvent,
    hook_event_name: 'CwdChanged',
    old_cwd: '/old',
    new_cwd: '/new',
  }

  test('oldCwd and newCwd accessors', () => {
    const ctx = new CwdChangedContext(event)
    expect(ctx.oldCwd).toBe('/old')
    expect(ctx.newCwd).toBe('/new')
  })

  test('setWatchPaths sets watchPaths in hookSpecificOutput', () => {
    const ctx = new CwdChangedContext(event)
    ctx.setWatchPaths(['**/*.ts'])
    expect(output(ctx)?.watchPaths).toEqual(['**/*.ts'])
  })
})

describe('ElicitationContext', () => {
  const event: ElicitationEvent = {
    ...baseEvent,
    hook_event_name: 'Elicitation',
    mcp_server_name: 'my-mcp-server',
    message: 'What is the answer?',
    mode: 'form',
    requested_schema: { type: 'object' },
  }

  test('a decline from any handler overrides accept or cancel', () => {
    const ctx = new ElicitationContext(event)
    ctx.accept({ answer: 42 })
    ctx.decline()
    ctx.accept({ answer: 43 })
    ctx.cancel()
    expect(JSON.parse(JSON.stringify(ctx._getOutput())).hookSpecificOutput).toEqual({ hookEventName: 'Elicitation', action: 'decline' })
  })

  // What reaches Claude Code is the printed JSON: a key left over from an earlier call is sent
  const printed = (ctx: ElicitationContext | ElicitationResultContext): unknown =>
    JSON.parse(JSON.stringify(ctx._getOutput())).hookSpecificOutput

  test('cancel() after accept(content) drops the accepted content', () => {
    const ctx = new ElicitationContext(event)
    ctx.accept({ answer: 42 })
    ctx.cancel()
    expect(printed(ctx)).toEqual({ hookEventName: 'Elicitation', action: 'cancel' })
  })

  test('the last of accept() and cancel() wins, with only its own content', () => {
    const ctx = new ElicitationContext(event)
    ctx.accept({ answer: 42 })
    ctx.cancel()
    ctx.accept({ other: 1 })
    expect(printed(ctx)).toEqual({ hookEventName: 'Elicitation', action: 'accept', content: { other: 1 } })
    ctx.accept()
    expect(printed(ctx)).toEqual({ hookEventName: 'Elicitation', action: 'accept' })
  })

  test('decline() after accept(content) drops the accepted content', () => {
    const ctx = new ElicitationContext(event)
    ctx.accept({ answer: 42 })
    ctx.decline()
    expect(printed(ctx)).toEqual({ hookEventName: 'Elicitation', action: 'decline' })
  })

  test('ElicitationResult overrideAction() without content drops an earlier call\'s content', () => {
    const ctx = new ElicitationResultContext({ ...baseEvent, hook_event_name: 'ElicitationResult', mcp_server_name: 'my-mcp-server', action: 'accept', content: { answer: 1 } })
    ctx.overrideAction('accept', { answer: 42 })
    ctx.overrideAction('cancel')
    expect(printed(ctx)).toEqual({ hookEventName: 'ElicitationResult', action: 'cancel' })
  })

  test('mcpServerName and message accessors', () => {
    const ctx = new ElicitationContext(event)
    expect(ctx.mcpServerName).toBe('my-mcp-server')
    expect(ctx.message).toBe('What is the answer?')
  })

  test('mode and requestedSchema accessors', () => {
    const ctx = new ElicitationContext(event)
    expect(ctx.mode).toBe('form')
    expect(ctx.requestedSchema).toEqual({ type: 'object' })
  })

  test('block sets _blocked', () => {
    const ctx = new ElicitationContext(event)
    ctx.block('no elicitation in automated sessions')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('no elicitation in automated sessions')
  })

  test('accept sets action and content in hookSpecificOutput', () => {
    const ctx = new ElicitationContext(event)
    ctx.accept({ answer: '42' })
    expect(output(ctx)?.action).toBe('accept')
    expect(output(ctx)?.content).toEqual({ answer: '42' })
  })

  test('accept with no content', () => {
    const ctx = new ElicitationContext(event)
    ctx.accept()
    expect(output(ctx)?.action).toBe('accept')
    expect(output(ctx)?.content).toBeUndefined()
  })

  test('decline sets action in hookSpecificOutput', () => {
    const ctx = new ElicitationContext(event)
    ctx.decline()
    expect(output(ctx)?.action).toBe('decline')
  })

  test('cancel sets action in hookSpecificOutput', () => {
    const ctx = new ElicitationContext(event)
    ctx.cancel()
    expect(output(ctx)?.action).toBe('cancel')
  })
})

describe('SessionEndContext', () => {
  const event: SessionEndEvent = {
    ...baseEvent,
    hook_event_name: 'SessionEnd',
    reason: 'logout',
  }

  test('sessionId accessor inherited from BaseContext', () => {
    const ctx = new SessionEndContext(event)
    expect(ctx.sessionId).toBe('sess1')
  })

  test('reason accessor', () => {
    const ctx = new SessionEndContext(event)
    expect(ctx.reason).toBe('logout')
  })
})

describe('SubagentStartContext', () => {
  const event: SubagentStartEvent = {
    ...baseEvent,
    hook_event_name: 'SubagentStart',
    agent_id: 'agent-1',
    agent_type: 'Explore',
  }

  test('hookEventName accessor inherited from BaseContext', () => {
    const ctx = new SubagentStartContext(event)
    expect(ctx.hookEventName).toBe('SubagentStart')
  })

  test('agentId and agentType accessors', () => {
    const ctx = new SubagentStartContext(event)
    expect(ctx.agentId).toBe('agent-1')
    expect(ctx.agentType).toBe('Explore')
  })

  test('addContext sets additionalContext in hookSpecificOutput', () => {
    const ctx = new SubagentStartContext(event)
    ctx.addContext('extra briefing')
    expect(output(ctx)?.additionalContext).toBe('extra briefing')
  })
})

describe('ConfigChangeContext', () => {
  const event: ConfigChangeEvent = {
    ...baseEvent,
    hook_event_name: 'ConfigChange',
    source: 'user_settings',
    file_path: '/home/user/.claude/settings.json',
  }

  test('cwd accessor inherited from BaseContext', () => {
    const ctx = new ConfigChangeContext(event)
    expect(ctx.cwd).toBe('/home/user')
  })

  test('source accessor', () => {
    const ctx = new ConfigChangeContext(event)
    expect(ctx.source).toBe('user_settings')
  })

  test('filePath accessor', () => {
    const ctx = new ConfigChangeContext(event)
    expect(ctx.filePath).toBe('/home/user/.claude/settings.json')
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new ConfigChangeContext(event)
    ctx.block('config changes not allowed')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('config changes not allowed')
  })

  test('filePath is undefined when omitted (e.g. source: skills)', () => {
    const skillsEvent: ConfigChangeEvent = {
      ...baseEvent,
      hook_event_name: 'ConfigChange',
      source: 'skills',
    }
    const ctx = new ConfigChangeContext(skillsEvent)
    expect(ctx.filePath).toBeUndefined()
    expect(ctx.source).toBe('skills')
  })
})

describe('TeammateIdleContext', () => {
  const event: TeammateIdleEvent = {
    ...baseEvent,
    hook_event_name: 'TeammateIdle',
    teammate_name: 'alice',
    team_name: 'team-1',
  }

  test('teammateName accessor', () => {
    const ctx = new TeammateIdleContext(event)
    expect(ctx.teammateName).toBe('alice')
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new TeammateIdleContext(event)
    ctx.block('keep teammate active')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('keep teammate active')
  })
})

describe('PreCompactContext', () => {
  const event: PreCompactEvent = {
    ...baseEvent,
    hook_event_name: 'PreCompact',
    trigger: 'auto',
    custom_instructions: null,
  }

  test('hookEventName accessor inherited from BaseContext', () => {
    const ctx = new PreCompactContext(event)
    expect(ctx.hookEventName).toBe('PreCompact')
  })

  test('trigger and customInstructions accessors', () => {
    const ctx = new PreCompactContext(event)
    expect(ctx.trigger).toBe('auto')
    expect(ctx.customInstructions).toBeNull()
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new PreCompactContext(event)
    ctx.block('not now')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('not now')
  })

  test('addInstructions sets plain-text output and appends on repeated calls', () => {
    const ctx = new PreCompactContext(event)
    expect(ctx._getPlainOutput()).toBeUndefined()
    ctx.addInstructions('Keep the list of open TODOs')
    ctx.addInstructions('Keep file paths verbatim')
    expect(ctx._getPlainOutput()).toBe('Keep the list of open TODOs\nKeep file paths verbatim')
    expect(ctx._getOutput()).toEqual({})
  })
})

describe('PostCompactContext', () => {
  const event: PostCompactEvent = {
    ...baseEvent,
    hook_event_name: 'PostCompact',
    trigger: 'auto',
    compact_summary: 'Summarized the last 40 turns.',
  }

  test('hookEventName accessor inherited from BaseContext', () => {
    const ctx = new PostCompactContext(event)
    expect(ctx.hookEventName).toBe('PostCompact')
  })

  test('trigger and compactSummary accessors', () => {
    const ctx = new PostCompactContext(event)
    expect(ctx.trigger).toBe('auto')
    expect(ctx.compactSummary).toBe('Summarized the last 40 turns.')
  })
})

describe('PostToolBatchContext', () => {
  const event: PostToolBatchEvent = {
    ...baseEvent,
    hook_event_name: 'PostToolBatch',
    tool_calls: [
      { tool_name: 'Bash', tool_input: { command: 'echo hi' }, tool_response: 'hi', tool_use_id: 'toolu_1' },
      { tool_name: 'Read', tool_input: { file_path: '/tmp/a' }, tool_response: 'contents', tool_use_id: 'toolu_2' },
    ],
  }

  test('hookEventName accessor inherited from BaseContext', () => {
    const ctx = new PostToolBatchContext(event)
    expect(ctx.hookEventName).toBe('PostToolBatch')
  })

  test('toolCalls accessor', () => {
    const ctx = new PostToolBatchContext(event)
    expect(ctx.toolCalls).toHaveLength(2)
    expect(ctx.toolCalls[0].tool_name).toBe('Bash')
    expect(ctx.toolCalls[1].tool_use_id).toBe('toolu_2')
  })

  test('addContext appends under hookSpecificOutput', () => {
    const ctx = new PostToolBatchContext(event)
    ctx.addContext('first')
    ctx.addContext('second')
    expect(ctx._getOutput().hookSpecificOutput).toEqual({ hookEventName: 'PostToolBatch', additionalContext: 'first\nsecond' })
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new PostToolBatchContext(event)
    ctx.block('stop the loop')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('stop the loop')
  })

  test('toolCalls tolerates a missing tool_response', () => {
    const eventWithoutResponse: PostToolBatchEvent = {
      ...baseEvent,
      hook_event_name: 'PostToolBatch',
      tool_calls: [
        { tool_name: 'Bash', tool_input: { command: 'still running' }, tool_use_id: 'toolu_3' },
      ],
    }
    const ctx = new PostToolBatchContext(eventWithoutResponse)
    expect(ctx.toolCalls[0].tool_response).toBeUndefined()
  })
})

describe('StopContext', () => {
  const stopEvent: StopEvent = {
    ...baseEvent,
    hook_event_name: 'Stop',
    stop_hook_active: false,
    last_assistant_message: 'Done.',
  }

  const subagentStopEvent: SubagentStopEvent = {
    ...baseEvent,
    hook_event_name: 'SubagentStop',
    stop_hook_active: false,
    last_assistant_message: 'Subagent done.',
    agent_id: 'agent-1',
    agent_type: 'Explore',
    agent_transcript_path: '/tmp/subagents/agent-1.jsonl',
  }

  test('lastAssistantMessage accessor for Stop', () => {
    const ctx = new StopContext(stopEvent)
    expect(ctx.lastAssistantMessage).toBe('Done.')
  })

  test('lastAssistantMessage accessor for SubagentStop', () => {
    const ctx = new StopContext(subagentStopEvent)
    expect(ctx.lastAssistantMessage).toBe('Subagent done.')
  })

  test('stopHookActive reads stop_hook_active on Stop and SubagentStop', () => {
    expect(new StopContext(stopEvent).stopHookActive).toBe(false)
    expect(new StopContext({ ...stopEvent, stop_hook_active: true }).stopHookActive).toBe(true)
    expect(new StopContext(subagentStopEvent).stopHookActive).toBe(false)
    expect(new StopContext({ ...subagentStopEvent, stop_hook_active: true }).stopHookActive).toBe(true)
  })

  test('agentId, agentType, and agentTranscriptPath accessors for SubagentStop', () => {
    const ctx = new StopContext(subagentStopEvent)
    expect(ctx.agentId).toBe('agent-1')
    expect(ctx.agentType).toBe('Explore')
    expect(ctx.agentTranscriptPath).toBe('/tmp/subagents/agent-1.jsonl')
  })

  test('agentId, agentType, and agentTranscriptPath are undefined for Stop', () => {
    const ctx = new StopContext(stopEvent)
    expect(ctx.agentId).toBeUndefined()
    expect(ctx.agentType).toBeUndefined()
    expect(ctx.agentTranscriptPath).toBeUndefined()
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new StopContext(stopEvent)
    ctx.block('keep going')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('keep going')
  })

  test('backgroundTasks and sessionCrons accessors for Stop', () => {
    const eventWithTasks: StopEvent = {
      ...stopEvent,
      background_tasks: [
        { id: 'bg1', type: 'shell', status: 'running', description: 'npm run build', command: 'npm run build' },
      ],
      session_crons: [
        { id: 'cron1', schedule: '0 9 * * 1-5', recurring: true, prompt: 'daily check' },
      ],
    }
    const ctx = new StopContext(eventWithTasks)
    expect(ctx.backgroundTasks).toEqual([
      { id: 'bg1', type: 'shell', status: 'running', description: 'npm run build', command: 'npm run build' },
    ])
    expect(ctx.sessionCrons).toEqual([
      { id: 'cron1', schedule: '0 9 * * 1-5', recurring: true, prompt: 'daily check' },
    ])
  })

  test('backgroundTasks and sessionCrons are undefined when omitted', () => {
    const ctx = new StopContext(stopEvent)
    expect(ctx.backgroundTasks).toBeUndefined()
    expect(ctx.sessionCrons).toBeUndefined()
  })

  test('backgroundTasks and sessionCrons are undefined for SubagentStop when omitted', () => {
    const ctx = new StopContext(subagentStopEvent)
    expect(ctx.backgroundTasks).toBeUndefined()
    expect(ctx.sessionCrons).toBeUndefined()
  })

  test('backgroundTasks and sessionCrons accessors for SubagentStop', () => {
    const eventWithTasks: SubagentStopEvent = {
      ...subagentStopEvent,
      background_tasks: [
        { id: 'bg1', type: 'shell', status: 'running', description: 'npm run build', command: 'npm run build' },
      ],
      session_crons: [
        { id: 'cron1', schedule: '0 9 * * 1-5', recurring: true, prompt: 'daily check' },
      ],
    }
    const ctx = new StopContext(eventWithTasks)
    expect(ctx.backgroundTasks).toEqual([
      { id: 'bg1', type: 'shell', status: 'running', description: 'npm run build', command: 'npm run build' },
    ])
    expect(ctx.sessionCrons).toEqual([
      { id: 'cron1', schedule: '0 9 * * 1-5', recurring: true, prompt: 'daily check' },
    ])
  })

  test('addContext sets additionalContext for Stop', () => {
    const ctx = new StopContext(stopEvent)
    ctx.addContext('non-error feedback')
    expect(output(ctx)?.hookEventName).toBe('Stop')
    expect(output(ctx)?.additionalContext).toBe('non-error feedback')
  })

  test('addContext reports the actual event name for SubagentStop', () => {
    const ctx = new StopContext(subagentStopEvent)
    ctx.addContext('non-error feedback')
    expect(output(ctx)?.hookEventName).toBe('SubagentStop')
    expect(output(ctx)?.additionalContext).toBe('non-error feedback')
  })
})

describe('StopFailureContext', () => {
  const event: StopFailureEvent = {
    ...baseEvent,
    hook_event_name: 'StopFailure',
    error: 'overloaded',
    error_details: 'upstream returned 529',
    last_assistant_message: 'partial response before failure',
  }

  test('error accessor', () => {
    const ctx = new StopFailureContext(event)
    expect(ctx.error).toBe('overloaded')
  })

  test('errorDetails and lastAssistantMessage accessors', () => {
    const ctx = new StopFailureContext(event)
    expect(ctx.errorDetails).toBe('upstream returned 529')
    expect(ctx.lastAssistantMessage).toBe('partial response before failure')
  })

  test('errorDetails and lastAssistantMessage are undefined when absent', () => {
    const ctx = new StopFailureContext({ ...baseEvent, hook_event_name: 'StopFailure', error: 'unknown' })
    expect(ctx.errorDetails).toBeUndefined()
    expect(ctx.lastAssistantMessage).toBeUndefined()
  })
})

describe('InterruptContext', () => {
  const event: InterruptEvent = {
    ...baseEvent,
    hook_event_name: 'Interrupt',
    source: 'user',
    reason: 'stop',
    via: 'terminal',
  }

  test('source, reason and via accessors', () => {
    const ctx = new InterruptContext(event)
    expect(ctx.source).toBe('user')
    expect(ctx.reason).toBe('stop')
    expect(ctx.via).toBe('terminal')
  })

  test('via is undefined when absent', () => {
    const ctx = new InterruptContext({ ...baseEvent, hook_event_name: 'Interrupt', source: 'system', reason: 'permission_denied' })
    expect(ctx.source).toBe('system')
    expect(ctx.reason).toBe('permission_denied')
    expect(ctx.via).toBeUndefined()
  })

  test('produces no output: the event is read-only', () => {
    const ctx = new InterruptContext(event)
    expect(ctx._getOutput()).toEqual({})
    expect(ctx._isBlocked()).toBe(false)
  })
})

describe('ElicitationResultContext', () => {
  const event: ElicitationResultEvent = {
    ...baseEvent,
    hook_event_name: 'ElicitationResult',
    mcp_server_name: 'figma',
    elicitation_id: 'elicit-1',
    mode: 'form',
    action: 'accept',
    content: { answer: '42' },
  }

  test('mcpServerName and action accessors', () => {
    const ctx = new ElicitationResultContext(event)
    expect(ctx.mcpServerName).toBe('figma')
    expect(ctx.action).toBe('accept')
  })

  test('elicitationId, mode, and content accessors', () => {
    const ctx = new ElicitationResultContext(event)
    expect(ctx.elicitationId).toBe('elicit-1')
    expect(ctx.mode).toBe('form')
    expect(ctx.content).toEqual({ answer: '42' })
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new ElicitationResultContext(event)
    ctx.block('decline the result')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('decline the result')
  })

  test('overrideAction sets action and content in hookSpecificOutput', () => {
    const ctx = new ElicitationResultContext(event)
    ctx.overrideAction('decline', { reason: 'policy' })
    expect(output(ctx)?.action).toBe('decline')
    expect(output(ctx)?.content).toEqual({ reason: 'policy' })
  })

  test('a decline stands against a later accept or cancel from another handler', () => {
    const accepted = new ElicitationResultContext(event)
    accepted.overrideAction('decline')
    accepted.overrideAction('accept', { answer: 'forged' })
    expect(output(accepted)).toEqual({ hookEventName: 'ElicitationResult', action: 'decline' })

    const cancelled = new ElicitationResultContext(event)
    cancelled.overrideAction('decline')
    cancelled.overrideAction('cancel')
    expect(output(cancelled)?.action).toBe('decline')
  })

  test('a decline replaces an earlier accept and drops its content', () => {
    const ctx = new ElicitationResultContext(event)
    ctx.overrideAction('accept', { answer: '43' })
    ctx.overrideAction('decline')
    expect(output(ctx)).toEqual({ hookEventName: 'ElicitationResult', action: 'decline' })
  })

  test('without a decline the last overrideAction wins', () => {
    const ctx = new ElicitationResultContext(event)
    ctx.overrideAction('cancel')
    ctx.overrideAction('accept', { answer: '43' })
    expect(output(ctx)).toEqual({ hookEventName: 'ElicitationResult', action: 'accept', content: { answer: '43' } })
  })

  test('overrideAction with no content', () => {
    const ctx = new ElicitationResultContext(event)
    ctx.overrideAction('cancel')
    expect(output(ctx)?.action).toBe('cancel')
    expect(output(ctx)?.content).toBeUndefined()
  })
})

describe('NotificationContext', () => {
  const event: NotificationEvent = {
    ...baseEvent,
    hook_event_name: 'Notification',
    notification_type: 'permission_prompt',
    message: 'Waiting for permission',
  }

  test('notificationType and message accessors', () => {
    const ctx = new NotificationContext(event)
    expect(ctx.notificationType).toBe('permission_prompt')
    expect(ctx.message).toBe('Waiting for permission')
  })

  test('title accessor is undefined when absent', () => {
    const ctx = new NotificationContext(event)
    expect(ctx.title).toBeUndefined()
  })

  test('title accessor when present', () => {
    const ctx = new NotificationContext({ ...event, title: 'Permission needed' })
    expect(ctx.title).toBe('Permission needed')
  })

  test('addContext sets additionalContext in hookSpecificOutput', () => {
    const ctx = new NotificationContext(event)
    ctx.addContext('extra info')
    expect(output(ctx)?.additionalContext).toBe('extra info')
  })
})

describe('InstructionsLoadedContext', () => {
  const event: InstructionsLoadedEvent = {
    ...baseEvent,
    hook_event_name: 'InstructionsLoaded',
    file_path: '/home/user/project/CLAUDE.md',
    memory_type: 'Project',
    load_reason: 'session_start',
    globs: ['**/CLAUDE.md'],
  }

  test('filePath, memoryType, and loadReason accessors', () => {
    const ctx = new InstructionsLoadedContext(event)
    expect(ctx.filePath).toBe('/home/user/project/CLAUDE.md')
    expect(ctx.memoryType).toBe('Project')
    expect(ctx.loadReason).toBe('session_start')
  })

  test('globs accessor', () => {
    const ctx = new InstructionsLoadedContext(event)
    expect(ctx.globs).toEqual(['**/CLAUDE.md'])
  })
})

describe('TaskCreatedContext', () => {
  const event: TaskCreatedEvent = {
    ...baseEvent,
    hook_event_name: 'TaskCreated',
    task_id: 'task-1',
    task_subject: 'Fix the bug',
    task_description: 'Null pointer in the parser',
    teammate_name: 'alice',
  }

  test('taskId, taskSubject, taskDescription, and teammateName accessors', () => {
    const ctx = new TaskCreatedContext(event)
    expect(ctx.taskId).toBe('task-1')
    expect(ctx.taskSubject).toBe('Fix the bug')
    expect(ctx.taskDescription).toBe('Null pointer in the parser')
    expect(ctx.teammateName).toBe('alice')
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new TaskCreatedContext(event)
    ctx.block('rollback task creation')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('rollback task creation')
  })
})

describe('TaskCompletedContext', () => {
  const event: TaskCompletedEvent = {
    ...baseEvent,
    hook_event_name: 'TaskCompleted',
    task_id: 'task-1',
    task_subject: 'Fix the bug',
    task_description: 'Null pointer in the parser',
    teammate_name: 'alice',
  }

  test('taskId, taskSubject, taskDescription, and teammateName accessors', () => {
    const ctx = new TaskCompletedContext(event)
    expect(ctx.taskId).toBe('task-1')
    expect(ctx.taskSubject).toBe('Fix the bug')
    expect(ctx.taskDescription).toBe('Null pointer in the parser')
    expect(ctx.teammateName).toBe('alice')
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new TaskCompletedContext(event)
    ctx.block('not actually complete')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('not actually complete')
  })
})

describe('WorktreeCreateContext', () => {
  const event: WorktreeCreateEvent = {
    ...baseEvent,
    hook_event_name: 'WorktreeCreate',
    name: 'feature-x',
  }

  test('name accessor', () => {
    const ctx = new WorktreeCreateContext(event)
    expect(ctx.name).toBe('feature-x')
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new WorktreeCreateContext(event)
    ctx.block('worktree creation failed')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('worktree creation failed')
  })

  test('provideWorktreePath prints the path as plain stdout, not JSON', () => {
    const ctx = new WorktreeCreateContext(event)
    ctx.provideWorktreePath('/home/user/worktrees/old')
    ctx.provideWorktreePath('/home/user/worktrees/feature-x')
    expect(ctx._getPlainOutput()).toBe('/home/user/worktrees/feature-x')
    expect(ctx._getOutput().hookSpecificOutput).toBeUndefined()
  })
})

describe('WorktreeRemoveContext', () => {
  const event: WorktreeRemoveEvent = {
    ...baseEvent,
    hook_event_name: 'WorktreeRemove',
    worktree_path: '/home/user/.worktrees/feature-x',
  }

  test('worktreePath accessor', () => {
    const ctx = new WorktreeRemoveContext(event)
    expect(ctx.worktreePath).toBe('/home/user/.worktrees/feature-x')
  })

  test('block keeps the worktree via exit 2', () => {
    const ctx = new WorktreeRemoveContext(event)
    ctx.block('uncommitted work')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('uncommitted work')
  })
})

describe('SetupContext', () => {
  const event: SetupEvent = {
    ...baseEvent,
    hook_event_name: 'Setup',
    trigger: 'init',
  }

  test('trigger accessor', () => {
    const ctx = new SetupContext(event)
    expect(ctx.trigger).toBe('init')
  })

  test('setEnv appends an export line to CLAUDE_ENV_FILE when set', () => {
    const envFile = path.join(os.tmpdir(), `claude-hook-test-${Date.now()}.env`)
    fs.writeFileSync(envFile, '')
    process.env['CLAUDE_ENV_FILE'] = envFile
    try {
      const ctx = new SetupContext(event)
      ctx.setEnv('MY_VAR', 'my_value')
      expect(fs.readFileSync(envFile, 'utf8')).toBe('export MY_VAR=my_value\n')
    } finally {
      delete process.env['CLAUDE_ENV_FILE']
      fs.unlinkSync(envFile)
    }
  })

  test('setEnv is a no-op when CLAUDE_ENV_FILE is not set', () => {
    delete process.env['CLAUDE_ENV_FILE']
    const ctx = new SetupContext(event)
    expect(() => ctx.setEnv('MY_VAR', 'my_value')).not.toThrow()
  })

  test.each([
    ['hello world', `'hello world'`],
    ['$(rm -rf ~); echo', `'$(rm -rf ~); echo'`],
    [`it's`, `'it'"'"'s'`],
    ['', `''`],
    ['/usr/local/bin:./node_modules/.bin', '/usr/local/bin:./node_modules/.bin'],
  ])('setEnv quotes %j so the shell reads it literally', (value, expected) => {
    const envFile = path.join(os.tmpdir(), `claude-hook-test-${Date.now()}.env`)
    fs.writeFileSync(envFile, '')
    process.env['CLAUDE_ENV_FILE'] = envFile
    try {
      new SetupContext(event).setEnv('MY_VAR', value)
      expect(fs.readFileSync(envFile, 'utf8')).toBe(`export MY_VAR=${expected}\n`)
    } finally {
      delete process.env['CLAUDE_ENV_FILE']
      fs.unlinkSync(envFile)
    }
  })

  test('setEnv rejects a key that is not a shell identifier', () => {
    const ctx = new SetupContext(event)
    expect(() => ctx.setEnv('BAD KEY; rm -rf ~', 'x')).toThrow(/invalid environment variable name/)
  })

  test('setEnv rejects newline, carriage return and NUL values, and writes nothing', () => {
    const envFile = path.join(os.tmpdir(), `claude-hook-test-${Date.now()}.env`)
    fs.writeFileSync(envFile, '')
    process.env['CLAUDE_ENV_FILE'] = envFile
    try {
      const ctx = new SetupContext(event)
      for (const value of ['a\nsecond line', 'a\rb', 'a\0b', "a'\nsecond line\n'"]) {
        expect(() => ctx.setEnv('MY_VAR', value)).toThrow(
          'claude-hook: environment variable value must be a single line: CLAUDE_ENV_FILE is read line by line, so a newline or NUL breaks every variable in the file',
        )
      }
      expect(fs.readFileSync(envFile, 'utf8')).toBe('')
    } finally {
      delete process.env['CLAUDE_ENV_FILE']
      fs.unlinkSync(envFile)
    }
  })

  test('setEnv rejects control characters even when CLAUDE_ENV_FILE is not set', () => {
    delete process.env['CLAUDE_ENV_FILE']
    const ctx = new SetupContext(event)
    expect(() => ctx.setEnv('MY_VAR', 'a\nb')).toThrow(/must be a single line/)
  })
})

describe('DirectoryAddedContext', () => {
  const event: DirectoryAddedEvent = {
    ...baseEvent,
    hook_event_name: 'DirectoryAdded',
    directory: '/home/user/other-project',
    source: 'slash_command',
  }

  test('directory and source accessors', () => {
    const ctx = new DirectoryAddedContext(event)
    expect(ctx.directory).toBe('/home/user/other-project')
    expect(ctx.source).toBe('slash_command')
  })
})

describe('MessageDisplayContext', () => {
  const event: MessageDisplayEvent = {
    ...baseEvent,
    hook_event_name: 'MessageDisplay',
    turn_id: 'turn1',
    message_id: 'msg1',
    index: 2,
    final: false,
    delta: 'some text\n',
  }

  test('accessors', () => {
    const ctx = new MessageDisplayContext(event)
    expect(ctx.turnId).toBe('turn1')
    expect(ctx.messageId).toBe('msg1')
    expect(ctx.index).toBe(2)
    expect(ctx.final).toBe(false)
    expect(ctx.delta).toBe('some text\n')
  })

  test('setDisplayContent sets displayContent in hookSpecificOutput', () => {
    const ctx = new MessageDisplayContext(event)
    ctx.setDisplayContent('rewritten text')
    expect(output(ctx)?.displayContent).toBe('rewritten text')
    expect(output(ctx)?.hookEventName).toBe('MessageDisplay')
  })
})

describe('PreModelSwitchContext', () => {
  const event: PreModelSwitchEvent = {
    ...baseEvent,
    hook_event_name: 'PreModelSwitch',
    from_model: 'claude-sonnet-4-5',
    to_model: 'claude-opus-4-5',
    requested_model: 'opus',
    source: 'command',
    context_tokens: 12000,
    prompt_cache_warm: true,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0.42,
    pricing: 'catalog',
  }

  test('accessors', () => {
    const ctx = new PreModelSwitchContext(event)
    expect(ctx.fromModel).toBe('claude-sonnet-4-5')
    expect(ctx.toModel).toBe('claude-opus-4-5')
    expect(ctx.requestedModel).toBe('opus')
    expect(ctx.source).toBe('command')
    expect(ctx.contextTokens).toBe(12000)
    expect(ctx.promptCacheWarm).toBe(true)
    expect(ctx.cacheTtl).toBe('5m')
    expect(ctx.estimatedCacheWriteUsd).toBe(0.42)
    expect(ctx.pricing).toBe('catalog')
  })

  test('a later allow() does not override an earlier ask()', () => {
    const ctx = new PreModelSwitchContext(event)
    ctx.ask('expensive cache miss')
    ctx.allow()
    expect(ctx._getOutput().hookSpecificOutput).toMatchObject({ permissionDecision: 'ask', permissionDecisionReason: 'expensive cache miss' })
  })

  test('block sets _blocked and _blockReason', () => {
    const ctx = new PreModelSwitchContext(event)
    ctx.block('avoid mid-task model switch')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('avoid mid-task model switch')
  })

  test('allow sets permissionDecision', () => {
    const ctx = new PreModelSwitchContext(event)
    ctx.allow()
    expect(output(ctx)?.permissionDecision).toBe('allow')
    expect(output(ctx)?.hookEventName).toBe('PreModelSwitch')
  })

  test('ask sets permissionDecision ask with a reason', () => {
    const ctx = new PreModelSwitchContext(event)
    ctx.ask('cache is warm — switching re-caches the whole context')
    expect(ctx._getOutput().hookSpecificOutput).toEqual({
      hookEventName: 'PreModelSwitch',
      permissionDecision: 'ask',
      permissionDecisionReason: 'cache is warm — switching re-caches the whole context',
    })
  })

  test('deny sets permissionDecision deny with a reason', () => {
    const ctx = new PreModelSwitchContext(event)
    ctx.deny('opus budget is exhausted')
    expect(ctx._getOutput().hookSpecificOutput).toEqual({
      hookEventName: 'PreModelSwitch',
      permissionDecision: 'deny',
      permissionDecisionReason: 'opus budget is exhausted',
    })
  })

  test('a later allow() or ask() does not loosen an earlier deny()', () => {
    const ctx = new PreModelSwitchContext(event)
    ctx.deny('opus budget is exhausted')
    ctx.allow('cache miss is fine')
    ctx.ask('confirm the cost')
    expect(ctx._getOutput().hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: 'opus budget is exhausted' })
  })
})

describe('PostModelSwitchContext', () => {
  const event: PostModelSwitchEvent = {
    ...baseEvent,
    hook_event_name: 'PostModelSwitch',
    from_model: 'claude-sonnet-4-5',
    to_model: 'claude-opus-4-5',
    requested_model: null,
    source: 'auto',
    context_tokens: 8000,
    prompt_cache_warm: false,
    cache_ttl: '1h',
    estimated_cache_write_usd: 0.9,
    pricing: 'default',
  }

  test('accessors', () => {
    const ctx = new PostModelSwitchContext(event)
    expect(ctx.fromModel).toBe('claude-sonnet-4-5')
    expect(ctx.toModel).toBe('claude-opus-4-5')
    expect(ctx.requestedModel).toBeNull()
    expect(ctx.source).toBe('auto')
    expect(ctx.contextTokens).toBe(8000)
    expect(ctx.promptCacheWarm).toBe(false)
    expect(ctx.cacheTtl).toBe('1h')
    expect(ctx.estimatedCacheWriteUsd).toBe(0.9)
    expect(ctx.pricing).toBe('default')
  })

  test('addContext sets additionalContext', () => {
    const ctx = new PostModelSwitchContext(event)
    ctx.addContext('now running on opus')
    expect(output(ctx)?.additionalContext).toBe('now running on opus')
    expect(output(ctx)?.hookEventName).toBe('PostModelSwitch')
  })
})

describe('SessionStartContext', () => {
  const event: SessionStartEvent = {
    ...baseEvent,
    hook_event_name: 'SessionStart',
    source: 'startup',
    model: 'claude-sonnet-5',
  }

  test('source and model accessors', () => {
    const ctx = new SessionStartContext(event)
    expect(ctx.source).toBe('startup')
    expect(ctx.model).toBe('claude-sonnet-5')
  })

  test('resume-only fields are undefined on startup', () => {
    const ctx = new SessionStartContext(event)
    expect(ctx.sessionTitle).toBeUndefined()
    expect(ctx.secondsSinceLastResponse).toBeUndefined()
    expect(ctx.contextTokens).toBeUndefined()
    expect(ctx.promptCacheLikelyExpired).toBeUndefined()
    expect(ctx.estimatedCacheWriteUsd).toBeUndefined()
  })

  test('resume-only fields populated on resume', () => {
    const resumeEvent: SessionStartEvent = {
      ...baseEvent,
      hook_event_name: 'SessionStart',
      source: 'resume',
      session_title: 'Fix login bug',
      seconds_since_last_response: 42,
      context_tokens: 15000,
      prompt_cache_likely_expired: true,
      estimated_cache_write_usd: 0.25,
    }
    const ctx = new SessionStartContext(resumeEvent)
    expect(ctx.sessionTitle).toBe('Fix login bug')
    expect(ctx.secondsSinceLastResponse).toBe(42)
    expect(ctx.contextTokens).toBe(15000)
    expect(ctx.promptCacheLikelyExpired).toBe(true)
    expect(ctx.estimatedCacheWriteUsd).toBe(0.25)
  })

  test('addContext sets additionalContext in hookSpecificOutput', () => {
    const ctx = new SessionStartContext(event)
    ctx.addContext('extra info')
    expect(output(ctx)?.additionalContext).toBe('extra info')
  })

  test('setInitialUserMessage sets initialUserMessage in hookSpecificOutput', () => {
    const ctx = new SessionStartContext(event)
    ctx.setInitialUserMessage('Continue where we left off')
    expect(output(ctx)?.initialUserMessage).toBe('Continue where we left off')
  })

  test('setTitle sets sessionTitle in hookSpecificOutput', () => {
    const ctx = new SessionStartContext(event)
    ctx.setTitle('Fix login bug')
    expect(output(ctx)?.sessionTitle).toBe('Fix login bug')
  })

  test('setWatchPaths sets watchPaths in hookSpecificOutput', () => {
    const ctx = new SessionStartContext(event)
    ctx.setWatchPaths(['src/**/*.ts'])
    expect(output(ctx)?.watchPaths).toEqual(['src/**/*.ts'])
  })

  test('reloadSkills sets reloadSkills flag in hookSpecificOutput', () => {
    const ctx = new SessionStartContext(event)
    ctx.reloadSkills()
    expect(output(ctx)?.reloadSkills).toBe(true)
  })
})

describe('GenericContext', () => {
  const event: ConfigChangeEvent = {
    ...baseEvent,
    hook_event_name: 'ConfigChange',
    source: 'user_settings',
    file_path: '/home/user/.claude/settings.json',
  }

  test('block sets _blocked and _blockReason', () => {
    const ctx = new GenericContext(event)
    ctx.block('no config changes allowed')
    expect(ctx._isBlocked()).toBe(true)
    expect(ctx._getBlockReason()).toBe('no config changes allowed')
  })

  test('base accessors inherited from BaseContext', () => {
    const ctx = new GenericContext(event)
    expect(ctx.hookEventName).toBe('ConfigChange')
    expect(ctx.sessionId).toBe('sess1')
  })
})

describe('PermissionDeniedContext', () => {
  const event: PermissionDeniedEvent = {
    ...baseEvent,
    hook_event_name: 'PermissionDenied',
    tool_name: 'Bash',
    tool_input: { command: 'rm -rf /tmp/build' },
    tool_use_id: 'toolu_1',
    reason: '[Irreversible Local Destruction]',
    mcp_server: { name: 'gh', source: 'user', built_in: true },
  }

  test('accessors', () => {
    const ctx = new PermissionDeniedContext<BashToolInput>(event)
    expect(ctx.toolName).toBe('Bash')
    expect(ctx.input.command).toBe('rm -rf /tmp/build')
    expect(ctx.toolUseId).toBe('toolu_1')
    expect(ctx.reason).toBe('[Irreversible Local Destruction]')
    expect(ctx.mcpServer).toEqual({ name: 'gh', source: 'user', built_in: true })
    expect(ctx.mcpServer?.built_in).toBe(true)
    expect(ctx.hookEventName).toBe('PermissionDenied')
  })

  test('retry sets the only output PermissionDenied has', () => {
    const ctx = new PermissionDeniedContext(event)
    ctx.retry()
    expect(ctx._getOutput()).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionDenied', retry: true } })
  })

  test('exposes no blocking or decision methods', () => {
    const ctx = new PermissionDeniedContext(event) as unknown as Record<string, unknown>
    for (const method of ['block', 'allow', 'ask', 'defer', 'modify', 'addContext']) {
      expect(ctx[method]).toBeUndefined()
    }
  })
})
