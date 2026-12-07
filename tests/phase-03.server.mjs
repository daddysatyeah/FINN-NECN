import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { IMAGE_MAX_BYTES } from '../shared/phase-02.ts'
import { accounts, reportBody, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

let fixture
let owner
let other
let photo
let heldKey

before(async () => {
  fixture = await startReportingFixture({ recovery: true })
  owner = await fixture.session(accounts.a)
  other = await fixture.session(accounts.b)
  photo = await samplePhoto()
})

after(async () => { await fixture?.close() })

function call(path, { method = 'GET', token, headers, body } = {}) {
  return fetch(fixture.origin + path, { method, body,
    headers: { Origin: fixture.origin, ...(token ? { Cookie: `finn_session=${token}` } : {}), ...headers } })
}

function submit(input, { key = randomUUID(), photos = [], token = owner, challenge = `report-fixture-${randomUUID()}`, headers = {} } = {}) {
  return call('/api/reports', { method: 'POST', token, body: reportBody(input, photos),
    headers: { 'Idempotency-Key': key, 'X-Finn-Turnstile': challenge, ...headers } })
}

async function recordFor(key) {
  const { rows } = await fixture.db.query(`select r.* from finn.reports r
    join finn.report_submissions s on s.report_id = r.id where s.idempotency_key = $1`, [key])
  return rows[0]
}

test('an authenticated text-only lost complaint persists with a server timestamp and a public link', async () => {
  const key = randomUUID()
  const input = reportInput('lost', { name: 'Graphing calculator' })
  const response = await submit(input, { key })
  assert.equal(response.status, 201)
  const saved = await response.json()
  assert.equal(saved.publicationState, 'published')
  assert.ok(Date.now() - Date.parse(saved.createdAt) < 5000)
  const row = await recordFor(key)
  assert.equal(row.location, null)
  assert.equal(row.created_at.toISOString(), saved.createdAt)
  assert.equal(row.public_slug, saved.publicSlug)
  const publicPath = '/api/public/reports/' + saved.publicSlug
  const publicReport = await (await call(publicPath)).json()
  assert.equal(publicReport.name, input.name)
  assert.equal(publicReport.recoveryState, 'open')
  const poster = await (await call(publicPath + '/poster')).json()
  assert.deepEqual(Object.keys(poster).sort(), ['description', 'location', 'name', 'photoPath', 'publicUrl'])
  assert.equal(poster.photoPath, null)
  assert.equal(poster.publicUrl, fixture.origin + '/reports/' + saved.publicSlug)
  assert.equal((await fixture.db.query('select count(*)::int as n from finn.report_outbox where report_id = $1', [row.id])).rows[0].n, 1)
  assert.deepEqual(await (await call('/api/me/reports/submissions/' + key, { token: owner })).json(), saved)
  assert.equal((await call('/api/me/reports/submissions/' + key, { token: other })).status, 404)
  assert.equal((await call('/api/me/reports/submissions/' + key)).status, 401)
})

test('photo-only lost reports stay held and cannot leak a link, poster, upload, or broadcast', async () => {
  heldKey = randomUUID()
  const response = await submit(reportInput('lost'), { key: heldKey, photos: [photo] })
  assert.equal(response.status, 201)
  const status = await response.json()
  assert.equal(status.publicationState, 'held')
  assert.equal('publicSlug' in status, false)
  const row = await recordFor(heldKey)
  assert.equal(row.name, null)
  for (const suffix of ['', '/poster', '/photo']) {
    assert.equal((await call('/api/public/reports/' + row.public_slug + suffix)).status, 404)
  }
  const { rows } = await fixture.db.query('select media_id from finn.report_media where report_id=$1', [row.id])
  assert.equal(rows.length, 1)
  assert.equal((await call('/api/media/' + rows[0].media_id, { token: other })).status, 404)
  assert.equal((await call('/api/media/' + rows[0].media_id, { token: owner, method: 'DELETE' })).status, 404)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.report_outbox where report_id = $1', [row.id])).rows[0].n, 0)
})

test('verified publication enables only the explicitly cleared image and status link', async () => {
  const slug = await fixture.allowFixturePublication(heldKey, { photo: false })
  const path = '/api/public/reports/' + slug
  assert.equal((await call(path)).status, 200)
  assert.equal((await (await call(path + '/poster')).json()).photoPath, null)
  assert.equal((await call(path + '/photo')).status, 404)
  await fixture.allowFixturePublication(heldKey, { photo: true })
  const details = await (await call(path + '/poster')).json()
  assert.equal(details.photoPath, path + '/photo')
  assert.equal(details.publicUrl, fixture.origin + '/reports/' + slug)
  const image = await call(details.photoPath)
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/webp')
  assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).format, 'webp')
  const row = await recordFor(heldKey)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.report_outbox where report_id = $1', [row.id])).rows[0].n, 1)
  await fixture.db.query("update finn.reports set recovery_state = 'recovered' where id = $1", [row.id])
  assert.equal((await (await call(path)).json()).recoveryState, 'recovered')
  assert.equal((await call(path + '/poster')).status, 404)
  assert.equal((await call(path + '/photo')).status, 404)
  await fixture.db.query("update finn.reports set publication_state = 'withdrawn' where id = $1", [row.id])
  for (const suffix of ['', '/poster', '/photo']) assert.equal((await call(path + suffix)).status, 404)
})

