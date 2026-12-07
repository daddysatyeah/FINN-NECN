import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { after, before, test } from 'node:test'
import { crc32 } from 'node:zlib'
import { PGlite } from '@electric-sql/pglite'
import sharp from 'sharp'
import { createApp } from '../server/app.ts'
import { cloudinaryPrivate, supabaseGoogle, turnstile } from '../server/providers.ts'
import { createStore } from '../server/store.ts'
import { IMAGE_MAX_BYTES } from '../shared/phase-02.ts'

const owners = {
  'first-code': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'second-code': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'third-code': 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
}
const db = new PGlite()
const database = { transaction: (work) => db.transaction(work) }
const store = createStore(database)
const mediaObjects = new Map()
let failUpload = false
let failDeletion = false
const provider = {
  async upload(key, bytes) {
    mediaObjects.set(key, Buffer.from(bytes))
    if (failUpload) throw new Error('Synthetic upload failure after storing an object')
  },
  async download(key) {
    const bytes = mediaObjects.get(key)
    if (!bytes) throw new Error('Synthetic missing object')
    return bytes
  },
  async remove(key) {
    if (failDeletion) throw new Error('Synthetic object service outage')
    mediaObjects.delete(key)
  },
}
const google = {
  async start() {
    return { url: 'https://fixture.supabase.co/auth/v1/authorize?provider=google', storage: { fixture: 'verifier' } }
  },
  async exchange(code, storage) {
    const user = Object.hasOwn(owners, code) ? owners[code] : null
    if (!user || storage.fixture !== 'verifier') return null
    return { user, expiresAt: Date.now() + 3_600_000 }
  },
}

let origin
let server
let first
let second
let third
let png

before(async () => {
  await db.exec(await readFile(new URL('../db/migrations/0001_phase_02_foundation.sql', import.meta.url), 'utf8'))
  const { rows } = await db.query('select version() as version')
  assert.match(rows[0].version, /PostgreSQL/)
  console.log(`Integration database engine: ${rows[0].version.split(' on ')[0]}`)
  await db.exec(`create role finn_test_login login noinherit; grant finn_runtime to finn_test_login;
    create role finn_test_data_api nologin;`)
  const dataApi = await db.query("select has_schema_privilege('finn_test_data_api', 'finn', 'usage') as allowed")
  assert.equal(dataApi.rows[0].allowed, false)
  await db.query('insert into finn.profiles (user_id, full_name, roll_number) values ($1, $2, $3)',
    [owners['second-code'], 'Second Fixture', 'TEST-B'])
  await db.exec("insert into finn.campuses (slug, name) values ('other-campus', 'Fixture campus')")
  for (const [campus, slug, state, name] of [
    ['necn', 'fixture-visible', 'published', 'Fixture calculator'],
    ['necn', 'fixture-held', 'held', 'Held fixture'],
    ['other-campus', 'fixture-elsewhere', 'published', 'Other campus fixture'],
  ]) {
    await db.query(`insert into finn.reports (owner_id, campus_slug, public_slug, kind, name, location, custody, publication_state)
      values ($1, $2, $3, 'found', $4, 'Fixture room', 'Fixture office', $5)`,
    [owners['second-code'], campus, slug, name, state])
  }
  await db.exec(`insert into finn.report_secrets (report_id, identifying_detail)
    select id, 'SYNTHETIC_PRIVATE_DETAIL' from finn.reports where public_slug = 'fixture-visible'`)
  await db.exec('set session authorization finn_test_login')
  await assert.rejects(db.query('select * from finn.sessions'), /permission denied/)

  png = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#ff3929' } }).png().toBuffer()
  await new Promise((resolve) => {
    server = createServer()
    server.listen(0, '127.0.0.1', () => {
      origin = `http://127.0.0.1:${server.address().port}`
      server.on('request', createApp({
        origin: new URL(origin), store, google, media: provider, rateSecret: Buffer.alloc(32, 12),
        turnstileSiteKey: 'synthetic-site-key',
        verifyChallenge: async (token, action) => token.startsWith(`fixture-${action}-`),
        servePage: (_url, _request, response) => response.writeHead(404).end(),
      }))
      resolve()
    })
  })
})

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve))
  await db.close()
})

