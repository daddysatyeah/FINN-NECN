import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { IMAGE_MAX_BYTES } from '../shared/phase-02.ts'

export type ChallengeAction = 'profile' | 'media' | 'report' | 'claim' | 'custody'
type Fetch = typeof fetch

type GoogleIdentity = { user: string; expiresAt: number; refreshToken?: string }

export interface GoogleAuth {
  start(callback: string): Promise<{ url: string; storage: Record<string, string> }>
  exchange(code: string, storage: Record<string, string>, retainRefresh?: boolean): Promise<GoogleIdentity | null>
  renew?(refreshToken: string): Promise<GoogleIdentity | null>
}

export interface PrivateMedia {
  upload(key: string, bytes: Uint8Array): Promise<void>
  download(key: string, bytes: number): Promise<Uint8Array>
  remove(key: string): Promise<void>
}

export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function supabaseGoogle(url: string, publishableKey: string, request: Fetch = fetch): GoogleAuth {
  function client(initial: Record<string, string>) {
    const state = new Map(Object.entries(initial))
    const auth = createClient(url, publishableKey, {
      auth: {
        flowType: 'pkce', autoRefreshToken: false, detectSessionInUrl: false, persistSession: true,
        storage: {
          getItem: (key) => state.get(key) ?? null,
          setItem: (key, value) => { state.set(key, value) },
          removeItem: (key) => { state.delete(key) },
        },
      },
      global: {
        fetch: (input, init) => request(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) }),
      },
    }).auth
    return { auth, state }
  }

  async function verifyIdentity(auth: ReturnType<typeof client>['auth'], session: {
    expires_at?: number; access_token: string; refresh_token: string
  }, retainRefresh: boolean): Promise<GoogleIdentity | null> {
    if (!session.expires_at) return null
    const checked = await auth.getUser(session.access_token)
    const user = checked.data.user
    if (checked.error || !user || !uuidPattern.test(user.id) ||
      !user.identities?.some((identity) => identity.provider === 'google')) return null
    const refreshToken = retainRefresh && /^\S{1,8192}$/.test(session.refresh_token) ? session.refresh_token : undefined
    return { user: user.id, expiresAt: session.expires_at * 1000, ...(refreshToken ? { refreshToken } : {}) }
  }

  return {
    async start(callback) {
      const { auth, state } = client({})
      const { data, error } = await auth.signInWithOAuth({
        provider: 'google', options: { redirectTo: callback, skipBrowserRedirect: true },
      })
      if (error || !data.url || !state.size) throw new Error('Google sign-in could not start.')
      const target = new URL(data.url)
      if (target.origin !== new URL(url).origin || target.pathname !== '/auth/v1/authorize' ||
        target.searchParams.get('provider') !== 'google' || !target.searchParams.get('code_challenge')) {
        throw new Error('Unexpected sign-in URL.')
      }
      return { url: target.href, storage: Object.fromEntries(state) }
    },
    async exchange(code, storage, retainRefresh = false) {
      const { auth } = client(storage)
      const { data, error } = await auth.exchangeCodeForSession(code)
      return !error && data.session ? verifyIdentity(auth, data.session, retainRefresh) : null
    },
    async renew(refreshToken) {
      const { auth } = client({})
      // The SDK can retry refresh exchanges. A consumed FINN lease permits one wire request.
      const response = await request(new URL('/auth/v1/token?grant_type=refresh_token', url), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      })
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        return null
      }
      const session = await response.json()
      if (typeof session?.access_token !== 'string' || typeof session.refresh_token !== 'string' ||
        !Number.isFinite(session.expires_in) || session.expires_in <= 0) return null
      const expiresAt = Number.isFinite(session.expires_at) ? session.expires_at : Date.now() / 1000 + session.expires_in
      return verifyIdentity(auth, { ...session, expires_at: expiresAt }, true)
    },
  }
}

