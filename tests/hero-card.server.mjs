import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeQrImage } from '../server/signature-qr.ts'
import { scopedTransaction } from '../server/store.ts'
import { prepareHeroReturn } from './hero-card-fixture.mjs'
import { accounts, startReportingFixture } from './reporting-fixture.mjs'

test('only a verified finder can consent, issue, and revoke a private-scope verification link', async () => {
  const fixture = await startReportingFixture({ localReview: true })
  try {
    const { found, slug, finder, claimant, outsider, call, complete } = await prepareHeroReturn(fixture)
    const cardPath = '/api/me/hero-card/' + slug
    const update = (session, consent = true) => call(cardPath + '/verification', { session, body: { consent } })
    assert.equal((await call(cardPath)).status, 401)
    assert.equal((await call(cardPath, { session: finder })).status, 404)
    assert.equal((await update(finder)).status, 404)
    await complete()
    for (const session of [claimant, outsider]) {
      assert.equal((await call(cardPath, { session })).status, 404)
      assert.equal((await update(session)).status, 404)
    }
    const read = async () => (await call(cardPath, { session: finder })).json()
    const initial = await read()
    assert.equal(initial.name, 'Kiran Demo')
    assert.equal(initial.item, 'Black calculator')
    assert.equal(initial.avatar, 'graduate-male')
    assert.equal(initial.verification, null)
    assert.equal((await call(cardPath + '/qr', { session: finder })).status, 404)
    assert.equal((await update(finder, false)).status, 400)
    const activated = await Promise.all([update(finder), update(finder)])
    assert.ok(activated.every((response) => response.status === 204))
    const { verification } = await read()
    assert.match(verification, /\/h\/[A-Za-z0-9_-]{32}$/)
    const token = new URL(verification).pathname.split('/').at(-1)
    const verifiedPath = '/api/public/hero/' + token
    const verified = await call(verifiedPath)
    assert.equal(verified.headers.get('x-robots-tag'), 'noindex, nofollow')
    assert.deepEqual(Object.keys(await verified.json()).sort(), ['expiresAt', 'recoveredOn'])
    assert.equal((await call(cardPath + '/qr', { session: outsider })).status, 404)
    const png = await call(cardPath + '/qr?edition=blue', { session: finder })
    assert.equal(png.status, 200)
    assert.deepEqual(await decodeQrImage(Buffer.from(await png.arrayBuffer())), { jsQR: verification, zxing: verification })
    const svg = await call(cardPath + '/qr?format=svg&download=1', { session: finder })
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml')
    assert.deepEqual(await decodeQrImage(Buffer.from(await svg.arrayBuffer())), { jsQR: verification, zxing: verification })
    await assert.rejects(scopedTransaction(fixture.database, 'finn_member',
      (sql) => sql.query('select * from finn.hero_verification_links'), accounts.a), /permission/i)
    assert.equal((await call(cardPath + '/verification', { session: finder, method: 'DELETE' })).status, 204)
    assert.equal((await call(verifiedPath)).status, 404)
    await update(finder)
    const next = (await read()).verification
    assert.notEqual(next, verification)
    const nextToken = new URL(next).pathname.split('/').at(-1)
    await fixture.db.query("update finn.recognitions set starts_at=now()-interval '169 hours',expires_at=now()-interval '1 hour' where found_id=$1", [found.id])
    assert.equal((await call('/api/public/hero/' + nextToken)).status, 404)
    assert.equal((await call(cardPath, { session: finder })).status, 404)
    assert.equal((await update(finder)).status, 404)
  } finally { await fixture.close() }
})
