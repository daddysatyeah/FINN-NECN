import './matching/runtime-privacy.ts'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { modelFiles, modelDirectory } from './matching/model-assets.ts'
import { configuredPush } from './push-transport.ts'

export const portableRoot = new URL('../', import.meta.url)
const caDigest = '700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7'

export async function inspectPortable(mode: string, env: NodeJS.ProcessEnv) {
  if (!['matching', 'moderation', 'push', 'reviewer'].includes(mode) || env.RENDER) throw new Error('Unsupported local runner.')
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 22)) throw new Error('Node 22.22 or newer is required.')
  const connection = env[mode === 'reviewer' ? 'FINN_REVIEWER_DATABASE_URL' : 'FINN_DATABASE_URL'] ?? ''
  const endpoint = new URL(connection)
  const login = mode === 'reviewer' ? 'finn_public_review_login' : 'finn_public_login'
  if (!['postgres:', 'postgresql:'].includes(endpoint.protocol) || !endpoint.password || endpoint.search || endpoint.hash ||
    decodeURIComponent(endpoint.username) !== login + '.pthopcbcaqmstzvzmgnh' ||
    endpoint.hostname !== 'aws-0-ap-southeast-1.pooler.supabase.com' || endpoint.port !== '5432' ||
    endpoint.pathname !== '/postgres') throw new Error('Use the dedicated finn-public login.')
  if (!env.SUPABASE_CA_CERT_PATH) throw new Error('Database CA path is required.')
  const ca = await readFile(env.SUPABASE_CA_CERT_PATH, 'utf8')
  if (createHash('sha256').update(ca).digest('hex') !== caDigest) throw new Error('Database CA digest mismatch.')
  const names = mode === 'push'
    ? ['FINN_WEB_PUSH_PUBLIC_KEY', 'FINN_WEB_PUSH_PRIVATE_KEY', 'FINN_WEB_PUSH_SUBJECT']
    : ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']
  if (mode === 'reviewer') names.push('SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'FINN_RATE_LIMIT_SECRET', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY')
  if (names.some(name => !env[name]?.trim())) throw new Error('Runner settings are missing.')
  if (mode !== 'push' && !/^[A-Za-z0-9_-]+$/.test(env.CLOUDINARY_CLOUD_NAME!)) throw new Error('Invalid media setting.')
  if (mode === 'reviewer') {
    if (env.SUPABASE_URL !== 'https://pthopcbcaqmstzvzmgnh.supabase.co' ||
      Buffer.from(env.FINN_RATE_LIMIT_SECRET!, 'base64url').length < 32) throw new Error('Invalid review settings.')
    await stat(new URL('dist/index.html', portableRoot))
  }
  if (mode === 'push') {
    if (!configuredPush(env) ||
      env.FINN_WEB_PUSH_SUBJECT !== 'https://finn-necn.onrender.com') throw new Error('Invalid push settings.')
  }
  const dependencies = mode === 'push' ? ['pg', 'web-push'] : mode === 'reviewer'
    ? ['pg', 'sharp', '@supabase/supabase-js', 'qrcode', 'jsqr', '@zxing/library']
    : ['pg', 'sharp', 'onnxruntime-node', '@huggingface/tokenizers']
  const lock = JSON.parse(await readFile(new URL('package-lock.json', portableRoot), 'utf8'))
  const require = createRequire(import.meta.url)
  for (const name of dependencies) {
    const installed = JSON.parse(await readFile(new URL(`node_modules/${name}/package.json`, portableRoot), 'utf8'))
    if (installed.version !== lock.packages[`node_modules/${name}`]?.version) throw new Error('Dependency version mismatch.')
    require(name)
  }
  if (mode === 'matching' || mode === 'moderation') {
    for (const entry of modelFiles) {
      const file = new URL(entry.path, modelDirectory)
      if ((await stat(file)).size !== entry.size) throw new Error('Model size mismatch.')
      const hash = createHash(entry.type === 'git-blob' ? 'sha1' : 'sha256')
      if (entry.type === 'git-blob') hash.update(`blob ${entry.size}\0`)
      for await (const chunk of createReadStream(file)) hash.update(chunk)
      if (hash.digest('hex') !== entry.digest) throw new Error('Model digest mismatch.')
    }
  }
  return { connection, ca }
}
