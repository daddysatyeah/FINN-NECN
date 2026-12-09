import { setTimeout as delay } from 'node:timers/promises'
import { readFile } from 'node:fs/promises'
import { connectDatabase } from '../database.ts'
import { cloudinaryPrivate } from '../providers.ts'
import { createStore } from '../store.ts'
import { retryUnavailableMatches, workNextMatch } from './jobs.ts'
import { openModel } from './model.ts'
import type { LocalModel } from './model.ts'
import { workerLifecycle } from '../worker-lifecycle.ts'

function required(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required.`)
  return value
}

async function run() {
  const connection = required('FINN_DATABASE_URL')
  const cloud = required('CLOUDINARY_CLOUD_NAME')
  if (!/^[A-Za-z0-9_-]+$/.test(cloud)) throw new Error('CLOUDINARY_CLOUD_NAME is invalid.')
  const adapter = cloudinaryPrivate(cloud, required('CLOUDINARY_API_KEY'), required('CLOUDINARY_API_SECRET'))
  const caPath = process.env.SUPABASE_CA_CERT_PATH
  const ca = caPath ? await readFile(caPath, 'utf8').catch(() => { throw new Error('Could not read the database CA.') }) : undefined
  const { database, close } = await connectDatabase(connection, ca)
  const store = createStore(database)
  let resident: Promise<LocalModel> | undefined
  const lifecycle = workerLifecycle()
  try {
    await lifecycle.ready
    if (!lifecycle.running) return
    if (process.argv.includes('--retry-unavailable')) {
      resident = openModel()
      await resident
      if (!lifecycle.running) return
      await retryUnavailableMatches(database)
    }
    const media = {
      async download(key: string, count: number) {
        if (!await store.rate('matching:media', 86_400, 24) || !await store.rate('media:read', 86_400, 120)) {
          throw new Error('Photo budget unavailable.')
        }
        return adapter.download(key, count)
      },
    }
    do {
      const watchdog = setTimeout(() => {
        console.error('Matching worker exceeded its processing deadline. The database lease can expire for retry.')
        process.exit(1)
      }, 90_000)
      try {
        const handled = await workNextMatch(database, { model: () => resident ??= openModel(), media })
        if (!handled && lifecycle.running && !process.argv.includes('--once')) await delay(4000)
      } finally {
        clearTimeout(watchdog)
      }
    } while (lifecycle.running && !process.argv.includes('--once'))
  } finally {
    lifecycle.close()
    if (resident) await resident.then((model) => model.close()).catch(() => undefined)
    await close()
  }
}

run().catch(() => {
  console.error('The matching worker could not start or continue. Check server configuration and Phase 04 migrations.')
  process.exitCode = 1
})
