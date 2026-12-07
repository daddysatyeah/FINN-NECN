import type { IncomingMessage } from 'node:http'
import { avatarOptions } from '../shared/phase-06.ts'
import { isGraduationAvatar } from '../shared/graduation-avatars.ts'
import type { ActivitySection, AvatarConfig, NoticeFilter } from '../shared/phase-06.ts'
import { HttpError, readBody } from './http.ts'
import { base64urlBytes, pushEndpoint, validPublicKey } from './push-transport.ts'

function shape(value: unknown, fields: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== fields) {
    throw new HttpError(400, 'invalid_activity_input')
  }
  return value as Record<string, unknown>
}

async function jsonInput(request: IncomingMessage, fields: string) {
  if (request.headers['content-type']?.split(';', 1)[0] !== 'application/json') throw new HttpError(415, 'unsupported_content_type')
  const raw = await readBody(request, 6144)
  let data: unknown
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) }
  catch { throw new HttpError(400, 'invalid_activity_input') }
  return shape(data, fields)
}

export async function readDisplay(request: IncomingMessage) {
  const { avatar, shareHero, shareName } = await jsonInput(request, 'avatar,shareHero,shareName')
  const config = shape(avatar, 'background,glasses,hair,outfit,skin')
  if (!Object.entries(avatarOptions).every(([key, choices]) => choices.some((choice) => choice === config[key])) ||
    typeof shareHero !== 'boolean' || typeof shareName !== 'boolean' || (shareName && !shareHero)) {
    throw new HttpError(400, 'invalid_avatar_or_consent')
  }
  return { avatar: config as AvatarConfig, shareHero, shareName }
}

export async function readGraduationAvatar(request: IncomingMessage) {
  const { selection, shareHero, shareName } = await jsonInput(request, 'selection,shareHero,shareName')
  if ((selection !== null && !isGraduationAvatar(selection))
    || typeof shareHero !== 'boolean' || typeof shareName !== 'boolean' || (shareName && !shareHero)) {
    throw new HttpError(400, 'invalid_avatar_or_consent')
  }
  return { selection, shareHero, shareName }
}

export async function readSubscription(request: IncomingMessage) {
  const data = await jsonInput(request, 'campus,endpoint,expirationTime,keys,private')
  const { p256dh, auth } = shape(data.keys, 'auth,p256dh')
  const endpoint = pushEndpoint(data.endpoint)
  const expires = data.expirationTime
  if (!endpoint || !validPublicKey(p256dh) || typeof auth !== 'string' || !base64urlBytes(auth, 16) ||
    typeof data.campus !== 'boolean' || typeof data.private !== 'boolean' || (!data.campus && !data.private) ||
    (expires !== null && (typeof expires !== 'number' || !Number.isSafeInteger(expires) ||
      expires <= Date.now() || expires > 8_640_000_000_000_000))) {
    throw new HttpError(400, 'invalid_push_subscription')
  }
  return { endpoint, p256dh, auth, campus: data.campus, private: data.private, expiry: expires === null ? null : new Date(expires) }
}

export function offset(params: URLSearchParams) {
  const from = params.get('from') ?? '0'
  if (!/^(?:0|[1-9][0-9]{0,3})$/.test(from) || Number(from) > 5000) throw new HttpError(400, 'invalid_offset')
  return Number(from)
}

export function noticeFilter(value: string | null): NoticeFilter {
  if (value === null || value === 'all') return 'all'
  if (value === 'match' || value === 'lost') return value
  throw new HttpError(400, 'invalid_notice_filter')
}

export function activitySection(value: string | null): ActivitySection {
  if (value === null || value === 'lost') return 'lost'
  if (value === 'found' || value === 'claims' || value === 'history') return value
  throw new HttpError(400, 'invalid_activity_section')
}
