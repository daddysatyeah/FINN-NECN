begin;

-- Provision a separate NOINHERIT login for the application after reviewing this migration.
-- Browser/Data API roles never receive membership in these roles.
create role finn_runtime nologin noinherit;
create role finn_guest nologin;
create role finn_member nologin;
create role finn_service nologin;
grant finn_guest, finn_member, finn_service to finn_runtime;

create schema finn;
revoke all on schema finn from public;
grant usage on schema finn to finn_guest, finn_member, finn_service;

create function finn.actor_id() returns uuid
language sql stable set search_path = pg_catalog, pg_temp
as $$ select nullif(current_setting('finn.actor_id', true), '')::uuid $$;
revoke execute on function finn.actor_id() from public;
grant execute on function finn.actor_id() to finn_member;

create table finn.campuses (
  slug text primary key,
  name text not null,
  enabled boolean not null default true
);
insert into finn.campuses (slug, name) values ('necn', 'Narayana Engineering College');

create table finn.profiles (
  user_id uuid primary key,
  campus_slug text not null default 'necn' references finn.campuses,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 100),
  roll_number text not null check (char_length(btrim(roll_number)) between 1 and 40),
  restricted_until timestamptz,
  created_at timestamptz not null default now()
);
alter table finn.profiles enable row level security;
create policy own_profile on finn.profiles to finn_member
  using (user_id = finn.actor_id() and campus_slug = 'necn')
  with check (user_id = finn.actor_id() and campus_slug = 'necn');
grant select (user_id, campus_slug, full_name, roll_number, restricted_until),
  insert (user_id, full_name, roll_number), update (full_name, roll_number)
  on finn.profiles to finn_member;

create table finn.reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references finn.profiles (user_id),
  campus_slug text not null references finn.campuses,
  public_slug text not null unique check (public_slug ~ '^[A-Za-z0-9_-]{8,80}$'),
  kind text not null check (kind in ('lost', 'found')),
  name text check (char_length(btrim(name)) between 1 and 120),
  description text check (char_length(description) <= 1200),
  location text check (char_length(location) <= 200),
  custody text check (char_length(custody) <= 200),
  publication_state text not null default 'pending_review'
    check (publication_state in ('pending_review', 'published', 'held', 'rejected', 'withdrawn')),
  recovery_state text not null default 'open'
    check (recovery_state in ('open', 'reserved', 'recovered', 'closed')),
  created_at timestamptz not null default now(),
  check (kind <> 'found' or (name is not null and location is not null and custody is not null))
);
create index reports_public_browse on finn.reports (campus_slug, kind, created_at desc, public_slug desc)
  where publication_state = 'published';
create index reports_owner on finn.reports (owner_id, created_at desc);
alter table finn.reports enable row level security;
create policy published_reports on finn.reports for select to finn_guest
  using (campus_slug = 'necn' and publication_state = 'published');
create policy own_reports on finn.reports for select to finn_member
  using (campus_slug = 'necn' and owner_id = finn.actor_id());
grant select (public_slug, kind, name, description, location, custody, recovery_state, created_at)
  on finn.reports to finn_guest;
grant select on finn.reports to finn_member;

create table finn.report_secrets (
  report_id uuid primary key references finn.reports on delete cascade,
  identifying_detail text not null check (char_length(identifying_detail) <= 1200)
);
alter table finn.report_secrets enable row level security;
create policy own_report_secrets on finn.report_secrets for select to finn_member
  using (exists (select 1 from finn.reports where id = report_id and owner_id = finn.actor_id()));
grant select on finn.report_secrets to finn_member;

create table finn.staged_media (
  id uuid primary key,
  owner_id uuid not null references finn.profiles (user_id),
  storage_key text not null unique check (storage_key = 'finn-phase02/' || id::text),
  byte_size integer not null check (byte_size between 1 and 5000000),
  checksum bytea not null check (octet_length(checksum) = 32),
  state text not null default 'pending' check (state in ('pending', 'ready', 'delete_pending')),
  created_at timestamptz not null default now()
);
create index staged_media_owner on finn.staged_media (owner_id, created_at desc);
alter table finn.staged_media enable row level security;
create policy read_own_media on finn.staged_media for select to finn_member using (owner_id = finn.actor_id());
create policy stage_own_media on finn.staged_media for insert to finn_member
  with check (owner_id = finn.actor_id() and exists (
    select 1 from finn.profiles
    where user_id = finn.actor_id() and (restricted_until is null or restricted_until <= now())
  ));
create policy update_own_media on finn.staged_media for update to finn_member
  using (owner_id = finn.actor_id()) with check (owner_id = finn.actor_id());
create policy delete_own_media on finn.staged_media for delete to finn_member using (owner_id = finn.actor_id());
grant select, insert (id, owner_id, storage_key, byte_size, checksum), update (state), delete
  on finn.staged_media to finn_member;

create table finn.sessions (
  id_hash bytea primary key check (octet_length(id_hash) = 32),
  user_id uuid not null,
  next_path text not null,
  expires_at timestamptz not null
);
create index sessions_expiry on finn.sessions (expires_at);

create table finn.oauth_flows (
  id_hash bytea primary key check (octet_length(id_hash) = 32),
  verifier_storage jsonb not null,
  next_path text not null,
  expires_at timestamptz not null
);
create index oauth_flows_expiry on finn.oauth_flows (expires_at);

create table finn.rate_counters (
  counter_key text not null,
  window_start bigint not null,
  expires_at timestamptz not null,
  hits integer not null check (hits > 0),
  primary key (counter_key, window_start)
);
create index rate_counters_expiry on finn.rate_counters (expires_at);

create table finn.used_challenges (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  expires_at timestamptz not null
);
create index used_challenges_expiry on finn.used_challenges (expires_at);

grant select, insert, delete on finn.sessions, finn.oauth_flows, finn.used_challenges to finn_service;
grant select, insert, update, delete on finn.rate_counters to finn_service;

commit;
