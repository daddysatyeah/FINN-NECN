import type { IncomingMessage } from 'node:http'
import Busboy from 'busboy'
import { IMAGE_MAX_BYTES } from '../shared/phase-02.ts'
import type { Profile } from '../shared/phase-02.ts'
import { foundPhotoLimit, reportLimits, reportSlugPattern } from '../shared/phase-03.ts'
import type { ReportInput } from '../shared/phase-03.ts'
import { tagCodePattern } from '../shared/personal-tags.ts'
import { HttpError, readBody } from './http.ts'
import { isInputMediaType, normalizeImage } from './providers.ts'
import { digest } from './store.ts'

export type ReportPhotoInput = { bytes: Buffer; mime: string }

const fieldNames = ['name', 'description', 'location', 'custody', 'privateDetail'] as const

function parseFields(source: string, photos: number): ReportInput {
  let input: unknown
  try { input = JSON.parse(source) } catch { throw new HttpError(400, 'invalid_report') }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'invalid_report')
  const values = input as Record<string, unknown>
  const { kind } = values
  if (Object.keys(values).filter((key) => !['photoConsent','linkedComplaint','challengePrompt','tagCode'].includes(key)).sort().join(',') !== 'custody,description,kind,location,name,privateDetail' ||
    ('photoConsent' in values && (!photos || values.photoConsent !== true)) ||
    (kind !== 'lost' && kind !== 'found')) throw new HttpError(400, 'invalid_report')

  const fields = { name: '', description: '', location: '', custody: '', privateDetail: '' }
  for (const field of fieldNames) {
    const raw = values[field]
    if (typeof raw !== 'string') throw new HttpError(400, 'invalid_report')
    const value = raw.normalize('NFC').replace(/\r\n?/g, '\n').trim()
    const allowedLines = field === 'description' || field === 'privateDetail' ? value.replaceAll('\n', '') : value
    if ([...value].length > reportLimits[field] || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(allowedLines)) {
      throw new HttpError(400, 'invalid_report')
    }
    fields[field] = value
  }
  if (kind === 'lost' && ((!fields.name && !photos) || photos > 1 || fields.custody || fields.privateDetail)) {
    throw new HttpError(400, 'invalid_lost_report')
  }
  if (kind === 'found' && (!fields.name || !fields.location || !fields.custody || photos < 1 || photos > foundPhotoLimit)) {
    throw new HttpError(400, 'invalid_found_report')
  }
  const linked = values.linkedComplaint
  const tagCode = values.tagCode
  const rawPrompt = values.challengePrompt
  if (linked !== undefined && (kind !== 'found' || typeof linked !== 'string' || !reportSlugPattern.test(linked))) {
    throw new HttpError(400, 'invalid_linked_complaint')
  }
  if (tagCode !== undefined && (kind !== 'found' || linked !== undefined || typeof tagCode !== 'string' || !tagCodePattern.test(tagCode))) {
    throw new HttpError(400, 'invalid_tag')
  }
  let challengePrompt: string | undefined
  if (rawPrompt !== undefined) {
    if (kind !== 'found' || typeof rawPrompt !== 'string') throw new HttpError(400, 'invalid_ownership_challenge')
    challengePrompt = rawPrompt.normalize('NFC').trim()
    if (!challengePrompt || !fields.privateDetail || [...challengePrompt].length > 240 ||
      /[\p{Cc}\p{Cf}\p{Cs}]/u.test(challengePrompt) ||
      [challengePrompt, fields.name, fields.description, fields.location, fields.custody]
        .some((text) => text.toLowerCase().includes(fields.privateDetail.toLowerCase()))) throw new HttpError(400, 'invalid_ownership_challenge')
  }
  return { kind, ...fields, ...(values.photoConsent === true ? { photoConsent: true } : {}),
    ...(linked ? { linkedComplaint: linked } : {}), ...(tagCode ? { tagCode } : {}), ...(challengePrompt ? { challengePrompt } : {}) }
}

export async function readPhotoForm(request: IncomingMessage, field: string, fileLimit: number) {
  const type = request.headers['content-type'] ?? ''
  if (!/^multipart\/form-data\s*;/i.test(type)) throw new HttpError(415, 'unsupported_content_type')
  const body = await readBody(request, IMAGE_MAX_BYTES * fileLimit + 50_000)

  const result = await new Promise<{ fields: string; photos: ReportPhotoInput[] }>((resolve, reject) => {
    let parser: ReturnType<typeof Busboy>
    try {
      parser = Busboy({ headers: { 'content-type': type }, limits: {
        fieldSize: 40_000, fileSize: IMAGE_MAX_BYTES + 1, fields: 2, files: fileLimit + 1, parts: fileLimit + 2,
      } })
    } catch {
      reject(new HttpError(400, 'invalid_report'))
      return
    }
    let fields: string | undefined
    const parts: { chunks: Buffer[]; mime: string }[] = []
    let invalid = false
    let oversized = false
    parser.on('field', (name, value, info) => {
      if (name !== field || fields !== undefined || info.nameTruncated || info.valueTruncated) invalid = true
      else fields = value
    })
    parser.on('file', (name, stream, info) => {
      if (name !== 'photo' || parts.length >= fileLimit) {
        invalid = true
        stream.resume()
        return
      }
      const part = { chunks: [] as Buffer[], mime: info.mimeType }
      parts.push(part)
      stream.on('data', (chunk: Buffer) => part.chunks.push(chunk))
      stream.on('limit', () => { oversized = true })
      stream.on('error', () => { invalid = true })
    })
    for (const limit of ['partsLimit', 'filesLimit', 'fieldsLimit'] as const) {
      parser.on(limit, () => { invalid = true })
    }
    parser.on('error', () => reject(new HttpError(400, 'invalid_report')))
    parser.on('close', () => {
      if (oversized) reject(new HttpError(413, 'payload_too_large'))
      else if (invalid || fields === undefined) reject(new HttpError(400, 'invalid_report'))
      else resolve({ fields, photos: parts.map(({ chunks, mime }) => ({ bytes: Buffer.concat(chunks), mime })) })
    })
    parser.end(body)
  })
  if (result.photos.some((photo) => photo.bytes.length > IMAGE_MAX_BYTES)) throw new HttpError(413, 'payload_too_large')
  return result
}

export async function readReportInput(request: IncomingMessage) {
  const { fields, photos } = await readPhotoForm(request, 'report', foundPhotoLimit)
  const input = parseFields(fields, photos.length)
  const hash = digest(JSON.stringify({ input, photos: photos.map((photo) => [photo.mime, digest(photo.bytes).toString('hex')]) }))
  return { input, photos, hash }
}

export async function cleanReportPhotos(photos: ReportPhotoInput[]) {
  const results: Buffer[] = []
  for (const photo of photos) {
    if (!isInputMediaType(photo.mime)) throw new HttpError(415, 'unsupported_image_type')
    const bytes = await normalizeImage(photo.bytes, photo.mime)
    if (!bytes) throw new HttpError(400, 'invalid_image')
    results.push(bytes)
  }
  return results
}

export function containsPrivateText(text: string, profile: Profile) {
  const publicText = text.toLocaleLowerCase('en')
  const includesAccountValue = [profile.fullName, profile.rollNumber]
    .some((value) => value.trim() && publicText.includes(value.trim().toLocaleLowerCase('en')))
  const looksPrivate = /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\d[ .()+-]*){7}|\b(?:roll\s*(?:no|number)|phone\s*number|whatsapp|identity card|aadhaar|passport|id card)\b/i
  return includesAccountValue || looksPrivate.test(publicText)
}
