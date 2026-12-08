import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { performance } from 'node:perf_hooks'
import sharp from 'sharp'
import { createApp } from '../server/app.ts'
import { renderClientAddress } from '../server/ingress.ts'
import { openModel } from '../server/matching/model.ts'
import { servePage } from '../server/static.ts'

const limitBytes = 512_000_000
const constrained = process.argv.includes('--require-linux-cap')
const memoryFile = (name) => readFile('/sys/fs/cgroup/memory.' + name, 'utf8')
if (constrained) {
  assert.equal(process.platform, 'linux')
  assert.equal(Number(await memoryFile('max')), limitBytes)
  const [quota, period] = (await readFile('/sys/fs/cgroup/cpu.max', 'utf8')).trim().split(/\s+/).map(Number)
  assert.ok(quota / period > 0 && quota / period <= 0.1, 'CPU cap must be at most 0.1')
}
const host = 'finn-runtime-check.onrender.com'
const origin = new URL('https://' + host)
await Promise.all([import('../server/database.ts'), import('../server/push-transport.ts')])
const app = createApp({
  origin, store: {}, google: {}, media: {}, verifyChallenge: async () => false,
  turnstileSiteKey: 'fixture', rateSecret: randomBytes(32), renderClientAddress, servePage,
})
const server = createServer(app)
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const checkWeb = () => new Promise((resolve, reject) => {
  const call = request({ host: '127.0.0.1', port: server.address().port, path: '/',
    headers: { Host: host, 'CF-Connecting-IP': '192.0.2.9' } }, res => {
    res.resume()
    res.once('end', () => resolve(res.statusCode))
  })
  call.on('error', reject).end()
})
const photo = await sharp({
  create: { width: 1200, height: 900, channels: 3, background: '#d8c9b6' },
}).composite([{ input: Buffer.from('<svg width="1200" height="900"><rect x="295" y="305" width="610" height="280" rx="36" fill="#963c26"/><path d="M318 430H879" stroke="#252729" stroke-width="22"/></svg>') }]).png().toBuffer()
let model
try {
  assert.equal(await checkWeb(), 200)
  const started = performance.now()
  model = await openModel()
  const loaded = performance.now()
  const text = await model.text('a red pencil case')
  const first = await model.image(photo)
  const initial = performance.now()
  const second = await model.image(photo)
  const warm = performance.now()
  for (const vector of [text, first.vector, second.vector]) {
    assert.equal(vector.length, 768)
    assert.ok(vector.every(Number.isFinite))
  }
  assert.equal(await checkWeb(), 200)
  const peakRSSBytes = process.resourceUsage().maxRSS * 1024
  const cgroupPeakBytes = constrained ? Number(await memoryFile('peak')) : null
  console.log(JSON.stringify({ platform: process.platform, model: model.id, limitBytes, peakRSSBytes, cgroupPeakBytes,
    loadMs: Math.round(loaded - started), firstTextAndImageMs: Math.round(initial - loaded), warmImageMs: Math.round(warm - initial) }))
  assert.ok(peakRSSBytes <= limitBytes, 'Process RSS exceeded the Render comparison limit')
  if (constrained) assert.ok(cgroupPeakBytes > 0 && cgroupPeakBytes <= limitBytes, 'The Linux container exceeded the memory cap')
} finally {
  await model?.close()
  await new Promise(resolve => server.close(resolve))
}
