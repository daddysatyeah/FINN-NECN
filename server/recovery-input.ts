import type { IncomingMessage } from 'node:http'
import { HttpError, readBody } from './http.ts'
import { readPhotoForm } from './reports.ts'
import { digest } from './store.ts'
import { reportSlugPattern } from '../shared/phase-03.ts'

export const slugPattern = reportSlugPattern

function fields(source: string, keys: string, optional: string[] = []) {
  let data: unknown
  try { data = JSON.parse(source) } catch { throw new HttpError(400, 'invalid_recovery_input') }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
    Object.keys(data).filter((key) => !optional.includes(key)).sort().join(',') !== keys) {
    throw new HttpError(400, 'invalid_recovery_input')
  }
  return data as Record<string, unknown>
}

export function recoveryText(value: unknown, limit: number, multiline = false) {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_recovery_input')
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').trim()
  if ([...text].length > limit || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(multiline ? text.replaceAll('\n', '') : text)) {
    throw new HttpError(400, 'invalid_recovery_input')
  }
  return text
}

export async function jsonFields(request: IncomingMessage, keys: string, optional: string[] = []) {
  if (request.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
    throw new HttpError(415, 'unsupported_content_type')
  }
  const body = await readBody(request, 6144)
  let raw: string
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(body) }
  catch { throw new HttpError(400, 'invalid_recovery_input') }
  return fields(raw, keys, optional)
}

export async function readClaim(request: IncomingMessage) {
  const { fields: raw, photos } = await readPhotoForm(request, 'claim', 1)
  const data = fields(raw, 'detail,lostSlug', ['challengeResponse'])
  const detail = recoveryText(data.detail, 1200, true)
  const linked = recoveryText(data.lostSlug, 80)
  const challengeResponse = data.challengeResponse === undefined ? '' : recoveryText(data.challengeResponse, 600, true)
  if ((!detail && !photos.length) || (linked && !slugPattern.test(linked))) {
    throw new HttpError(400, 'invalid_claim_evidence')
  }
  const photo = photos[0]
  const hash = digest(JSON.stringify([detail, linked, photo?.mime, photo ? digest(photo.bytes).toString('hex') : null,
    ...(challengeResponse ? [challengeResponse] : [])]))
  return { detail, linked: linked || null, photos, hash, challengeResponse }
}

export async function readCustody(request: IncomingMessage) {
  const data = await jsonFields(request, 'location,note')
  const location = recoveryText(data.location, 200)
  if (!location) throw new HttpError(400, 'invalid_recovery_input')
  return { location, note: recoveryText(data.note, 500, true) }
}

export async function readClaimAction(request: IncomingMessage) {
  const data = await jsonFields(request, 'action,version', ['code'])
  if ((data.action !== 'start' && data.action !== 'confirm' && data.action !== 'dispute' && data.action !== 'withdraw' &&
    data.action !== 'issue_code' && data.action !== 'confirm_code') ||
    (data.action === 'confirm_code' ? (typeof data.code !== 'string' || !/^\d{8}$/.test(data.code)) : data.code !== undefined) ||
    typeof data.version !== 'number' || !Number.isSafeInteger(data.version) || data.version < 1 || data.version > 2147483647) {
    throw new HttpError(400, 'invalid_recovery_input')
  }
  return { action: data.action, version: data.version, code: typeof data.code === 'string' ? data.code : null }
}

export async function readCustodyDecision(request: IncomingMessage) {
  const { action } = await jsonFields(request, 'action')
  if (action !== 'accepted' && action !== 'dismissed') throw new HttpError(400, 'invalid_recovery_input')
  return action
}
