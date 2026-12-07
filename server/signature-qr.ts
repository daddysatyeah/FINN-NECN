import QRCode from 'qrcode'
import type { BitMatrix, QRCodeMaskPattern } from 'qrcode'
import jsQR from 'jsqr'
import { BinaryBitmap, DecodeHintType, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from '@zxing/library'
import sharp from 'sharp'
import type { QrEdition } from '../shared/hero-card.ts'

const quiet = 4
const colors = { mono: '#161616', blue: '#254DFF' }
const styles = [
  { name: 'halftone', small: .29, large: .50, grain: true },
  { name: 'softened', small: .38, large: .50, grain: false },
  { name: 'standard', small: 0, large: 0, grain: false },
] as const

function monogram(x: number, y: number) {
  return (x >= .19 && x < .36 && y >= .17 && y < .86)
    || (x >= .36 && x < .82 && y >= .17 && y < .34)
    || (x >= .36 && x < .69 && y >= .44 && y < .60)
}

function renderModules(matrix: BitMatrix, size: number, edition: QrEdition, style: typeof styles[number]) {
  const side = matrix.size + 2 * quiet
  const squares: string[] = []
  const dots: string[] = []
  for (let row = 0; row < matrix.size; row++) {
    for (let col = 0; col < matrix.size; col++) {
      const x = col + quiet
      const y = row + quiet
      const dark = matrix.get(row, col)
      if (matrix.isReserved(row, col) || style.name === 'standard') {
        if (dark) squares.push(`M${x} ${y}h1v1h-1z`)
      } else {
        const inside = monogram((col + .5) / matrix.size, (row + .5) / matrix.size)
        if (dark) dots.push(`<circle cx="${x + .5}" cy="${y + .5}" r="${inside ? style.large : style.small}"/>`)
        else if (inside && style.grain) {
          // Light data modules keep a clear center. Only add fine ink at their corners.
          for (const dx of [.17, .83]) for (const dy of [.17, .83]) {
            dots.push(`<circle cx="${x + dx}" cy="${y + dy}" r=".115"/>`)
          }
        }
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" width="${size}" height="${size}"><rect width="${side}" height="${side}" fill="#fff"/><g fill="${colors[edition]}"><path d="${squares.join('')}" shape-rendering="crispEdges"/>${dots.join('')}</g></svg>`
}

export async function decodeQrImage(image: Buffer) {
  const { data, info } = await sharp(image, { limitInputPixels: 4_000_000 })
    .flatten({ background: '#fff' }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const rgba = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
  const found = jsQR(rgba, info.width, info.height, { inversionAttempts: 'dontInvert' })?.data ?? null
  const gray = new Uint8ClampedArray(info.width * info.height)
  for (let i = 0; i < gray.length; i++) gray[i] = (306 * rgba[4 * i] + 601 * rgba[4 * i + 1] + 117 * rgba[4 * i + 2]) >> 10
  let zxing: string | null = null
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray, info.width, info.height)))
  for (const hints of [undefined, new Map([[DecodeHintType.TRY_HARDER, true]])]) {
    try {
      zxing = new QRCodeReader().decode(bitmap, hints).getText()
      break
    } catch {
      // Retry finder detection with denser sampling before treating it as a failed scan.
    }
  }
  return { jsQR: found, zxing }
}

export class QrDecodeError extends Error {}

export async function signatureQr(payload: string, edition: QrEdition, size: number,
  decode = decodeQrImage, { standard = false, maskPattern }: { standard?: boolean; maskPattern?: QRCodeMaskPattern } = {}) {
  if (payload.length > 512 || !Number.isInteger(size) || size < 160 || size > 1600
    || (edition !== 'mono' && edition !== 'blue')) throw new Error('Invalid QR options')
  const url = new URL(payload)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid QR destination')
  const matrix = QRCode.create(payload, { errorCorrectionLevel: 'H', maskPattern }).modules
  const trials: { style: typeof styles[number]['name']; passed: boolean }[] = []
  for (const style of standard ? styles.slice(-1) : styles) {
    const svg = renderModules(matrix, size, edition, style)
    const png = await sharp(Buffer.from(svg)).png().toBuffer()
    const final = await decode(png)
    let passed = final.jsQR === payload && final.zxing === payload
    if (passed && size > 220) {
      const small = await sharp(png).resize(220, 220).png().toBuffer()
      const scan = await decode(small)
      passed = scan.jsQR === payload && scan.zxing === payload
    }
    trials.push({ style: style.name, passed })
    if (passed) return { svg, png, trials, style: style.name, modules: matrix.size }
  }
  throw new QrDecodeError('QR rendering did not pass both decoders')
}
