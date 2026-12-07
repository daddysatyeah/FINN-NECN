import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { workNextMatch } from '../server/matching/jobs.ts'
import { featureVersion, modelId } from '../server/matching/model-assets.ts'
import { openModel } from '../server/matching/model.ts'
import { compare, decide, retrieve, shortlist, validSignals } from '../server/matching/rank.ts'
import { automaticPhotoMatching, legacyMatchPolicy, matchPolicy, modalityPolicy, ownerPhotoReview } from '../server/matching/policy.ts'
import { assessFinal, finalPolicy } from '../server/matching/final-policy.ts'
import { assessByModality, rankByModality } from '../server/matching/modality.ts'
import { accounts, reportBody, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

let fixture
let lost
let found
let photoLost
let photo
let a
let b
let c
let encodedText = 0
let encodedPhoto = 0
const strong = [1, ...Array(767).fill(0)]
const landmarks = Array.from({ length: 16 }, (_, index) => ({
  x: 22 + index % 4 * 19, y: 23 + Math.floor(index / 4) * 18,
  bins: Array.from({ length: 64 }, (_, bin) => bin === index ? 120 : 0),
}))

// These vectors isolate queue and permission behavior. Model accuracy is tested separately with native inference.
const model = { id: modelId,
  async text() { encodedText += 1; return strong },
  async image() { encodedPhoto += 1; return { vector: strong, attributes: { hue: 'red', itemType: 'backpack' }, structure: landmarks } },
}

const settings = () => ({
  model: async () => model,
  media: { async download(key) { return fixture.objects.get(key) } },
  allowNoticeIntents: true,
})

async function post(kind, session, fields, photos = []) {
  const key = randomUUID()
  const response = await fetch(fixture.origin + '/api/reports', {
    method: 'POST', body: reportBody(reportInput(kind, fields), photos),
    headers: { Origin: fixture.origin, Cookie: `finn_session=${session}`, 'Idempotency-Key': key,
      'X-Finn-Turnstile': `report-fixture-${randomUUID()}` },
  })
  assert.equal(response.status, 201)
  const { rows } = await fixture.db.query('select report_id from finn.report_submissions where idempotency_key=$1', [key])
  return { id: rows[0].report_id, key, receipt: await response.json() }
}

function matching(receipt, session) {
  return fetch(fixture.origin + '/api/me/reports/submissions/' + receipt.key + '/matches',
    { headers: session ? { Cookie: `finn_session=${session}` } : {} })
}

before(async () => {
  fixture = await startReportingFixture()
  ;[a, b, c] = await Promise.all(Object.values(accounts).map((account) => fixture.session(account)))
  photo = await samplePhoto()
  lost = await post('lost', a, { name: 'Red backpack' })
  found = await post('found', b, { name: 'Red backpack', location: 'Study room', custody: 'Reception' }, [photo])
  await fixture.db.exec(await readFile(new URL('../db/migrations/0003_phase_04_matching.sql', import.meta.url), 'utf8'))
  await fixture.db.exec(await readFile(new URL('../db/migrations/0004_phase_041_match_evidence.sql', import.meta.url), 'utf8'))
  await fixture.db.exec(await readFile(new URL('../db/migrations/0005_phase_042_match_review.sql', import.meta.url), 'utf8'))
  await fixture.db.exec(await readFile(new URL('../db/migrations/0009_phase_09_matching_policy.sql', import.meta.url), 'utf8'))
})

after(async () => { await fixture?.close() })

test('existing published loss is backfilled while held media stays unavailable', async () => {
  assert.equal(await workNextMatch(fixture.database, settings()), true)
  assert.equal(await workNextMatch(fixture.database, settings()), false)
  assert.equal(encodedText, 1)
  assert.equal(encodedPhoto, 0)
  assert.deepEqual(await (await matching(lost, a)).json(), { state: 'ready', mode: 'semantic-review', items: [] })
  assert.equal((await matching(found, b)).status, 404)
  assert.equal((await matching(lost, b)).status, 404)
  assert.equal((await matching(lost)).status, 401)
})

test('new publication refreshes cached owner-only text review without any alert intent', async () => {
  const slug = await fixture.allowFixturePublication(found.key, { photo: true })
  assert.equal(await workNextMatch(fixture.database, settings()), true)
  assert.equal(await workNextMatch(fixture.database, settings()), true)
  assert.equal(encodedText, 1)
  assert.equal(encodedPhoto, 1)
  const first = await fixture.db.query('select lost_id, found_id, mode, evidence, decision from finn.possible_matches')
  assert.equal(first.rows[0].mode, 'text-to-image')
  assert.equal(first.rows[0].found_id, found.id)
  assert.equal(first.rows[0].decision, 'manual_review')
  assert.ok(first.rows[0].evidence.some((line) => line.includes('red hue')))
  const output = await (await matching(lost, a)).json()
  assert.deepEqual(output, { state: 'ready', mode: 'semantic-review',
    items: [{ slug, name: 'Red backpack', evidence: first.rows[0].evidence }] })
  assert.deepEqual(Object.keys(output.items[0]).sort(), ['evidence', 'name', 'slug'])
  await fixture.db.query("update finn.possible_matches set policy_id=null,decision=null where lost_id=$1", [lost.id])
  assert.deepEqual(await (await matching(lost, a)).json(), { state: 'ready', mode: 'semantic-review', items: [] })
  await fixture.db.query("update finn.reports set description = 'New public detail' where id=$1", [found.id])
  assert.equal(await workNextMatch(fixture.database, settings()), true)
  assert.equal(await workNextMatch(fixture.database, settings()), true)
  assert.equal(encodedText, 1)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.match_notice_intents')).rows[0].n, 0)
  assert.equal((await matching(lost, c)).status, 404)
})

test('photo-only loss matches with actual image input at the worker boundary and default intent creation is gated', async () => {
  photoLost = await post('lost', c, {}, [photo])
  assert.equal(photoLost.receipt.publicationState, 'held')
  assert.equal(await workNextMatch(fixture.database, settings()), false)
  await fixture.allowFixturePublication(photoLost.key, { photo: true })
  const request = settings()
  delete request.allowNoticeIntents
  assert.equal(await workNextMatch(fixture.database, request), true)
  const one = await fixture.db.query('select mode,decision from finn.possible_matches where lost_id=$1', [photoLost.id])
  assert.deepEqual(one.rows, [{ mode: 'image-to-image', decision: 'photo_candidate' }])
  assert.equal((await fixture.db.query('select count(*)::int n from finn.match_notice_intents where lost_id=$1', [photoLost.id])).rows[0].n, 0)
  const privateReview = await (await matching(photoLost, c)).json()
  assert.equal(privateReview.state, 'ready')
  assert.equal(privateReview.mode, 'photo-review')
  assert.equal(privateReview.items.length, 1)
  assert.ok(privateReview.items[0].evidence.some((line) => line.includes('details line up')))
  assert.deepEqual(Object.keys(privateReview.items[0]).sort(), ['evidence', 'name', 'slug'])
  assert.equal((await matching(photoLost, a)).status, 404)
  // Exercise the deduplication path with a photo-only intent in this disposable store.
  await fixture.db.query("update finn.match_jobs set state='pending' where report_id=$1", [photoLost.id])
  assert.equal(await workNextMatch(fixture.database, settings()), true)
})

test('missing-model load is a real failure and yields a labeled deterministic fallback', async () => {
  const input = await post('lost', c, { name: 'Red backpack' })
  const start = performance.now()
  let observedMs = 0
  await workNextMatch(fixture.database, { ...settings(), model: async () => {
    try { return await openModel(new URL('./absent-test-weights/', import.meta.url)) }
    finally { observedMs = performance.now() - start }
  } })
  const job = await fixture.db.query('select state,last_error,attempts from finn.match_jobs where report_id=$1', [input.id])
  assert.deepEqual(job.rows[0], { state: 'unavailable', last_error: 'model_unavailable', attempts: 1 })
  assert.equal((await (await matching(input, c)).json()).mode, 'text-only')
  assert.ok(observedMs > 0)
  console.log(`Missing-model failure detected during a disposable job in ${observedMs.toFixed(1)} ms.`)
})

test('revised or withdrawn input and corrupt inference never publish stale candidates', async () => {
  const bad = await post('lost', c, { name: 'Red backpack' })
  await workNextMatch(fixture.database, { ...settings(), model: async () => ({ ...model, async text() { return [NaN] } }) })
  const job = (await fixture.db.query('select state,last_error,attempts from finn.match_jobs where report_id=$1', [bad.id])).rows[0]
  assert.deepEqual(job, { state: 'pending', last_error: 'invalid_model_output', attempts: 1 })
  assert.equal((await fixture.db.query('select count(*)::int n from finn.possible_matches where lost_id=$1', [bad.id])).rows[0].n, 0)
  const stale = await post('lost', c, { name: 'Red backpack' })
  await workNextMatch(fixture.database, { ...settings(), model: async () => ({
    ...model,
    async text() {
      await fixture.db.query("update finn.reports set publication_state='withdrawn' where id=$1", [stale.id])
      return strong
    },
  }) })
  assert.equal((await matching(stale, c)).status, 404)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.match_features where report_id=$1', [stale.id])).rows[0].n, 0)
})

test('contradictions and malformed signals cannot enter the qualified ranking', () => {
  assert.equal(validSignals({ text: [Infinity], attributes: {} }), false)
  assert.equal(compare({ text: strong, attributes: {}, textHue: 'red' }, { image: strong, attributes: { hue: 'blue' } }), null)
  assert.equal(shortlist([{ mode: 'combined', score: .15 }], legacyMatchPolicy).length, 0)
  assert.equal(shortlist([{ mode: 'combined', score: .8 }, { mode: 'combined', score: .799 }], legacyMatchPolicy).length, 0)
})

test('retrieval keeps look-alikes and hue conflicts visible to the acceptance gate', () => {
  const query = { image: strong, structure: landmarks, attributes: { hue: 'red' } }
  const candidate = { item: 'first', signals: { ...query, attributes: { hue: 'blue' } } }
  const duplicate = { ...candidate, item: 'other' }
  const ranked = retrieve(query, [candidate, duplicate])
  assert.equal(ranked.length, 2)
  assert.equal(ranked[0].hueConflict, true)
  assert.deepEqual(decide(ranked, matchPolicy), { accepted: null, reason: 'ambiguous' })
  assert.equal(decide(ranked.slice(0, 1), matchPolicy).accepted?.item, 'first')
})

test('one semantic look-alike cannot substitute for missing photo detail', () => {
  const query = { image: strong, attributes: {} }
  const ranked = retrieve(query, [{ item: 'similar silhouette', signals: { ...query, structure: landmarks } }])
  assert.equal(ranked[0].score, 1)
  assert.deepEqual(decide(ranked, matchPolicy), { accepted: null, reason: 'insufficient_photo_detail' })
  assert.equal(validSignals({ ...query, image: strong.map(() => 0) }), false)
  assert.equal(validSignals({ ...query, structure: [{ x: 500, y: 20, bins: landmarks[0].bins }] }), false)
  assert.equal(validSignals({ ...query, attributes: [] }), false)
})

test('combined acceptance abstains when strong photo structure disagrees with the text signal', () => {
  const text = [0, 1, ...Array(766).fill(0)]
  const query = { image: strong, text, structure: landmarks, attributes: {} }
  const candidates = [{ item: 'similar photo', signals: { image: strong, structure: landmarks, attributes: {} } }]
  const ranked = retrieve(query, candidates)
  assert.ok(ranked[0].structure.inliers > 5)
  assert.deepEqual(decide(ranked, matchPolicy), { accepted: null, reason: 'modal_disagreement' })
  assert.deepEqual(decide([], matchPolicy), { accepted: null, reason: 'no_candidates' })
})

test('the Phase 04.1 migration requeues indexed reports while preserving intent deduplication', async () => {
  const intentsForPair = () => fixture.db.query(
    'select created_at from finn.match_notice_intents where lost_id=$1 and found_id=$2', [photoLost.id, found.id])
  const previousIntents = (await intentsForPair()).rows
  assert.equal(previousIntents.length, 1)
  const before = (await fixture.db.query('select revision from finn.match_jobs where report_id=$1', [found.id])).rows[0]
  await fixture.db.exec(await readFile(new URL('../db/migrations/0004_phase_041_match_evidence.sql', import.meta.url), 'utf8'))
  const { rows } = await fixture.db.query('select revision, state from finn.match_jobs where report_id=$1', [found.id])
  assert.deepEqual(rows[0], { revision: before.revision + 1, state: 'pending' })
  let jobs = 0
  while (jobs < 12 && await workNextMatch(fixture.database, settings())) jobs += 1
  assert.ok(jobs < 12)
  const features = await fixture.db.query('select model_id, signals from finn.match_features where report_id=$1', [found.id])
  assert.equal(features.rows[0].model_id, featureVersion)
  assert.equal(features.rows[0].signals.structure.length, landmarks.length)
  assert.deepEqual((await intentsForPair()).rows, previousIntents)
})

test('combined matching rejects a conflicting hue and a clear competitor supported by the text', () => {
  const text = [0, 1, ...Array(766).fill(0)]
  const query = { image: strong, text, textHue: 'red', attributes: { hue: 'red' }, structure: landmarks }
  const image = [.8, .6, ...Array(766).fill(0)]
  const candidate = { item: 'look-alike', signals: { image, attributes: { hue: 'blue' }, structure: landmarks } }
  assert.equal(assessByModality(rankByModality(query, [candidate]), modalityPolicy).reason, 'attribute_conflict')
  const alternatives = [
    { ...candidate, signals: { ...candidate.signals, image: [.96, .28, ...Array(766).fill(0)], attributes: { hue: 'red' } } },
    { item: 'text agrees', signals: { image: text, attributes: {} } },
  ]
  assert.equal(assessByModality(rankByModality(query, alternatives), modalityPolicy).reason, 'modal_conflict')
  assert.equal(assessFinal(rankByModality(query, [candidate]), finalPolicy).reason, 'attribute_conflict')
  assert.equal(assessFinal(rankByModality(query, alternatives), finalPolicy).reason, 'modal_conflict')
})

test('Phase 09 release rules allow owner photo review only, with automatic alerts off in every mode', () => {
  for (const mode of ['text-to-image', 'image-to-image', 'combined']) {
    assert.equal(automaticPhotoMatching(mode), false)
    assert.equal(ownerPhotoReview(mode), mode === 'image-to-image')
  }
  const query = { image: strong, attributes: {} }
  const ranked = rankByModality(query, [{ item: 'similar shape', signals: { ...query, structure: landmarks } }])
  assert.equal(assessFinal(ranked, finalPolicy).reason, 'insufficient_photo_detail')
})
