import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { connectDatabase } from './database.ts'
import { openModerationAdvisor } from './moderation-advisor.ts'
import { runModerationImage } from './moderation-jobs.ts'
import { cloudinaryPrivate } from './providers.ts'
import { createStore } from './store.ts'
import { workerLifecycle } from './worker-lifecycle.ts'

function settings(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error()
  return value
}

async function work() {
  const cloud = settings('CLOUDINARY_CLOUD_NAME')
  if (!/^[A-Za-z0-9_-]+$/.test(cloud)) throw new Error()
  const media = cloudinaryPrivate(cloud, settings('CLOUDINARY_API_KEY'), settings('CLOUDINARY_API_SECRET'))
  const caPath = process.env.SUPABASE_CA_CERT_PATH
  const ca = caPath ? await readFile(caPath, 'utf8') : undefined
  const { database, close } = await connectDatabase(settings('FINN_DATABASE_URL'), ca)
  const store = createStore(database)
  const once = process.argv.includes('--once')
  let resident: ReturnType<typeof openModerationAdvisor> | undefined
  const lifecycle = workerLifecycle()
  try {
    await lifecycle.ready
    if (!lifecycle.running) return
    do {
      const watchdog = setTimeout(() => {
        console.error('Moderation worker exceeded its processing deadline. Its lease can expire.')
        process.exit(1)
      }, 50_000)
      try {
        const result = await runModerationImage(database, {
          open: () => resident ??= openModerationAdvisor(),
          async download(key, size) {
            if (!await store.rate('moderation:media', 86_400, 12) || !await store.rate('media:read', 86_400, 120)) {
              throw new Error()
            }
            return media.download(key, size)
          },
        })
        if (result) console.log(`Moderation image cue recorded: ${result}.`)
      } finally { clearTimeout(watchdog) }
      if (!once && lifecycle.running) await delay(5000)
    } while (!once && lifecycle.running)
  } finally {
    lifecycle.close()
    await resident?.then((advisor) => advisor.close()).catch(() => {})
    await close()
  }
}

work().catch(() => {
  console.error('FINN moderation worker stopped. Check its configuration and migration.')
  process.exitCode = 1
})
