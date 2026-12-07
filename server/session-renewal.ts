import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export const sessionLifetimeMs = 60 * 60_000
export const renewalWindowMs = 10 * 60_000
export const sessionAbsoluteMs = 8 * sessionLifetimeMs

export function optionalPrivateKey(name: string, value: string | undefined) {
  if (!value?.trim()) return undefined
  const text = value.trim()
  const key = Buffer.from(text, 'base64url')
  if (key.length !== 32 || key.toString('base64url') !== text) throw new Error(`${name} needs exactly 32 random bytes encoded as base64url.`)
  return key
}

export function sealRenewal(key: Buffer, session: string, refresh: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(session))
  const data = Buffer.concat([cipher.update(refresh, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}

export function openRenewal(key: Buffer, session: string, sealed: string) {
  const data = Buffer.from(sealed, 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12)).setAAD(Buffer.from(session))
  decipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
}
