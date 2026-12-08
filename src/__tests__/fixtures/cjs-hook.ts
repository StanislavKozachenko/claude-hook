// A CommonJS script that only runs the hook when it is the entry point
import { createHook } from '../../index.js'

export const hook = createHook().on('PreToolUse', 'Bash', (ctx) => {
  ctx.addContext(`argv1=${process.argv[1] === __filename}`)
})

if (require.main === module) void hook.run()
