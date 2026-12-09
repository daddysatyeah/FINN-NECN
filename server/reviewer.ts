import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createApp } from './app.ts'
import { connectDatabase } from './database.ts'
import { cloudinaryPrivate, supabaseGoogle, turnstile } from './providers.ts'
import { createStore } from './store.ts'
import { servePage } from './static.ts'
import { inspectPortable } from './portable-config.ts'

function required(env: NodeJS.ProcessEnv, name: string) {
  const value = env[name]?.trim()
  if (!value) throw new Error(`${name} is required for private review.`)
  return value
}

// The connection dependency is injected only by isolated tests, never by environment or HTTP.
export async function startPrivateReviewer(env = process.env, connect = connectDatabase) {
  const { connection, ca } = await inspectPortable('reviewer', env)
  const setting = (name: string) => required(env, name)
  const provider = setting('SUPABASE_URL')
  const rateSecret = Buffer.from(setting('FINN_RATE_LIMIT_SECRET'), 'base64url')
  const { database, close } = await connect(connection, ca)
  try {
    await database.transaction(async sql => {
      const { rows } = await sql.query("select pg_has_role(current_user,'finn_local_reviewer','SET') as allowed")
      if (!rows[0]?.allowed) throw new Error('The dedicated private review role is unavailable.')
    })
    const origin = new URL('http://127.0.0.1:4247')
    const cloud = setting('CLOUDINARY_CLOUD_NAME')
    if (!/^[A-Za-z0-9_-]+$/.test(cloud)) throw new Error('Invalid private media configuration.')
    const app = createApp({
      origin, store: createStore(database), localReview: true, rateSecret,
      google: supabaseGoogle(provider, setting('SUPABASE_PUBLISHABLE_KEY')),
      media: cloudinaryPrivate(cloud, setting('CLOUDINARY_API_KEY'), setting('CLOUDINARY_API_SECRET')),
      turnstileSiteKey: setting('TURNSTILE_SITE_KEY'),
      verifyChallenge: turnstile(setting('TURNSTILE_SECRET_KEY'), origin.hostname),
      servePage: (url, request, response) => servePage(url, request, response, origin),
    })
    const server = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, app)
    let stopped: Promise<void> | undefined
    const stop = () => stopped ??= new Promise<void>(resolve => {
      process.removeListener('SIGINT', stop)
      process.removeListener('SIGTERM', stop)
      const deadline = setTimeout(() => server.closeAllConnections(), 10_000)
      server.close(() => {
        clearTimeout(deadline)
        void close().catch(() => { process.exitCode = 1 }).finally(resolve)
      })
      server.closeIdleConnections()
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(4247, '127.0.0.1', resolve)
    })
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    server.on('error', () => { void stop(); process.exitCode = 1 })
    console.log('Private FINN review is listening on http://127.0.0.1:4247/review.')
    return { server, stop }
  } catch {
    await close()
    throw new Error('Private review startup failed its role or configuration checks.')
  }
}

export async function privateReviewerMain() {
  if (process.argv.slice(2).some(flag => flag !== '--check')) throw new Error('Unknown private reviewer option.')
  if (process.argv.includes('--check')) {
    await inspectPortable('reviewer', process.env)
    console.log('Private reviewer dependencies and CA verified. No database connection or reviewer privilege was granted.')
  } else await startPrivateReviewer()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void privateReviewerMain().catch(() => {
  console.error('Private review could not start. Check its dedicated login, identity project, CA and local configuration.')
  process.exitCode = 1
})
