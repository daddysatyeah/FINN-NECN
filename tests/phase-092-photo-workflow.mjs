import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { openModerationAdvisor } from '../server/moderation-advisor.ts'
import { runModerationImage } from '../server/moderation-jobs.ts'
import { accounts, reportInput, startReportingFixture } from './reporting-fixture.mjs'

// Public ALOI object photos are already in the Phase 09 local cache. No network.
// The overlaid badge contains test text, not a real person's information.
const photo = (id) => readFile(new URL(`../.cache/finn-phase-041/${id}_r0.jpg`, import.meta.url))
const camera = await photo(240)
const badge = await sharp(camera).resize(440, 320, { fit: 'contain' }).composite([{
  input: Buffer.from(`<svg width="212" height="90" xmlns="http://www.w3.org/2000/svg">
    <rect width="212" height="90" fill="white" />
    <text x="8" y="22" font-size="14">SAMPLE STUDENT ID</text>
    <text x="8" y="42" font-size="13">Example Name</text>
    <text x="8" y="66" font-size="13">example@example.invalid</text>
  </svg>`),
  gravity: 'southeast',
}]).png().toBuffer()
const fixture = await startReportingFixture({ activity: true })
let advisor
const observations = []
const memoryBefore = process.memoryUsage().rss
try {
  advisor = await openModerationAdvisor()
  const claimant = await fixture.session(accounts.a)
  const finder = await fixture.session(accounts.b)
  function request(path, actor, method = 'GET') {
    return fetch(fixture.origin + path, {
      method, headers: { Origin: fixture.origin, ...(actor ? { Cookie: `finn_session=${actor}` } : {}) },
    })
  }
  const cases = [
    { label: 'photo-only loss of camera', actor: claimant, input: reportInput('lost', { photoConsent: true }), photos: [camera] },
    { label: 'two clean object photos', actor: finder, input: reportInput('found', {
      name: 'Compact camera', location: 'Reading room', custody: 'Library desk', photoConsent: true,
    }), photos: [camera, await photo(242)] },
    { label: 'visible synthetic identity card on second photo', actor: finder, input: reportInput('found', {
      name: 'Camera with identifying label', location: 'Reading room', custody: 'Library desk', photoConsent: true,
    }), photos: [camera, badge] },
  ]
  for (const { label, actor, input, photos } of cases) {
    const saved = await fixture.submit(actor, input, photos)
    let checked = 0
    const start = performance.now()
    const cue = await runModerationImage(fixture.database, {
      open: async () => advisor,
      async download(key) { checked++; return fixture.objects.get(key) },
    })
    assert.equal(checked, photos.length)
    assert.notEqual(cue, 'unavailable')
    const path = '/api/me/reports/submissions/' + saved.key
    const receipt = await (await request(path, actor)).json()
    assert.equal(receipt.publicationState, 'held')
    assert.equal(receipt.publicSlug, undefined)
    assert.equal((await request(path, actor === finder ? claimant : finder)).status, 404)
    // Look up the internal slug only to verify the public route denies it.
    const audit = await fixture.db.query(`select r.public_slug,c.photo_consent_at,c.action,c.vision
      from finn.reports r join finn.moderation_cases c on c.report_id=r.id where r.id=$1`, [saved.id])
    const { public_slug: slug, photo_consent_at: consent, action, vision } = audit.rows[0]
    assert.ok(consent)
    assert.equal(action, null)
    assert.equal(vision, cue)
    for (const suffix of ['', '/photo', '/photo-0', '/poster']) {
      assert.equal((await request('/api/public/reports/' + slug + suffix)).status, 404)
    }
    const inspection = `/api/me/found/${slug}`
    if (input.kind === 'found') assert.equal((await request(inspection, claimant)).status, 404)
    observations.push({ label, photosChecked: checked, cue, publication: receipt.publicationState,
      processingMs: Math.round(performance.now() - start) })
    assert.equal((await request('/api/me/reports/' + saved.id, actor, 'DELETE')).status, 200)
    assert.equal((await (await request(path, actor)).json()).publicationState, 'withdrawn')
  }
  const gallery = await (await request('/api/found/gallery')).json()
  assert.equal(gallery.total, 0)
  assert.equal((await (await request('/api/notifications?filter=lost')).json()).items.length, 0)
  assert.equal((await fixture.db.query('select count(*) as count from finn.recoveries')).rows[0].count, 0)
  const corrected = await fixture.submit(claimant, reportInput('lost', { name: 'Compact camera', location: 'Reading room' }))
  assert.equal(corrected.receipt.publicationState, 'published')
  const slug = corrected.receipt.publicSlug
  const poster = await (await request('/api/public/reports/' + slug + '/poster')).json()
  assert.equal(poster.photoPath, null)
  assert.equal(new URL(poster.publicUrl).pathname, '/reports/' + slug)
  const alerts = await (await request('/api/notifications?filter=lost')).json()
  assert.deepEqual(alerts.items.map((entry) => entry.slug), [slug])
  const evidence = { model: 'siglip-base-224-q8@4649052', observations,
    textCorrection: corrected.receipt.publicationState, photoPublicationToRecovery: 'BLOCKED',
    rssChangeMiB: Math.round((process.memoryUsage().rss - memoryBefore) / 1024 ** 2) }
  await mkdir('test-results/phase-092', { recursive: true })
  await writeFile('test-results/phase-092/photo-workflow.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence, null, 2))
} finally {
  await advisor?.close()
  await fixture.close()
}
