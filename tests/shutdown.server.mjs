import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { test } from 'node:test'
import { registerShutdown } from '../server/shutdown.ts'

test('server shutdown drains an active request before closing the database exactly once', async () => {
  let release, closed = 0
  const started = new Promise(resolve => { release = resolve })
  const server = createServer((req, res) => { release(res) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const response = fetch(`http://127.0.0.1:${server.address().port}/`)
  const res = await started
  const stop = registerShutdown(server, async () => { closed++ })
  const closing = stop()
  assert.equal(closed, 0)
  res.end('confirmed')
  assert.equal(await (await response).text(), 'confirmed')
  await closing
  await stop()
  assert.equal(closed, 1)
  assert.equal(server.listening, false)
})

test('a stalled request is terminated at the shutdown deadline', async () => {
  let observed
  const started = new Promise(resolve => { observed = resolve })
  const server = createServer(() => observed())
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const pending = new Promise(resolve => {
    const call = request({ host: '127.0.0.1', port: server.address().port }, res => { res.resume(); res.on('end', resolve) })
    call.once('error', resolve).end()
  })
  await started
  let closed = 0
  await registerShutdown(server, async () => { closed++ }, 25)()
  await pending
  assert.equal(closed, 1)
})
