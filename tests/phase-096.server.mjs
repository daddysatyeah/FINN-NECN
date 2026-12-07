import assert from 'node:assert/strict'
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import sharp from 'sharp'
import { generateVAPIDKeys } from 'web-push'
import { drainPush } from '../server/push-runner.ts'
import { decodeQrImage } from '../server/signature-qr.ts'
import { scopedTransaction } from '../server/store.ts'
import { startNativeRecoveryDb } from './native-recovery-db.mjs'
import { createTag, reviewReport, samplePhoto, startTagFixture, tagAccounts, taggedBody, tagRequest } from './phase-096-fixture.mjs'

let fixture, owner, finder, other, reviewer, photo, primary, code, published
const manager = '/api/me/tags'
const finderApi = '/api/public/tags/'
const call = (path, options) => tagRequest(fixture, path, options)
const json = async (request) => (await request).json()
const artPath = (tag, options = '') => `${manager}/${tag.id}/art${options}`
const state = (value) => json(call(finderApi + value))
const inbox = async (session) => (await json(call('/api/notifications', { session }))).items.filter(({ kind }) => kind === 'tag_found')
const codeFor = (tag) => fixture.store.tagCode(tagAccounts.owner, tag.id)

before(async () => {
  const driver = process.env.FINN_TEST_PG_BIN ? await startNativeRecoveryDb(process.env.FINN_TEST_PG_BIN) : undefined
  fixture = await startTagFixture({ driver })
  ;[owner, finder, other, reviewer] = await Promise.all(Object.values(tagAccounts).map((account) => fixture.session(account)))
  photo = await samplePhoto()
})
after(async () => { await fixture?.close() })

test('tag creation, enumeration resistance, owner-only access and no scan alerts', async () => {
  assert.equal((await call(manager)).status, 401)
  assert.equal((await call(manager, { body: { label: 'Denied' } })).status, 401)
  assert.equal((await call(manager, { session: owner, origin: 'https://other.example.org', body: { label: 'Denied' } })).status, 403)
  assert.equal((await call(manager, { session: owner, body: { label: '   ' } })).status, 400)
  const key = randomUUID()
  const attempt = (label) => call(manager, { session: owner, key, body: { label } })
  const label = 'Private test label · astronomy case'
  assert.equal((await attempt(label)).status, 201)
  assert.equal((await attempt(label)).status, 200)
  assert.equal((await attempt('Different label')).status, 409)
  const listing = await call(manager, { session: owner })
  assert.match(listing.headers.get('Cache-Control'), /private, no-store/)
  const { items, localPreview } = await listing.json()
  assert.equal(items.length, 1)
  assert.equal(localPreview, true)
  primary = items[0]
  assert.equal(primary.label, label)
  assert.equal(primary.revokedAt, null)
  assert.deepEqual(Object.keys(primary).sort(), ['createdAt', 'id', 'label', 'revokedAt'])
  code = await codeFor(primary)
  assert.match(code, /^[A-Za-z0-9_-]{24}$/)
  assert.deepEqual((await json(call(manager, { session: other }))).items, [])
  assert.equal((await call(artPath(primary), { session: other })).status, 404)
  assert.equal((await call(artPath(primary))).status, 401)
  assert.equal((await call(`${manager}/${primary.id}`, { session: other, method: 'DELETE' })).status, 404)
  assert.equal((await call(`${manager}/${primary.id}`, { method: 'DELETE' })).status, 401)
  const scan = await call(finderApi + code)
  assert.deepEqual(await scan.json(), { active: true })
  assert.equal(scan.headers.get('Referrer-Policy'), 'no-referrer')
  assert.match(scan.headers.get('Cache-Control'), /no-store/)
  assert.match(scan.headers.get('X-Robots-Tag'), /noindex/)
  assert.deepEqual(await state('invalid'), { active: false })
  assert.deepEqual(await state('X'.repeat(24)), { active: false })
  assert.deepEqual(await inbox(owner), [])
  await assert.rejects(scopedTransaction(fixture.database, 'finn_guest', (sql) => sql.query('select label from finn.personal_tags')), /permission denied/i)
  await assert.rejects(scopedTransaction(fixture.database, 'finn_member', (sql) => sql.query('select tag_id from finn.tagged_reports'), tagAccounts.other), /permission denied/i)
})

