import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { access } from 'node:fs/promises'
import { inspectPortable } from '../server/portable-config.ts'
import { startPrivateReviewer } from '../server/reviewer.ts'
import { supervise } from '../scripts/worker-supervisor.mjs'
import { accounts, localReviewer, startReportingFixture } from './reporting-fixture.mjs'
import { portableEnv as env } from './portable-fixture.mjs'

test('native runtime telemetry is disabled before import even if inherited settings enable it', () => {
  const model = new URL('../server/matching/model.ts', import.meta.url).href
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `await import(${JSON.stringify(model)}); if(process.env.ORT_DISABLE_TELEMETRY!=='1')process.exit(1)`], {
    env: { ...process.env, ORT_DISABLE_TELEMETRY: '0' }, encoding: 'utf8', timeout: 15000,
  })
  assert.equal(result.status, 0)
  assert.doesNotMatch(result.stderr, /telemetry HTTPS uploads/)
})

test('portable preflight verifies dependencies, CA and missing settings without network', async () => {
  await inspectPortable('reviewer', env)
  await assert.rejects(inspectPortable('matching', { ...env, SUPABASE_CA_CERT_PATH: fileURLToPath(import.meta.url) }), /CA digest/)
  await assert.rejects(inspectPortable('matching', { ...env, CLOUDINARY_API_SECRET: '' }), /settings are missing/)
})

test('portable native preflight verifies every pinned model artifact', async t => {
  try { await access(new URL('../.cache/finn-siglip/tokenizer.json', import.meta.url)) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    t.skip('Pinned model absent in ordinary quality CI; required and run by the native inference workflow.')
    return
  }
  for (const mode of ['matching', 'moderation']) await inspectPortable(mode, env)
})

test('bounded supervisor restarts a failed worker process', async () => {
  let launches = 0
  const pauses = []
  const status = await supervise(process.execPath, [], {
    cwd: process.cwd(), env: {},
    launch(command, args, options) {
      launches++
      return spawn(command, ['-e', `process.exit(${launches === 1 ? 1 : 0})`], options)
    }, wait: async delay => pauses.push(delay),
  })
  assert.equal(status, 0)
  assert.equal(launches, 2)
  assert.deepEqual(pauses, [5000])
})

test('supervisor exhausts bounded retries and once mode never retries', async () => {
  for (const once of [false, true]) {
    let launches = 0
    const status = await supervise(process.execPath, [], {
      once, delays: [1, 1, 1], wait: async () => {},
      launch(command, args, options) { launches++; return spawn(command, ['-e', 'process.exit(1)'], options) },
    })
    assert.equal(status, 1)
    assert.equal(launches, once ? 1 : 4)
  }
})

