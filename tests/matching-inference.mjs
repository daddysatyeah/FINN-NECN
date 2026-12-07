import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { workNextMatch } from '../server/matching/jobs.ts'
import { openModel } from '../server/matching/model.ts'
import { accounts, localReviewer, reportInput, startReportingFixture } from './reporting-fixture.mjs'
import { corpus, renderItem } from './matching-corpus.mjs'

const fixture = await startReportingFixture({ localReview: true })
let model
try {
  const object = corpus('calibration').gallery[0]
  const source = await renderItem(object, 'gallery')
  const query = await renderItem(object, 'query')
  const [reporter, finder, reviewer] = await Promise.all([fixture.session(accounts.a), fixture.session(accounts.b), fixture.session(localReviewer)])
  async function publish(user, input, bytes) {
    const report = await fixture.submit(user, { ...input, photoConsent: true }, [bytes])
    const status = await fetch(fixture.origin + '/api/me/moderation', { headers: { Cookie: `finn_session=${user}` } })
    const review = (await status.json()).cases.find((entry) => entry.reportId === report.id)
    const approval = await fetch(`${fixture.origin}/api/local-review/photo/${review.id}/decision`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: fixture.origin,
        Cookie: `finn_session=${reviewer}`, 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ decision: 'approve', reason: 'Synthetic object only.', version: 1, reviewed: true }),
    })
    assert.equal(approval.status, 200)
    const receipt = await fetch(fixture.origin + '/api/me/reports/submissions/' + report.key,
      { headers: { Cookie: `finn_session=${user}` } })
    return { ...report, ...(await receipt.json()) }
  }
  const text = await fixture.submit(reporter, reportInput('lost', { name: 'Red backpack with front pocket' }))
  model = await openModel()
  const settings = { model: async () => model, media: { async download(key) { return fixture.objects.get(key) } } }
  assert.equal(await workNextMatch(fixture.database, settings), true)

  const found = await publish(finder, reportInput('found', { name: 'Red backpack', location: 'Library', custody: 'Reception' }), source)
  const foundSlug = found.publicSlug
  const image = await publish(reporter, reportInput('lost'), query)
  const combined = await publish(reporter, reportInput('lost', { name: 'Red backpack with front pocket' }), query)
  let jobs = 0
  while (jobs < 10 && await workNextMatch(fixture.database, settings)) jobs += 1
  assert.ok(jobs < 10)
  const { rows } = await fixture.db.query('select lost_id, found_id, mode from finn.possible_matches')
  for (const [report, mode] of [[text, 'text-to-image'], [image, 'image-to-image'], [combined, 'combined']]) {
    assert.ok(rows.some((row) => row.lost_id === report.id && row.found_id === found.id && row.mode === mode), mode)
  }
  assert.equal((await fixture.db.query('select count(*)::int n from finn.match_notice_intents')).rows[0].n, 0)
  const inspect = (report, user) => fetch(`${fixture.origin}/api/me/reports/submissions/${report.key}/matches/${foundSlug}`,
    { headers: { Cookie: `finn_session=${user}` } })
  const textEvidence = await inspect(text, reporter)
  assert.equal(textEvidence.status, 200)
  const description = await textEvidence.json()
  assert.ok(description.evidence.length)
  assert.equal(description.lost.photo, null)
  const photoEvidence = await inspect(image, reporter)
  assert.equal(photoEvidence.status, 200)
  const comparison = await photoEvidence.json()
  for (const path of [comparison.lost.photo, comparison.found.photo]) {
    assert.ok(path?.startsWith('/api/public/reports/'))
    const photo = await fetch(fixture.origin + path)
    assert.equal(photo.headers.get('content-type'), 'image/webp')
    await photo.arrayBuffer()
  }
  assert.deepEqual(Object.keys(comparison).sort(), ['differences','evidence','found','lost'])
  assert.equal((await inspect(image, finder)).status, 404)
  assert.equal((await inspect(combined, reporter)).status, 404)
  console.log('PASS native SigLIP job path: persisted text-to-image, photo-only and combined candidates in disposable PostgreSQL; no notification intent with quality gate closed.')
  console.log('PASS owner inspector: real visual cues, two cleared images and cross-account denial.')
} finally {
  await model?.close()
  await fixture.close()
}
