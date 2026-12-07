import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { accounts, localReviewer, reportBody, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

export async function startTagFixture(options = {}) {
  const fixture = await startReportingFixture({ ...options, localReview: true })
  try {
    await fixture.db.exec(await readFile(new URL('../db/migrations/0021_phase_096_personal_tags.sql', import.meta.url), 'utf8'))
    return fixture
  } catch (error) { await fixture.close(); throw error }
}

export const tagAccounts = { owner: accounts.a, finder: accounts.b, other: accounts.c, reviewer: localReviewer }

export function tagRequest(fixture, path, { session, body, method = body ? 'POST' : 'GET', key = randomUUID(), origin = fixture.origin,
  headers: overrides = {} } = {}) {
  const headers = { Origin: origin, 'Idempotency-Key': key, 'X-Finn-Turnstile': `report-fixture-${randomUUID()}`, ...overrides }
  if (session) headers.Cookie = 'finn_session=' + session
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  return fetch(fixture.origin + path, { method, headers, body: body instanceof FormData ? body : body && JSON.stringify(body) })
}

export async function createTag(fixture, session, label) {
  const created = await tagRequest(fixture, '/api/me/tags', { session, body: { label } })
  assert.equal(created.status, 201)
  const { items } = await (await tagRequest(fixture, '/api/me/tags', { session })).json()
  const item = items.find((tag) => tag.label === label)
  assert.ok(item)
  return item
}

export const taggedBody = (code, photo, fields = {}) => reportBody(reportInput('found', {
  name: 'Fixture calculator', location: 'Library entrance', custody: 'Library desk', photoConsent: true, tagCode: code, ...fields,
}), [photo])

export async function reviewReport(fixture, finder, reviewer, key, decision = 'approve') {
  const { rows: [submission] } = await fixture.db.query('select report_id from finn.report_submissions where idempotency_key=$1', [key])
  const moderation = await (await tagRequest(fixture, '/api/me/moderation', { session: finder })).json()
  const review = moderation.cases.find((entry) => entry.reportId === submission.report_id)
  assert.ok(review)
  const path = '/api/local-review/photo/' + review.id
  const { version } = await (await tagRequest(fixture, path, { session: reviewer })).json()
  const result = await tagRequest(fixture, path + '/decision', { session: reviewer, body: {
    decision, version, reviewed: decision === 'approve', reason: 'Inspected the isolated item photo and public fields.',
  } })
  assert.equal(result.status, 200)
  return (await tagRequest(fixture, '/api/me/reports/submissions/' + key, { session: finder })).json()
}

export { samplePhoto }
