import { heroCardLayout, heroDate, heroQrSize } from '../../shared/hero-card'
import type { HeroCard, HeroFormat } from '../../shared/hero-card'

const ink = '#161616'
const blue = '#254DFF'
const gold = '#D5AF61'
const paper = '#FBFAF8'
const font = '"Plus Jakarta Sans", sans-serif'

export async function makeHeroImage(card: HeroCard, format: HeroFormat, showItem: boolean, qrPath: string) {
  if (!card.verification) throw new Error('Verification consent required')
  const [qrResponse] = await Promise.all([fetch(qrPath), document.fonts.load(`800 72px ${font}`)])
  if (!qrResponse.ok) throw new Error('QR unavailable')
  const qr = await createImageBitmap(await qrResponse.blob())
  try {
    if (qr.width !== heroQrSize || qr.height !== heroQrSize) throw new Error('Invalid QR dimensions')
    const layout = heroCardLayout(format)
    const canvas = document.createElement('canvas')
    const w = canvas.width = layout.width
    const h = canvas.height = layout.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image export unavailable')
    const ctx = context
    const { footer, details, cover, title, medallionSize, medallionTop } = layout

    function text(label: string, x: number, y: number, size: number, weight = 750, color = ink, maxWidth = 920) {
      ctx.fillStyle = color
      ctx.font = `${weight} ${size}px ${font}`
      ctx.fillText(label, x, y, maxWidth)
    }
    function box(x: number, y: number, width: number, height: number, radius: number, color: string) {
      ctx.beginPath()
      ctx.roundRect(x, y, width, height, radius)
      ctx.fillStyle = color
      ctx.fill()
    }
    function polygon(points: [number, number][], color: string) {
      ctx.beginPath()
      for (const [index, [x, y]] of points.entries()) {
        if (index === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
      ctx.fillStyle = color
      ctx.fill()
    }

    ctx.beginPath()
    ctx.roundRect(0, 0, w, h, 42)
    ctx.clip()
    ctx.fillStyle = paper
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = ink
    ctx.fillRect(0, 0, w, cover)
    text('FINN', 56, 111, 73, 800, '#fff')
    text('NECN', 243, 82, 27, 700, '#fff')
    text('Lost & Found', 243, 114, 27, 600, '#fff')
    ctx.textAlign = 'right'
    text('Campus Heroes', 1023, 97, 31, 800, '#fff')
    ctx.textAlign = 'center'

    // The local preview uses the graduation portrait. This export never loads its restricted bytes.
    const mx = w / 2
    const my = medallionTop + medallionSize / 2
    const hex = [[0, -.5], [.35, -.35], [.48, -.17], [.48, .18], [.32, .38], [0, .5],
      [-.32, .38], [-.48, .18], [-.48, -.17], [-.35, -.35]]
    const medallion = (scale: number): [number, number][] =>
      hex.map(([x, y]) => [mx + x * medallionSize * scale, my + y * medallionSize * scale])
    polygon(medallion(1), gold)
    polygon(medallion(.935), '#FAF9F6')
    polygon(medallion(.83), '#202020')
    text('F', mx, my + medallionSize * .15, medallionSize * .52, 800, '#fff')
    for (const direction of [-1, 1]) {
      for (let leaf = 0; leaf < 3; leaf++) {
        const x = mx + direction * (medallionSize * .44 + 32 + leaf * 13)
        const y = my + medallionSize * .21 - leaf * 24
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(direction * (.66 - leaf * .1))
        ctx.beginPath()
        ctx.ellipse(0, 0, 7.5, 18, 0, 0, Math.PI * 2)
        ctx.fillStyle = gold
        ctx.fill()
        ctx.restore()
      }
    }
    polygon([[125,cover-44],[271,cover-46],[271,cover+38],[125,cover+48],[148,cover+3]], '#1939C8')
    polygon([[955,cover-44],[809,cover-46],[809,cover+38],[955,cover+48],[932,cover+3]], '#1939C8')
    polygon([[195,cover-50],[330,cover-59],[540,cover-63],[750,cover-59],[885,cover-50],
      [885,cover+39],[750,cover+32],[540,cover+29],[330,cover+32],[195,cover+39]], blue)
    text('CAMPUS HERO', mx, cover + 2, 47, 800, '#fff')

    text('Thank you!', mx, title + 39, 40, 750, '#393934')
    if (card.name) text(card.name, mx, title + 107, 64, 800, ink, 966)
    text('For helping return an item at NECN.', mx, title + (card.name ? 147 : 93), 33, 600, '#55554d')

    box(56, details, 968, 97, 17, '#FFFFFF')
    ctx.lineWidth = 2
    ctx.strokeStyle = '#DEDCD3'
    ctx.stroke()
    const item = showItem ? card.item : null
    if (item) {
      ctx.beginPath()
      ctx.moveTo(mx, details + 16)
      ctx.lineTo(mx, details + 81)
      ctx.stroke()
      text('Item returned', 300, details + 38, 27, 750, '#393934')
      text(item, 300, details + 77, 33, 650, ink, 440)
    }
    const dateX = item ? 780 : mx
    text('Recovered on', dateX, details + 38, 27, 750, '#393934')
    text(heroDate(card.recoveredAt), dateX, details + 77, 33, 650, ink, 440)

    // Same rounded face and two eyes as the site companion, sized for the card's footer.
    box(56, footer + 83, 206, 148, 74, ink)
    box(117, footer + 128, 19, 49, 9, '#fff')
    box(182, footer + 128, 19, 49, 9, '#fff')
    ctx.textAlign = 'left'
    text('Lost & Found at NECN', 287, footer + 164, 30, 750, '#56564e', 368)

    // Integer placement at native resolution leaves the validated pixels and quiet zone unchanged.
    ctx.drawImage(qr, w - 352, footer)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Image export unavailable')), 'image/png'))
    return new File([blob], `FINN-Campus-Hero-${format}.png`, { type: blob.type })
  } finally { qr.close() }
}

export function saveHeroFile(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
}
