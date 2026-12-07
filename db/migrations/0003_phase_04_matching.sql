begin;

create role finn_matcher nologin;
grant finn_matcher to finn_runtime;
grant usage on schema finn to finn_matcher;

create table finn.match_jobs (
  report_id uuid primary key references finn.reports,
  revision integer not null default 1 check (revision > 0),
  state text not null default 'pending' check (state in ('pending', 'working', 'ready', 'unavailable', 'inactive')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  available_at timestamptz not null default now(),
  lease_until timestamptz,
  lease_id uuid,
  last_error text check (last_error in ('model_unavailable','media_unavailable','invalid_model_output','no_input','lease_expired'))
);
create index available_match_jobs on finn.match_jobs (available_at, report_id)
  where state in ('pending','working');

create table finn.match_features (
  report_id uuid primary key references finn.reports,
  revision integer not null,
  model_id text not null,
  signals jsonb not null check (jsonb_typeof(signals) = 'object')
);

create table finn.possible_matches (
  lost_id uuid not null references finn.reports,
  found_id uuid not null references finn.reports,
  lost_revision integer not null,
  found_revision integer not null,
  model_id text not null,
  mode text not null check (mode in ('text-to-image','image-to-image','combined')),
  rank_score real not null check (rank_score between -1 and 1),
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array'),
  primary key (lost_id, found_id),
  check (lost_id <> found_id)
);
create index matches_found on finn.possible_matches (found_id);

-- A candidate intent is private. Phase 06 owns delivery and recipient preferences.
create table finn.match_notice_intents (
  lost_id uuid not null references finn.reports,
  found_id uuid not null references finn.reports,
  created_at timestamptz not null default now(),
  primary key (lost_id, found_id)
);

grant select, update on finn.match_jobs to finn_matcher;
grant select, insert, update on finn.match_features to finn_matcher;
grant select, insert, update, delete on finn.possible_matches to finn_matcher;
grant select, insert on finn.match_notice_intents to finn_matcher;

create function finn.enqueue_matching(requested_id uuid) returns void
language sql security definer set search_path = pg_catalog, pg_temp
as $$
  insert into finn.match_jobs (report_id, state)
  select id, case when publication_state = 'published' and recovery_state = 'open' then 'pending' else 'inactive' end
  from finn.reports where id = requested_id and campus_slug = 'necn'
  on conflict (report_id) do update set
    revision = finn.match_jobs.revision + 1, state = excluded.state,
    available_at = now(), attempts = 0, lease_until = null, lease_id = null, last_error = null
$$;
revoke execute on function finn.enqueue_matching(uuid) from public;

create function finn.enqueue_matching_report() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if row(old.name, old.description, old.publication_state, old.recovery_state) is not distinct from
      row(new.name, new.description, new.publication_state, new.recovery_state) then
      return new;
    end if;
  end if;
  perform finn.enqueue_matching(new.id);
  return new;
end $$;
revoke execute on function finn.enqueue_matching_report() from public;
create trigger matching_report_after_write after insert or update of name, description, publication_state, recovery_state
  on finn.reports for each row execute function finn.enqueue_matching_report();

create function finn.enqueue_matching_cleared_photo() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if old.public_photo_approved is distinct from new.public_photo_approved and exists (
    select 1 from finn.reports where id = new.report_id and publication_state = 'published' and recovery_state = 'open'
  ) then
    perform finn.enqueue_matching(new.report_id);
  end if;
  return new;
end $$;
revoke execute on function finn.enqueue_matching_cleared_photo() from public;
create trigger matching_photo_after_clearance after update of public_photo_approved
  on finn.report_media for each row execute function finn.enqueue_matching_cleared_photo();

insert into finn.match_jobs (report_id)
  select id from finn.reports where campus_slug = 'necn' and publication_state = 'published' and recovery_state = 'open';

-- The worker reads only eligible published fields and the first explicitly cleared photo.
create function finn.matching_input(requested_id uuid)
returns table(id uuid, kind text, revision integer, name text, description text,
  storage_key text, byte_size integer, checksum bytea)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select r.id, r.kind, j.revision, r.name, r.description, photo.storage_key, photo.byte_size, photo.checksum
  from finn.reports r join finn.match_jobs j on j.report_id = r.id
  left join lateral (
    select m.storage_key, m.byte_size, m.checksum
    from finn.report_media a join finn.staged_media m on m.id = a.media_id
    where a.report_id = r.id and a.public_photo_approved and m.state = 'attached'
    order by a.ordinal limit 1
  ) photo on true
  where r.id = requested_id and r.campus_slug = 'necn' and r.publication_state = 'published' and r.recovery_state = 'open'
$$;
revoke execute on function finn.matching_input(uuid) from public;
grant execute on function finn.matching_input(uuid) to finn_matcher;

create function finn.matching_candidates(requested_id uuid, requested_model text)
returns table(report_id uuid, revision integer, signals jsonb)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select f.report_id, f.revision, f.signals
  from finn.reports source join finn.reports candidate on candidate.campus_slug = source.campus_slug
    and candidate.kind <> source.kind and candidate.owner_id <> source.owner_id
  join finn.match_jobs j on j.report_id = candidate.id and j.state = 'ready'
  join finn.match_features f on f.report_id = candidate.id and f.revision = j.revision and f.model_id = requested_model
  where source.id = requested_id and source.campus_slug = 'necn'
    and source.publication_state = 'published' and source.recovery_state = 'open'
    and candidate.publication_state = 'published' and candidate.recovery_state = 'open'
  order by candidate.created_at desc, candidate.id limit 48
$$;
revoke execute on function finn.matching_candidates(uuid,text) from public;
grant execute on function finn.matching_candidates(uuid,text) to finn_matcher;

create function finn.enqueue_lost_for_found(found_id uuid) returns void
language sql security definer set search_path = pg_catalog, pg_temp
as $$
  update finn.match_jobs j set state = 'pending', attempts = 0, available_at = now(), last_error = null
  where j.state = 'ready' and j.report_id in (
    select lost.id from finn.reports found join finn.reports lost on lost.campus_slug = found.campus_slug
      and lost.kind = 'lost' and lost.owner_id <> found.owner_id
    join finn.match_jobs current_lost on current_lost.report_id = lost.id and current_lost.state = 'ready'
    where found.id = found_id and found.kind = 'found' and found.campus_slug = 'necn'
      and found.publication_state = 'published' and found.recovery_state = 'open'
      and lost.publication_state = 'published' and lost.recovery_state = 'open'
    order by lost.created_at desc, lost.id limit 48
  )
$$;
revoke execute on function finn.enqueue_lost_for_found(uuid) from public;
grant execute on function finn.enqueue_lost_for_found(uuid) to finn_matcher;

create function finn.own_report_matching(requested_key uuid)
returns table(lost_name text, lost_description text, state text, candidates jsonb, fallback_pool jsonb)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select lost.name, lost.description,
    case when j.last_error is not null and j.state in ('pending','working') then 'unavailable' else coalesce(j.state,'pending') end,
    coalesce(current_results.items,'[]'::jsonb),
    coalesce(public_pool.items,'[]'::jsonb)
  from finn.report_submissions s join finn.reports lost on lost.id = s.report_id
  left join finn.match_jobs j on j.report_id = lost.id
  left join lateral (
    select jsonb_agg(to_jsonb(item) - 'rank_score' order by item.rank_score desc, item.slug) as items from (
      select found.public_slug as slug, found.name, m.evidence, m.rank_score
      from finn.possible_matches m join finn.reports found on found.id = m.found_id
      join finn.match_jobs fj on fj.report_id = found.id and fj.state = 'ready' and fj.revision = m.found_revision
      where m.lost_id = lost.id and m.lost_revision = j.revision and j.state = 'ready'
        and found.kind = 'found' and found.campus_slug = lost.campus_slug and found.owner_id <> lost.owner_id
        and found.publication_state = 'published' and found.recovery_state = 'open'
      order by m.rank_score desc, found.public_slug limit 3
    ) item
  ) current_results on true
  left join lateral (
    select jsonb_agg(to_jsonb(item)) as items from (
      select found.public_slug as slug, found.name, found.description
      from finn.reports found where found.kind = 'found' and found.campus_slug = lost.campus_slug
        and found.owner_id <> lost.owner_id and found.publication_state = 'published' and found.recovery_state = 'open'
      order by found.created_at desc, found.id limit 48
    ) item
  ) public_pool on true
  where s.actor_id = finn.actor_id() and s.idempotency_key = requested_key
    and lost.owner_id = finn.actor_id() and lost.kind = 'lost' and lost.campus_slug = 'necn'
    and lost.publication_state = 'published' and lost.recovery_state = 'open'
$$;
revoke execute on function finn.own_report_matching(uuid) from public;
grant execute on function finn.own_report_matching(uuid) to finn_member;

commit;
