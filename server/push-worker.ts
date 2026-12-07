import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { connectDatabase } from './database.ts'
import { drainPush } from './push-runner.ts'
import { configuredPush, webPushSender } from './push-transport.ts'

async function run() {
  const settings = configuredPush(process.env)
  const connection = process.env.FINN_DATABASE_URL?.trim()
  if (!settings || !connection) throw new Error()
  const ca = process.env.SUPABASE_CA_CERT_PATH ? await readFile(process.env.SUPABASE_CA_CERT_PATH, 'utf8') : undefined
  const { database, close } = await connectDatabase(connection, ca)
  const sender = webPushSender(settings)
  let running = true
  const stop = () => { running = false }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    do {
      const counts = await drainPush(database, sender)
      if (counts.expanded || counts.processed) console.log(JSON.stringify(counts))
      if (!process.argv.includes('--once') && running) await delay(5000)
    } while (running && !process.argv.includes('--once'))
  } finally {
    await close()
  }
}

run().catch(() => {
  console.error('FINN push worker stopped. Check its configuration and database migration.')
  process.exitCode = 1
})
