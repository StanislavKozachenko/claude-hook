import { createHook } from '../../index.js'

createHook()
  .on('PreToolUse', 'Bash', (ctx) => {
    ctx.allow('checked by hook')
  })
  .run()

// Runs on the same tick, while run() is waiting for stdin: this used to land on stdout
// before the JSON decision and turn the whole output into plain text
console.log('loaded module')
