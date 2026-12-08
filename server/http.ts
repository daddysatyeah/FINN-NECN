import type { IncomingMessage, ServerResponse } from 'node:http'

export class HttpError extends Error {
  status: number
  code: string

  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

export function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(body))
}

export function redirect(response: ServerResponse, location: string) {
  response.writeHead(303, { Location: location })
  response.end()
}

export function matchesETag(request: IncomingMessage, etag: string) {
  return request.headers['if-none-match']?.split(',').some((raw) => {
    const value = raw.trim().replace(/^W\//, '')
    return value === etag || value === '*'
  }) ?? false
}

export function securityHeaders(response: ServerResponse, secure: boolean) {
  response.setHeader('Cache-Control', 'private, no-store')
  response.setHeader('Referrer-Policy', 'no-referrer')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  response.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com",
    "connect-src 'self' https://challenges.cloudflare.com",
    "img-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '))
  if (secure) response.setHeader('Strict-Transport-Security', 'max-age=31536000')
}

export function opaqueCookie(request: IncomingMessage, name: string) {
  const matches = (request.headers.cookie ?? '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(name + '='))
  if (matches.length !== 1) return null
  const value = matches[0].slice(name.length + 1)
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
}

export function setOpaqueCookie(response: ServerResponse, name: string, value: string, age: number, secure: boolean) {
  response.appendHeader('Set-Cookie',
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`)
}

export function checkBodyLength(request: IncomingMessage, limit: number) {
  const value = request.headers['content-length']
  if (value && (!/^\d+$/.test(value) || Number(value) > limit)) throw new HttpError(413, 'payload_too_large')
}

export async function readBody(request: IncomingMessage, limit: number) {
  checkBodyLength(request, limit)
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    length += data.length
    if (length > limit) throw new HttpError(413, 'payload_too_large')
    chunks.push(data)
  }
  return Buffer.concat(chunks, length)
}

export async function readJson(request: IncomingMessage, limit: number, invalidCode: string): Promise<unknown> {
  const mediaType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
  if (mediaType !== 'application/json') throw new HttpError(415, 'unsupported_content_type')
  const body = await readBody(request, limit)
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    throw new HttpError(400, invalidCode)
  }
}

export async function readProfileInput(request: IncomingMessage) {
  const value = await readJson(request, 6144, 'invalid_profile')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'invalid_profile')
  const record = value as Record<string, unknown>
  const fields = Object.keys(record).sort().join(',')
  if (fields !== 'challengeToken,fullName,rollNumber' ||
    typeof record.fullName !== 'string' || typeof record.rollNumber !== 'string' ||
    typeof record.challengeToken !== 'string') throw new HttpError(400, 'invalid_profile')

  const fullName = record.fullName.normalize('NFC').trim()
  const rollNumber = record.rollNumber.trim()
  if ([...fullName].length > 100 || !/\p{L}/u.test(fullName) || /[\p{Cc}\p{Cf}]/u.test(fullName) ||
    !/^[A-Za-z0-9][A-Za-z0-9./ _-]{0,39}$/.test(rollNumber)) throw new HttpError(400, 'invalid_profile')
  return { fullName, rollNumber, challengeToken: record.challengeToken }
}
