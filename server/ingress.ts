import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { HttpError } from './http.ts'

function normalizeIp(value: string) {
  const family = isIP(value)
  if (family === 4) return value
  if (family !== 6 || value.includes('%')) return null
  const address = new URL(`http://[${value}]/`).hostname.slice(1, -1)
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(address)
  if (!mapped) return address
  const upper = Number.parseInt(mapped[1], 16)
  const lower = Number.parseInt(mapped[2], 16)
  return [upper >> 8, upper & 255, lower >> 8, lower & 255].join('.')
}

// This header is trusted only for the public Cloudflare ingress of a Render Free web service.
export function renderClientAddress(request: IncomingMessage) {
  const entries = request.headersDistinct['cf-connecting-ip']
  const ip = entries?.length === 1 ? normalizeIp(entries[0]) : null
  if (!ip) throw new HttpError(403, 'invalid_ingress')
  return ip
}

export function clientAddress(request: IncomingMessage, proxyKey?: Buffer) {
  const peer = normalizeIp(request.socket.remoteAddress ?? '')
  if (!proxyKey) return peer ?? 'unknown'

  const auth = request.headersDistinct['x-finn-proxy-auth']
  const addresses = request.headersDistinct['x-finn-client-ip']
  if (peer !== '127.0.0.1' || auth?.length !== 1 || addresses?.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(auth[0])) {
    throw new HttpError(403, 'invalid_ingress')
  }
  const proof = Buffer.from(auth[0], 'base64url')
  const ip = normalizeIp(addresses[0])
  if (!ip || proof.length !== proxyKey.length || proof.toString('base64url') !== auth[0] || !timingSafeEqual(proof, proxyKey)) {
    throw new HttpError(403, 'invalid_ingress')
  }
  return ip
}
