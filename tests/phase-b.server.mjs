import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { generateVAPIDKeys } from 'web-push'
import { createTag, startTagFixture, tagAccounts, tagRequest } from './phase-096-fixture.mjs'
import { decodeQrImage } from '../server/signature-qr.ts'

test('portable push preflight works outside the checkout without processing jobs', () => {
  const child = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/local-worker.mjs', import.meta.url)), 'push', '--check'], {
    cwd: tmpdir(),
    env: { ...process.env, RENDER: '',
      FINN_DATABASE_URL: 'postgresql://finn_public_login.pthopcbcaqmstzvzmgnh:synthetic-test-password@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres',
      SUPABASE_CA_CERT_PATH: fileURLToPath(new URL('../certs/supabase-prod-ca-2021.crt', import.meta.url)),
      ...(() => { const pair = generateVAPIDKeys(); return {
        FINN_WEB_PUSH_PUBLIC_KEY: pair.publicKey, FINN_WEB_PUSH_PRIVATE_KEY: pair.privateKey,
      } })(), FINN_WEB_PUSH_SUBJECT: 'https://finn-necn.onrender.com',
    }, encoding: 'utf8', timeout: 15_000,
  })
  assert.equal(child.status, 0)
  assert.match(child.stdout, /No database connection, inference or delivery was attempted/)
  assert.doesNotMatch(child.stdout + child.stderr, /synthetic-test-password|postgresql:\/\//)
})

test('local workers reject staging and unsupported modes without exposing credentials', () => {
  for (const mode of ['matching', 'moderation', 'push', 'unexpected']) {
    const child = spawnSync(process.execPath, ['scripts/local-worker.mjs', mode], {
      env: { ...process.env, RENDER: '', FINN_DATABASE_URL: 'postgresql://finn_staging_login:synthetic-test-password@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres' },
      encoding: 'utf8', timeout: 15_000,
    })
    assert.equal(child.status, 1)
    assert.match(child.stderr, /Local worker configuration was rejected/)
    assert.doesNotMatch(child.stderr, /synthetic-test-password|postgresql:\/\//)
  }
})

test('private reviewer startup rejects Render and staging credentials before connecting', () => {
  for (const config of [
    { RENDER: 'true' },
    { RENDER: '', FINN_REVIEWER_DATABASE_URL: 'postgresql://finn_staging_login:synthetic-test-password@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres' },
    { RENDER: '', FINN_REVIEWER_DATABASE_URL: 'postgresql://finn_public_login.pthopcbcaqmstzvzmgnh:synthetic-test-password@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres' },
  ]) {
    const child = spawnSync(process.execPath, ['server/reviewer.ts'], {
      env: { ...process.env, ...config }, encoding: 'utf8', timeout: 15_000,
    })
    assert.equal(child.status, 1)
    assert.match(child.stderr, /Private review could not start/)
    assert.doesNotMatch(child.stderr, /synthetic-test-password|postgresql:\/\//)
  }
})

test('overlapping tag previews and downloads share validation while preserving owner checks', async () => {
  const fixture = await startTagFixture()
  try {
    const owner = await fixture.session(tagAccounts.owner)
    const other = await fixture.session(tagAccounts.other)
    const tag = await createTag(fixture, owner, 'Phase B isolated QR concurrency')
    const path = `/api/me/tags/${tag.id}/art?style=compact`
    const responses = await Promise.all([
      tagRequest(fixture, path, { session: owner }),
      tagRequest(fixture, path + '&download=1', { session: owner }),
      tagRequest(fixture, path + '&download=1&format=svg', { session: owner }),
      tagRequest(fixture, path + '&download=1', { session: owner }),
      tagRequest(fixture, path, { session: other }),
    ])
    assert.deepEqual(responses.map(response => response.status), [200, 200, 200, 200, 404])
    const target = fixture.origin + '/tag/' + await fixture.store.tagCode(tagAccounts.owner, tag.id)
    const image = Buffer.from(await responses[1].arrayBuffer())
    assert.deepEqual(await decodeQrImage(image), { jsQR: target, zxing: target })
    for (const response of responses) {
      assert.match(response.headers.get('Cache-Control'), /no-store/)
      if (!response.bodyUsed) await response.arrayBuffer()
    }
  } finally { await fixture.close() }
})
