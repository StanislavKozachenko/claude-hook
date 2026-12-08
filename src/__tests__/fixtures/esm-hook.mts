// An ES module with top-level await, the way a "type": "module" project writes its hook
import { fileURLToPath } from 'node:url'
import { createHook } from '../../index.js'

const self = await Promise.resolve(fileURLToPath(import.meta.url))

await createHook()
  .on('PreToolUse', 'Bash', (ctx) => {
    ctx.addContext(`argv1=${process.argv[1] === self}`)
  })
  .run()
