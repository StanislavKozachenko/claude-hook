import { createHook } from '../../index.js'

const mode = process.env['HOOK_MODE']

async function loadConfig(): Promise<{ blocked: string[] }> {
  throw new Error('config missing')
}

// A top-level promise only the handler awaits: it rejects while run() is still waiting for stdin
const config = mode === 'rejects' ? loadConfig() : Promise.resolve({ blocked: [] })

createHook({ onFailure: process.env['HOOK_ON_FAILURE'] as 'continue' | 'block' | undefined })
  .on('PreToolUse', 'Bash', async (ctx) => {
    if ((await config).blocked.includes(ctx.toolName)) ctx.block('blocked by config')
  })
  .run()

process.stderr.write('failing\n')
if (mode === 'throws') throw new Error('config missing')
