import { createHook } from '../../index.js'

createHook()
  .on('PreToolUse', 'Edit|Write', (ctx) => {
    ctx.addContext(`edit-or-write:${ctx.toolName}`)
  })
  .on('PreToolUse', 'Edit', (ctx) => {
    ctx.allow('edits are fine')
  })
  .on('PreToolUse', 'Bash', (ctx) => {
    if (ctx.input.command.startsWith('rm')) ctx.block('no rm')
  })
  .on('PreToolUse', 'Bash', (ctx) => {
    // must not run after a block
    ctx.addContext('second bash handler ran')
  })
  .on('PreToolUse', 'Read', () => {
    // matches but sets nothing
  })
  .on('SessionStart', 'compact|clear', (ctx) => {
    ctx.addContext('fresh context')
  })
  .on('SessionStart', 'compact', (ctx) => {
    ctx.addContext('after compaction')
  })
  .on('SessionStart', 'resume', (ctx) => {
    ctx.addContext('resumed')
  })
  .on('PermissionDenied', 'Bash', (ctx) => {
    if (ctx.input.command.startsWith('rm -rf ./dist')) ctx.retry()
  })
  .on('PreCompact', 'manual', (ctx) => {
    ctx.addInstructions('Keep the list of open TODOs')
  })
  .on('PreCompact', '*', (ctx) => {
    ctx.addInstructions(`Trigger: ${ctx.trigger}`)
  })
  .on('UserPromptSubmit', '*', (ctx) => {
    if (!ctx.prompt.includes('secret')) return
    ctx.suppressOriginalPrompt()
    ctx.halt('stopped by policy')
    ctx.block('prompt rejected')
  })
  .on('PreSkillShellCommand', 'Bash', (ctx) => {
    if (ctx.command.includes('rm -rf')) ctx.block(`Destructive command blocked in /${ctx.commandName}`)
  })
  .on('Stop', 'Bash', (ctx) => {
    // Stop has no matcher support: Claude Code ignores the matcher, so this runs on every Stop
    ctx.addContext('stop handler ran')
  })
  .on('*', 'Bash', (ctx) => {
    // a '*' registration keeps filtering on the matcher: must not run on Stop
    if (ctx.hookEventName === 'Stop') ctx.setSystemMessage('wildcard Bash handler ran on Stop')
  })
  .on('*', '*', (ctx) => {
    if (ctx.hookEventName === 'Notification' || ctx.hookEventName === 'PreCompact') ctx.setTerminalSequence('\x07')
  })
  .run()
