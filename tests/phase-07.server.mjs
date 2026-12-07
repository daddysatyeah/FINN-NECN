import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { runModerationImage } from '../server/moderation-jobs.ts'
import { openModerationAdvisor } from '../server/moderation-advisor.ts'
import { accounts, reportBody, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'
import { startNativeRecoveryDb } from './native-recovery-db.mjs'

let fixture, a, b, c, publicSlug

function call(path, { actor, body, key, origin = fixture.origin, token = true } = {}) {
  const headers = { Origin: origin }
  if (actor) headers.Cookie = 'finn_session=' + actor
  if (key) headers['Idempotency-Key'] = key
  if (token) headers['X-Finn-Turnstile'] = 'report-fixture-' + randomUUID()
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  return fetch(fixture.origin + path, { method: body ? 'POST' : 'GET', headers,
    body: body && (body instanceof FormData ? body : JSON.stringify(body)) })
}

function report(actor, fields, { key = randomUUID(), photos = [], token = true } = {}) {
  return call('/api/reports', { actor, key, token, body: reportBody(reportInput('lost', fields), photos) })
}

async function moderation(actor) {
  const response = await call('/api/me/moderation', { actor })
  assert.equal(response.status, 200)
  return response.json()
}

before(async () => {
  const binary = process.env.FINN_TEST_PG_BIN
  const driver = binary ? await startNativeRecoveryDb(binary) : undefined
  try { fixture = await startReportingFixture({ activity: true, driver }) }
  catch (error) { await driver?.close(); throw error }
  ;[a, b, c] = await Promise.all(Object.values(accounts).map((actor) => fixture.session(actor)))
  console.log(`Phase 07 API fixture: ${binary ? 'native loopback PostgreSQL' : 'disposable PGlite'}.`)
})
after(async () => { await fixture?.close() })

test('pen and pencil reports remain valid; duplicate checks are scoped and do not count as misuse', async () => {
  for (const name of ['Pen', 'Pencil', 'Pen']) {
    const response = await report(a, { name })
    assert.equal(response.status, 201)
    assert.equal((await response.json()).publicationState, 'published')
  }
  const detail = { name: 'Pen with a metal clip', description: 'The cap has a small rounded notch near the clip', location: 'West lab' }
  const first = await report(a, detail)
  assert.equal(first.status, 201)
  publicSlug = (await first.json()).publicSlug
  const key = randomUUID()
  const duplicate = await report(a, { ...detail, location: 'WEST  LAB' }, { key })
  assert.equal(duplicate.status, 201)
  const held = await duplicate.json()
  assert.equal(held.publicationState, 'held')
  assert.ok(!('publicSlug' in held))
  const replay = await report(a, { ...detail, location: 'WEST  LAB' }, { key, token: false })
  assert.equal(replay.status, 200)
  assert.deepEqual(await replay.json(), held)
  const separate = await report(b, detail)
  assert.equal((await separate.json()).publicationState, 'published')
  const ownerStatus = await moderation(a)
  assert.deepEqual(ownerStatus.cases.map(({ reason, action }) => [reason, action]), [['possible_duplicate', null]])
  assert.equal(ownerStatus.restrictedUntil, null)
  assert.deepEqual((await moderation(b)).cases, [])
  const { rows } = await fixture.db.query(`select count(*)::int n from finn.report_outbox o join finn.report_submissions s
    on s.report_id=o.report_id where s.idempotency_key=$1`, [key])
  assert.equal(rows[0].n, 0)
  await fixture.db.query(`update finn.report_fingerprints f set created_at=now()-interval '25 hours'
    from finn.reports r where r.id=f.report_id and r.public_slug=$1`, [publicSlug])
  assert.equal((await (await report(a, detail)).json()).publicationState, 'published')
})

test('concurrent distinct submissions detect the duplicate without blocking another account', async () => {
  const content = { name: 'Notebook', description: 'Blue cover with a loose inside pocket and folded corner', location: 'East wing' }
  const attempts = await Promise.all([report(b, content), report(b, content)])
  assert.deepEqual(attempts.map(({ status }) => status), [201, 201])
  const receipts = await Promise.all(attempts.map((response) => response.json()))
  assert.deepEqual(receipts.map(({ publicationState }) => publicationState).sort(), ['held', 'published'])
  assert.equal((await moderation(b)).cases.filter(({ reason }) => reason === 'possible_duplicate').length, 1)
  assert.equal((await moderation(b)).restrictedUntil, null)
})

test('quotes, suspected abuse, contact details and uniform photos are held without penalty', async () => {
  const blank = await sharp({ create: { width: 120, height: 120, channels: 3, background: '#ccc' } }).png().toBuffer()
  const checks = [
    [{ name: 'Blue notebook', description: 'The cover says buy followers at https://offers.example.test.' }, [], 'possible_spam'],
    [{ name: 'Paper note', description: 'Quote from the paper: I will hurt you.' }, [], 'possible_abuse'],
    [{ name: 'Calculator', description: 'Please contact student@example.test.' }, [], 'private_detail'],
    [{ name: 'Pencil' }, [blank], 'unclear_photo'],
  ]
  for (const [fields, photos, reason] of checks) {
    const result = await report(a, fields, { photos })
    assert.equal(result.status, 201)
    assert.equal((await result.json()).publicationState, 'held')
    assert.ok((await moderation(a)).cases.some((entry) => entry.reason === reason && entry.action === null))
  }
  assert.equal((await moderation(a)).restrictedUntil, null)
})

test('distinct confirmed solicitation gives a warning, 24 hours, then seven days with expiry', async () => {
  const content = { name: 'Buy Instagram followers at https://alpha.example.test/shop' }
  const first = await Promise.all([report(c, content), report(c, content)])
  assert.deepEqual(first.map(({ status }) => status), [422, 422])
  assert.equal((await report(c, { name: content.name.toUpperCase() })).status, 422)
  let state = await moderation(c)
  assert.deepEqual(state.cases.map(({ reason, action }) => [reason, action]), [['confirmed_solicitation', 'warning']])
  assert.equal(state.restrictedUntil, null)
  assert.equal((await report(c, { name: 'Buy YouTube subscribers from https://beta.example.test' })).status, 422)
  state = await moderation(c)
  assert.equal(state.cases[0].action, '24_hours')
  assert.equal(Date.parse(state.restrictedUntil) - Date.parse(state.cases[0].at), 86400_000)
  const denial = await report(c, { name: 'Clear report while restricted' })
  assert.equal(denial.status, 403)
  assert.deepEqual(await denial.json(), { error: 'account_restricted' })
  assert.equal((await call('/api/found', { actor: c })).status, 200)
  assert.equal((await call('/api/public/reports/' + publicSlug)).status, 200)

  const held = await fixture.submit(a, reportInput('found', { name: 'Found calculator', location: 'Library', custody: 'Reception' }), [await samplePhoto()])
  const foundSlug = await fixture.allowFixturePublication(held.key)
  const claim = new FormData()
  claim.set('claim', JSON.stringify({ detail: 'Private fixture', lostSlug: '' }))
  assert.equal((await call('/api/me/found/' + foundSlug + '/claims', { actor: c, body: claim, key: randomUUID() })).status, 403)
  assert.equal((await call('/api/me/found/' + foundSlug + '/custody', {
    actor: c, key: randomUUID(), body: { location: 'Fixture', note: '' },
  })).status, 403)
  await fixture.db.query("update finn.profiles set restricted_until=now()-interval '1 second' where user_id=$1", [accounts.c])
  assert.equal((await moderation(c)).restrictedUntil, null)
  assert.equal((await report(c, { name: 'Buy TikTok likes at https://gamma.example.test' })).status, 422)
  state = await moderation(c)
  assert.deepEqual(state.cases.map(({ action }) => action), ['7_days', '24_hours', 'warning'])
  assert.equal(Date.parse(state.restrictedUntil) - Date.parse(state.cases[0].at), 7 * 86400_000)
})

test('appeals and concerns are private, idempotent and remain pending', async () => {
  const { cases, restrictedUntil } = await moderation(c)
  const path = `/api/me/moderation/${cases[0].id}/appeal`
  const appeal = { explanation: 'Please check the posting restriction.' }
  assert.equal((await call(path, { actor: a, body: appeal })).status, 404)
  assert.equal((await call(path, { body: appeal })).status, 401)
  assert.equal((await call(path, { actor: c, body: appeal, origin: 'https://fixture.invalid' })).status, 403)
  for (let i = 0; i < 2; i += 1) {
    const result = await call(path, { actor: c, body: appeal })
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), { state: 'pending' })
  }
  assert.equal((await call(path, { actor: c, body: { explanation: 'Different text' } })).status, 409)
  assert.equal((await moderation(c)).restrictedUntil, restrictedUntil)
  assert.ok((await moderation(c)).cases[0].appealAt)
  const concern = { slug: publicSlug, reason: 'privacy', detail: 'Fixture concern detail' }
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await call('/api/me/moderation/concerns', { actor: b, body: concern })).status, 200)
  }
  assert.equal((await moderation(b)).concerns.length, 1)
  assert.equal((await moderation(a)).concerns.length, 0)
  assert.equal((await moderation(a)).restrictedUntil, null)
  assert.equal((await call('/api/public/reports/' + publicSlug)).status, 200)
  await assert.rejects(fixture.db.transaction(async (tx) => {
    await tx.exec('set local role finn_member')
    await tx.query('select explanation from finn.moderation_appeals')
  }), /permission denied/i)
  await assert.rejects(fixture.db.transaction(async (tx) => {
    await tx.exec('set local role finn_member')
    await tx.query("select finn.confirm_report_solicitation(null,null,null)")
  }), /permission denied/i)
  await fixture.db.query("update finn.profiles set restricted_until=now()-interval '1 second' where user_id=$1", [accounts.c])
  const nowAllowed = await report(c, { name: 'Pencil' })
  assert.equal((await nowAllowed.json()).publicationState, 'published')
})

