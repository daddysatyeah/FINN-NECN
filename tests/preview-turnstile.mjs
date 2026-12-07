import { AsyncLocalStorage } from 'node:async_hooks'
import { uuidPattern } from '../server/providers.ts'

// Cloudflare's public dummy credentials. This adapter is only used by the loopback review fixture.
export const previewTurnstileSiteKey = '1x00000000000000000000AA'
export const previewTurnstileToken = 'XXXX.DUMMY.TOKEN.XXXX'
const testSecret = '1x0000000000000000000000000000000AA'

export function createPreviewTurnstile() {
  const requests = new AsyncLocalStorage()
  return {
    run(request, handler) {
      const key = request.headers['idempotency-key']
      return requests.run(typeof key === 'string' && uuidPattern.test(key) ? key : undefined, handler)
    },
    async verify(token) {
      if (token !== previewTurnstileToken) return false
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: new URLSearchParams({ secret: testSecret, response: token }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) throw new Error('Preview verification is unavailable')
      const result = await response.json()
      return result.success === true && result.hostname === 'example.com'
    },
    replayKey(token) {
      // Cloudflare intentionally issues the same dummy token for separate widgets.
      // Keep replay tracking for each write intent in the disposable database.
      return token === previewTurnstileToken ? token + ':' + (requests.getStore() ?? 'no-write-key') : token
    },
  }
}
