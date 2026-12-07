import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { createApp } from '../server/app.ts'
import { clientAddress } from '../server/ingress.ts'
import { supabaseGoogle } from '../server/providers.ts'
import { openRenewal, sealRenewal } from '../server/session-renewal.ts'
import { createStore, digest } from '../server/store.ts'

const renewalKey = randomBytes(32)
const proxyKey = randomBytes(32)
const user = randomUUID()
const nextRefresh = 'fixture-refresh-generation-2'
let db, store, server, origin, providerRenew, calls = 0

before(async () => {
  db = new PGlite()
  for (const name of ['0001_phase_02_foundation.sql', '0022_phase_101_session_renewal.sql']) {
    await db.exec(await readFile(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8'))
  }
  await db.exec('create role fixture_runtime noinherit; grant finn_runtime to fixture_runtime')
  store = createStore({ transaction: (work) => db.transaction(async (sql) => {
    await sql.exec('set local session authorization fixture_runtime')
    return work(sql)
  }) })
  server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  server.on('request', createApp({ origin: new URL(origin), store, rateSecret: randomBytes(32), renewalKey, proxyKey,
    google: {
      start: async () => ({ url: 'https://example.invalid/authorize', storage: { verifier: 'fixture' } }),
      exchange: async (_, __, retain) => ({ user, expiresAt: Date.now() + 3600_000,
        ...(retain ? { refreshToken: 'fixture-refresh-generation-1' } : {}) }),
      renew: async (value) => { calls++; return providerRenew(value) },
    },
    media: {}, verifyChallenge: async () => false, turnstileSiteKey: 'fixture', servePage: async () => {},
  }))
})

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve))
  await db?.close()
})

