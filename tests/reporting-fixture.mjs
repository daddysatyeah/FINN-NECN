import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import sharp from 'sharp'
import { createApp } from '../server/app.ts'
import { servePage } from '../server/static.ts'
import { createStore } from '../server/store.ts'
import { createPreviewTurnstile, previewTurnstileSiteKey, previewTurnstileToken } from './preview-turnstile.mjs'

export const accounts = {
  a: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  b: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  c: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
}
export const localReviewer = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

export async function samplePhoto() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="360" viewBox="0 0 520 360">
    <rect width="520" height="360" fill="#e0dcd3"/>
    <g transform="translate(171 27) rotate(-9 89 155)">
      <rect x="4" y="5" width="178" height="309" rx="15" fill="#6c6a63"/>
      <rect width="178" height="309" rx="15" fill="#2c3032"/>
      <rect x="16" y="25" width="146" height="58" rx="6" fill="#a6b3a1"/>
      <text x="115" y="60" font-family="sans-serif" font-size="27" fill="#272c27">42</text>
      <g fill="#c1c3bd">
        ${Array.from({ length: 24 }, (_, n) => `<rect x="${18 + 36 * (n % 4)}" y="${107 + 30 * Math.floor(n / 4)}" width="28" height="21" rx="4"/>`).join('')}
      </g>
    </g></svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

