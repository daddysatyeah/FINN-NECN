import { fileURLToPath } from 'node:url'
import { supervise } from './worker-supervisor.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

const workers = {
  matching: 'server/matching/worker.ts',
  moderation: 'server/moderation-worker.ts',
  push: 'server/push-worker.ts',
}

async function start() {
  const mode = process.argv[2]
  const flags = process.argv.slice(3)
  if (!Object.hasOwn(workers, mode) || flags.some(flag => !['--once', '--check', '--probe'].includes(flag)) ||
    (flags.includes('--check') && flags.includes('--probe'))) {
    throw new Error('Select matching, moderation or push, with optional --once, --check or --probe.')
  }
  const { inspectPortable } = await import('../server/portable-config.ts')
  const settings = await inspectPortable(mode, process.env)
  if (flags.includes('--check')) {
    console.log('Portable worker dependencies, CA and applicable model hashes verified. No database connection, inference or delivery was attempted.')
    return
  }
  if (flags.includes('--probe')) {
    const { connectDatabase } = await import('../server/database.ts')
    const { connection, ca } = settings
    const { close } = await connectDatabase(connection, ca)
    await close()
    console.log('Restricted finn-public database login and TLS passed. No queue jobs processed.')
    return
  }
  process.exitCode = await supervise(process.execPath, [workers[mode], ...flags], {
    cwd: root, env: process.env, once: flags.includes('--once'),
  })
}

start().catch(() => {
  console.error('Local worker configuration was rejected. Check the mode, finn-public login and CA file.')
  process.exitCode = 1
})
