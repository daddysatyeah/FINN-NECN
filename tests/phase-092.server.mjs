import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

let fixture, owner, claimant, visitor
before(async () => {
  fixture = await startReportingFixture({ activity: true })
  ;[owner, claimant, visitor] = await Promise.all(Object.values(accounts).map((account) => fixture.session(account)))
})
after(async () => { await fixture?.close() })

function request(path, { user, method, body, origin = fixture.origin } = {}) {
  const headers = { Origin: origin, 'Idempotency-Key': randomUUID(), 'X-Finn-Turnstile': 'report-fixture-' + randomUUID() }
  if (user) headers.Cookie = 'finn_session=' + user
  const json = body && !(body instanceof FormData)
  if (json) headers['Content-Type'] = 'application/json'
  return fetch(fixture.origin + path, { method: method ?? (body ? 'POST' : 'GET'), headers,
    body: json ? JSON.stringify(body) : body })
}

test('owner withdraws a published text complaint, without destroying its evidence or leaving its public link active', async () => {
  const saved = await fixture.submit(owner, reportInput('lost', { name: 'Purple pen' }))
  assert.equal(saved.receipt.publicationState, 'published')
  const path = '/api/me/reports/' + saved.id
  const url = '/api/public/reports/' + saved.receipt.publicSlug
  assert.equal((await request(url)).status, 200)
  assert.equal((await request(path, { method: 'DELETE' })).status, 401)
  assert.equal((await request(path, { method: 'DELETE', user: visitor })).status, 404)
  assert.equal((await request(path, { method: 'DELETE', user: owner, origin: 'https://example.invalid' })).status, 403)
  const responses = await Promise.all([1, 2].map(() => request(path, { method: 'DELETE', user: owner })))
  for (const response of responses) assert.deepEqual(await response.json(), { state: 'withdrawn' })
  assert.equal((await request(url)).status, 404)
  assert.equal((await request(url + '/poster')).status, 404)
  const receipt = await (await request('/api/me/reports/submissions/' + saved.key, { user: owner })).json()
  assert.equal(receipt.publicationState, 'withdrawn')
  assert.equal(receipt.publicSlug, undefined)
  const inbox = await (await request('/api/notifications?filter=lost')).json()
  assert.equal(inbox.items.some((entry) => entry.slug === saved.receipt.publicSlug), false)
})

test('appeal withdrawal is owner-only, replayable and leaves the original decision intact', async () => {
  const input = reportInput('lost', { name: 'Notebook, example@example.invalid' })
  const saved = await fixture.submit(owner, input)
  const status = async () => (await (await request('/api/me/moderation', { user: owner })).json()).cases
  const review = (await status()).find((entry) => entry.reportId === saved.id)
  assert.equal(review.reason, 'private_detail')
  const path = '/api/me/moderation/' + review.id + '/appeal'
  assert.deepEqual(await (await request(path, { user: owner, body: { explanation: 'Please check the hold.' } })).json(), { state: 'pending' })
  assert.equal((await request(path, { method: 'DELETE', user: claimant })).status, 404)
  const withdraw = () => request(path, { method: 'DELETE', user: owner })
  assert.deepEqual(await (await withdraw()).json(), { state: 'withdrawn' })
  assert.deepEqual(await (await withdraw()).json(), { state: 'withdrawn' })
  assert.deepEqual(await (await request(path, { user: owner, body: { explanation: 'Please check the hold.' } })).json(), { state: 'withdrawn' })
  const updated = (await status()).find((entry) => entry.id === review.id)
  assert.equal(updated.state, 'held')
  assert.ok(updated.appealWithdrawnAt)
  assert.equal('explanation' in updated, false)
})