function call(path, { method = 'GET', cookie, headers, body } = {}) {
  return fetch(origin + path, {
    method, body, redirect: 'manual',
    headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...headers },
  })
}

function cookie(response, name) {
  const line = response.headers.getSetCookie().find((entry) => entry.startsWith(name + '='))
  assert.ok(line && line.includes('HttpOnly') && line.includes('SameSite=Lax'), 'Expected protected cookie attributes')
  return line.split(';', 1)[0]
}

async function login(code, next = '/profile') {
  const start = await call('/api/auth/google?' + new URLSearchParams({ next }), { method: 'POST' })
  assert.equal(start.status, 200)
  const flow = cookie(start, 'finn_oauth')
  assert.equal(new URL((await start.json()).url).pathname, '/auth/v1/authorize')
  const callback = await call(`/api/auth/callback?code=${code}`, { cookie: flow })
  assert.equal(callback.status, 303)
  const session = cookie(callback, 'finn_session')
  assert.ok(!session.includes('verifier') && !session.includes(code), 'Client receives an opaque session only')
  return { session, flow, location: callback.headers.get('location') }
}

function save(cookieValue, name, roll, token, extra = {}) {
  return call('/api/me/profile', {
    method: 'PUT', cookie: cookieValue, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: name, rollNumber: roll, challengeToken: token, ...extra }),
  })
}

function upload(bytes, token, cookieValue = first, type = 'image/png') {
  return call('/api/media/stage', { method: 'POST', cookie: cookieValue, body: bytes,
    headers: { 'Content-Type': type, 'X-Finn-Turnstile': token } })
}

test('guest only sees published same-campus reports without evidence or identifiers', async () => {
  const response = await call('/api/found')
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.items.map((report) => report.slug), ['fixture-visible'])
  const keys = Object.keys(body.items[0]).sort()
  assert.deepEqual(keys, ['createdAt', 'custody', 'description', 'kind', 'location', 'name', 'recoveryState', 'slug'])
  assert.equal((await call('/api/public/reports/fixture-held')).status, 404)
  assert.equal((await call('/api/public/reports/fixture-elsewhere')).status, 404)
  assert.equal((await call('/api/public/reports/fixture-visible')).status, 200)
  assert.deepEqual(await (await call('/api/session')).json(), { kind: 'guest' })
  assert.equal((await save(undefined, 'First Fixture', 'TEST-A', 'fixture-profile-guest')).status, 401)
  assert.equal((await upload(png, 'fixture-media-guest', null)).status, 401)
})

test('PKCE flow binding, allowed return paths, opaque session and session replay handling', async () => {
  const missing = await call('/api/auth/callback?code=first-code')
  assert.equal(missing.headers.get('location'), '/profile?auth=failed')
  const flow = await login('first-code', '/lost')
  assert.equal(flow.location, '/profile')
  first = flow.session
  const repeat = await call('/api/auth/callback?code=first-code', { cookie: flow.flow })
  assert.equal(repeat.headers.get('location'), '/profile?auth=failed')
  assert.ok(repeat.headers.getSetCookie().every((item) => !item.startsWith('finn_session=')))
  const returning = await login('second-code', 'https://fixture.invalid/')
  assert.equal(returning.location, '/profile')
  second = returning.session
  third = (await login('third-code')).session
  const me = await (await call('/api/session', { cookie: first })).json()
  assert.equal(me.nextPath, '/lost')
  assert.equal(me.profile, null)
})

