import sharp from 'sharp'
import { campusInvite } from '../shared/campus-invite.ts'
import { compactTagArt, tagArt } from '../shared/personal-tags.ts'
import type { TagArtStyle } from '../shared/personal-tags.ts'
import type { QrEdition } from '../shared/hero-card.ts'
import { decodeQrImage, QrDecodeError, signatureQr } from './signature-qr.ts'
import { tagLettering } from './tag-lettering.ts'

const validates = async (image: Buffer, payload: string) => {
  const { jsQR, zxing } = await decodeQrImage(image)
  return jsQR === payload && zxing === payload
}

const standardAttempts = [{ standard: true }, { standard: true, maskPattern: 1 },
  { standard: true, maskPattern: 5 }, { standard: true, maskPattern: 7 },
  { standard: true, maskPattern: 0 }, { standard: true, maskPattern: 2 },
  { standard: true, maskPattern: 3 }, { standard: true, maskPattern: 4 }, { standard: true, maskPattern: 6 }] as const

function framedArtwork(qr: string, local: boolean) {
  const { width, height } = tagArt
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="title">
      <title id="title">FINN. Found this? Scan to help return it.${local ? ' Local preview.' : ''}</title>
      <rect width="${width}" height="${height}" fill="#fff"/>
      <rect x="4" y="4" width="1432" height="712" rx="40" fill="none" stroke="#161616" stroke-width="8"/>
      <path d="M654 119v482" stroke="#E4E4E0" stroke-width="4"/>
      ${qr.replace('<svg ', '<svg x="48" y="72" ')}
      <g fill="#161616"><path d="${tagLettering.wordmark}"/><path d="${tagLettering.heading}"/></g>
      <path fill="#555" d="${tagLettering.copy}"/>
      ${local ? `<path fill="#555" d="${tagLettering.local}"/>` : ''}
    </svg>`
}

function compactArtwork(qr: string, local: boolean) {
  const { width, height } = compactTagArt
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="title">
      <title id="title">FINN Compact Edition. Found this? Scan to help return it.${local ? ' Local preview.' : ''}</title>
      <rect width="${width}" height="${height}" fill="#fff"/>
      ${qr.replace('<svg ', '<svg x="48" y="0" ')}
      <path fill="#161616" transform="translate(95 1100) scale(.33) translate(-690 -240)" d="${tagLettering.wordmark}"/>
      <path fill="#161616" transform="translate(245 1100) scale(.49) translate(-690 -396)" d="${tagLettering.heading}"/>
      <path fill="#555" transform="translate(535 1100) scale(.83) translate(-690 -490)" d="${tagLettering.copy}"/>
      ${local ? `<path fill="#555" transform="translate(95 1132) scale(.8) translate(-690 -595)" d="${tagLettering.local}"/>` : ''}
    </svg>`
}

export async function renderPersonalTag(payload: string, edition: QrEdition, preference: TagArtStyle) {
  const compact = preference === 'compact'
  const { qr: qrSize } = compact ? compactTagArt : tagArt
  const local = campusInvite(new URL('/', payload)).kind === 'local'
  // The default QR mask can fail at reduced size for particular URLs. Try a bounded set of valid square masks.
  for (const options of preference === 'auto' ? [{}, ...standardAttempts] : standardAttempts) {
    const qr = await signatureQr(payload, compact ? 'mono' : edition, qrSize, decodeQrImage, options).catch((error: unknown) => {
      if (error instanceof QrDecodeError) return null
      throw error
    })
    if (!qr) continue
    const svg = compact ? compactArtwork(qr.svg, local) : framedArtwork(qr.svg, local)
    const png = await sharp(Buffer.from(svg)).png().toBuffer()
    const reduced = await sharp(png).resize(550).png().toBuffer()
    if (await validates(png, payload) && await validates(reduced, payload)) return { svg, png, style: qr.style }
  }
  throw new Error('The complete tag could not be decoded by both QR readers.')
}