function request(path, { token, method = 'GET', headers = {}, body } = {}) {
  return fetch(origin + path, { method, redirect: 'manual', headers: {
    Origin: origin, 'X-Finn-Proxy-Auth': proxyKey.toString('base64url'), 'X-Finn-Client-IP': '192.0.2.10',
    ...(token ? { Cookie: `finn_session=${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers,
  }, body: body && JSON.stringify(body) })
}

const renew = (token, headers) => request('/api/auth/renew', { method: 'POST', token, headers })

function inspectRenewal(token) {
  return db.transaction(async (sql) => {
    await sql.exec('set local role finn_service')
    return (await sql.query('select sealed_token, lease_id from finn.session_renewals where session_hash=$1', [digest(token)])).rows[0]
  })
}

async function session({ ttl = 5 * 60_000, hard = 4 * 3600_000, refresh = 'fixture-refresh-generation-1' } = {}) {
  const token = randomBytes(32).toString('base64url')
  await store.saveSession(token, user, '/profile', new Date(Date.now() + ttl), null,
    refresh ? { sealed: sealRenewal(renewalKey, token, refresh), hardExpiry: new Date(Date.now() + hard) } : undefined)
  return token
}

test('trusted ingress uses separate rate buckets and ignores external forwarding metadata', async () => {
  const ask = (headers) => request('/api/support/ask', { method: 'POST', headers,
    body: { question: 'How do I report an item?', context: null } })
  for (let i = 0; i < 6; i++) assert.equal((await ask({ 'X-Forwarded-For': `198.51.100.${i}` })).status, 200)
  assert.equal((await ask({ 'X-Forwarded-For': '203.0.113.1' })).status, 429)
  assert.equal((await ask({ 'X-Finn-Client-IP': '192.0.2.20' })).status, 200)
  for (const headers of [
    { 'X-Finn-Proxy-Auth': '' }, { 'X-Finn-Proxy-Auth': randomBytes(32).toString('base64url') },
    { 'X-Finn-Client-IP': '192.0.2.20, 198.51.100.2' }, { 'X-Finn-Client-IP': 'fe80::1%eth0' },
  ]) assert.equal((await ask(headers)).status, 403)
  assert.throws(() => clientAddress({ socket: { remoteAddress: '192.0.2.10' }, headersDistinct: {} }, proxyKey), { status: 403 })
  assert.equal(clientAddress({ socket: { remoteAddress: '::ffff:192.0.2.10' }, headersDistinct: {} }), '192.0.2.10')
})

test('OAuth callback keeps the refresh token encrypted and out of its response', async () => {
  const start = await request('/api/auth/google', { method: 'POST' })
  assert.equal(start.status, 200)
  const flow = start.headers.getSetCookie()[0].split(';')[0]
  const callback = await request('/api/auth/callback?code=fixture', { headers: { Cookie: flow } })
  assert.equal(callback.status, 303)
  const cookie = callback.headers.getSetCookie().find((value) => value.startsWith('finn_session='))
  assert.match(cookie, /HttpOnly; SameSite=Lax/)
  assert.doesNotMatch(cookie, /fixture-refresh/)
  const token = cookie.split(';')[0].slice('finn_session='.length)
  const row = await inspectRenewal(token)
  assert.doesNotMatch(row.sealed_token, /fixture-refresh/)
  assert.equal(openRenewal(renewalKey, token, row.sealed_token), 'fixture-refresh-generation-1')
  assert.throws(() => openRenewal(renewalKey, randomBytes(32).toString('base64url'), row.sealed_token))
})

test('session renewal serializes simultaneous requests and stores one rotated generation', async () => {
  const token = await session()
  const initial = await store.session(token)
  let entered, release
  const gate = new Promise((resolve) => { entered = resolve })
  providerRenew = async (value) => {
    assert.equal(value, 'fixture-refresh-generation-1')
    entered()
    await new Promise((resolve) => { release = resolve })
    return { user, expiresAt: Date.now() + 3600_000, refreshToken: nextRefresh }
  }
  const before = calls
  const first = renew(token)
  await gate
  assert.equal((await renew(token)).status, 409)
  release()
  assert.equal((await first).status, 200)
  assert.equal(calls - before, 1)
  assert.ok((await store.session(token)).expires_at > initial.expires_at)
  assert.equal((await renew(token)).status, 200)
  assert.equal(calls - before, 1)
  const row = await inspectRenewal(token)
  assert.equal(row.lease_id, null)
  assert.equal(openRenewal(renewalKey, token, row.sealed_token), nextRefresh)
})

test('logout wins over in-flight renewal and prevents any session resurrection', async () => {
  const token = await session()
  let entered, release
  const gate = new Promise((resolve) => { entered = resolve })
  providerRenew = async () => {
    entered()
    await new Promise((resolve) => { release = resolve })
    return { user, expiresAt: Date.now() + 3600_000, refreshToken: nextRefresh }
  }
  const first = renew(token)
  await gate
  assert.equal((await request('/api/auth/logout', { method: 'POST', token })).status, 204)
  release()
  assert.equal((await first).status, 401)
  assert.equal(await store.session(token), null)
  assert.equal(await inspectRenewal(token), undefined)
})

test('renewal rejects wrong origins, identity changes, provider ambiguity, expired and legacy sessions', async () => {
  const token = await session()
  assert.equal((await renew(token, { Origin: 'https://example.invalid' })).status, 403)
  assert.equal((await renew()).status, 401)
  assert.equal((await renew(await session({ ttl: -30_000 }))).status, 401)
  assert.equal((await renew(await session({ refresh: null }))).status, 204)
  const hard = await session({ hard: 12 * 60_000 })
  providerRenew = async () => ({ user, expiresAt: Date.now() + 3600_000, refreshToken: nextRefresh })
  const capped = await renew(hard)
  assert.equal(capped.status, 200)
  assert.deepEqual(await capped.json(), { renewAt: null })
  assert.equal((await renew(hard)).status, 204)
  providerRenew = async () => ({ user: randomUUID(), expiresAt: Date.now() + 3600_000, refreshToken: nextRefresh })
  assert.equal((await renew(token)).status, 401)
  assert.equal(await store.session(token), null)
  const offline = await session()
  const before = calls
  providerRenew = async () => { throw new Error('uncertain fixture transport outcome') }
  assert.equal((await renew(offline)).status, 401)
  assert.equal((await renew(offline)).status, 401)
  assert.equal(calls - before, 1)
})

test('the Supabase refresh adapter issues one exchange and verifies the new Google identity', async () => {
  const requests = []
  let fail = false
  const auth = supabaseGoogle('https://fixture.supabase.co', 'fixture-key', async (target, options) => {
    const url = new URL(target)
    requests.push(url.pathname)
    if (url.pathname === '/auth/v1/token') {
      assert.equal(url.searchParams.get('grant_type'), 'refresh_token')
      assert.equal(JSON.parse(options.body).refresh_token, 'fixture-refresh')
      return fail ? new Response(null, { status: 503 }) : Response.json({ access_token: 'fixture-access', refresh_token: nextRefresh, expires_in: 3600 })
    }
    return Response.json({ id: user, identities: [{ provider: 'google' }] })
  })
  assert.equal((await auth.renew('fixture-refresh')).refreshToken, nextRefresh)
  fail = true
  assert.equal(await auth.renew('fixture-refresh'), null)
  assert.deepEqual(requests, ['/auth/v1/token', '/auth/v1/user', '/auth/v1/token'])
})
