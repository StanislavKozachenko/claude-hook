import { createHook } from '../../index.js'

createHook()
  .on('PreToolUse', '*', (ctx) => {
    ctx.addContext(`args=${JSON.stringify(process.argv.slice(2))}`)
  })
  .run()
