import { createHook } from '../../index.js'

const onFailure = process.env['HOOK_ON_FAILURE'] as 'continue' | 'block' | undefined
const mode = process.env['HOOK_MODE']

createHook({ onFailure })
  .on('PreToolUse', 'Bash', async (ctx) => {
    if (mode === 'never-settles') await new Promise(() => {})
    if (mode === 'floating-rejection') void Promise.reject(new Error('floating boom'))
    if (mode === 'late-throw') {
      setTimeout(() => {
        throw new Error('late boom')
      }, 0)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (mode === 'prints-and-asks') {
      console.log('debug: checking', ctx.toolName)
      ctx.ask('please confirm')
    }
    if (mode === 'prints-every-way-and-asks') {
      console.info('info')
      console.debug('debug')
      console.dir({ a: 1 })
      console.table([1])
      console.count('count')
      console.group('group')
      console.groupEnd()
      process.stdout.write('write\n')
      ctx.ask('please confirm')
    }
    if (mode === 'prints-and-throws') {
      console.log('debug: about to crash')
      throw new Error('policy check crashed')
    }
    if (mode === 'prints-and-exits') {
      console.log(JSON.stringify({ systemMessage: 'printed by hand' }))
      process.exit(0)
    }
    if (mode === 'prints-split-characters') {
      for (const byte of Buffer.from('жук €\n')) process.stdout.write(Buffer.from([byte]))
    }
    if (mode === 'prints-a-lot-and-exits') {
      console.log(JSON.stringify({ systemMessage: 'x'.repeat(512 * 1024) }))
      process.exit(0)
    }
    if (mode === 'blocks-then-throws') {
      ctx.block('destructive command')
      throw new Error('audit log unavailable')
    }
    if (mode === 'blocks-then-late-throw') {
      ctx.block('destructive command')
      setTimeout(() => {
        throw new Error('late boom')
      }, 0)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (mode === 'blocks-then-exits') {
      console.log('debug: blocking')
      ctx.block('destructive command')
      process.exit(0)
    }
    if (mode === 'asks-then-exits') {
      ctx.ask('please confirm')
      process.exit(0)
    }
    if (mode === 'blocks-then-never-settles') {
      ctx.block('destructive command')
      await new Promise(() => {})
    }
    if (mode === undefined) ctx.allow()
  })
  .on('PermissionRequest', 'Bash', async (ctx) => {
    ctx.deny('destructive command')
    if (mode === 'denies-with-a-lot-then-exits') {
      ctx.setSystemMessage('x'.repeat(512 * 1024))
      process.exit(0)
    }
    if (mode === 'denies-then-exits') process.exit(1)
    if (mode === 'denies-then-throws') throw new Error('audit log unavailable')
    if (mode === 'denies-then-late-throw') {
      setTimeout(() => {
        throw new Error('late boom')
      }, 0)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (mode === 'denies-then-never-settles') await new Promise(() => {})
  })
  .on('Stop', '*', (ctx) => {
    ctx.block('keep going')
    if (mode === 'blocks-then-exits') process.exit(0)
  })
  .on('SessionStart', '*', () => {
    console.log('plain context for Claude')
  })
  .run()