test('withdrawn gallery photos cannot use a previously issued ETag', async () => {
  // This test isolates revocation using a previously published fixture.
  const saved = await fixture.submit(owner, reportInput('found', {
    name: 'Gallery red pencil case', location: 'Hall', custody: 'Library desk',
  }), [await samplePhoto()])
  const slug = await fixture.allowFixturePublication(saved.key, { photo: true })
  const photoUrl = fixture.origin + '/api/public/reports/' + slug + '/photo-0'
  const before = await fetch(photoUrl)
  assert.equal(before.status, 200)
  const etag = before.headers.get('etag')
  assert.ok(etag)
  await before.arrayBuffer()
  assert.equal((await request('/api/me/reports/' + saved.id, { user: owner, method: 'DELETE' })).status, 200)
  assert.equal((await fetch(photoUrl, { headers: { 'If-None-Match': etag } })).status, 404)
  const attached = await fixture.db.query('select public_photo_approved from finn.report_media where report_id=$1', [saved.id])
  assert.deepEqual(attached.rows, [{ public_photo_approved: false }])
})

test('only the claimant can withdraw a disputed claim before any handover confirmation', async (t) => {
  // Downstream authorization regression only. The separate photo workflow
  // test uses public application operations and never injects clearance.
  const image = await samplePhoto()
  for (const handoverRecorded of [false, true]) {
    await t.test(handoverRecorded ? 'existing confirmation preserves hold' : 'withdrawal removes finder evidence access', async () => {
      const saved = await fixture.submit(owner, reportInput('found', {
        name: handoverRecorded ? 'Confirmed calculator' : 'Unconfirmed calculator', location: 'Hall', custody: 'Library desk',
      }), [image])
      const slug = await fixture.allowFixturePublication(saved.key, { photo: true })
      const base = '/api/me/found/' + slug
      const proof = new FormData()
      proof.set('claim', JSON.stringify({ detail: 'Mark on the back', lostSlug: '' }))
      proof.set('photo', new Blob([image], { type: 'image/png' }), 'sample.png')
      assert.equal((await request(base + '/claims', { user: claimant, body: proof })).status, 201)
      const readClaim = async (user) => (await (await request(base, { user })).json()).claims[0]
      const { id, version } = await readClaim(claimant)
      const path = base + '/claims/' + id
      const action = (user, action, version) => request(path + '/review', { user, body: { action, version } })
      assert.equal((await action(owner, 'start', version)).status, 200)
      const current = (await readClaim(claimant)).version
      if (handoverRecorded) assert.equal((await action(owner, 'confirm', current)).status, 200)
      assert.equal((await action(claimant, 'dispute', current)).status, 200)
      const disputed = await readClaim(claimant)
      assert.equal(disputed.status, 'disputed')
      assert.equal((await request('/api/me/reports/' + saved.id, { method: 'DELETE', user: owner })).status, 409)
      assert.equal((await action(owner, 'withdraw', disputed.version)).status, 404)
      assert.equal((await action(visitor, 'withdraw', disputed.version)).status, 404)
      assert.equal((await action(claimant, 'withdraw', current)).status, 409)
      const response = await action(claimant, 'withdraw', disputed.version)
      if (handoverRecorded) {
        assert.equal(response.status, 409)
        assert.equal((await readClaim(claimant)).status, 'disputed')
      } else {
        assert.deepEqual(await response.json(), { result: 'withdrawn' })
        assert.deepEqual(await (await action(claimant, 'withdraw', disputed.version)).json(), { result: 'withdrawn' })
        const finderView = await readClaim(owner)
        assert.equal(finderView.detail, null)
        assert.equal(finderView.hasPhoto, false)
        assert.equal((await request(path + '/photo', { user: owner })).status, 404)
        assert.equal((await request(path + '/photo', { user: claimant })).status, 200)
        assert.equal((await request(path + '/photo', { user: visitor })).status, 404)
        const detail = await (await request('/api/public/reports/' + slug)).json()
        assert.equal(detail.recoveryState, 'open')
        for (const [user, expected] of [[owner, 1], [claimant, 0], [visitor, 0], [undefined, 0]]) {
          const notices = await (await request('/api/notifications', { user })).json()
          assert.equal(notices.items.filter((notice) => notice.kind === 'claim_withdrawn').length, expected)
        }
        assert.equal((await action(claimant, 'confirm', disputed.version)).status, 409)
      }
      const recoveries = await fixture.db.query('select count(*) as count from finn.recoveries')
      assert.equal(recoveries.rows[0].count, 0)
    })
  }
})