test('profile create, read and update persist, with CSRF, replay and role rejection', async () => {
  const invalidOrigin = await call('/api/me/profile', { method: 'PUT', cookie: first, headers: { Origin: 'https://fixture.invalid' } })
  assert.equal(invalidOrigin.status, 403)
  const access = await upload(png, 'fixture-media-before-onboarding')
  assert.equal(access.status, 403)
  assert.equal((await save(first, 'First Fixture', 'TEST-A', 'fixture-profile-a', { role: 'admin' })).status, 400)
  assert.equal((await save(first, 'First Fixture', 'TEST-A', 'fixture-invalid-token')).status, 400)
  const saved = await save(first, 'First Fixture', 'TEST-A', 'fixture-profile-a')
  assert.equal(saved.status, 200)
  assert.deepEqual(await saved.json(), { fullName: 'First Fixture', rollNumber: 'TEST-A', campusVerified: false })
  const replay = await save(first, 'Changed Fixture', 'TEST-A', 'fixture-profile-a')
  assert.equal(replay.status, 400)
  assert.equal((await save(first, 'First Updated', 'TEST-A-2', 'fixture-profile-b')).status, 200)
  const reload = await (await call('/api/session', { cookie: first })).json()
  assert.equal(reload.profile.fullName, 'First Updated')
  assert.equal(reload.profile.campusVerified, false)
  assert.equal((await (await call('/api/session', { cookie: second })).json()).profile.fullName, 'Second Fixture')
  assert.equal((await (await call('/api/session', { cookie: third })).json()).profile, null)
})

test('PostgreSQL roles deny cross-account reads and writes, private evidence, and account-state changes', async () => {
  await db.transaction(async (tx) => {
    await tx.exec('set local role finn_member')
    await tx.query("select set_config('finn.actor_id', $1, true)", [owners['first-code']])
    assert.equal((await tx.query('select full_name from finn.profiles')).rows.length, 1)
    assert.equal((await tx.query('select full_name from finn.profiles where user_id = $1', [owners['second-code']])).rows.length, 0)
    assert.equal((await tx.query("update finn.profiles set full_name = 'No' where user_id = $1", [owners['second-code']])).affectedRows, 0)
    assert.equal((await tx.query('select * from finn.report_secrets')).rows.length, 0)
  })
  await assert.rejects(db.transaction(async (tx) => {
    await tx.exec('set local role finn_guest')
    await tx.query('select owner_id from finn.reports')
  }), /permission denied/)
  await assert.rejects(db.transaction(async (tx) => {
    await tx.exec('set local role finn_member')
    await tx.query("select set_config('finn.actor_id', $1, true)", [owners['first-code']])
    await tx.query('update finn.profiles set restricted_until = now()')
  }), /permission denied/)
  assert.equal((await call('/api/me/profile?user_id=' + owners['second-code'], { cookie: first })).status, 404)
})

function exactLimitPng() {
  const data = Buffer.alloc(IMAGE_MAX_BYTES - png.length - 12, 0x61)
  data.write('Fixture', 0)
  data[7] = 0
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const type = Buffer.from('tEXt')
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([type, data])))
  return Buffer.concat([png.subarray(0, -12), length, type, data, checksum, png.subarray(-12)])
}

