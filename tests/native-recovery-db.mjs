import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import pg from 'pg'

const execute = promisify(execFile)

export async function startNativeRecoveryDb(bin) {
  const temp = await realpath(tmpdir())
  const root = await mkdtemp(join(temp, 'finn-recovery-test-'))
  const data = join(root, 'data')
  const run = (name, args) => execute(join(bin, name + (process.platform === 'win32' ? '.exe' : '')),
    args, { windowsHide: true, timeout: 80_000 })
  async function clean() {
    const resolved = await realpath(root)
    if (dirname(resolved) !== temp || !basename(resolved).startsWith('finn-recovery-test-')) throw new Error('Unexpected test data directory')
    await rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 })
  }
  let startAttempted = false
  const admin = 'finn_fixture_admin'
  let pool
  try {
    const probe = createServer()
    await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve))
    const { port } = probe.address()
    await new Promise((resolve) => probe.close(resolve))
    await run('initdb', ['-D', data, '--username=' + admin, '--encoding=UTF8', '--no-locale',
      '--auth-local=trust', '--auth-host=reject', '--no-sync'])
    const hba = await import('node:fs/promises')
    // This temporary test cluster accepts only the isolated administrator on loopback.
    await hba.writeFile(join(data, 'pg_hba.conf'), `host postgres ${admin} 127.0.0.1/32 trust\n`)
    startAttempted = true
    await run('pg_ctl', ['-D', data, '-l', join(root, 'server.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start'])
    pool = new pg.Pool({ host: '127.0.0.1', port, database: 'postgres', user: admin, ssl: false,
      max: 6, connectionTimeoutMillis: 5000, statement_timeout: 7000 })
    return {
      exec: (statement) => pool.query(statement),
      query: (statement, args) => pool.query(statement, args),
      async transaction(work) {
        const client = await pool.connect()
        try {
          await client.query('begin')
          const tx = { exec: (statement) => client.query(statement), query: (statement, args) => client.query(statement, args) }
          const value = await work(tx)
          await client.query('commit')
          return value
        } catch (error) {
          await client.query('rollback')
          throw error
        } finally { client.release() }
      },
      async close() {
        await pool.end()
        await run('pg_ctl', ['-D', data, '-w', '-m', 'fast', 'stop'])
        await clean()
      },
    }
  } catch (error) {
    if (pool) await pool.end()
    if (startAttempted) await run('pg_ctl', ['-D', data, '-w', '-m', 'fast', 'stop']).catch(() => {})
    await clean().catch(() => {})
    throw new Error('Could not start the disposable native PostgreSQL fixture', { cause: error })
  }
}
