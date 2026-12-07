import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { generateVAPIDKeys } from 'web-push'
import { accounts, reportBody, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'
import { startNativeRecoveryDb } from './native-recovery-db.mjs'
import { drainPush } from '../server/push-runner.ts'
import { configuredPush, pushRequest } from '../server/push-transport.ts'

const keys = generateVAPIDKeys()
const avatar = { skin: 'deep', hair: 'curly', glasses: 'round', outfit: 'hoodie', background: 'sage' }
let fixture, finder, claimant, third, found, linked
let guestDevice, finderDevice, claimantDevice, thirdDevice

function call(path, { session, device, method, body, origin = fixture.origin, key } = {}) {
  const headers = { Origin: origin, 'X-Finn-Turnstile': 'report-fixture-' + randomUUID() }
  if (key) headers['Idempotency-Key'] = key
  const cookies = [session && 'finn_session=' + session, device].filter(Boolean)
  if (cookies.length) headers.Cookie = cookies.join('; ')
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  return fetch(fixture.origin + path, { method: method ?? (body ? 'POST' : 'GET'), headers,
    body: body && (body instanceof FormData ? body : JSON.stringify(body)) })
}

function subscription(campus, privateUpdates) {
  const publicKey = createECDH('prime256v1').generateKeys().toString('base64url')
  return { endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(), expirationTime: null,
    keys: { p256dh: publicKey, auth: randomBytes(16).toString('base64url') }, campus, private: privateUpdates }
}

async function device(session, campus, privateUpdates) {
  const input = subscription(campus, privateUpdates)
  const response = await call('/api/push/device', { method: 'PUT', body: input, session })
  assert.equal(response.status, 200)
  const cookie = response.headers.get('set-cookie').split(';', 1)[0]
  assert.equal((await response.json()).registered.privateConnected, privateUpdates)
  return { input, cookie }
}

async function notice(session, filter = 'all') {
  const response = await call('/api/notifications?filter=' + filter, { session })
  assert.equal(response.status, 200)
  return (await response.json()).items
}

function record(claims) {
  return async (sub, payload) => { claims.push({ endpoint: sub.endpoint, payload }); return 'sent' }
}

function review(suffix, session, body) {
  return call('/api/me/found/' + found.slug + suffix, { session, body })
}

before(async () => {
  const driver = process.env.FINN_TEST_PG_BIN ? await startNativeRecoveryDb(process.env.FINN_TEST_PG_BIN) : undefined
  try { fixture = await startReportingFixture({ activity: true, driver, pushPublicKey: keys.publicKey }) }
  catch (error) { await driver?.close(); throw error }
  console.log(`Phase 06 database mode: ${driver ? 'native loopback PostgreSQL' : 'disposable PGlite'}; delivery simulated`)
  ;[finder, claimant, third] = await Promise.all(Object.values(accounts).map((actor) => fixture.session(actor)))
})
after(async () => { await fixture?.close() })

test('guest and signed-in browsers opt in separately; device ownership and endpoint allowlists are enforced', async () => {
  guestDevice = await device(null, true, false)
  finderDevice = await device(finder, true, true)
  claimantDevice = await device(claimant, false, true)
  thirdDevice = await device(third, false, true)
  const guestState = await (await call('/api/push/device', { device: guestDevice.cookie })).json()
  assert.deepEqual(guestState.registered, { campus: true, private: false, privateConnected: false })
  assert.equal(guestState.publicKey, keys.publicKey)
  assert.doesNotMatch(JSON.stringify(guestState), /endpoint|p256dh|auth|privateKey/)
  assert.equal((await call('/api/push/device', { method: 'PUT', body: subscription(false, true) })).status, 403)
  assert.equal((await call('/api/push/device', { method: 'PUT', body: finderDevice.input, session: third })).status, 409)
  assert.equal((await call('/api/push/device', { method: 'PUT', body: {
    ...subscription(true, false), endpoint: 'https://127.0.0.1/private',
  } })).status, 400)
  assert.equal((await call('/api/push/device', { method: 'DELETE', device: guestDevice.cookie, origin: 'https://fixture.invalid' })).status, 403)
  const otherSession = await (await call('/api/push/device', { device: finderDevice.cookie, session: third })).json()
  assert.equal(otherSession.registered.privateConnected, false)
  await assert.rejects(fixture.db.transaction(async (tx) => {
    await tx.exec('set local role finn_member')
    await tx.query('select endpoint from finn.push_devices')
  }), /permission denied/i)
})

test('only currently published new lost complaints reach all campus subscribers, once', async () => {
  const photo = await samplePhoto()
  const held = await fixture.submit(finder, reportInput('lost'), [photo])
  const rejected = await fixture.submit(claimant, reportInput('lost'), [photo])
  await fixture.db.query("update finn.reports set publication_state='rejected' where id=$1", [rejected.id])
  assert.deepEqual(await notice(null, 'lost'), [])
  const key = randomUUID()
  const create = () => call('/api/reports', { session: finder, key, body: reportBody(reportInput('lost', { name: 'Campus fixture calculator' })) })
  assert.equal((await create()).status, 201)
  assert.equal((await create()).status, 200)
  const withdrawn = await fixture.submit(finder, reportInput('lost', { name: 'Withdrawn fixture' }))
  await fixture.db.query("update finn.reports set publication_state='withdrawn' where id=$1", [withdrawn.id])
  const publicList = await notice(null, 'lost')
  assert.equal(publicList.length, 1)
  assert.equal(publicList[0].kind, 'lost')
  assert.deepEqual(await notice(finder, 'match'), [])
  const sent = []
  await Promise.all([drainPush(fixture.database, record(sent)), drainPush(fixture.database, record(sent))])
  await drainPush(fixture.database, record(sent))
  assert.deepEqual(sent.map((row) => row.endpoint).sort(), [finderDevice.input.endpoint, guestDevice.input.endpoint].sort())
  assert.ok(sent.every(({ payload }) => payload.path === '/reports/' + publicList[0].slug))
  assert.equal((await fixture.db.query('select count(*)::int n from finn.notice_events where report_id=$1 or report_id=$2',
    [held.id, rejected.id])).rows[0].n, 0)
})

test('claim, custody and recovery notices are private, deduplicated, and tied to real records', async () => {
  const saved = await fixture.submit(finder, reportInput('found', {
    name: 'Found fixture object', location: 'Studio', custody: 'Library', privateDetail: 'Finder secret fixture',
  }), [await samplePhoto()])
  found = { ...saved, slug: await fixture.allowFixturePublication(saved.key, { photo: true }) }
  linked = await fixture.submit(claimant, reportInput('lost', { name: 'Claimant lost fixture object' }))
  const form = new FormData()
  form.set('claim', JSON.stringify({ detail: 'Private claim fixture detail', lostSlug: linked.receipt.publicSlug }))
  const key = randomUUID()
  const submit = () => call('/api/me/found/' + found.slug + '/claims', { session: claimant, body: form, key })
  assert.equal((await submit()).status, 201)
  assert.equal((await submit()).status, 200)
  const received = await notice(finder)
  assert.equal(received.filter(({ kind }) => kind === 'claim').length, 1)
  const claimNotice = received.find(({ kind }) => kind === 'claim')
  assert.equal((await call(`/api/me/notifications/${claimNotice.id}/read`, { method: 'PUT', session: third })).status, 404)
  assert.equal((await call(`/api/me/notifications/${claimNotice.id}/read`, { method: 'PUT', session: finder })).status, 204)
  assert.equal((await notice(finder)).find(({ id }) => id === claimNotice.id).read, true)
  assert.equal((await review('/custody', undefined, { location: 'Office', note: '' })).status, 401)
  assert.equal((await call('/api/me/found/' + found.slug + '/custody', {
    session: claimant, key: randomUUID(), body: { location: 'Office', note: 'Private suggestion fixture' },
  })).status, 201)
  const panel = await (await call('/api/me/found/' + found.slug, { session: finder })).json()
  const suggestion = panel.suggestions[0].id
  assert.equal((await review(`/custody/${suggestion}/review`, finder, { action: 'accepted' })).status, 200)
  assert.equal((await review(`/custody/${suggestion}/review`, finder, { action: 'accepted' })).status, 200)
  const id = panel.claims[0].id
  const action = (session, name, version) => review(`/claims/${id}/review`, session, { action: name, version })
  assert.equal((await action(finder, 'start', 1)).status, 200)
  assert.equal((await action(finder, 'confirm', 2)).status, 200)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.recognitions')).rows[0].n, 0)
  assert.equal((await action(claimant, 'confirm', 2)).status, 200)
  assert.equal((await action(claimant, 'confirm', 2)).status, 200)
  assert.equal((await fixture.db.query('select count(*)::int n from finn.recognitions')).rows[0].n, 1)
  const kinds = async (session) => (await notice(session)).filter(({ kind }) => kind !== 'lost').map(({ kind }) => kind).sort()
  assert.deepEqual(await kinds(finder), ['claim','custody_suggested','custody_updated','handover','recovered'])
  assert.deepEqual(await kinds(claimant), ['custody_updated','handover','recovered'])
  assert.deepEqual(await kinds(third), [])
  assert.deepEqual(await kinds(null), [])
  assert.doesNotMatch(JSON.stringify(await notice(finder)), /Private claim fixture|Finder secret fixture|Private suggestion fixture/)
  const sent = []
  await drainPush(fixture.database, record(sent))
  await drainPush(fixture.database, record(sent))
  const privateUpdates = sent.filter(({ payload }) => payload.path === '/notifications')
  assert.equal(privateUpdates.filter(({ endpoint }) => endpoint === finderDevice.input.endpoint).length, 5)
  assert.equal(privateUpdates.filter(({ endpoint }) => endpoint === claimantDevice.input.endpoint).length, 3)
  assert.equal(privateUpdates.length, 8)
  assert.doesNotMatch(JSON.stringify(privateUpdates.map(({ payload }) => payload)), /secret|claim fixture|suggestion fixture|profile/i)
})

test('real counters and activity are owner-scoped; consent and seven-day expiry govern recognition', async () => {
  const overview = async (session) => (await call('/api/me/profile/overview', { session })).json()
  const saved = (session, shareHero, shareName) => call('/api/me/profile/display', {
    method: 'PUT', session, body: { avatar, shareHero, shareName },
  })
  assert.equal((await call('/api/me/profile/overview')).status, 401)
  assert.deepEqual(await overview(third), { avatar: null, shareHero: false, shareName: false, lost: 0, found: 0, recovered: 0 })
  assert.equal((await overview(finder)).found, 1)
  assert.equal((await overview(finder)).recovered, 1)
  assert.equal((await overview(claimant)).recovered, 1)
  const mySection = async (session, section) => (await (await call('/api/me/activity?section=' + section, { session })).json()).items
  assert.equal((await mySection(claimant, 'claims'))[0].status, 'returned')
  assert.equal((await mySection(finder, 'history'))[0].role, 'finder')
  assert.equal((await mySection(claimant, 'history'))[0].role, 'claimant')
  assert.deepEqual(await mySection(third, 'found'), [])
  const heroes = async () => (await call('/api/heroes')).json()
  assert.deepEqual(await heroes(), [])
  assert.equal((await saved(claimant, true, true)).status, 204)
  assert.deepEqual(await heroes(), [])
  assert.equal((await saved(finder, false, true)).status, 400)
  assert.equal((await saved(finder, true, false)).status, 204)
  const [anonymous] = await heroes()
  assert.equal(anonymous.name, 'Campus Hero')
  assert.deepEqual(anonymous.avatar, avatar)
  assert.equal(Date.parse(anonymous.expiresAt) - Date.parse(anonymous.recognizedAt), 7 * 86400 * 1000)
  assert.equal((await saved(finder, true, true)).status, 204)
  assert.equal((await heroes())[0].name, 'Fixture Student A')
  assert.equal((await saved(finder, false, false)).status, 204)
  assert.deepEqual(await heroes(), [])
  assert.equal((await saved(finder, true, false)).status, 204)
  await fixture.db.query("update finn.recognitions set starts_at=now()-interval '168 hours',expires_at=now()")
  assert.deepEqual(await heroes(), [])
  assert.equal((await mySection(finder, 'history')).length, 1)
  assert.equal((await overview(finder)).recovered, 1)
  assert.equal((await call('/api/me/profile/display', { method: 'PUT', session: finder, body: {
    avatar: { ...avatar, background: '<svg/>' }, shareHero: true, shareName: false,
  } })).status, 400)
})

test('opt-out, expired devices, revoked sessions and capped retries preserve the in-app feed', async () => {
  assert.equal((await call('/api/push/device', { method: 'DELETE', device: guestDevice.cookie })).status, 204)
  assert.equal((await (await call('/api/push/device', { device: guestDevice.cookie })).json()).registered, null)
  const retryDevice = await device(null, true, false)
  await fixture.submit(finder, reportInput('lost', { name: 'Retry fixture complaint' }))
  const attempted = []
  const send = async (sub) => {
    attempted.push(sub.endpoint)
    return sub.endpoint === finderDevice.input.endpoint ? 'expired' : 'retry'
  }
  await drainPush(fixture.database, send)
  for (let i = 0; i < 3; i += 1) {
    await fixture.db.exec("update finn.push_deliveries set available_at=now() where state='pending'")
    await drainPush(fixture.database, send)
  }
  assert.equal(attempted.filter((endpoint) => endpoint === finderDevice.input.endpoint).length, 1)
  assert.equal(attempted.filter((endpoint) => endpoint === retryDevice.input.endpoint).length, 3)
  assert.ok(!attempted.includes(guestDevice.input.endpoint))
  assert.equal((await (await call('/api/push/device', { device: finderDevice.cookie, session: finder })).json()).registered, null)
  assert.ok((await notice(finder, 'lost')).length >= 2)
  const otherFound = await fixture.submit(third, reportInput('found', {
    name: 'Fixture session test object', location: 'Studio', custody: 'Library',
  }), [await samplePhoto()])
  const otherSlug = await fixture.allowFixturePublication(otherFound.key)
  const evidence = new FormData()
  evidence.set('claim', JSON.stringify({ detail: 'Revoked session test fixture', lostSlug: '' }))
  assert.equal((await call('/api/me/found/' + otherSlug + '/claims', { session: claimant, body: evidence, key: randomUUID() })).status, 201)
  assert.equal((await call('/api/auth/logout', { method: 'POST', session: third })).status, 204)
  assert.equal((await (await call('/api/push/device', { device: thirdDevice.cookie, session: third })).json()).registered.privateConnected, false)
  const afterLogout = []
  await drainPush(fixture.database, record(afterLogout))
  assert.equal(afterLogout.some(({ endpoint }) => endpoint === thirdDevice.input.endpoint), false)
  assert.ok((await notice(await fixture.session(accounts.c))).some(({ kind, slug }) => kind === 'claim' && slug === otherSlug))
})

test('selected VAPID transport builds an encrypted request without contacting a push service', () => {
  const vapid = configuredPush({
    FINN_WEB_PUSH_PUBLIC_KEY: keys.publicKey, FINN_WEB_PUSH_PRIVATE_KEY: keys.privateKey, FINN_WEB_PUSH_SUBJECT: 'mailto:push@example.test',
  })
  const request = pushRequest(vapid, subscription(true, false), { title: 'FINN update', body: 'Synthetic transport fixture',
    path: '/notifications', tag: 'finn-1' })
  assert.equal(request.headers['Content-Encoding'], 'aes128gcm')
  assert.ok(request.body.length > 100)
  assert.equal(request.body.includes(Buffer.from('Synthetic transport fixture')), false)
})
