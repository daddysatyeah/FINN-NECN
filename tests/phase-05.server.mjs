import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { startNativeRecoveryDb } from './native-recovery-db.mjs'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

let fixture
let finder
let claimant
let other
let photo
let original

async function item(label) {
  const report = await fixture.submit(finder, reportInput('found', {
    name: label, location: 'West classroom', custody: 'Library desk', privateDetail: 'Finder-only identifying mark',
  }), [photo, photo])
  return { ...report, slug: await fixture.allowFixturePublication(report.key, { photo: true }) }
}

async function lost(name, owner) {
  return fixture.submit(owner, reportInput('lost', { name }))
}

function call(path, { user, body, key, origin = fixture.origin, challenge = true } = {}) {
  const headers = { Origin: origin }
  if (user) headers.Cookie = `finn_session=${user}`
  if (key) headers['Idempotency-Key'] = key
  if (challenge) headers['X-Finn-Turnstile'] = 'report-fixture-' + randomUUID()
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  return fetch(fixture.origin + path, { method: body ? 'POST' : 'GET', headers,
    body: body && (body instanceof FormData ? body : JSON.stringify(body)) })
}

const privateItem = (slug) => '/api/me/found/' + slug
const publicItem = (slug) => '/api/public/reports/' + slug
async function panel(slug, user) {
  const response = await call(privateItem(slug), { user })
  assert.equal(response.status, 200)
  return response.json()
}

function claim(slug, user, { detail = '', evidence, linked = '', key = randomUUID(), origin } = {}) {
  const body = new FormData()
  body.set('claim', JSON.stringify({ detail, lostSlug: linked }))
  if (evidence) body.set('photo', new Blob([evidence], { type: 'image/png' }), 'fixture.png')
  return call(privateItem(slug) + '/claims', { user, body, key, origin })
}

function action(slug, user, id, action, version) {
  return call(`${privateItem(slug)}/claims/${id}/review`, { user, body: { action, version } })
}

function suggest(slug, user, location, note = '') {
  return call(privateItem(slug) + '/custody', { user, key: randomUUID(), body: { location, note } })
}
function review(slug, user, id, action) {
  return call(`${privateItem(slug)}/custody/${id}/review`, { user, body: { action } })
}

before(async () => {
  const bin = process.env.FINN_TEST_PG_BIN
  const driver = bin ? await startNativeRecoveryDb(bin) : undefined
  try { fixture = await startReportingFixture({ recovery: true, driver }) }
  catch (error) { await driver?.close(); throw error }
  const version = (await fixture.db.query('select version()')).rows[0].version
  console.log(`Phase 05 database mode: ${bin ? 'native loopback' : 'disposable PGlite'} · ${version.split(' on ')[0]}`)
  ;[finder, claimant, other] = await Promise.all(Object.values(accounts).map((account) => fixture.session(account)))
  photo = await samplePhoto()
  original = await item('Blue gallery calculator')
})
after(async () => { await fixture?.close() })

test('gallery uses cleared photos, real custody, bounded sorting and text filtering', async () => {
  await fixture.submit(finder, reportInput('found', { name: 'Held blue calculator', location: 'Hall', custody: 'Office' }), [photo])
  // Equal timestamps exercise the full keyset, including its slug tie-breaker.
  await fixture.db.query(`insert into finn.reports (owner_id,campus_slug,public_slug,kind,name,location,custody,publication_state,created_at)
    select $1,'necn','gallery-fixture-'||lpad(n::text,2,'0'),'found','Pagination notebook','Hall','Office','published','2001-01-01'
    from generate_series(1,14) as n`, [accounts.a])
  const first = await (await call('/api/found/gallery?q=notebook&sort=oldest')).json()
  assert.equal(first.total, 14)
  assert.equal(first.items.length, 12)
  assert.equal(first.items[0].slug, 'gallery-fixture-01')
  const next = await (await call('/api/found/gallery?q=notebook&sort=oldest&cursor=' + first.nextCursor)).json()
  assert.deepEqual(next.items.map((row) => row.slug), ['gallery-fixture-13', 'gallery-fixture-14'])
  assert.equal(next.nextCursor, null)
  const newest = await (await call('/api/found/gallery?q=notebook')).json()
  assert.equal(newest.items[0].slug, 'gallery-fixture-14')
  assert.equal((await call('/api/found/gallery?q=notebook&cursor=missing-cursor')).status, 400)

  const found = await (await call('/api/found/gallery?q=BLUE%20calculator')).json()
  assert.equal(found.total, 1)
  assert.deepEqual(found.items.map((row) => [row.slug, row.photoOrdinal, row.custody]), [[original.slug, 0, 'Library desk']])
  assert.equal((await call(publicItem(original.slug) + '/photo-0')).headers.get('content-type'), 'image/webp')
  assert.equal((await call(publicItem(original.slug) + '/photo-1')).status, 404)
  const journey = await (await call(publicItem(original.slug) + '/journey')).json()
  assert.deepEqual(journey.photos, [0])
  assert.deepEqual(journey.events.map(({ type, location }) => [type, location]), [['initial_custody', 'Library desk']])
  assert.ok(!JSON.stringify(journey).includes('actor'))
})