test('private image staging validates exact size and type, re-encodes and enforces ownership', async () => {
  const atLimit = exactLimitPng()
  assert.equal(atLimit.length, 5_000_000)
  const overLimit = await new Promise((resolve, reject) => {
    const outgoing = httpRequest(origin + '/api/media/stage', {
      method: 'POST',
      headers: { Origin: origin, Cookie: first, 'Content-Type': 'image/png', 'Content-Length': IMAGE_MAX_BYTES + 1 },
    }, (response) => { response.resume(); resolve(response.statusCode) })
    outgoing.once('error', reject)
    outgoing.flushHeaders()
  })
  assert.equal(overLimit, 413)
  assert.equal((await upload(png, 'fixture-media-bad-type', first, 'image/svg+xml')).status, 415)
  assert.equal((await upload(png, 'fixture-media-wrong', first, 'image/jpeg')).status, 400)

  const staged = await upload(atLimit, 'fixture-media-valid')
  assert.equal(staged.status, 201)
  const { url, id } = await staged.json()
  assert.equal(url, `/api/media/${id}`)
  assert.equal(mediaObjects.size, 1)
  const privateImage = await call(url, { cookie: first })
  assert.equal(privateImage.status, 200)
  assert.equal(privateImage.headers.get('cache-control'), 'private, no-store')
  const metadata = await sharp(Buffer.from(await privateImage.arrayBuffer())).metadata()
  assert.equal(metadata.format, 'webp')
  assert.ok(!metadata.exif && !metadata.xmp && !metadata.comments)
  assert.equal((await call(url)).status, 401)
  assert.equal((await call(url, { cookie: second })).status, 404)
  assert.equal((await call(url, { cookie: third })).status, 404)
  assert.equal((await call(url, { method: 'DELETE', cookie: second })).status, 404)
  assert.deepEqual(await (await call('/api/media', { cookie: second })).json(), { items: [] })
  assert.equal((await call(url, { method: 'DELETE', cookie: first })).status, 204)
  assert.equal((await call(url, { cookie: first })).status, 404)
  assert.equal(mediaObjects.size, 0)
})

test('chunked body over the byte limit is rejected without storing media', async () => {
  const result = await new Promise((resolve, reject) => {
    const outgoing = httpRequest(origin + '/api/media/stage', {
      method: 'POST',
      headers: { Origin: origin, Cookie: first, 'Content-Type': 'image/png', 'X-Finn-Turnstile': 'fixture-media-chunked' },
    }, (response) => { response.resume(); resolve(response.statusCode) })
    outgoing.once('error', reject)
    outgoing.write(Buffer.alloc(IMAGE_MAX_BYTES - 1))
    outgoing.end(Buffer.alloc(2))
  })
  assert.equal(result, 413)
  assert.equal(mediaObjects.size, 0)
})

test('ambiguous upload cleanup and retryable deletion keep failed media private', async () => {
  failUpload = true
  const failed = await upload(png, 'fixture-media-upload-failed')
  failUpload = false
  assert.equal(failed.status, 502)
  assert.equal(mediaObjects.size, 0)
  assert.deepEqual(await (await call('/api/media', { cookie: first })).json(), { items: [] })

  const staged = await upload(png, 'fixture-media-delete-failed')
  assert.equal(staged.status, 201)
  const { url } = await staged.json()
  failDeletion = true
  assert.equal((await call(url, { method: 'DELETE', cookie: first })).status, 503)
  assert.equal((await call(url, { cookie: first })).status, 404)
  failDeletion = false
  assert.equal((await call(url, { method: 'DELETE', cookie: first })).status, 204)
  assert.equal(mediaObjects.size, 0)
})

test('rate counters and challenge replay controls allow only atomic winners', async () => {
  const hits = await Promise.all(Array.from({ length: 10 }, () => store.rate('synthetic-concurrency', 60, 3)))
  assert.equal(hits.filter(Boolean).length, 3)
  const replays = await Promise.all(Array.from({ length: 7 }, () => store.useChallenge('synthetic-single-use')))
  assert.equal(replays.filter(Boolean).length, 1)
  for (let attempt = 0; attempt < 8; attempt++) {
    await save(first, 'First Updated', 'TEST-A', 'fixture-invalid-rate')
  }
  assert.equal((await save(first, 'First Updated', 'TEST-A', 'fixture-profile-over-budget')).status, 429)
})

test('logout revokes the server-side session, and expired sessions never authenticate', async () => {
  const logout = await call('/api/auth/logout', { method: 'POST', cookie: first })
  assert.equal(logout.status, 204)
  assert.ok(logout.headers.getSetCookie().some((line) => line.includes('Max-Age=0')))
  assert.equal((await call('/api/media', { cookie: first })).status, 401)
  const expired = Buffer.alloc(32, 21).toString('base64url')
  await store.saveSession(expired, owners['first-code'], '/profile', new Date(Date.now() - 1000), null)
  assert.deepEqual(await (await call('/api/session', { cookie: `finn_session=${expired}` })).json(), { kind: 'guest' })
})