export function turnstile(secret: string, hostname: string, request: Fetch = fetch) {
  return async (token: string, action: ChallengeAction) => {
    const response = await request('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error('Challenge verification is unavailable.')
    const data = await response.json() as {
      success?: boolean; hostname?: string; action?: string; challenge_ts?: string
    }
    const age = Date.now() - Date.parse(data.challenge_ts ?? '')
    return data.success === true && data.hostname === hostname && data.action === action &&
      age >= -10_000 && age <= 300_000
  }
}

export function cloudinaryPrivate(cloud: string, apiKey: string, secret: string, request: Fetch = fetch): PrivateMedia {
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/image/`
  const now = () => String(Math.floor(Date.now() / 1000))

  function signed(fields: Record<string, string>) {
    const input = Object.keys(fields).sort().map((key) => `${key}=${fields[key]}`).join('&')
    const signature = createHash('sha256').update(input + secret).digest('hex')
    return { ...fields, api_key: apiKey, signature }
  }

  function send(url: string | URL, init: RequestInit = {}) {
    return request(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) })
  }

  return {
    async upload(key, bytes) {
      const form = new FormData()
      const fields = signed({ public_id: key, type: 'authenticated', overwrite: 'false', backup: 'false', timestamp: now() })
      for (const [name, value] of Object.entries(fields)) form.set(name, value)
      form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/webp' }), 'image.webp')
      const response = await send(endpoint + 'upload', { method: 'POST', body: form })
      if (!response.ok) throw new Error('Private upload failed.')
      const result = await response.json() as { public_id?: string; type?: string; format?: string; bytes?: number }
      if (result.public_id !== key || result.type !== 'authenticated' || result.format !== 'webp' ||
        result.bytes !== bytes.byteLength) throw new Error('Unexpected private upload result.')
    },
    async download(key, bytes) {
      const timestamp = now()
      const url = new URL(endpoint + 'download')
      url.search = new URLSearchParams(signed({
        public_id: key, type: 'authenticated', format: 'webp', timestamp, expires_at: String(Number(timestamp) + 60),
      })).toString()
      const response = await send(url)
      if (!response.ok || !response.body) throw new Error('Private image is unavailable.')
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let received = 0
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          received += value.byteLength
          if (received > bytes) throw new Error('Unexpected private image length.')
          chunks.push(value)
        }
      } finally {
        await reader.cancel().catch(() => undefined)
      }
      if (received !== bytes) throw new Error('Unexpected private image length.')
      return Buffer.concat(chunks, received)
    },
    async remove(key) {
      const response = await send(endpoint + 'destroy', {
        method: 'POST',
        body: new URLSearchParams(signed({ public_id: key, type: 'authenticated', timestamp: now() })),
      })
      if (!response.ok) throw new Error('Private deletion failed.')
      const data = await response.json() as { result?: string }
      if (data.result !== 'ok' && data.result !== 'not found') throw new Error('Private deletion was unconfirmed.')
    },
  }
}

const formats = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' } as const
export type InputMediaType = keyof typeof formats

export function isInputMediaType(value: string): value is InputMediaType {
  return Object.prototype.hasOwnProperty.call(formats, value)
}

export async function normalizeImage(bytes: Buffer, type: InputMediaType) {
  if (!bytes.length || bytes.length > IMAGE_MAX_BYTES) return null
  try {
    const image = sharp(bytes, { limitInputPixels: 16_777_216, failOn: 'warning' })
    const info = await image.metadata()
    if (info.format !== formats[type] || !info.width || !info.height || (info.pages ?? 1) !== 1) return null
    const clean = await image.rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 }).toBuffer()
    return clean.length <= IMAGE_MAX_BYTES ? clean : null
  } catch {
    return null
  }
}

export function publicThumbnail(bytes: Uint8Array) {
  return sharp(bytes, { limitInputPixels: 2048 * 2048 })
    .resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 76 }).toBuffer()
}