test('private evidence is stored once and visible only to the claimant and finder', async () => {
  const key = randomUUID()
  assert.equal((await claim(original.slug, null, { detail: 'Guest' })).status, 401)
  assert.equal((await claim(original.slug, finder, { detail: 'Self claim' })).status, 403)
  assert.equal((await claim(original.slug, claimant)).status, 400)
  assert.equal((await claim(original.slug, claimant, { detail: 'Wrong origin', origin: 'https://fixture.invalid' })).status, 403)
  assert.equal((await claim(original.slug, claimant, { evidence: Buffer.alloc(5_000_001) })).status, 413)
  const wrongOwner = await lost('Unrelated fixture complaint', other)
  assert.equal((await claim(original.slug, claimant, { detail: 'Forged link', linked: wrongOwner.receipt.publicSlug })).status, 400)
  const linked = await lost('Calculator complaint', claimant)
  const retry = { evidence: photo, linked: linked.receipt.publicSlug, key }
  const responses = await Promise.all([claim(original.slug, claimant, retry), claim(original.slug, claimant, retry)])
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201])
  assert.equal((await claim(original.slug, claimant, { ...retry, detail: 'Changed retry' })).status, 409)
  const owned = (await panel(original.slug, claimant)).claims
  assert.equal(owned.length, 1)
  assert.equal(owned[0].status, 'pending')
  assert.equal(owned[0].hasPhoto, true)
  assert.equal((await panel(original.slug, finder)).claims[0].id, owned[0].id)
  assert.deepEqual((await panel(original.slug, other)).claims, [])
  const evidencePath = `${privateItem(original.slug)}/claims/${owned[0].id}/photo`
  assert.equal((await call(evidencePath, { user: claimant })).status, 200)
  assert.equal((await call(evidencePath, { user: finder })).status, 200)
  assert.equal((await call(evidencePath, { user: other })).status, 404)
  assert.equal((await call(evidencePath)).status, 401)
  const hidden = JSON.stringify(await (await call(publicItem(original.slug))).json())
  assert.doesNotMatch(hidden, /claim|Finder-only identifying mark|storage_key/)
  assert.doesNotMatch(JSON.stringify(owned), /Finder-only identifying mark|storage_key|owner_id/)
  await assert.rejects(fixture.db.transaction(async (tx) => {
    await tx.exec('set local role finn_member')
    await tx.query('select * from finn.claim_evidence')
  }), /permission denied/i)
})

test('competing reservations cannot both succeed and only the chosen linked loss is recovered', async () => {
  const linked = await lost('Other competing complaint', other)
  assert.equal((await claim(original.slug, other, { detail: 'Competing identifying detail', linked: linked.receipt.publicSlug })).status, 201)
  const [a, b] = (await panel(original.slug, finder)).claims
  assert.equal((await action(original.slug, claimant, a.id, 'start', 1)).status, 403)
  assert.equal((await action(original.slug, claimant, b.id, 'start', 1)).status, 404)
  const results = await Promise.all([action(original.slug, finder, a.id, 'start', 1), action(original.slug, finder, b.id, 'start', 1)])
  assert.deepEqual(results.map((response) => response.status).sort(), [200, 409])
  const active = (await panel(original.slug, finder)).claims.find((entry) => entry.status === 'handover_pending')
  const who = active.id === a.id ? claimant : other
  const unrelated = active.id === a.id ? other : claimant
  assert.equal((await action(original.slug, unrelated, active.id, 'confirm', active.version)).status, 404)
  assert.equal((await action(original.slug, finder, active.id, 'confirm', active.version - 1)).status, 409)
  const first = await action(original.slug, finder, active.id, 'confirm', active.version)
  assert.equal((await first.json()).result, 'handover_pending')
  assert.equal((await action(original.slug, finder, active.id, 'confirm', active.version)).status, 200)
  assert.equal((await (await call(publicItem(original.slug))).json()).recoveryState, 'reserved')
  const duplicates = await Promise.all([action(original.slug, who, active.id, 'confirm', active.version),
    action(original.slug, who, active.id, 'confirm', active.version)])
  for (const response of duplicates) assert.deepEqual(await response.json(), { result: 'returned' })
  const { rows } = await fixture.db.query(`select l.public_slug from finn.recoveries rr
    join finn.reports l on l.id=rr.linked_lost_id where rr.found_id=$1`, [original.id])
  assert.equal(rows.length, 1)
  assert.equal((await (await call(publicItem(rows[0].public_slug))).json()).recoveryState, 'recovered')
  assert.equal((await call(publicItem(rows[0].public_slug) + '/poster')).status, 404)
  assert.notEqual((await (await call(publicItem(linked.receipt.publicSlug))).json()).recoveryState,
    active.id === a.id ? 'recovered' : 'open')
  assert.deepEqual((await panel(original.slug, finder)).claims.map((entry) => entry.status).sort(), ['closed', 'returned'])
  const journey = await (await call(publicItem(original.slug) + '/journey')).json()
  assert.equal(journey.events.filter(({ type }) => type === 'recovered').length, 1)
})

