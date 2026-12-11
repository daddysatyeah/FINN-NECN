import assert from 'node:assert/strict'
import test from 'node:test'
import { runModerationImage } from '../server/moderation-jobs.ts'
import { randomUUID } from 'node:crypto'
import { scopedTransaction } from '../server/store.ts'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

test('no_cue is advisory and cannot publish a photo or populate the public gallery', async () => {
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
    assert.equal(receipt.publicationState, 'held')
    assert.equal(receipt.publicSlug, undefined)
    const gallery = await (await fetch(`${fixture.origin}/api/found/gallery`)).json()
    assert.equal(gallery.total, 0)
    assert.deepEqual(gallery.items, [])
    const { rows } = await fixture.db.query('select public_photo_approved from finn.report_media where report_id=$1', [saved.id])
    assert.equal(rows[0].public_photo_approved, false)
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

test('a worker cue cannot clear privacy holds, withdrawn reports, forged or expired leases', async () => {
  const fixture = await startReportingFixture({ activity: true })
  try {
    const owner = await fixture.session(accounts.a)
    for (const scenario of ['private', 'withdrawn', 'expired', 'forged']) {
      const saved = await fixture.submit(owner, reportInput('lost', {
        name: scenario === 'private' ? 'Wallet contact example@example.invalid' : `Review ${scenario} item`, photoConsent: true,
      }), [await samplePhoto()])
      const lease = randomUUID()
      await fixture.db.query(`update finn.moderation_cases set vision='working',vision_lease=$2,
        vision_until=now()+interval '1 minute' where report_id=$1`, [saved.id, lease])
      if (scenario === 'expired') await fixture.db.query("update finn.moderation_cases set vision_until=now()-interval '1 second' where report_id=$1", [saved.id])
      if (scenario === 'withdrawn') {
        const response = await fetch(`${fixture.origin}/api/me/reports/${saved.id}`, {
          method: 'DELETE', headers: { Origin: fixture.origin, Cookie: `finn_session=${owner}` },
        })
        assert.equal(response.status, 200)
      }
      const { rows } = await fixture.db.query('select id from finn.moderation_cases where report_id=$1', [saved.id])
      await scopedTransaction(fixture.database, 'finn_moderation_worker', sql =>
        sql.query('select finn.finish_moderation_image($1,$2,$3)', [rows[0].id, scenario === 'forged' ? randomUUID() : lease, 'no_cue']))
      const audit = await fixture.db.query(`select r.publication_state, a.public_photo_approved,
        (select count(*)::int from finn.report_outbox where report_id=r.id) as events
        from finn.reports r join finn.report_media a on a.report_id=r.id where r.id=$1`, [saved.id])
      assert.equal(audit.rows[0].publication_state, scenario === 'withdrawn' ? 'withdrawn' : 'held')
      assert.equal(audit.rows[0].public_photo_approved, false)
      assert.equal(audit.rows[0].events, 0)
    }
  } finally { await fixture.close() }
})
