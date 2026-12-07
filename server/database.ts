import pg from 'pg'
import type { Database, Sql } from './store.ts'

export async function connectDatabase(connectionString: string, ca?: string) {
  const endpoint = new URL(connectionString)
  if (!['postgres:', 'postgresql:'].includes(endpoint.protocol) || endpoint.search || endpoint.hash ||
    !endpoint.username || !endpoint.password) {
    throw new Error('FINN_DATABASE_URL must identify the dedicated runtime login without connection options.')
  }
  const pool = new pg.Pool({ connectionString, ssl: { rejectUnauthorized: true, ca },
    max: 6, connectionTimeoutMillis: 5000, statement_timeout: 5000, idle_in_transaction_session_timeout: 5000 })
  pool.on('error', () => console.error('An idle PostgreSQL connection closed.'))

  try {
    const { rows } = await pool.query<{ safe: boolean }>(`select not (
      r.rolsuper or r.rolbypassrls or r.rolcreatedb or r.rolcreaterole or r.rolinherit
      or has_schema_privilege(current_user, n.oid, 'USAGE')
      or pg_has_role(n.nspowner, 'MEMBER')
    ) and pg_has_role('finn_runtime', 'MEMBER')
      and exists (select 1 from pg_class c where c.relnamespace = n.oid and c.relname = 'report_submissions')
      and exists (select 1 from pg_proc p where p.pronamespace = n.oid and p.proname = 'public_lost_photo') as safe
    from pg_roles r join pg_namespace n on n.nspname = 'finn' where r.rolname = current_user`)
    if (!rows[0]?.safe) throw new Error('Database login is not a restricted FINN runtime member.')
  } catch {
    await pool.end()
    throw new Error('Database startup check failed. Verify the isolated migration, runtime role and TLS settings.')
  }

  const database: Database = {
    async transaction<Result>(work: (sql: Sql) => Promise<Result>) {
      const client = await pool.connect()
      let discard = false
      try {
        await client.query('begin')
        const result = await work(client)
        await client.query('commit')
        return result
      } catch (error) {
        try { await client.query('rollback') } catch { discard = true }
        throw error
      } finally {
        client.release(discard)
      }
    },
  }
  return { database, close: () => pool.end() }
}
