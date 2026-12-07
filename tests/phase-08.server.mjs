import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { test } from 'node:test'
import sharp from 'sharp'
import { accounts, reportInput, startReportingFixture } from './reporting-fixture.mjs'

test('gallery thumbnails revalidate publication and leave full public and private media distinct', async () => {
  const fixture = await startReportingFixture({ recovery: true })
  try {
    const actor = await fixture.session(accounts.a)
    const photo = await sharp({
      create: { width: 1280, height: 960, channels: 3, background: '#71787d' },
    }).jpeg().toBuffer()
    const report = await fixture.submit(actor, reportInput('found', {
      name: 'Thumbnail fixture', location: 'Test room', custody: 'Test table',
    }), [photo])
    const slug = await fixture.allowFixturePublication(report.key, { photo: true })
    const fullPath = fixture.origin + '/api/public/reports/' + slug + '/photo-0'
    const thumbPath = fullPath + '?size=thumb'
    const thumb = await fetch(thumbPath)
    assert.equal(thumb.status, 200)
    assert.equal(thumb.headers.get('cache-control'), 'private, no-cache')
    const tag = thumb.headers.get('etag')
    assert.ok(tag)
    const thumbInfo = await sharp(await thumb.bytes()).metadata()
    assert.equal(thumbInfo.width, 600)
    assert.equal(thumbInfo.height, 450)
    assert.equal(thumbInfo.format, 'webp')
    const fresh = await fetch(thumbPath, { headers: { 'If-None-Match': tag } })
    assert.equal(fresh.status, 304)
    assert.equal((await fresh.bytes()).length, 0)
    const full = await fetch(fullPath, { headers: { 'If-None-Match': tag } })
    assert.equal(full.status, 200)
    assert.equal((await sharp(await full.bytes()).metadata()).width, 1280)
    await fixture.db.query('update finn.report_media set public_photo_approved=false where report_id=$1', [report.id])
    const revoked = await fetch(thumbPath, { headers: { 'If-None-Match': tag } })
    assert.equal(revoked.status, 404)
    assert.equal(revoked.headers.get('cache-control'), 'private, no-store')
  } finally { await fixture.close() }
})

test('built route chunks negotiate Brotli and respect cache validators', async () => {
  const filename = (await readdir(new URL('../dist/assets', import.meta.url)))
    .find((name) => /^found-gallery-.+\.js$/.test(name))
  assert.ok(filename, 'Run npm run build before this asset check')
  const fixture = await startReportingFixture()
  try {
    const url = fixture.origin + '/assets/' + filename
    const raw = await fetch(url, { headers: { 'Accept-Encoding': 'br;q=0, identity' } })
    const zip = await fetch(url, { headers: { 'Accept-Encoding': 'br' } })
    assert.equal(raw.status, 200)
    assert.equal(raw.headers.get('content-encoding'), null)
    assert.equal(zip.status, 200)
    assert.equal(zip.headers.get('content-encoding'), 'br')
    assert.equal(zip.headers.get('cache-control'), 'public, max-age=31536000, immutable')
    assert.equal(zip.headers.get('vary'), 'Accept-Encoding')
    assert.notEqual(raw.headers.get('etag'), zip.headers.get('etag'))
    assert.deepEqual(await zip.bytes(), await raw.bytes())
    const conditional = await fetch(url, { method: 'HEAD',
      headers: { 'Accept-Encoding': 'br', 'If-None-Match': zip.headers.get('etag') } })
    assert.equal(conditional.status, 304)
    assert.equal((await fetch(url + '.br')).status, 404)
    assert.equal((await fetch(fixture.origin + '/finn-push.js')).headers.get('cache-control'), 'no-cache')
  } finally { await fixture.close() }
})
