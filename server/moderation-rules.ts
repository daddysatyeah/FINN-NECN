import sharp from 'sharp'
import type { Profile } from '../shared/phase-02.ts'
import type { ReportInput } from '../shared/phase-03.ts'
import type { ReportHold } from '../shared/phase-07.ts'
import { containsPrivateText } from './reports.ts'
import { digest } from './store.ts'

const canonical = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
const solicitation = /^buy (?:real )?(?:instagram|youtube|tiktok) (?:followers|subscribers|likes)(?: now)? (?:at|from) https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[a-z0-9_./-]+)?$/

export function confirmedSolicitation(input: ReportInput, photoCount: number) {
  // Mixed or quoted reports stay in the review lane. The confirmed rule covers whole submissions only.
  if (input.kind !== 'lost' || photoCount || input.description || input.location) return null
  const name = canonical(input.name)
  return solicitation.test(name) ? digest(name) : null
}

async function noVisibleDetail(bytes: Buffer) {
  const thumbnail = await sharp(bytes).resize(32, 32, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer()
  const minimum = [255, 255, 255]
  const maximum = [0, 0, 0]
  for (let index = 0; index < thumbnail.length; index += 1) {
    const channel = index % 3
    minimum[channel] = Math.min(minimum[channel], thumbnail[index])
    maximum[channel] = Math.max(maximum[channel], thumbnail[index])
  }
  return maximum.every((value, channel) => value - minimum[channel] <= 4)
}

export async function planReportReview(input: ReportInput, photos: Buffer[], profile: Profile) {
  const content = [input.name, input.description, input.location, input.custody]
  const publicText = content.join('\n')
  const [name, description, location, custody] = content.map(canonical)
  const fingerprint = photos.length || (description.length >= 24 && !!location)
    ? digest(JSON.stringify([input.kind, name, description, location, custody,
      photos.map((photo) => digest(photo).toString('hex')).sort()]))
    : null
  let hold: ReportHold | 'clear' = 'clear'
  if (containsPrivateText(publicText, profile)) hold = 'private_detail'
  else if (/\b(?:buy|get)\s+(?:(?:real|more|cheap|instagram|youtube|tiktok)\s+){0,3}(?:followers|subscribers|likes)\b/i.test(publicText) &&
    /https?:\/\//i.test(publicText)) hold = 'possible_spam'
  else if (/\b(?:i will|i'm going to)\s+(?:hurt|attack|kill)\s+you\b/i.test(publicText)) hold = 'possible_abuse'
  else {
    for (const photo of photos) {
      if (await noVisibleDetail(photo)) { hold = 'unclear_photo'; break }
    }
    if (hold === 'clear' && photos.length) hold = 'photo_review'
  }
  return { fingerprint, hold, checkPhoto: photos.length > 0 }
}
