import QRCode from 'qrcode'
import { posterSize } from '../../shared/phase-03'
import type { PosterDetails, PosterFormat } from '../../shared/phase-03'

const ink = '#161616'
const white = '#FFFFFF'
const muted = '#E4E4E0'
const accent = '#DC2626'
const family = '"Plus Jakarta Sans", sans-serif'

function linesThatFit(context: CanvasRenderingContext2D, text: string, width: number, limit: number) {
  const lines: string[] = []
  let line = ''
  for (const word of text.trim().split(/\s+/u)) {
    const joined = line ? line + ' ' + word : word
    if (line && context.measureText(joined).width > width) {
      lines.push(line)
      line = ''
    }
    if (context.measureText(word).width > width) {
      for (const char of word) {
        if (line && context.measureText(line + char).width > width) {
          lines.push(line)
          line = ''
        }
        line += char
      }
    } else {
      line = line ? line + ' ' + word : word
    }
  }
  if (line) lines.push(line)
  if (lines.length > limit) {
    const tail = [...lines[limit - 1]]
    while (tail.length && context.measureText(tail.join('') + '…').width > width) tail.pop()
    lines[limit - 1] = tail.join('') + '…'
  }
  return lines.slice(0, limit)
}

type TextOptions = {
  size: number; weight: number; width: number; lines: number; color?: string
}

function writeText(context: CanvasRenderingContext2D, text: string | null, x: number, y: number, options: TextOptions) {
  if (!text) return y
  context.font = `${options.weight} ${options.size}px ${family}`
  context.fillStyle = options.color ?? white
  for (const line of linesThatFit(context, text, options.width, options.lines)) {
    context.fillText(line, x, y)
    y += Math.ceil(options.size * 1.22)
  }
  return y
}

function blockHeight(context: CanvasRenderingContext2D, text: string | null, options: TextOptions) {
  if (!text) return 0
  context.font = `${options.weight} ${options.size}px ${family}`
  return linesThatFit(context, text, options.width, options.lines).length * Math.ceil(options.size * 1.22)
}

function drawQr(context: CanvasRenderingContext2D, target: string, left: number, top: number) {
  const qr = QRCode.create(target, { errorCorrectionLevel: 'M' })
  const quiet = 4
  const scale = Math.floor(270 / (qr.modules.size + 2 * quiet))
  const size = scale * (qr.modules.size + 2 * quiet)
  context.fillStyle = white
  context.fillRect(left, top, size, size)
  context.fillStyle = ink
  for (let row = 0; row < qr.modules.size; row += 1) {
    for (let column = 0; column < qr.modules.size; column += 1) {
      if (qr.modules.get(row, column)) context.fillRect(left + (column + quiet) * scale, top + (row + quiet) * scale, scale, scale)
    }
  }
}

export async function makePoster(details: PosterDetails, format: PosterFormat, photo: ImageBitmap | null) {
  const { width, height } = posterSize[format]
  await Promise.all([document.fonts.load(`800 100px ${family}`), document.fonts.load(`600 40px ${family}`)])
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.textBaseline = 'top'
  ctx.fillStyle = ink
  ctx.fillRect(0, 0, width, height)

  const inset = 66
  const contentWidth = width - 2 * inset
  writeText(ctx, 'FINN', inset, 65, { size: 66, weight: 800, width: 350, lines: 1 })
  ctx.textAlign = 'right'
  writeText(ctx, 'NECN', width - inset, 84, { size: 28, weight: 600, width: 150, lines: 1 })
  ctx.textAlign = 'left'
  ctx.font = `800 113px ${family}`
  ctx.fillStyle = white
  ctx.fillText('MISSING', inset, 170)
  ctx.fillStyle = accent
  ctx.fillText('.', inset + ctx.measureText('MISSING').width, 170)

  const qrTop = height - 310
  const nameOptions = { size: 55, weight: 800, width: contentWidth, lines: 2 }
  const descriptionOptions = { size: 31, weight: 600, width: contentWidth, lines: format === 'story' ? 3 : 2, color: muted }
  const locationOptions = { size: 34, weight: 800, width: contentWidth, lines: 2 }
  const labelOptions = { size: 24, weight: 600, width: contentWidth, lines: 1, color: muted }
  const textHeight = blockHeight(ctx, details.name, nameOptions) + (details.name ? 10 : 0) +
    blockHeight(ctx, details.description, descriptionOptions) +
    (details.location ? 16 + blockHeight(ctx, 'LAST SEEN', labelOptions) + blockHeight(ctx, details.location, locationOptions) : 0)

  let y = 320
  if (photo) {
    const area = Math.min(format === 'story' ? 900 : 490, qrTop - 32 - y - 28 - textHeight)
    const scale = Math.min(contentWidth / photo.width, area / photo.height)
    const w = photo.width * scale
    const h = photo.height * scale
    ctx.fillStyle = '#212121'
    ctx.fillRect(inset, y, contentWidth, area)
    ctx.drawImage(photo, inset + (contentWidth - w) / 2, y + (area - h) / 2, w, h)
    y += area + 28
  } else if (format === 'story') {
    y += 210
  }
  y = writeText(ctx, details.name, inset, y, nameOptions)
  y = writeText(ctx, details.description, inset, y + (details.name ? 10 : 0), descriptionOptions)
  if (details.location) {
    y = writeText(ctx, 'LAST SEEN', inset, y + 16, labelOptions)
    writeText(ctx, details.location, inset, y, locationOptions)
  }

  ctx.fillStyle = muted
  ctx.fillRect(inset, qrTop - 22, contentWidth, 1)
  drawQr(ctx, details.publicUrl, inset, qrTop)
  let linkY = writeText(ctx, 'Found it? Report on FINN', inset + 299, qrTop + 35,
    { size: 35, weight: 800, width: contentWidth - 299, lines: 2 })
  linkY += 12
  writeText(ctx, details.publicUrl, inset + 299, linkY,
    { size: 24, weight: 600, width: contentWidth - 299, lines: 4, color: muted })
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG unavailable')), 'image/png')
  })
}
