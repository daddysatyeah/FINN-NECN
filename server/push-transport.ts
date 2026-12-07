import { createECDH, ECDH } from 'node:crypto'
import { generateRequestDetails } from 'web-push'

export type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } }
export type Vapid = { publicKey: string; privateKey: string; subject: string }
export type PushPayload = { title: string; body: string; path: string; tag: string }
export type PushOutcome = 'sent' | 'expired' | 'retry' | 'failed' | 'cancelled'
export type PushSender = (subscription: PushSubscription, payload: PushPayload) => Promise<PushOutcome>

export function base64urlBytes(value: unknown, length: number) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value) || value.length !== Math.ceil(length * 4 / 3)) return false
  const bytes = Buffer.from(value, 'base64url')
  return bytes.length === length && bytes.toString('base64url') === value
}

export function validPublicKey(value: unknown): value is string {
  if (typeof value !== 'string' || !base64urlBytes(value, 65)) return false
  const bytes = Buffer.from(value, 'base64url')
  try { return bytes[0] === 4 && !!ECDH.convertKey(bytes, 'prime256v1') } catch { return false }
}

export function pushEndpoint(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return null
  let url: URL
  try { url = new URL(value) } catch { return null }
  const supported = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname) ||
    /^(?:[a-z0-9-]+\.)+(?:push\.apple\.com|notify\.windows\.com|wns\.windows\.com)$/.test(url.hostname)
  return supported && url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
    url.pathname !== '/' && url.href === value ? value : null
}

export function configuredPush(env: NodeJS.ProcessEnv): Vapid | null {
  const publicKey = env.FINN_WEB_PUSH_PUBLIC_KEY?.trim() ?? ''
  const privateKey = env.FINN_WEB_PUSH_PRIVATE_KEY?.trim() ?? ''
  const subject = env.FINN_WEB_PUSH_SUBJECT?.trim() ?? ''
  if (!publicKey && !privateKey && !subject) return null
  if (!validPublicKey(publicKey) || !base64urlBytes(privateKey, 32) ||
    !/^(?:mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/[^\s]+)$/.test(subject)) {
    throw new Error('Invalid FINN Web Push configuration.')
  }
  try {
    const key = createECDH('prime256v1')
    key.setPrivateKey(Buffer.from(privateKey, 'base64url'))
    if (key.getPublicKey().toString('base64url') !== publicKey) throw new Error()
  } catch {
    throw new Error('The FINN Web Push key pair does not match.')
  }
  return { publicKey, privateKey, subject }
}

export function pushRequest(vapid: Vapid, subscription: PushSubscription, payload: PushPayload) {
  if (!pushEndpoint(subscription.endpoint) || !validPublicKey(subscription.keys.p256dh) || !base64urlBytes(subscription.keys.auth, 16)) {
    throw new Error('Invalid Web Push subscription.')
  }
  return generateRequestDetails(subscription, JSON.stringify(payload), {
    vapidDetails: vapid, TTL: 60 * 60, urgency: 'normal', topic: payload.tag, contentEncoding: 'aes128gcm',
  })
}

export function webPushSender(vapid: Vapid): PushSender {
  return async (subscription, payload) => {
    let request: ReturnType<typeof pushRequest>
    try { request = pushRequest(vapid, subscription, payload) } catch { return 'failed' }
    const headers = new Headers(Object.entries(request.headers).map(([name, value]): [string, string] => [name, String(value)]))
    try {
      const response = await fetch(request.endpoint, { method: request.method, headers, redirect: 'error',
        body: request.body ? Uint8Array.from(request.body) : undefined, signal: AbortSignal.timeout(8000) })
      await response.body?.cancel().catch(() => {})
      if (response.ok) return 'sent'
      if (response.status === 404 || response.status === 410) return 'expired'
      return response.status === 408 || response.status === 429 || response.status >= 500 ? 'retry' : 'failed'
    } catch {
      return 'retry'
    }
  }
}
