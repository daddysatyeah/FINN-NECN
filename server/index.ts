import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createApp } from './app.ts'
import { connectDatabase } from './database.ts'
import { cloudinaryPrivate, supabaseGoogle, turnstile } from './providers.ts'
import { createStore } from './store.ts'
import { servePage } from './static.ts'
import { configuredPush } from './push-transport.ts'
import { groqSupport } from './support-provider.ts'
import { optionalPrivateKey } from './session-renewal.ts'
import { renderRuntime, rejectRenderTestKeys } from './render-runtime.ts'
import { renderClientAddress } from './ingress.ts'
import { registerShutdown } from './shutdown.ts'

function required(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required.`)
  return value
}

function configuredUrl(name: string, value: string) {
  try {
    return new URL(value)
  } catch {
    throw new Error(`${name} must be a valid URL.`)
  }
}

async function start() {
  const render = renderRuntime(process.env)
  const origin = render?.origin ?? configuredUrl('FINN_APP_ORIGIN', process.env.FINN_APP_ORIGIN ?? 'http://127.0.0.1:4174')
  const loopback = origin.hostname === '127.0.0.1' || origin.hostname === 'localhost'
  if ((origin.protocol !== 'https:' && !(loopback && origin.protocol === 'http:')) ||
    origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('FINN_APP_ORIGIN must be an HTTPS origin or HTTP loopback development origin.')
  }
  const connectionString = required('FINN_DATABASE_URL')
  const provider = configuredUrl('SUPABASE_URL', required('SUPABASE_URL'))
  if (provider.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(provider.hostname) ||
    provider.username || provider.password || provider.pathname !== '/' || provider.search || provider.hash || provider.port) {
    throw new Error('SUPABASE_URL must be the project HTTPS origin.')
  }

  const publishableKey = required('SUPABASE_PUBLISHABLE_KEY')
  const cloud = required('CLOUDINARY_CLOUD_NAME')
  if (!/^[A-Za-z0-9_-]+$/.test(cloud)) throw new Error('CLOUDINARY_CLOUD_NAME is invalid.')
  const media = cloudinaryPrivate(cloud, required('CLOUDINARY_API_KEY'), required('CLOUDINARY_API_SECRET'))
  const turnstileSiteKey = required('TURNSTILE_SITE_KEY')
  const turnstileSecret = required('TURNSTILE_SECRET_KEY')
  if (render) rejectRenderTestKeys(turnstileSiteKey, turnstileSecret)
  const verifyChallenge = turnstile(turnstileSecret, origin.hostname)
  const rateSecret = Buffer.from(required('FINN_RATE_LIMIT_SECRET'), 'base64url')
  if (rateSecret.length < 32) throw new Error('FINN_RATE_LIMIT_SECRET needs at least 32 random bytes encoded as base64url.')
  const proxyKey = optionalPrivateKey('FINN_TRUSTED_PROXY_KEY', process.env.FINN_TRUSTED_PROXY_KEY)
  const renewalKey = optionalPrivateKey('FINN_SESSION_RENEWAL_KEY', process.env.FINN_SESSION_RENEWAL_KEY)
  if (origin.protocol === 'https:' && !render && !proxyKey) throw new Error('HTTPS requires the trusted loopback proxy key.')
  if (proxyKey?.equals(rateSecret) || renewalKey?.equals(rateSecret) || (proxyKey && renewalKey?.equals(proxyKey))) {
    throw new Error('Rate, proxy and renewal keys must be independent.')
  }
  const caPath = process.env.SUPABASE_CA_CERT_PATH
  const ca = caPath ? await readFile(caPath, 'utf8')
    .catch(() => { throw new Error('SUPABASE_CA_CERT_PATH could not be read.') }) : undefined

  const push = configuredPush(process.env)
  const supportKey = process.env.GROQ_API_KEY?.trim()
  const { database: db, close } = await connectDatabase(connectionString, ca)
  if (renewalKey) {
    try {
      await db.transaction(async (sql) => {
        await sql.query('set local role finn_service')
        await sql.query('select session_hash from finn.session_renewals limit 0')
      })
    } catch {
      await close()
      throw new Error('Session renewal requires the reviewed 0022 migration and its service role grants.')
    }
  }
  const app = createApp({ origin, store: createStore(db), google: supabaseGoogle(provider.origin, publishableKey),
    turnstileSiteKey, verifyChallenge, media, rateSecret, proxyKey, renewalKey,
    ...(render ? { renderClientAddress } : {}),
    servePage: (url, request, response) => servePage(url, request, response, origin), pushPublicKey: push?.publicKey,
    supportProvider: supportKey ? groqSupport(supportKey) : undefined })
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, app)
  const stop = registerShutdown(server, close)
  server.on('error', () => {
    console.error('The FINN server could not bind its configured listener.')
    void stop()
    process.exitCode = 1
  })
  const port = render?.port ?? (origin.protocol === 'https:' ? 4174 : Number(origin.port || 80))
  const address = render ? '0.0.0.0' : '127.0.0.1'
  server.listen(port, address, () => console.log(`FINN is listening on ${address}:${port}.`))
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'FINN startup failed.')
  process.exitCode = 1
})
