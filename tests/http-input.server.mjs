import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { HttpError, readJson, readProfileInput } from '../server/http.ts'

function request(chunks, headers = { 'content-type': 'application/json' }) {
  return Object.assign(Readable.from(chunks), { headers })
}

function error(status, code) {
  return (value) => value instanceof HttpError && value.status === status && value.code === code
}

test('bounded JSON parsing accepts parameters and case-insensitive media types', async () => {
  const body = Buffer.from('{"name":"FINN"}')
  assert.deepEqual(await readJson(request([body], { 'content-type': 'Application/JSON; charset=utf-8' }), body.length, 'invalid_input'), { name: 'FINN' })
})

test('JSON parsing rejects missing and unrelated media types', async () => {
  for (const headers of [{}, { 'content-type': 'application/jsonp' }, { 'content-type': 'text/plain' }]) {
    await assert.rejects(readJson(request([Buffer.from('{}')], headers), 10, 'invalid_input'), error(415, 'unsupported_content_type'))
  }
})

test('JSON parsing rejects malformed JSON and malformed UTF-8 with caller-specific errors', async () => {
  for (const body of [Buffer.from('{'), Buffer.from([34, 0xff, 34])]) {
    await assert.rejects(readJson(request([body]), 10, 'invalid_question'), error(400, 'invalid_question'))
  }
})

test('JSON parsing enforces both declared and streamed body limits', async () => {
  await assert.rejects(readJson(request([Buffer.from('{}')], { 'content-type': 'application/json', 'content-length': '11' }), 10, 'invalid_input'), error(413, 'payload_too_large'))
  await assert.rejects(readJson(request([Buffer.from('123'), Buffer.from('456')]), 5, 'invalid_input'), error(413, 'payload_too_large'))
})

test('profile validation still rejects extra fields and normalizes valid data', async () => {
  const profile = { fullName: '  Student Name  ', rollNumber: ' 1234 ', challengeToken: 'fixture' }
  assert.deepEqual(await readProfileInput(request([Buffer.from(JSON.stringify(profile))])), { fullName: 'Student Name', rollNumber: '1234', challengeToken: 'fixture' })
  await assert.rejects(readProfileInput(request([Buffer.from(JSON.stringify({ ...profile, role: 'admin' }))])), error(400, 'invalid_profile'))
})