test('Siteverify rejects a failed, missing, wrong-host, wrong-action or expired result', async () => {
  const valid = { success: true, hostname: 'test.invalid', action: 'profile', challenge_ts: new Date().toISOString() }
  const validate = (shape) => turnstile('synthetic-test-secret', 'test.invalid', async (url, options) => {
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
    assert.equal(options.body.get('response'), 'synthetic-challenge')
    return Response.json(shape)
  })('synthetic-challenge', 'profile')
  assert.equal(await validate(valid), true)
  for (const value of [{ ...valid, success: false }, { ...valid, hostname: 'elsewhere.invalid' },
    { ...valid, action: undefined }, { ...valid, action: 'media' },
    { ...valid, challenge_ts: new Date(Date.now() - 301_000).toISOString() }]) {
    assert.equal(await validate(value), false)
  }
})

test('Supabase SDK adapter generates a Google PKCE request and verifies the exchanged identity', async () => {
  const user = { id: owners['first-code'], identities: [{ provider: 'google' }] }
  const seen = []
  const auth = supabaseGoogle('https://fixture.supabase.co', 'synthetic-publishable', async (resource, options) => {
    const url = new URL(String(resource))
    seen.push(url.pathname)
    assert.equal(url.origin, 'https://fixture.supabase.co')
    if (url.pathname.endsWith('/token')) {
      assert.equal(url.searchParams.get('grant_type'), 'pkce')
      const input = JSON.parse(options.body)
      assert.equal(input.auth_code, 'synthetic-code')
      assert.ok(input.code_verifier.length >= 43)
      return Response.json({ user, access_token: 'synthetic-access', refresh_token: 'synthetic-refresh',
        token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600 })
    }
    assert.equal(url.pathname, '/auth/v1/user')
    return Response.json(user)
  })
  const start = await auth.start('http://127.0.0.1:4174/api/auth/callback')
  const target = new URL(start.url)
  assert.equal(target.searchParams.get('provider'), 'google')
  assert.equal(target.searchParams.get('code_challenge_method'), 's256')
  assert.ok(!start.url.includes('code_verifier'))
  assert.equal((await auth.exchange('synthetic-code', start.storage)).user, owners['first-code'])
  assert.deepEqual(seen, ['/auth/v1/token', '/auth/v1/user'])
})

test('Cloudinary adapter signs authenticated storage requests and rejects an unexpected delivery length', async () => {
  const key = 'finn-phase02/synthetic'
  const bytes = new Uint8Array([1, 2, 3])
  const seen = []
  const storage = cloudinaryPrivate('test-cloud', 'synthetic-key', 'synthetic-signing-secret', async (input, options) => {
    const url = new URL(input)
    assert.equal(url.origin, 'https://api.cloudinary.com')
    assert.equal(options.redirect, 'error')
    const operation = url.pathname.split('/').at(-1)
    seen.push(operation)
    const params = operation === 'download' ? url.searchParams : options.body
    assert.equal(params.get('public_id'), key)
    assert.equal(params.get('type'), 'authenticated')
    const fields = [...params].filter(([name]) => !['signature', 'file', 'api_key'].includes(name))
      .sort(([left], [right]) => left.localeCompare(right)).map(([name, value]) => `${name}=${value}`).join('&')
    assert.ok(params.get('signature') === createHash('sha256').update(fields + 'synthetic-signing-secret').digest('hex'))
    if (operation === 'upload') return Response.json({ public_id: key, type: 'authenticated', format: 'webp', bytes: 3 })
    if (operation === 'download') return new Response(bytes)
    return Response.json({ result: 'ok' })
  })
  await storage.upload(key, bytes)
  assert.deepEqual([...await storage.download(key, 3)], [1, 2, 3])
  await assert.rejects(storage.download(key, 2), /length/)
  await storage.remove(key)
  assert.deepEqual(seen, ['upload', 'download', 'download', 'destroy'])
})
