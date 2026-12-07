import assert from 'node:assert/strict'
import test from 'node:test'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { decodeQrImage, signatureQr } from '../server/signature-qr.ts'

function payload(length) {
  const base = 'https://campus.example.test/h/'
  return base + 'A2vb1JQk-68ePlC3_Rtu'.repeat(Math.ceil(length / 20)).slice(0, length - base.length)
}

test('deterministic monogram preserves registered function modules and the complete quiet zone', async () => {
  const target = payload(60)
  const first = await signatureQr(target, 'mono', 420)
  const second = await signatureQr(target, 'mono', 420)
  assert.equal(first.style, 'halftone')
  assert.equal(first.svg, second.svg)
  assert.deepEqual(first.png, second.png)
  const matrix = QRCode.create(target, { errorCorrectionLevel: 'H' }).modules
  const squares = new Set([...first.svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map((m) => `${m[1]},${m[2]}`))
  for (let row = 0; row < matrix.size; row++) for (let col = 0; col < matrix.size; col++) {
    assert.equal(squares.has(`${col + 4},${row + 4}`), Boolean(matrix.get(row, col) && matrix.isReserved(row, col)))
  }
  assert.match(first.svg, new RegExp(`viewBox="0 0 ${matrix.size + 8} ${matrix.size + 8}"`))
  assert.match(first.svg, /r="0\.29"/)
  assert.match(first.svg, /r="0\.5"/)
  assert.match(first.svg, /r="\.115"/)
  const white = Math.floor(420 * 4 / (matrix.size + 8)) - 1
  const edges = await sharp(first.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let y = 0; y < 420; y++) for (let x = 0; x < 420; x++) {
    if (x < white || y < white || x >= 420 - white || y >= 420 - white) {
      assert.equal(edges.data[(y * 420 + x) * edges.info.channels], 255)
    }
  }
})

test('strict validation adapts the style and rejects a QR that decodes to a different URL', async () => {
  let attempt = 0
  const target = payload(76)
  const qr = await signatureQr(target, 'blue', 300, (bytes) => {
    if (attempt++ < 2) return Promise.resolve({ jsQR: null, zxing: payload(55) })
    return decodeQrImage(bytes)
  })
  assert.equal(qr.style, 'standard')
  assert.deepEqual(qr.trials.map(({ passed }) => passed), [false, false, true])
  assert.deepEqual(await decodeQrImage(qr.png), { jsQR: target, zxing: target })
  await assert.rejects(signatureQr(target, 'mono', 300, async () => ({ jsQR: target, zxing: payload(55) })), /both decoders/)
})

test('both engines read the exact URL in reference renders and record stress failures', async (context) => {
  const variants = [
    ['original', (png) => Promise.resolve(png)],
    ['resize-220', (png) => sharp(png).resize(220).png().toBuffer()],
    ['resize-112', (png) => sharp(png).resize(112).png().toBuffer()],
    ['jpeg-q38', (png) => sharp(png).resize(240).jpeg({ quality: 38 }).toBuffer()],
    ['dim-contrast', (png) => sharp(png).resize(240).linear(.56, 27).png().toBuffer()],
    ['print-sim', (png) => sharp(png).resize(170).blur(.75).linear(.72, 32).png().toBuffer()],
    ['severe-print-sim', (png) => sharp(png).resize(82).blur(1.1).linear(.39, 51).jpeg({ quality: 25 }).toBuffer()],
  ]
  const scores = Object.fromEntries(variants.map(([name]) => [name, { both: 0, jsQR: 0, zxing: 0, tested: 0 }]))
  const notes = []
  for (const length of [42, 66, 110, 176]) for (const edition of ['mono', 'blue']) {
    const target = payload(length)
    assert.equal(target.length, length)
    const qr = await signatureQr(target, edition, length === 66 ? 1152 : 300)
    for (const [name, transform] of variants) {
      const decoded = await decodeQrImage(await transform(qr.png))
      const score = scores[name]
      const a = decoded.jsQR === target
      const b = decoded.zxing === target
      score.tested++
      score.both += Number(a && b)
      score.jsQR += Number(a)
      score.zxing += Number(b)
      if (!a || !b) notes.push({ length, edition, degradation: name, jsQR: a, zxing: b })
      if (name === 'original' || name === 'resize-220') assert.ok(a && b, `${length} ${edition} ${name}`)
    }
  }
  context.diagnostic(JSON.stringify({ scores, failures: notes }))
})