test('custody claims stay private until finder review and stale competing updates cannot overwrite current custody', async () => {
  const report = await item('Custody fixture')
  assert.equal((await suggest(report.slug, other, 'contact person@example.com')).status, 400)
  assert.equal((await suggest(report.slug, claimant, 'Department reception', 'Private fixture note')).status, 201)
  assert.equal((await suggest(report.slug, other, 'Student office', 'An alternative')).status, 201)
  assert.equal((await panel(report.slug, claimant)).suggestions.length, 1)
  const [a, b] = (await panel(report.slug, finder)).suggestions
  assert.equal((await review(report.slug, claimant, a.id, 'accepted')).status, 404)
  assert.equal((await (await call(publicItem(report.slug))).json()).custody, 'Library desk')
  const attempts = await Promise.all([review(report.slug, finder, a.id, 'accepted'), review(report.slug, finder, b.id, 'accepted')])
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409])
  const [accepted] = (await panel(report.slug, finder)).suggestions.filter((suggestion) => suggestion.status === 'accepted')
  assert.equal((await review(report.slug, finder, accepted.id, 'accepted')).status, 200)
  assert.equal((await (await call(publicItem(report.slug))).json()).custody, accepted.location)
  const journey = await (await call(publicItem(report.slug) + '/journey')).json()
  assert.deepEqual(journey.events.map(({ type, location }) => [type, location]),
    [['initial_custody', 'Library desk'], ['custody_reviewed', accepted.location]])
  assert.doesNotMatch(JSON.stringify(journey), /Private fixture note|author|actor/)
})

test('disputed or restricted accounts cannot advance handover', async () => {
  const report = await item('Dispute fixture')
  assert.equal((await claim(report.slug, claimant, { detail: 'First evidence' })).status, 201)
  assert.equal((await claim(report.slug, other, { detail: 'Competing evidence' })).status, 201)
  const found = (await panel(report.slug, claimant)).claims[0]
  const competing = (await panel(report.slug, other)).claims[0]
  assert.equal((await action(report.slug, finder, found.id, 'start', found.version)).status, 200)
  assert.equal((await action(report.slug, finder, found.id, 'confirm', found.version + 1)).status, 200)
  assert.equal((await action(report.slug, other, competing.id, 'dispute', competing.version)).status, 200)
  assert.equal((await action(report.slug, claimant, found.id, 'confirm', found.version + 1)).status, 409)
  assert.equal((await panel(report.slug, claimant)).disputed, true)
  assert.equal((await panel(report.slug, other)).claims[0].status, 'disputed')
  assert.equal((await (await call(publicItem(report.slug))).json()).recoveryState, 'reserved')
  await fixture.db.query("update finn.profiles set restricted_until=now()+interval '1 day' where user_id=$1", [accounts.c])
  try {
    assert.equal((await suggest(report.slug, other, 'New location')).status, 403)
    assert.equal((await action(report.slug, other, competing.id, 'dispute', competing.version + 1)).status, 403)
    assert.equal((await panel(report.slug, other)).canWrite, false)
  } finally {
    await fixture.db.query('update finn.profiles set restricted_until=null where user_id=$1', [accounts.c])
  }
})

test('a failure on the final event rolls back confirmation, public recovery and linked complaint together', async () => {
  const report = await item('Transaction fixture')
  const linked = await lost('Transaction linked complaint', claimant)
  assert.equal((await claim(report.slug, claimant, { detail: 'Private fixture detail', linked: linked.receipt.publicSlug })).status, 201)
  const selected = (await panel(report.slug, claimant)).claims[0]
  const version = selected.version + 1
  assert.equal((await action(report.slug, finder, selected.id, 'start', selected.version)).status, 200)
  assert.equal((await action(report.slug, finder, selected.id, 'confirm', version)).status, 200)
  await fixture.db.exec(`create function finn.fixture_event_fault() returns trigger language plpgsql as $$
    begin if new.event_type = 'recovered' then raise exception 'fixture event failure'; end if; return new; end $$;
    create trigger fixture_event_fault before insert on finn.item_events for each row execute function finn.fixture_event_fault()`)
  try {
    const response = await action(report.slug, claimant, selected.id, 'confirm', version)
    assert.equal(response.status, 503)
    assert.doesNotMatch(await response.text(), /fixture event failure|Private fixture detail/)
    assert.equal((await (await call(publicItem(linked.receipt.publicSlug))).json()).recoveryState, 'open')
    assert.equal((await (await call(publicItem(report.slug))).json()).recoveryState, 'reserved')
    assert.equal((await panel(report.slug, claimant)).claims[0].claimantConfirmed, false)
    assert.equal((await fixture.db.query('select count(*)::int n from finn.recoveries where found_id=$1', [report.id])).rows[0].n, 0)
  } finally {
    await fixture.db.exec('drop trigger fixture_event_fault on finn.item_events; drop function finn.fixture_event_fault()')
  }
  assert.deepEqual(await (await action(report.slug, claimant, selected.id, 'confirm', version)).json(), { result: 'returned' })
  assert.equal((await (await call(publicItem(linked.receipt.publicSlug))).json()).recoveryState, 'recovered')
})
