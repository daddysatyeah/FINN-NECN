import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import sharp from 'sharp'
import { scopedTransaction } from '../server/store.ts'
import { accounts, localReviewer, reportBody, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

let fixture, finder, claimant, outsider, reviewer, image
const base = '/api/local-review'
before(async () => {
  fixture = await startReportingFixture({ localReview: true })
  ;[finder, claimant, outsider, reviewer] = await Promise.all([...Object.values(accounts), localReviewer].map((id) => fixture.session(id)))
  image = await samplePhoto()
})
after(async () => { await fixture?.close() })

function call(path, { user, body, key = randomUUID(), method = body ? 'POST' : 'GET', origin = fixture.origin } = {}) {
  const headers = { Origin: origin, 'Idempotency-Key': key, 'X-Finn-Turnstile': 'report-fixture-' + randomUUID() }
  if (user) headers.Cookie = 'finn_session=' + user
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  return fetch(fixture.origin + path, { method, headers, body: body instanceof FormData ? body : body && JSON.stringify(body) })
}

const ownReceipt = (saved, user) => call('/api/me/reports/submissions/' + saved.key, { user }).then((res) => res.json())
const ownerCase = (saved, user) => call('/api/me/moderation', { user }).then((res) => res.json())
  .then(({ cases }) => cases.find((item) => item.reportId === saved.id))
const photoCase = async (saved, user) => base + '/photo/' + (await ownerCase(saved, user)).id
const detail = (path) => call(path, { user: reviewer }).then((res) => res.json())
function decide(path, version, decision, options = {}) {
  const { user = reviewer, reason = 'Checked the item and the submitted information.', reviewed = true, key, origin } = options
  return call(path + '/decision', { user, key, origin, body: { version, decision, reason, reviewed } })
}
const newLost = (name, fields = {}, user = claimant) =>
  fixture.submit(user, reportInput('lost', { name, photoConsent: true, ...fields }), [image])
async function publishFound(name) {
  const saved = await fixture.submit(finder, reportInput('found', {
    name, location: 'Science hall', custody: 'Library desk', photoConsent: true,
  }), [image])
  const path = await photoCase(saved, finder)
  assert.equal((await decide(path, (await detail(path)).version, 'approve')).status, 200)
  return (await ownReceipt(saved, finder)).publicSlug
}

test('review routes deny undesignated accounts, self-review, expired grants and ordinary runtime roles', async () => {
  const original = await newLost('Reviewer isolation camera')
  const own = await newLost('Reviewer owned camera', {}, reviewer)
  const path = await photoCase(original, claimant)
  const self = await photoCase(own, reviewer)
  assert.equal((await call(base, { user: reviewer })).status, 200)
  for (const user of [undefined, finder, claimant, outsider]) {
    for (const route of ['/review', base, path, path + '/photo/0']) {
      assert.equal((await call(route, { user })).status, 404)
    }
    assert.equal((await decide(path, 1, 'approve', { user: user ?? '' })).status, 404)
  }
  assert.equal((await call(self, { user: reviewer })).status, 404)
  assert.equal((await decide(self, 1, 'approve')).status, 404)
  assert.equal((await decide(path, 1, 'approve', { origin: 'https://unrelated.invalid' })).status, 403)
  assert.equal((await call(path + '/photo/0', { user: reviewer })).headers.get('cache-control'), 'private, no-store')
  assert.equal((await call(path + '/photo/1', { user: reviewer })).status, 404)
  await assert.rejects(scopedTransaction(fixture.database, 'finn_member', (sql) =>
    sql.query('select finn.local_review_queue()'), localReviewer), /permission/i)
  await assert.rejects(scopedTransaction(fixture.database, 'finn_moderation_worker', (sql) =>
    sql.query('select finn.local_review_queue()')), /permission/i)
  const membership = await fixture.db.query("select pg_has_role('finn_runtime','finn_local_reviewer','MEMBER') as allowed")
  assert.equal(membership.rows[0].allowed, false)
  await fixture.db.query("update finn.local_reviewers set expires_at=now()-interval '1 second' where actor_id=$1", [localReviewer])
  assert.equal((await call(base, { user: reviewer })).status, 404)
  assert.equal((await decide(path, 1, 'approve')).status, 404)
  await fixture.db.query("update finn.local_reviewers set expires_at=now()+interval '1 hour' where actor_id=$1", [localReviewer])
})

test('photo approval requires consent, independently verified bytes, safe deterministic state and explicit review', async () => {
  const noConsent = await newLost('No consent notebook', { photoConsent: undefined })
  const privateText = await newLost('Camera example@example.invalid')
  const uniform = await sharp({ create: { width: 80, height: 80, channels: 3, background: 'gray' } }).png().toBuffer()
  const unclear = await fixture.submit(claimant, reportInput('lost', { name: 'Unclear case', photoConsent: true }), [uniform])
  for (const report of [noConsent, privateText, unclear]) {
    const path = await photoCase(report, claimant)
    const record = await detail(path)
    assert.deepEqual(record.actions, ['reject'])
    assert.equal((await decide(path, record.version, 'approve')).status, 409)
    assert.equal((await ownReceipt(report, claimant)).publicationState, 'held')
  }
  const eligible = await newLost('Missing small tripod')
  const path = await photoCase(eligible, claimant)
  assert.equal((await decide(path, 1, 'approve', { reviewed: false })).status, 400)
  const lastKey = [...fixture.objects.keys()].at(-1)
  const stored = fixture.objects.get(lastKey)
  fixture.objects.set(lastKey, Buffer.alloc(stored.length))
  try {
    assert.equal((await call(path + '/photo/0', { user: reviewer })).status, 502)
    assert.equal((await decide(path, 1, 'approve')).status, 502)
    assert.equal((await ownReceipt(eligible, claimant)).publicationState, 'held')
  } finally {
    fixture.objects.set(lastKey, stored)
  }
})

test('approval and outbox roll back with the audit write; replay publishes once', async () => {
  const report = await newLost('Transactional photo case')
  const path = await photoCase(report, claimant)
  const key = randomUUID()
  await fixture.db.exec("alter table finn.local_review_events add constraint fixture_audit_failure check (decision <> 'approve')")
  try {
    assert.equal((await decide(path, 1, 'approve', { key })).status, 503)
    assert.equal((await ownReceipt(report, claimant)).publicationState, 'held')
    const snapshot = await fixture.db.query(`select
      (select public_photo_approved from finn.report_media where report_id=$1) as cleared,
      (select count(*) from finn.report_outbox where report_id=$1) as outbox`, [report.id])
    assert.deepEqual(snapshot.rows[0], { cleared: false, outbox: 0 })
  } finally {
    await fixture.db.exec('alter table finn.local_review_events drop constraint fixture_audit_failure')
  }
  const attempts = await Promise.all([1, 2].map(() => decide(path, 1, 'approve', { key })))
  assert.deepEqual(attempts.map(({ status }) => status), [200, 200])
  assert.equal((await decide(path, 1, 'reject', { key })).status, 409)
  assert.equal((await decide(path, 1, 'approve')).status, 409)
  const published = await ownReceipt(report, claimant)
  assert.equal(published.publicationState, 'published')
  const notice = await call('/api/notifications?filter=lost').then((res) => res.json())
  assert.equal(notice.items.filter((item) => item.slug === published.publicSlug).length, 1)
  assert.equal((await fixture.db.query('select count(*) as count from finn.report_outbox where report_id=$1', [report.id])).rows[0].count, 1)
  assert.equal((await fixture.db.query("select count(*) as count from finn.match_jobs where report_id=$1 and state='pending'", [report.id])).rows[0].count, 1)
  const audit = await fixture.db.query(`select decision,reviewer_id,reason from finn.local_review_events
    where target_id=$1`, [path.split('/').at(-1)])
  assert.deepEqual(audit.rows, [{ decision: 'approve', reviewer_id: localReviewer, reason: 'Checked the item and the submitted information.' }])
})

test('a rejected report stays private; an appeal can add evidence and reopen review without publishing', async () => {
  const saved = await newLost('Appeal camera')
  const path = await photoCase(saved, claimant)
  const id = path.split('/').at(-1)
  const appeal = '/api/me/moderation/' + id + '/appeal'
  const reviewAppeal = base + '/appeal/' + id
  assert.equal((await decide(path, 1, 'reject', { reason: 'Retake the photo without the label.' })).status, 200)
  assert.equal((await ownReceipt(saved, claimant)).publicationState, 'rejected')
  assert.equal((await ownerCase(saved, claimant)).photoReviewNote, 'Retake the photo without the label.')
  assert.equal((await call(appeal, { user: outsider, body: { explanation: 'Please check.' } })).status, 404)
  const explain = (explanation) => call(appeal, { user: claimant, body: { explanation } }).then((res) => res.json())
  assert.deepEqual(await explain('Please check the label.'), { state: 'pending' })
  assert.equal((await detail(reviewAppeal)).facts.at(-1).text, 'Please check the label.')
  assert.equal((await decide(reviewAppeal, 1, 'request_evidence', { reason: 'Explain what appears on the label.' })).status, 200)
  assert.equal((await ownerCase(saved, claimant)).appealState, 'needs_evidence')
  assert.deepEqual(await explain('Please check the label.'), { state: 'needs_evidence' })
  assert.deepEqual(await explain('The label is printed retail packaging.'), { state: 'pending' })
  assert.equal((await decide(reviewAppeal, 1, 'reopen_photo')).status, 409)
  const current = await detail(reviewAppeal)
  assert.equal((await decide(reviewAppeal, current.version, 'reopen_photo')).status, 200)
  assert.equal((await ownReceipt(saved, claimant)).publicationState, 'held')
  assert.equal((await ownerCase(saved, claimant)).appealState, 'reopened')
  assert.equal((await decide(path, 1, 'approve')).status, 409)
  assert.equal((await detail(path)).version, 2)
})

test('sanction review cannot lift a restriction from a case with insufficient evidence', async () => {
  for (const host of ['first.example.invalid', 'second.example.invalid']) {
    const response = await call('/api/reports', { user: outsider, body: reportBody(
      reportInput('lost', { name: 'Buy Instagram followers at https://' + host })) })
    assert.equal(response.status, 422)
  }
  const original = await call('/api/me/moderation', { user: outsider }).then((res) => res.json())
  const id = original.cases[0].id
  await call('/api/me/moderation/' + id + '/appeal', { user: outsider, body: { explanation: 'Please check the reason.' } })
  const path = base + '/appeal/' + id
  assert.deepEqual((await detail(path)).actions, ['request_evidence'])
  assert.equal((await decide(path, 1, 'reopen_photo')).status, 409)
  assert.equal((await decide(path, 1, 'request_evidence')).status, 200)
  const updated = await call('/api/me/moderation', { user: outsider }).then((res) => res.json())
  assert.equal(updated.restrictedUntil, original.restrictedUntil)
  assert.equal(updated.cases[0].appealState, 'needs_evidence')
})

test('dispute review is scoped to a disputed claim and never replaces handover', async () => {
  for (const confirmed of [false, true]) {
    const slug = await publishFound(confirmed ? 'Disputed red pen' : 'Disputed blue pen')
    const item = '/api/me/found/' + slug
    const evidence = new FormData()
    evidence.set('claim', JSON.stringify({ detail: 'Small mark underneath.', lostSlug: '' }))
    evidence.set('photo', new Blob([image], { type: 'image/png' }), 'proof.png')
    assert.equal((await call(item + '/claims', { user: claimant, body: evidence })).status, 201)
    const read = () => call(item, { user: claimant }).then((res) => res.json()).then(({ claims }) => claims[0])
    const record = await read()
    const path = base + '/dispute/' + record.id
    assert.equal((await call(path, { user: reviewer })).status, 404)
    const act = (action, version, user) => call(item + '/claims/' + record.id + '/review', { user, body: { action, version } })
    assert.equal((await act('start', record.version, finder)).status, 200)
    const started = await read()
    if (confirmed) assert.equal((await act('confirm', started.version, finder)).status, 200)
    assert.equal((await act('dispute', started.version, claimant)).status, 200)
    const current = await read()
    assert.equal((await call(path + '/photo/0', { user: outsider })).status, 404)
    assert.equal((await call(path + '/photo/0', { user: reviewer })).status, 200)
    assert.equal((await decide(path, current.version, 'keep_pending')).status, 200)
    assert.equal((await read()).status, 'disputed')
    const response = await decide(path, current.version, 'resume_verification')
    assert.equal(response.status, confirmed ? 409 : 200)
    assert.equal((await read()).status, confirmed ? 'disputed' : 'pending')
    assert.equal((await act('confirm', started.version, claimant)).status, 409)
    const publicItem = await call('/api/public/reports/' + slug).then((res) => res.json())
    assert.equal(publicItem.recoveryState, confirmed ? 'reserved' : 'open')
  }
  assert.equal((await fixture.db.query('select count(*) as count from finn.recoveries')).rows[0].count, 0)
  assert.equal((await fixture.db.query('select count(*) as count from finn.recognitions')).rows[0].count, 0)
})