test('both editions and export formats decode exactly, with independently checked composed art and standard mode', async (t) => {
  const target = fixture.origin + '/tag/' + code
  const observed = []
  for (const edition of ['mono', 'blue']) for (const format of ['png', 'svg']) {
    const result = await call(artPath(primary, `?edition=${edition}&format=${format}&download=1`), { session: owner })
    assert.equal(result.status, 200)
    assert.match(result.headers.get('Content-Disposition'), new RegExp(`FINN-tag-${edition}\\.${format}`))
    assert.match(result.headers.get('Cache-Control'), /no-store/)
    const source = Buffer.from(await result.arrayBuffer())
    const metadata = await sharp(source).metadata()
    assert.deepEqual([metadata.width, metadata.height], [1440, 720])
    if (format === 'svg') {
      assert.doesNotMatch(source.toString(), /astronomy case|<script|<image|href=/i)
      assert.match(source.toString(), /Local preview/)
    }
    const png = format === 'svg' ? await sharp(source).png().toBuffer() : source
    for (const width of [1440, 550]) {
      assert.deepEqual(await decodeQrImage(await sharp(png).resize(width).png().toBuffer()), { jsQR: target, zxing: target })
    }
    if (format === 'png') {
      for (const width of [330, 220]) {
        const decode = await decodeQrImage(await sharp(png).resize(width).jpeg({ quality: 60 }).toBuffer())
        observed.push({ edition, width, jsQR: decode.jsQR === target, zxing: decode.zxing === target })
      }
    }
  }
  const standard = await call(artPath(primary, '?style=standard&edition=blue'), { session: owner })
  assert.equal(standard.status, 200)
  assert.equal(standard.headers.get('X-Finn-QR-Style'), 'standard')
  assert.deepEqual(await decodeQrImage(Buffer.from(await standard.arrayBuffer())), { jsQR: target, zxing: target })
  t.diagnostic(JSON.stringify({ smallJpegQuality60: observed }))
})

