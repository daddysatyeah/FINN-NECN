import assert from 'node:assert/strict'
import test from 'node:test'
import { runModerationImage } from '../server/moderation-jobs.ts'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

test('clean submitted photos publish transactionally and enter the Found gallery', async () => {
  const fixture = await startReportingFixture({ activity: true })
  try {
    const owner = await fixture.session(accounts.b)
    const saved = await fixture.submit(owner, reportInput('found', {
      name: 'Isolated calculator', location: 'Library desk', custody: 'Library desk', photoConsent: true,
    }), [await samplePhoto()])
    assert.equal(saved.receipt.publicationState, 'held')
    const cue = await runModerationImage(fixture.database, {
      open: async () => ({ advise: async () => 'no_cue', close() {} }),
      download: async (key) => fixture.objects.get(key),
    })
    assert.equal(cue, 'no_cue')
    const receipt = await (await fetch(`${fixture.origin}/api/me/reports/submissions/${saved.key}`, {
      headers: { Cookie: `finn_session=${owner}` },
    })).json()
    assert.equal(receipt.publicationState, 'published')
    assert.ok(receipt.publicSlug)
    const gallery = await (await fetch(`${fixture.origin}/api/found/gallery`)).json()
    assert.equal(gallery.total, 1)
    assert.equal(gallery.items[0].slug, receipt.publicSlug)
    assert.equal(gallery.items[0].photoOrdinal, 0)
  } finally { await fixture.close() }
})

test('uncertain photo advice remains held and does not enter the public gallery', async () => {
  const fixture = await startReportingFixture({ activity: true })
  try {
    const owner = await fixture.session(accounts.a)
    const saved = await fixture.submit(owner, reportInput('found', {
      name: 'Uncertain calculator', location: 'Hall', custody: 'Office', photoConsent: true,
    }), [await samplePhoto()])
    const cue = await runModerationImage(fixture.database, {
      open: async () => ({ advise: async () => 'possible_screenshot', close() {} }),
      download: async (key) => fixture.objects.get(key),
    })
    assert.equal(cue, 'possible_screenshot')
    const receipt = await (await fetch(`${fixture.origin}/api/me/reports/submissions/${saved.key}`, {
      headers: { Cookie: `finn_session=${owner}` },
    })).json()
    assert.equal(receipt.publicationState, 'held')
    assert.equal((await (await fetch(`${fixture.origin}/api/found/gallery`)).json()).total, 0)
  } finally { await fixture.close() }
})