test('supervisor shutdown stops a real child and cancels restarts', async () => {
  const signals = new EventEmitter()
  let child, launches = 0
  const result = await supervise(process.execPath, [], {
    signals, grace: 1000,
    launch(command, args, options) {
      launches++
      child = spawn(command, ['-e', 'console.log("ready"); setInterval(()=>{},1000)'], { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stdout.once('data', () => signals.emit('SIGINT'))
      return child
    },
  })
  assert.equal(result, 0)
  assert.equal(launches, 1)
  assert.equal(signals.listenerCount('SIGINT'), 0)
  assert.ok(child.exitCode !== null || child.signalCode !== null)
})

test('supervisor cancellation during connection backoff prevents the next attempt', async () => {
  const signals = new EventEmitter()
  let launches = 0
  const result = await supervise(process.execPath, [], {
    signals,
    launch(command, args, options) { launches++; return spawn(command, ['-e', 'process.exit(1)'], options) },
    wait: async () => { signals.emit('SIGTERM') },
  })
  assert.equal(result, 0)
  assert.equal(launches, 1)
})

test('worker lifecycle accepts parent IPC shutdown and closes cleanly on Windows', async () => {
  const signals = new EventEmitter()
  let output = ''
  const lifecycle = new URL('../server/worker-lifecycle.ts', import.meta.url).href
  const result = await supervise(process.execPath, [], {
    signals, grace: 2000,
    launch(command, args, options) {
      const script = `import {workerLifecycle} from ${JSON.stringify(lifecycle)};
        const life=workerLifecycle(); console.log('ready');
        const timer=setInterval(()=>{if(!life.running){clearInterval(timer);life.close();console.log('clean-stop')}},10)`
      const child = spawn(command, ['--input-type=module', '-e', script], { ...options, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
      child.stdout.on('data', bytes => { output += bytes; if (bytes.toString().includes('ready')) signals.emit('SIGINT') })
      return child
    },
  })
  assert.equal(result, 0)
  assert.match(output, /clean-stop/)
})

test('stop during worker startup is not lost before lifecycle registration', async () => {
  const signals = new EventEmitter()
  let output = ''
  const lifecycle = new URL('../server/worker-lifecycle.ts', import.meta.url).href
  const status = await supervise(process.execPath, [], {
    signals, grace: 1000,
    launch(command, args, options) {
      const script = `import {workerLifecycle} from ${JSON.stringify(lifecycle)};
        console.log('booting'); await new Promise(r=>setTimeout(r,150));
        const life=workerLifecycle(); await life.ready;
        console.log(life.running?'work-started':'stopped-before-work');
        if(life.running){const timer=setInterval(()=>{if(!life.running){clearInterval(timer);life.close()}},10)}else life.close()`
      const child = spawn(command, ['--input-type=module', '-e', script], { ...options, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
      child.stdout.on('data', bytes => { output += bytes; if (bytes.toString().includes('booting')) signals.emit('SIGINT') })
      return child
    },
  })
  assert.equal(status, 0)
  assert.doesNotMatch(output, /work-started/)
  assert.match(output, /stopped-before-work/)
})

test('direct worker launch without IPC needs no supervisor acknowledgment', () => {
  const lifecycle = new URL('../server/worker-lifecycle.ts', import.meta.url).href
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {workerLifecycle} from ${JSON.stringify(lifecycle)}; const life=workerLifecycle();await life.ready;if(!life.running)process.exitCode=1;life.close()`], {
    encoding: 'utf8', timeout: 15000,
  })
  assert.equal(result.status, 0)
})

test('private reviewer binds loopback, enforces real fixture authorization and releases its port', async () => {
  const fixture = await startReportingFixture({ localReview: true })
  let runner, closed = 0, connectionDown = false
  try {
    // Disposable PostgreSQL adapter only. This is not hosted TLS or Google consent evidence.
    const connect = async () => ({ database: { transaction: work => {
      if (connectionDown) return Promise.reject(new Error('Isolated connection interruption'))
      return fixture.database.transaction(work)
    } }, close: async () => { closed++ } })
    runner = await startPrivateReviewer(env, connect)
    assert.equal(runner.server.address().address, '127.0.0.1')
    const origin = 'http://127.0.0.1:4247'
    assert.equal((await fetch(origin + '/api/health')).status, 200)
    assert.equal((await fetch(origin + '/review')).status, 404)
    assert.equal((await fetch(origin + '/api/local-review')).status, 404)
    const member = await fixture.session(accounts.a)
    assert.equal((await fetch(origin + '/api/local-review', { headers: { Cookie: 'finn_session=' + member } })).status, 404)
    const reviewer = await fixture.session(localReviewer)
    assert.equal((await fetch(origin + '/review', { headers: { Cookie: 'finn_session=' + reviewer } })).status, 200)
    assert.equal((await fetch(origin + '/api/local-review', { headers: { Cookie: 'finn_session=' + reviewer } })).status, 200)
    connectionDown = true
    const unavailable = await fetch(origin + '/api/local-review', { headers: { Cookie: 'finn_session=' + reviewer } })
    assert.equal(unavailable.status, 503)
    assert.deepEqual(await unavailable.json(), { error: 'temporarily_unavailable' })
    connectionDown = false
    assert.equal((await fetch(origin + '/api/local-review', { headers: { Cookie: 'finn_session=' + reviewer } })).status, 200)
    await fixture.db.exec("update finn.local_reviewers set expires_at=now()-interval '1 minute'")
    assert.equal((await fetch(origin + '/api/local-review', { headers: { Cookie: 'finn_session=' + reviewer } })).status, 404)
    await runner.stop()
    await runner.stop()
    assert.equal(closed, 1)
    assert.equal(runner.server.listening, false)
    await assert.rejects(startPrivateReviewer(env, async () => { throw new Error('isolated connection failure') }))
    runner = await startPrivateReviewer(env, connect)
    await runner.stop()
    assert.equal(closed, 2)
  } finally {
    await runner?.stop()
    await fixture.close()
  }
})
