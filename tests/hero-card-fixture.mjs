import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { accounts, localReviewer, reportInput, samplePhoto } from './reporting-fixture.mjs'

export async function prepareHeroReturn(fixture) {
  const [finder, claimant, outsider, reviewer] = await Promise.all([accounts.a, accounts.b, accounts.c, localReviewer]
    .map((id) => fixture.session(id)))
  const call = (path, { session, body, method = body ? 'POST' : 'GET' } = {}) => {
    const headers = { Origin: fixture.origin, 'Idempotency-Key': randomUUID(), 'X-Finn-Turnstile': fixture.challengeToken() }
    if (session) headers.Cookie = 'finn_session=' + session
    if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
    return fetch(fixture.origin + path, { headers, method, body: body instanceof FormData ? body : body && JSON.stringify(body) })
  }
  await fixture.store.saveProfile(accounts.a, 'Kiran Demo', 'REPORT-TEST-A')
  assert.equal((await call('/api/me/profile/avatar', {
    session: finder, method: 'PUT', body: { selection: 'graduate-male', shareHero: true, shareName: true },
  })).status, 204)
  const found = await fixture.submit(finder, reportInput('found', {
    name: 'Black calculator', location: 'West hall', custody: 'Library desk', photoConsent: true,
  }), [await samplePhoto()])
  const moderation = await (await call('/api/me/moderation', { session: finder })).json()
  const review = moderation.cases.find((entry) => entry.reportId === found.id)
  const reviewPath = '/api/local-review/photo/' + review.id
  const { version } = await (await call(reviewPath, { session: reviewer })).json()
  assert.equal((await call(reviewPath + '/decision', { session: reviewer, body: {
    decision: 'approve', reason: 'Synthetic calculator image. Reviewed every visible detail.', reviewed: true, version,
  } })).status, 200)
  const { publicSlug: slug } = await (await call('/api/me/reports/submissions/' + found.key, { session: finder })).json()
  const form = new FormData()
  form.set('claim', JSON.stringify({ detail: 'Small mark on the side', lostSlug: '' }))
  assert.equal((await call('/api/me/found/' + slug + '/claims', { session: claimant, body: form })).status, 201)
  const details = async () => (await (await call('/api/me/found/' + slug, { session: finder })).json()).claims[0]
  const change = async (session, action, code) => {
    const { id, version: current } = await details()
    return call(`/api/me/found/${slug}/claims/${id}/review`, {
      session, body: { action, version: current, ...(code === undefined ? {} : { code }) },
    })
  }
  assert.equal((await change(finder, 'start')).status, 200)
  const { code } = await (await change(finder, 'issue_code')).json()
  assert.match(code, /^\d{8}$/)
  assert.equal((await change(finder, 'confirm')).status, 200)
  const complete = async () => {
    const response = await change(claimant, 'confirm_code', code)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { result: 'returned' })
  }
  return { found, slug, finder, claimant, outsider, call, complete }
}