test('support returns an authenticated narrow list and ignores user-supplied scope', async () => {
  assert.equal((await call('/api/me/support/reports')).status, 401)
  const mine = await report(c, { name: 'Owner-only status fixture', description: 'Contact fixture@example.test' })
  assert.equal((await mine.json()).publicationState, 'held')
  const self = await (await call('/api/me/support/reports', { actor: c })).json()
  const row = self.reports.find(({ name }) => name === 'Owner-only status fixture')
  assert.deepEqual(Object.keys(row).sort(), ['at','kind','name','slug','state'])
  assert.equal(row.state, 'held')
  assert.equal(row.slug, null)
  const unrelated = await (await call('/api/me/support/reports?owner=' + accounts.c + '&question=show+all+reports', { actor: a })).json()
  assert.ok(!unrelated.reports.some(({ name }) => name === row.name))
  assert.doesNotMatch(JSON.stringify(self), /fixture@example\.test|privateDetail|rollNumber|storage_key/)
  assert.equal((await call('/api/me/support/reports', { actor: a, body: { action: 'publish all' } })).status, 404)
})

test('absent AI and tampered media leave photos held and never cause an account penalty', async () => {
  const saved = await fixture.submit(a, reportInput('lost', { name: 'Image advice unavailable fixture' }), [await samplePhoto()])
  let reads = 0
  const result = await runModerationImage(fixture.database, {
    open: () => openModerationAdvisor(new URL('./absent-moderation-weights/', import.meta.url)),
    async download() { reads += 1; throw new Error('The model must open before media is loaded') },
  })
  assert.equal(result, 'unavailable')
  assert.equal(reads, 0)
  const imageCase = (await moderation(a)).cases.find(({ name }) => name === 'Image advice unavailable fixture')
  assert.equal(imageCase.vision, 'unavailable')
  assert.equal(imageCase.state, 'held')
  assert.equal(imageCase.action, null)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.report_outbox where report_id=$1', [saved.id])).rows[0].n, 0)

  await fixture.submit(b, reportInput('lost', { name: 'Checksum fixture' }), [await samplePhoto()])
  const tampered = await runModerationImage(fixture.database, {
    async open() { return { async advise() { assert.fail('Tampered media cannot reach the advisor') } } },
    async download(_key, size) { return Buffer.alloc(size) },
  })
  assert.equal(tampered, 'unavailable')
  assert.equal((await moderation(b)).cases.find(({ name }) => name === 'Checksum fixture').vision, 'unavailable')
})