export async function startReportingFixture({ matching = false, recovery = false, activity = false, localReview = false,
  driver, pushPublicKey, supportProvider, pageProvider = servePage, port = 0, previewTurnstile = false } = {}) {
  activity ||= localReview
  const db = driver ?? new PGlite()
  const objects = new Map()
  let failAt = 0
  let uploads = 0
  const database = {
    transaction: (work) => db.transaction(async (tx) => {
      await tx.exec('set local role finn_reporting_test')
      return work(tx)
    }),
  }
  const store = createStore(database)
  const localChallenge = previewTurnstile ? createPreviewTurnstile() : undefined
  const challengeToken = () => localChallenge ? previewTurnstileToken : `report-fixture-${randomUUID()}`
  await db.exec(await readFile(new URL('../db/migrations/0001_phase_02_foundation.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../db/migrations/0002_phase_03_reporting.sql', import.meta.url), 'utf8'))
  if (matching || recovery || activity) {
    for (const migration of ['0003_phase_04_matching.sql', '0004_phase_041_match_evidence.sql', '0005_phase_042_match_review.sql']) {
      await db.exec(await readFile(new URL('../db/migrations/' + migration, import.meta.url), 'utf8'))
    }
  }
  if (recovery || activity) await db.exec(await readFile(new URL('../db/migrations/0006_phase_05_recovery.sql', import.meta.url), 'utf8'))
  if (activity) await db.exec(await readFile(new URL('../db/migrations/0007_phase_06_campus_activity.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../db/migrations/0008_phase_07_moderation.sql', import.meta.url), 'utf8'))
  if (matching || recovery || activity) await db.exec(await readFile(new URL('../db/migrations/0009_phase_09_matching_policy.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../db/migrations/0010_phase_092_photo_review.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../db/migrations/0023_phase_exhibition_auto_clear.sql', import.meta.url), 'utf8'))
  if (recovery || activity) await db.exec(await readFile(new URL('../db/migrations/0011_phase_092_safe_withdrawal.sql', import.meta.url), 'utf8'))
  if (activity) {
    await db.exec(await readFile(new URL('../db/migrations/0012_phase_092_withdrawal_notice.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../db/migrations/0013_phase_0921_local_review.sql', import.meta.url), 'utf8'))
  }
  await db.exec(await readFile(new URL('../db/migrations/0014_phase_093_linked_reports.sql', import.meta.url), 'utf8'))
  if (recovery || activity) await db.exec(await readFile(new URL('../db/migrations/0015_phase_093_private_recovery.sql', import.meta.url), 'utf8'))
  if (activity) await db.exec(await readFile(new URL('../db/migrations/0016_phase_093_impact.sql', import.meta.url), 'utf8'))
  if (matching || recovery || activity) await db.exec(await readFile(new URL('../db/migrations/0017_phase_093_match_inspection.sql', import.meta.url), 'utf8'))
  if (activity) await db.exec(await readFile(new URL('../db/migrations/0019_phase_094a_graduation_avatars.sql', import.meta.url), 'utf8'))
  if (activity) await db.exec(await readFile(new URL('../db/migrations/0020_phase_094b_hero_cards.sql', import.meta.url), 'utf8'))
  await db.exec('create role finn_reporting_test login noinherit; grant finn_runtime to finn_reporting_test')
  for (const [label, account] of Object.entries(accounts)) {
    await store.saveProfile(account, `Fixture Student ${label.toUpperCase()}`, `REPORT-TEST-${label.toUpperCase()}`)
  }
  if (localReview) {
    await db.exec('grant finn_local_reviewer to finn_reporting_test')
    await store.saveProfile(localReviewer, 'Fixture Photo Reviewer', 'REPORT-TEST-REVIEWER')
    await db.query("insert into finn.local_reviewers (actor_id,expires_at) values ($1,now()+interval '1 hour')", [localReviewer])
  }
  const server = createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  const handle = createApp({
    origin: new URL(origin), store: localChallenge ? {
      ...store, useChallenge: (token) => store.useChallenge(localChallenge.replayKey(token)),
    } : store, servePage: pageProvider,
    turnstileSiteKey: localChallenge ? previewTurnstileSiteKey : 'reporting-fixture-site', pushPublicKey, supportProvider,
    localReview: localReview ? true : undefined,
    rateSecret: Buffer.alloc(32, 21),
    // The fixture issues test sessions directly. Google OAuth stays disabled.
    google: { async start() { throw new Error('OAuth is disabled in the reporting fixture') }, async exchange() { return null } },
    verifyChallenge: localChallenge?.verify ?? (async (token, action) => (action === 'report' ||
      ((recovery || activity) && ['claim', 'custody'].includes(action))) && token.startsWith('report-fixture-')),
    media: {
      async upload(key, bytes) {
        objects.set(key, Buffer.from(bytes))
        uploads += 1
        if (uploads === failAt) throw new Error('Isolated synthetic upload fault')
      },
      async download(key) {
        const bytes = objects.get(key)
        if (!bytes) throw new Error('Fixture image unavailable')
        return bytes
      },
      async remove(key) { objects.delete(key) },
    },
  })
  server.on('request', (request, response) => {
    if (localChallenge) localChallenge.run(request, () => { void handle(request, response) })
    else void handle(request, response)
  })

  return {
    db, database, origin, objects, store, challengeToken,
    async session(account) {
      const token = randomBytes(32).toString('base64url')
      await store.saveSession(token, account, '/profile', new Date(Date.now() + 3_600_000), null)
      return token
    },
    async submit(session, input, photos = []) {
      const key = randomUUID()
      const response = await fetch(origin + '/api/reports', {
        method: 'POST', body: reportBody(input, photos),
        headers: { Origin: origin, Cookie: `finn_session=${session}`, 'Idempotency-Key': key,
          'X-Finn-Turnstile': challengeToken() },
      })
      if (response.status !== 201) throw new Error(`Fixture report returned ${response.status}`)
      const { rows } = await db.query('select report_id from finn.report_submissions where idempotency_key=$1', [key])
      return { id: rows[0].report_id, key, receipt: await response.json() }
    },
    failUploadAfter(offset) { failAt = uploads + offset },
    clearCounters() { return db.exec('delete from finn.rate_counters') },
    async allowFixturePublication(key, { photo = false } = {}) {
      return db.transaction(async (tx) => {
        const { rows } = await tx.query(`select r.id,r.public_slug from finn.reports r
          join finn.report_submissions s on s.report_id = r.id where s.idempotency_key = $1`, [key])
        if (rows.length !== 1) throw new Error('Isolated publication requires exactly one fixture report')
        if (photo) await tx.query('update finn.report_media set public_photo_approved = true where report_id = $1 and ordinal = 0', [rows[0].id])
        await tx.query("update finn.reports set publication_state = 'published' where id = $1", [rows[0].id])
        return rows[0].public_slug
      })
    },
    async close() {
      await new Promise((resolve) => server.close(resolve))
      await db.close()
    },
  }
}

export function reportInput(kind, fields = {}) {
  return { kind, name: '', description: '', location: '', custody: '', privateDetail: '', ...fields }
}

export function reportBody(input, photos = []) {
  const body = new FormData()
  body.set('report', JSON.stringify(input))
  for (const [index, photo] of photos.entries()) {
    const jpeg = photo[0] === 0xff && photo[1] === 0xd8
    body.append('photo', new Blob([photo], { type: jpeg ? 'image/jpeg' : 'image/png' }), `fixture-${index}.${jpeg ? 'jpg' : 'png'}`)
  }
  return body
}
