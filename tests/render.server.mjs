import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import { after, before, test } from 'node:test'
import { createApp } from '../server/app.ts'
import { renderClientAddress } from '../server/ingress.ts'
import { rejectRenderTestKeys, renderRuntime } from '../server/render-runtime.ts'

const host = 'finn-test.onrender.com'
const origin = new URL('https://' + host)
const config = { RENDER: 'true', RENDER_SERVICE_TYPE: 'web', RENDER_CPU_COUNT: '0.15',
  RENDER_EXTERNAL_URL: origin.href, PORT: '18040' }

test('only the Render Free web profile accepts the assigned HTTPS origin and injected PORT', () => {
  assert.equal(renderRuntime({ PORT: '18040' }), undefined)
  const selected = renderRuntime(config)
  assert.equal(selected.port, 18040)
  assert.equal(selected.origin.href, origin.href)
  for (const override of [
    { RENDER_CPU_COUNT: '0.1' }, { RENDER_CPU_COUNT: '0.5' }, { RENDER_CPU_COUNT: '1' },
    { RENDER_SERVICE_TYPE: 'pserv' }, { PORT: '18012' }, { PORT: '1e4' },
    { PORT: '65536' }, { RENDER_EXTERNAL_URL: 'http://' + host }, { RENDER_EXTERNAL_URL: origin.href + 'profile' },
    { FINN_APP_ORIGIN: 'https://elsewhere.example' }, { FINN_TRUSTED_PROXY_KEY: 'fixture' },
  ]) assert.throws(() => renderRuntime({ ...config, ...override }))
  assert.throws(() => rejectRenderTestKeys('1x00000000000000000000AA', 'fixture'))
  assert.throws(() => rejectRenderTestKeys('fixture', '2x0000000000000000000000000000000AA'))
})

const counters = new Map()
const flows = new Map()
const sessions = new Map()
const user = randomUUID()
const store = {
  rate: async (key, _period, max) => {
    const count = (counters.get(key) ?? 0) + 1
    counters.set(key, count)
    return count <= max
  },
  saveFlow: async (token, value) => flows.set(token, value),
  consumeFlow: async (token) => {
    const flow = flows.get(token)
    flows.delete(token)
    return flow
  },
  saveSession: async (token, id) => sessions.set(token, { user_id: id, next_path: '/profile' }),
  session: async (token) => sessions.get(token),
  readProfile: async () => null,
}
const server = createServer(createApp({
  origin, store, renderClientAddress, rateSecret: randomBytes(32), turnstileSiteKey: 'fixture', media: {},
  verifyChallenge: async () => false,
  google: {
    start: async (callback) => {
      assert.equal(callback, origin.origin + '/api/auth/callback')
      return { url: 'https://provider.example/authorize', storage: { pkce: 'fixture' } }
    },
    exchange: async (code, storage) => code === 'fixture' && storage.pkce === 'fixture'
      ? { user, expiresAt: Date.now() + 60_000 } : null,
  },
  servePage: async (_url, _req, res) => { res.writeHead(200).end('FINN') },
}))
before(async () => new Promise(resolve => server.listen(0, '0.0.0.0', resolve)))
after(async () => new Promise(resolve => server.close(resolve)))

function http(path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method,
      headers: { Host: host, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}

const edge = { 'CF-Connecting-IP': '203.0.113.8' }

test('only the exact host-matched health check works without public ingress metadata', async () => {
  const health = await http('/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.headers['cache-control'], 'private, no-store')
  assert.match(health.headers['strict-transport-security'], /max-age=/)
  assert.equal((await http('/api/health', { headers: { Host: 'wrong.example' } })).status, 400)
  assert.equal((await http('/api/health?probe=no')).status, 403)
  assert.equal((await http('/', { headers: { 'X-Forwarded-For': '203.0.113.1' } })).status, 403)
  for (const ip of [['203.0.113.20', '203.0.113.21'], '203.0.113.20, 203.0.113.21', 'fe80::1%iface', 'invalid']) {
    assert.equal((await http('/', { headers: { 'CF-Connecting-IP': ip } })).status, 403)
  }
  assert.equal((await http('/', { headers: edge })).status, 200)
})

test('the trusted edge address alone selects the signed-out rate bucket', async () => {
  function ask(ip, forwarded) {
    return http('/api/support/ask', { method: 'POST',
      headers: { Origin: origin.origin, 'CF-Connecting-IP': ip, 'X-Forwarded-For': forwarded, 'X-Finn-Client-IP': forwarded },
      body: { question: 'How do I report an item?', context: null },
    })
  }
  for (let attempt = 1; attempt <= 6; attempt++) {
    assert.equal((await ask('192.0.2.4', '198.51.100.' + attempt)).status, 200)
  }
  assert.equal((await ask('::ffff:192.0.2.4', '198.51.100.19')).status, 429)
  assert.equal((await ask('2001:db8::1', '198.51.100.19')).status, 200)
})

test('hosted OAuth keeps secure cookies, one-time state and same-origin writes', async () => {
  const start = (headers) => http('/api/auth/google', { method: 'POST', headers })
  assert.equal((await start({ ...edge, Origin: 'https://wrong.example' })).status, 403)
  assert.equal((await start({ Origin: origin.origin })).status, 403)
  const began = await start({ ...edge, Origin: origin.origin, 'X-Forwarded-Proto': 'http' })
  assert.equal(began.status, 200)
  const [flow] = began.headers['set-cookie']
  assert.match(flow, /^__Host-finn_oauth=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=300; Secure$/)
  const callback = () => http('/api/auth/callback?code=fixture', { headers: { ...edge, Cookie: flow.split(';')[0] } })
  const signedIn = await callback()
  assert.equal(signedIn.status, 303)
  const session = signedIn.headers['set-cookie'].find(value => value.startsWith('__Host-finn_session='))
  assert.match(session, /; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/)
  const unauthorised = await http('/api/reports', { method: 'POST', headers: { ...edge, Origin: origin.origin } })
  assert.equal(unauthorised.status, 401)
  assert.equal((await callback()).headers.location, '/profile?auth=failed')
  const member = await http('/api/session', { headers: { ...edge, Cookie: session.split(';')[0] } })
  assert.equal(JSON.parse(member.text).kind, 'member')
})
