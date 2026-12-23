import { createHook } from '../../index.js'

createHook()
  .on('PreToolUse', '*', (ctx) => {
    ctx.modify({ n: BigInt(1) })
    ctx.block('policy')
  })
  .run()