test('Compact Edition has a large square QR, the same opaque URL and owner-only downloads', async () => {
  const tag = await createTag(fixture, owner, 'Fixture compact lab key')
  const scan = await codeFor(tag)
  const target = fixture.origin + '/tag/' + scan
  const path = artPath(tag, '?style=compact&edition=blue&download=1')
  assert.equal((await call(path)).status, 401)
  assert.equal((await call(path, { session: other })).status, 404)
  const framed = await call(artPath(tag), { session: owner })
  assert.equal(framed.status, 200)
  assert.deepEqual(await decodeQrImage(Buffer.from(await framed.arrayBuffer())), { jsQR: target, zxing: target })
  for (const format of ['png', 'svg']) {
    const compact = await call(path + '&format=' + format, { session: owner })
    assert.equal(compact.status, 200)
    assert.equal(compact.headers.get('X-Finn-QR-Style'), 'standard')
    assert.match(compact.headers.get('Cache-Control'), /private, no-store/)
    assert.equal(compact.headers.get('Content-Disposition'), `attachment; filename="FINN-tag-compact.${format}"`)
    const bytes = Buffer.from(await compact.arrayBuffer())
    const { width, height } = await sharp(bytes).metadata()
    assert.deepEqual([width, height], [1152, 1152])
    const rendered = format === 'svg' ? await sharp(bytes).png().toBuffer() : bytes
    for (const size of [1152, 550]) {
      const image = await sharp(rendered).resize(size).png().toBuffer()
      assert.deepEqual(await decodeQrImage(image), { jsQR: target, zxing: target })
    }
    if (format === 'svg') {
      const svg = bytes.toString()
      const qr = svg.match(/<svg x="48" y="0"[^>]*viewBox="0 0 (\d+) \d+" width="1056" height="1056">([\s\S]+?)<\/svg>/)
      assert.ok(qr)
      assert.match(qr[2], /fill="#161616"/)
      assert.doesNotMatch(qr[2], /<circle|#254DFF/)
      assert.doesNotMatch(svg, /Fixture compact lab key/)
      const border = Math.floor(4 * 1056 / Number(qr[1])) - 1
      const { data, info } = await sharp(rendered).extract({ left: 48, top: 0, width: 1056, height: 1056 })
        .removeAlpha().raw().toBuffer({ resolveWithObject: true })
      for (let y = 0; y < 1056; y += 1) for (let x = 0; x < 1056; x += 1) {
        if (x < border || y < border || x >= 1056 - border || y >= 1056 - border) {
          const i = (y * 1056 + x) * info.channels
          assert.equal(data[i], 255)
          assert.equal(data[i + 1], 255)
          assert.equal(data[i + 2], 255)
        }
      }
    }
  }
  assert.equal((await call(`${manager}/${tag.id}`, { session: owner, method: 'DELETE' })).status, 200)
  assert.equal((await call(path, { session: owner })).status, 404)
  assert.deepEqual(await state(scan), { active: false })
  assert.deepEqual(await inbox(owner), [])
})

test('tagged Found keeps moderation and consent, delivers one private notice, and recovers only through mutual handover', async () => {
  const submit = (session, key, fields, headers) => call('/api/reports', { session, key, body: taggedBody(code, photo, fields), headers })
  assert.equal((await submit(undefined)).status, 401)
  assert.equal((await submit(finder, undefined, {}, { 'X-Finn-Turnstile': 'invalid' })).status, 400)
  assert.equal((await submit(finder, undefined, { linkedComplaint: 'some-complaint' })).status, 400)
  assert.equal((await submit(owner)).status, 409)
  const key = randomUUID()
  const results = await Promise.all([submit(finder, key), submit(finder, key)])
  assert.deepEqual(results.map((response) => response.status).sort(), [200, 201])
  const saved = await results[0].json()
  assert.equal(saved.publicationState, 'held')
  assert.equal(saved.tagCode, undefined)
  assert.equal(saved.publicSlug, undefined)
  assert.deepEqual(await inbox(owner), [])
  assert.equal((await submit(finder)).status, 409)
  const publish = await fixture.db.query('select count(*)::int as total from finn.tagged_reports')
  assert.equal(publish.rows[0].total, 1)
  published = await reviewReport(fixture, finder, reviewer, key)
  assert.equal(published.publicationState, 'published')
  const slug = published.publicSlug
  assert.equal((await inbox(owner)).length, 1)
  assert.equal((await inbox(owner))[0].slug, slug)
  assert.deepEqual(await inbox(finder), [])
  assert.deepEqual(await inbox(other), [])
  assert.deepEqual(await inbox(), [])
  const publicReport = await call('/api/public/reports/' + slug)
  assert.equal(publicReport.status, 200)
  const raw = await publicReport.text()
  assert.ok(!raw.includes(primary.label) && !raw.includes(code) && !raw.includes(tagAccounts.owner))

  const second = randomUUID()
  assert.equal((await submit(other, second, { name: 'Fixture second calculator report' })).status, 201)
  assert.equal((await reviewReport(fixture, other, reviewer, second)).publicationState, 'published')
  assert.equal((await inbox(owner)).length, 1)
  const body = new FormData()
  body.set('claim', JSON.stringify({ detail: 'Fixture identifying detail visible only to the finder.', lostSlug: '' }))
  const route = `/api/me/found/${slug}`
  assert.equal((await call(route + '/claims', { session: owner, body })).status, 201)
  const getClaim = async (session) => (await json(call(route, { session }))).claims[0]
  const review = async (session, action, handoverCode) => {
    const { id, version } = await getClaim(session)
    return call(`${route}/claims/${id}/review`, { session, body: { action, version, code: handoverCode } })
  }
  assert.equal((await review(finder, 'start')).status, 200)
  const issued = await review(finder, 'issue_code')
  assert.equal(issued.status, 200)
  const handoverCode = (await issued.json()).code
  assert.equal((await review(owner, 'confirm_code', handoverCode)).status, 200)
  assert.equal((await json(call('/api/public/reports/' + slug))).recoveryState, 'reserved')
  assert.equal((await review(finder, 'confirm')).status, 200)
  assert.equal((await json(call('/api/public/reports/' + slug))).recoveryState, 'recovered')
  assert.equal((await fixture.db.query('select count(*)::int as n from finn.recoveries')).rows[0].n, 1)
})

test('revocation blocks new links and further exports, including when review follows revocation', async () => {
  const item = await createTag(fixture, owner, 'Fixture archive watch')
  const scan = await codeFor(item)
  const key = randomUUID()
  assert.equal((await call('/api/reports', { session: finder, key, body: taggedBody(scan, photo, { name: 'Fixture silver watch' }) })).status, 201)
  const revoke = () => call(`${manager}/${item.id}`, { session: owner, method: 'DELETE' })
  assert.equal((await revoke()).status, 200)
  assert.equal((await revoke()).status, 200)
  const { items } = await json(call(manager, { session: owner }))
  assert.ok(Date.parse(items.find(({ id }) => id === item.id).revokedAt) > 0)
  assert.deepEqual(await state(scan), await state('X'.repeat(24)))
  assert.equal((await call(artPath(item), { session: owner })).status, 404)
  assert.equal((await call('/api/reports', { session: other, body: taggedBody(scan, photo) })).status, 409)
  assert.equal((await reviewReport(fixture, finder, reviewer, key)).publicationState, 'published')
  assert.equal((await inbox(owner)).length, 1)
})

test('tag removal follows approved profile erasure and leaves the independent Found report intact', async () => {
  const account = randomUUID()
  await fixture.store.saveProfile(account, 'Fixture Deletion', 'FIXTURE-096')
  const session = await fixture.session(account)
  const tag = await createTag(fixture, session, 'Fixture retirement item')
  const scan = await fixture.store.tagCode(account, tag.id)
  const key = randomUUID()
  assert.equal((await call('/api/reports', { session: other, key, body: taggedBody(scan, photo, { name: 'Fixture transport case' }) })).status, 201)
  // Apply the tag FK during the isolated policy simulation. The app has no account-erasure endpoint.
  await fixture.db.query('delete from finn.sessions where user_id=$1', [account])
  await fixture.db.query('delete from finn.profiles where user_id=$1', [account])
  assert.deepEqual(await state(scan), { active: false })
  assert.equal((await call(manager, { session })).status, 401)
  assert.equal((await fixture.db.query('select count(*)::int as n from finn.tagged_reports where tag_id=$1', [tag.id])).rows[0].n, 0)
  assert.equal((await json(call('/api/me/reports/submissions/' + key, { session: other }))).publicationState, 'held')
})

test('repeated public lookups are rate limited by the existing address policy', async () => {
  await fixture.clearCounters()
  const unknown = finderApi + 'X'.repeat(24)
  for (let batch = 0; batch < 10; batch += 1) {
    const statuses = await Promise.all(Array.from({ length: 12 }, () => call(unknown).then((response) => response.status)))
    assert.ok(statuses.every((status) => status === 200))
  }
  const limited = await call(finderApi + code, { headers: { 'X-Forwarded-For': '203.0.113.1' } })
  assert.equal(limited.status, 429)
  assert.deepEqual(await limited.json(), { error: 'rate_limited' })
})

test('tag only queues generic private push for the opted-in owner', async () => {
  const pushFixture = await startTagFixture({ pushPublicKey: generateVAPIDKeys().publicKey })
  try {
    const [ownerSession, finderSession, otherSession, reviewerSession] = await Promise.all(Object.values(tagAccounts).map((actor) => pushFixture.session(actor)))
    const subscribe = async (session, privateUpdates) => {
      const endpoint = 'https://fcm.googleapis.com/fcm/send/' + randomUUID()
      const keys = { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') }
      const response = await tagRequest(pushFixture, '/api/push/device', { session, method: 'PUT', body: {
        endpoint, keys, campus: true, private: privateUpdates, expirationTime: null,
      } })
      assert.equal(response.status, 200)
      return endpoint
    }
    const recipient = await subscribe(ownerSession, true)
    await subscribe(otherSession, true)
    await subscribe(undefined, false)
    const tag = await createTag(pushFixture, ownerSession, 'Fixture push item')
    const scan = await pushFixture.store.tagCode(tagAccounts.owner, tag.id)
    const key = randomUUID()
    const saved = await tagRequest(pushFixture, '/api/reports', { session: finderSession, key, body: taggedBody(scan, photo) })
    assert.equal(saved.status, 201)
    const deliveries = []
    const simulate = async (subscription, payload) => { deliveries.push([subscription.endpoint, payload]); return 'sent' }
    await drainPush(pushFixture.database, simulate)
    assert.deepEqual(deliveries, [])
    assert.equal((await reviewReport(pushFixture, finderSession, reviewerSession, key)).publicationState, 'published')
    await drainPush(pushFixture.database, simulate)
    await drainPush(pushFixture.database, simulate)
    assert.equal(deliveries.length, 1)
    assert.equal(deliveries[0][0], recipient)
    assert.deepEqual(deliveries[0][1], { title: 'FINN update', body: 'Open FINN to view your update.', path: '/notifications',
      tag: deliveries[0][1].tag })
    assert.match(deliveries[0][1].tag, /^finn-[0-9]+$/)
  } finally { await pushFixture.close() }
})
