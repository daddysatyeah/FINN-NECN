import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import sharp from 'sharp'
import { campusInvite, campusInviteApi } from '../shared/campus-invite.ts'
import { createApp } from '../server/app.ts'
import { decodeQrImage } from '../server/signature-qr.ts'
import { servePage } from '../server/static.ts'
import { startReportingFixture } from './reporting-fixture.mjs'

test('canonical invitations require a configured HTTPS domain and use the homepage only', () => {
  assert.deepEqual(campusInvite(new URL('https://finn.example.org')), { kind: 'public', url: 'https://finn.example.org/' })
  assert.deepEqual(campusInvite(new URL('http://127.0.0.1:4186')), { kind: 'local', url: 'http://127.0.0.1:4186/' })
  for (const value of ['http://finn.example.org/', 'https://192.168.1.1/', 'https://finn.internal/',
    'https://finn.example.org/reports/item', 'https://finn.example.org/?invite=student', 'https://finn.example.org/#app']) {
    assert.deepEqual(campusInvite(new URL(value)), { kind: 'unavailable' })
  }
})

test('the manifest uses opaque original maskable artwork within the safe circle', async () => {
  const manifest = JSON.parse(await readFile('dist/manifest.webmanifest', 'utf8'))
  assert.deepEqual([manifest.id, manifest.start_url, manifest.scope, manifest.display], ['/', '/', '/', 'standalone'])
  assert.equal(manifest.theme_color, '#FFFFFF')
  assert.equal(manifest.background_color, '#FFFFFF')
  for (const icon of manifest.icons) {
    const { data, info } = await sharp('dist' + icon.src).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    assert.equal(`${info.width}x${info.height}`, icon.sizes)
    if (icon.purpose !== 'maskable') continue
    let ink = 0
    for (let y = 0; y < info.height; y += 1) for (let x = 0; x < info.width; x += 1) {
      const offset = (y * info.width + x) * 4
      assert.equal(data[offset + 3], 255)
      assert.equal(data[offset], data[offset + 1])
      assert.equal(data[offset], data[offset + 2])
      if (data[offset] > 45) {
        assert.ok(Math.hypot(x + .5 - info.width / 2, y + .5 - info.height / 2) < info.width * .4)
        ink += 1
      }
    }
    assert.ok(ink > 0)
  }
})

test('both campus QR editions export PNG and SVG that decode to the exact local entry URL', async () => {
  const fixture = await startReportingFixture()
  try {
    const expected = fixture.origin + '/'
    assert.deepEqual(await (await fetch(fixture.origin + campusInviteApi)).json(), { kind: 'local', url: expected })
    for (const edition of ['mono', 'blue']) for (const format of ['png', 'svg']) {
      const response = await fetch(fixture.origin + campusInviteApi + `/qr?edition=${edition}&format=${format}&download=1`)
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-disposition'), /attachment/)
      assert.match(response.headers.get('cache-control'), /no-store/)
      const file = Buffer.from(await response.arrayBuffer())
      const image = format === 'svg' ? await sharp(file).resize(1152).png().toBuffer() : file
      assert.deepEqual(await decodeQrImage(image), { jsQR: expected, zxing: expected })
    }
  } finally { await fixture.close() }
})

test('first-party sharing metadata comes from the trusted configuration', async () => {
  const canonical = new URL('https://finn.example.org/')
  const app = createApp({ origin: canonical, rateSecret: Buffer.alloc(32),
    store: { rate: async () => true }, servePage: (url, request, response) => servePage(url, request, response, canonical) })
  const server = createServer((request, response) => {
    // Model the configured virtual host on a disposable loopback listener.
    request.headers.host = canonical.host
    void app(request, response)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const origin = 'http://127.0.0.1:' + server.address().port
    const response = await fetch(origin + '/')
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.match(html, /property="og:url" content="https:\/\/finn\.example\.org\/"/)
    assert.match(html, /property="og:image" content="https:\/\/finn\.example\.org\/icons\/finn-512\.png"/)
    assert.match(html, /property="og:title" content="FINN · NECN Lost &amp; Found"/)
    assert.deepEqual(await (await fetch(origin + campusInviteApi)).json(), { kind: 'public', url: canonical.href })
    const qr = await fetch(origin + campusInviteApi + '/qr')
    assert.equal(qr.status, 200)
    assert.deepEqual(await decodeQrImage(Buffer.from(await qr.arrayBuffer())), { jsQR: canonical.href, zxing: canonical.href })
  } finally { await new Promise((resolve) => server.close(resolve)) }
})
