import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { accounts, startReportingFixture } from './reporting-fixture.mjs'
import { decodeQrImage } from '../server/signature-qr.ts'

test('overlapping FINN Tag previews and downloads share rendering without bypassing ownership', async () => {
  const fixture = await startReportingFixture({ activity: true })
  try {
    await fixture.db.exec(await readFile(new URL('../db/migrations/0021_phase_096_personal_tags.sql', import.meta.url), 'utf8'))
    const session = await fixture.session(accounts.a)
    const headers = { Cookie: `finn_session=${session}` }
    const root = fixture.origin + '/api/me/tags'
    const created = await fetch(root, {
      method: 'POST', headers: { ...headers, Origin: fixture.origin, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ label: 'Fixture tag' }),
    })
    assert.equal(created.status, 201)
    const list = await fetch(root, { headers })
    assert.equal(list.status, 200)
    const { items } = await list.json()
    const url = root + '/' + items[0].id + '/art?edition=mono&style=compact'
    const responses = await Promise.all([
      fetch(url, { headers }),
      fetch(url + '&download=1', { headers }),
      fetch(url + '&format=svg&download=1', { headers }),
    ])
    for (const response of responses) assert.equal(response.status, 200)
    assert.match(responses[1].headers.get('content-disposition'), /FINN-tag-compact\.png/)
    assert.match(responses[2].headers.get('content-type'), /image\/svg\+xml/)
    const [preview, download, svg] = await Promise.all(responses.map(async (response) => Buffer.from(await response.arrayBuffer())))
    assert.deepEqual(preview, download)
    const decoded = await decodeQrImage(download)
    assert.equal(decoded.jsQR, decoded.zxing)
    assert.match(decoded.jsQR, /\/tag\/[A-Za-z0-9_-]{24}$/)
    assert.match(svg.toString(), /<svg/)
    const other = await fixture.session(accounts.b)
    const denied = await fetch(url, { headers: { Cookie: `finn_session=${other}` } })
    assert.equal(denied.status, 404)
    await denied.arrayBuffer()
  } finally { await fixture.close() }
})
