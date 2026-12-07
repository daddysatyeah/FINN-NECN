import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { output: { type: 'string' }, rollback: { type: 'boolean' } } })
const directory = new URL('../db/migrations/', import.meta.url)
const expected = ['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010',
  '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0019', '0020', '0021']
const files = (await readdir(directory)).filter((name) => name.endsWith('.sql') && name.slice(0, 4) <= '0021').sort()
if (files.length !== expected.length || files.some((name, index) => !name.startsWith(expected[index] + '_'))) {
  throw new Error('Unexpected migration sequence. Review the staging bootstrap before regenerating it.')
}

const migrations = await Promise.all(files.map(async (name) => {
  const source = await readFile(new URL(name, directory))
  const body = /^begin;\r?\n([\s\S]+)\r?\ncommit;$/i.exec(source.toString('utf8').trim())?.[1]
  if (!body) throw new Error(`Review the transaction wrapper in ${name}.`)
  return `-- ${name} SHA-256 ${createHash('sha256').update(source).digest('hex')}\n${body}`
}))

const sql = [
  '-- FINN initial staging bootstrap. Run only on the approved isolated PostgreSQL project.',
  'begin;',
  "set local lock_timeout = '5s';",
  "set local statement_timeout = '60s';",
  'select pg_advisory_xact_lock(101021);',
  `do $guard$
begin
  if current_setting('server_version_num')::integer < 170000 then
    raise exception 'FINN staging requires PostgreSQL 17 or newer';
  end if;
  if to_regnamespace('finn') is not null or exists (
    select 1 from pg_roles where left(rolname, 5) = 'finn_'
  ) then
    raise exception 'Existing FINN schema or roles. Stop and reconcile migration history';
  end if;
end
$guard$;`,
  ...migrations,
  `create role finn_staging_login nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant finn_runtime to finn_staging_login with inherit false, set true;
do $check$
begin
  if not pg_has_role('finn_staging_login', 'finn_runtime', 'SET')
    or pg_has_role('finn_staging_login', 'finn_local_reviewer', 'MEMBER')
    or has_schema_privilege('finn_staging_login', 'finn', 'USAGE')
    or to_regclass('finn.personal_tags') is null then
    raise exception 'FINN staging bootstrap failed its role or schema checks';
  end if;
end
$check$;`,
  values.rollback ? 'rollback;' : 'commit;',
  '',
].join('\n\n')

if (values.output) await writeFile(values.output, sql, { encoding: 'utf8', flag: 'wx' })
else process.stdout.write(sql)