test('found report accepts six photos and keeps typed custody and identifying detail separate', async () => {
  await fixture.clearCounters()
  const key = randomUUID()
  const found = reportInput('found', {
    name: 'Dark calculator', description: 'Four function keys',
    location: 'North staircase near the library', custody: 'Library reception', privateDetail: 'Synthetic owner mark inside cover',
  })
  const response = await submit(found, { key, photos: Array(6).fill(photo) })
  assert.equal(response.status, 201)
  const confirmed = await response.json()
  assert.equal(confirmed.kind, 'found')
  assert.equal(confirmed.publicationState, 'held')
  const row = await recordFor(key)
  assert.equal(row.location, found.location)
  assert.equal(row.custody, found.custody)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.report_media where report_id = $1', [row.id])).rows[0].n, 6)
  assert.equal((await fixture.db.query('select location from finn.item_events where report_id = $1', [row.id])).rows[0].location, found.custody)
  assert.equal((await fixture.db.query('select identifying_detail from finn.report_secrets where report_id = $1', [row.id])).rows[0].identifying_detail, found.privateDetail)
  const slug = await fixture.allowFixturePublication(key)
  const publicResponse = await (await call('/api/public/reports/' + slug)).text()
  assert.ok(!publicResponse.includes(found.privateDetail) && !publicResponse.includes(accounts.a))
  assert.equal(JSON.parse(publicResponse).custody, found.custody)
  assert.equal((await call('/api/public/reports/' + slug + '/poster')).status, 404)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.report_outbox where report_id = $1', [row.id])).rows[0].n, 0)
})

test('server rejects missing required fields, excessive files, and forged fields or origin', async () => {
  await fixture.clearCounters()
  const found = reportInput('found', { name: 'Calculator', location: 'Library', custody: 'Office' })
  assert.equal((await submit(reportInput('lost'))).status, 400)
  assert.equal((await submit(found)).status, 400)
  assert.equal((await submit({ ...found, custody: ' ' }, { photos: [photo] })).status, 400)
  assert.equal((await submit(found, { photos: Array(7).fill(photo) })).status, 400)
  assert.equal((await submit(reportInput('lost', { name: 'Calculator', createdAt: '2001-01-01' }))).status, 400)
  assert.equal((await submit(reportInput('lost', { name: 'Calculator' }), { token: null })).status, 401)
  assert.equal((await submit(reportInput('lost', { name: 'Calculator' }), { headers: { Origin: 'https://fixture.invalid' } })).status, 403)
  assert.equal((await submit(reportInput('lost', { name: 'Calculator' }), { challenge: 'invalid' })).status, 400)
  const sensitive = await submit(reportInput('lost', { name: 'Contact REPORT-TEST-A' }))
  assert.equal(sensitive.status, 201)
  const receipt = await sensitive.json()
  assert.equal(receipt.publicationState, 'held')
  assert.equal('publicSlug' in receipt, false)
})

test('multipart reporting accepts exactly 5,000,000 bytes and rejects the next byte and corrupt bytes', async () => {
  await fixture.clearCounters()
  const data = Buffer.alloc(IMAGE_MAX_BYTES - photo.length - 12, 0x61)
  data.write('Fixture', 0)
  data[7] = 0
  const size = Buffer.alloc(4)
  size.writeUInt32BE(data.length)
  const type = Buffer.from('tEXt')
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(Buffer.concat([type, data])))
  const exact = Buffer.concat([photo.subarray(0, -12), size, type, data, sum, photo.subarray(-12)])
  assert.equal(exact.length, IMAGE_MAX_BYTES)
  assert.equal((await submit(reportInput('lost'), { photos: [exact] })).status, 201)
  assert.equal((await submit(reportInput('lost'), { photos: [Buffer.concat([exact, Buffer.alloc(1)])] })).status, 413)
  assert.equal((await submit(reportInput('lost'), { photos: [Buffer.from('invalid')] })).status, 400)
})

test('same-key concurrent retries persist one report, recover without challenge, and reject changed payloads', async () => {
  await fixture.clearCounters()
  const key = randomUUID()
  const original = reportInput('lost', { name: 'Pencil case', location: 'Study room' })
  const [first, second] = await Promise.all([submit(original, { key }), submit(original, { key })])
  assert.deepEqual([first.status, second.status].sort(), [200, 201])
  assert.deepEqual(await first.json(), await second.json())
  const readBack = await call('/api/me/reports/submissions/' + key, { token: owner })
  assert.equal(readBack.status, 200)
  assert.equal((await submit(original, { key, challenge: '' })).status, 200)
  assert.equal((await submit({ ...original, name: 'Different item' }, { key })).status, 409)
  const row = await recordFor(key)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.report_outbox where report_id = $1', [row.id])).rows[0].n, 1)
})

test('partial upload failure rolls back the report and staged objects and allows safe retry', async () => {
  await fixture.clearCounters()
  const key = randomUUID()
  const beforeObjects = fixture.objects.size
  const input = reportInput('found', { name: 'Calculator', location: 'West bench', custody: 'Reception' })
  fixture.failUploadAfter(2)
  assert.equal((await submit(input, { key, photos: [photo, photo] })).status, 502)
  assert.equal(fixture.objects.size, beforeObjects)
  assert.equal(await recordFor(key), undefined)
  assert.equal((await call('/api/me/reports/submissions/' + key, { token: owner })).status, 404)
  assert.equal((await submit(input, { key, photos: [photo, photo] })).status, 201)
  assert.equal(fixture.objects.size, beforeObjects + 2)
})
