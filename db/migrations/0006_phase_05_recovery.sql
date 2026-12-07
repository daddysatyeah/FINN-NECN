begin;

alter table finn.reports add column custody_version integer not null default 1 check (custody_version > 0);
alter table finn.item_events drop constraint item_events_pkey, drop constraint item_events_event_type_check,
  add column event_id bigint generated always as identity,
  add primary key (event_id),
  add check (event_type in ('initial_custody', 'custody_reviewed', 'recovered'));
create unique index one_initial_custody on finn.item_events (report_id) where event_type = 'initial_custody';
create index journey_by_item on finn.item_events (report_id, created_at, event_id);
alter policy update_own_media on finn.staged_media using (owner_id = finn.actor_id() and state <> 'attached');
alter policy delete_own_media on finn.staged_media using (owner_id = finn.actor_id() and state <> 'attached');
alter policy insert_own_initial_custody on finn.item_events with check (
  event_type = 'initial_custody' and actor_id = finn.actor_id() and exists (
    select 1 from finn.reports r where r.id = report_id and r.kind = 'found'
      and r.owner_id = finn.actor_id() and r.custody = item_events.location
      and r.custody_version = 1
  )
);

create table finn.claims (
  id uuid primary key default gen_random_uuid(),
  found_id uuid not null references finn.reports,
  claimant_id uuid not null references finn.profiles,
  linked_lost_id uuid references finn.reports,
  request_key uuid not null,
  request_hash bytea not null check (octet_length(request_hash) = 32),
  status text not null default 'pending' check (status in ('pending','handover_pending','disputed','returned','closed')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  unique (claimant_id, request_key),
  check (found_id <> linked_lost_id)
);
create unique index one_open_claim_per_student on finn.claims (found_id, claimant_id)
  where status in ('pending','handover_pending','disputed');
create unique index one_reserved_handover on finn.claims (found_id) where status = 'handover_pending';
create unique index one_handover_per_linked_loss on finn.claims (linked_lost_id) where status = 'handover_pending';
create index claims_by_found on finn.claims (found_id, created_at);

create table finn.claim_evidence (
  claim_id uuid primary key references finn.claims,
  detail text check (char_length(detail) between 1 and 1200),
  media_id uuid unique references finn.staged_media,
  check (detail is not null or media_id is not null)
);
create table finn.handover_confirmations (
  claim_id uuid not null references finn.claims,
  version integer not null,
  actor_id uuid not null references finn.profiles,
  participant text not null check (participant in ('finder','claimant')),
  confirmed_at timestamptz not null default now(),
  primary key (claim_id, version, participant),
  unique (claim_id, version, actor_id)
);
create table finn.recoveries (
  found_id uuid primary key references finn.reports,
  claim_id uuid not null unique references finn.claims,
  linked_lost_id uuid unique references finn.reports,
  recovered_at timestamptz not null default now()
);
create table finn.custody_suggestions (
  id uuid primary key default gen_random_uuid(),
  found_id uuid not null references finn.reports,
  author_id uuid not null references finn.profiles,
  request_key uuid not null,
  base_version integer not null,
  location text not null check (char_length(btrim(location)) between 1 and 200),
  note text not null check (char_length(note) <= 500),
  status text not null default 'pending' check (status in ('pending','accepted','dismissed')),
  created_at timestamptz not null default now(),
  unique (author_id, request_key)
);
create unique index one_open_custody_suggestion on finn.custody_suggestions (found_id, author_id) where status = 'pending';
create index suggestions_by_found on finn.custody_suggestions (found_id, created_at);

alter table finn.claims enable row level security;
alter table finn.claim_evidence enable row level security;
alter table finn.handover_confirmations enable row level security;
alter table finn.recoveries enable row level security;
alter table finn.custody_suggestions enable row level security;

create function finn.found_gallery(search_terms text, oldest boolean, after_slug text)
returns jsonb language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  with matches as (
    select r.id, r.public_slug, r.name, r.custody, r.recovery_state, r.created_at
    from finn.reports r
    where r.kind = 'found' and r.campus_slug = 'necn' and r.publication_state = 'published'
      and r.recovery_state in ('open','reserved')
      and not exists (
        select 1 from regexp_split_to_table(lower(btrim(search_terms)), '\s+') as term
        where strpos(lower(concat_ws(' ', r.name, r.description, r.location, r.custody)), term) = 0
      )
  ), anchor as (select created_at, public_slug from matches where public_slug = after_slug),
  page as (
    select m.* from matches m
    where after_slug is null or exists (select 1 from anchor a where
      (oldest and (m.created_at, m.public_slug) > (a.created_at, a.public_slug)) or
      (not oldest and (m.created_at, m.public_slug) < (a.created_at, a.public_slug)))
    order by case when oldest then m.created_at end asc, case when oldest then m.public_slug end asc,
      case when not oldest then m.created_at end desc, case when not oldest then m.public_slug end desc
    limit 13
  ), numbered as (
    select p.*, row_number() over (order by case when oldest then p.created_at end asc, case when oldest then p.public_slug end asc,
      case when not oldest then p.created_at end desc, case when not oldest then p.public_slug end desc) as n from page p
  )
  select jsonb_build_object(
    'total', (select count(*) from matches), 'cursorValid', after_slug is null or exists (select 1 from anchor),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
      'slug', p.public_slug, 'name', p.name, 'custody', p.custody, 'recoveryState', p.recovery_state, 'createdAt', p.created_at,
      'photoOrdinal', (select min(a.ordinal) from finn.report_media a join finn.staged_media sm on sm.id = a.media_id
        where a.report_id = p.id and a.public_photo_approved and sm.state = 'attached')
    ) order by p.n) from numbered p where p.n <= 12), '[]'::jsonb),
    'nextCursor', case when exists (select 1 from numbered where n = 13) then (select public_slug from numbered where n = 12) end
  )
$$;

create function finn.found_journey(slug text)
returns jsonb language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'photos', coalesce((select jsonb_agg(a.ordinal order by a.ordinal)
      from finn.report_media a join finn.staged_media sm on sm.id = a.media_id
      where a.report_id = r.id and a.public_photo_approved and sm.state = 'attached'), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('type', e.event_type, 'location',
      case when e.event_type <> 'recovered' then e.location end, 'at', e.created_at) order by e.event_id)
      from finn.item_events e where e.report_id = r.id), '[]'::jsonb)
  ) from finn.reports r where r.public_slug = slug and r.campus_slug = 'necn'
    and r.kind = 'found' and r.publication_state = 'published'
$$;

create function finn.public_found_photo(slug text, slot integer)
returns table (storage_key text, byte_size integer, checksum bytea)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select sm.storage_key, sm.byte_size, sm.checksum from finn.reports r
  join finn.report_media a on a.report_id = r.id join finn.staged_media sm on sm.id = a.media_id
  where r.public_slug = slug and r.campus_slug = 'necn' and r.kind = 'found' and r.publication_state = 'published'
    and a.ordinal = slot and a.public_photo_approved and sm.state = 'attached'
$$;

create function finn.recovery_member(actor uuid) returns boolean
language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from finn.profiles p where p.user_id = actor and p.campus_slug = 'necn'
    and (p.restricted_until is null or p.restricted_until <= now()))
$$;

create function finn.recovery_panel(slug text) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'role', case when r.owner_id = p.user_id then 'finder' else 'student' end,
    'canWrite', finn.recovery_member(p.user_id),
    'disputed', exists (select 1 from finn.claims d where d.found_id = r.id and d.status = 'disputed'
      and (r.owner_id = p.user_id or d.claimant_id = p.user_id or exists (
        select 1 from finn.claims mine where mine.found_id = r.id and mine.claimant_id = p.user_id and mine.status = 'handover_pending'))),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'version', c.version,
      'createdAt', c.created_at, 'detail', e.detail, 'hasPhoto', e.media_id is not null,
      'finderConfirmed', exists (select from finn.handover_confirmations h where h.claim_id = c.id and h.version = c.version and h.participant = 'finder'),
      'claimantConfirmed', exists (select from finn.handover_confirmations h where h.claim_id = c.id and h.version = c.version and h.participant = 'claimant')
    ) order by c.created_at, c.id)
      from finn.claims c join finn.claim_evidence e on e.claim_id = c.id
      where c.found_id = r.id and (c.claimant_id = p.user_id or r.owner_id = p.user_id)), '[]'::jsonb),
    'suggestions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'location', s.location, 'note', s.note,
      'status', s.status, 'stale', s.base_version <> r.custody_version, 'createdAt', s.created_at) order by s.created_at, s.id)
      from finn.custody_suggestions s where s.found_id = r.id and (s.author_id = p.user_id or r.owner_id = p.user_id)), '[]'::jsonb),
    'losses', case when r.owner_id = p.user_id then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('slug', l.public_slug, 'name', l.name) order by l.created_at desc)
      from (select public_slug, name, created_at from finn.reports
        where owner_id = p.user_id and campus_slug = 'necn' and kind = 'lost'
        and publication_state = 'published' and recovery_state = 'open' order by created_at desc limit 24) l
    ), '[]'::jsonb) end
  )
  from finn.reports r join finn.profiles p on p.user_id = finn.actor_id() and p.campus_slug = r.campus_slug
  where r.public_slug = slug and r.campus_slug = 'necn' and r.kind = 'found' and r.publication_state = 'published'
$$;

create function finn.claim_photo(slug text, claim uuid)
returns table (storage_key text, byte_size integer, checksum bytea)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select sm.storage_key, sm.byte_size, sm.checksum
  from finn.claims c join finn.reports r on r.id = c.found_id
  join finn.claim_evidence e on e.claim_id = c.id join finn.staged_media sm on sm.id = e.media_id
  where c.id = claim and r.public_slug = slug and r.campus_slug = 'necn' and r.publication_state = 'published'
    and sm.state = 'attached' and (r.owner_id = finn.actor_id() or c.claimant_id = finn.actor_id())
$$;

create function finn.claim_replay(slug text, key uuid, payload bytea) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case when c.request_hash = payload and r.public_slug = slug and r.publication_state = 'published'
    then 'replay' else 'conflict' end
  from finn.claims c join finn.reports r on r.id = c.found_id
  where c.claimant_id = finn.actor_id() and c.request_key = key
$$;

create function finn.submit_claim(slug text, key uuid, payload bytea, detail text, photo uuid, lost_slug text)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare actor uuid := finn.actor_id();
  item finn.reports%rowtype;
  lost uuid;
  claim uuid;
  prior text;
begin
  if not finn.recovery_member(actor) then return 'forbidden'; end if;
  select * into item from finn.reports where public_slug = slug and campus_slug = 'necn' and kind = 'found'
    and publication_state = 'published' for update;
  if not found then return 'not_found'; end if;
  prior := finn.claim_replay(slug, key, payload);
  if prior is not null then return prior; end if;
  if item.owner_id = actor then return 'forbidden'; end if;
  if item.recovery_state not in ('open','reserved') then return 'conflict'; end if;
  if lost_slug is not null then
    select id into lost from finn.reports where public_slug = lost_slug and owner_id = actor and campus_slug = 'necn'
      and kind = 'lost' and publication_state = 'published' and recovery_state = 'open';
    if lost is null then return 'invalid_link'; end if;
  end if;
  if (select count(*) from finn.claims where found_id = item.id) >= 40 then return 'conflict'; end if;
  insert into finn.claims (found_id, claimant_id, linked_lost_id, request_key, request_hash)
    values (item.id, actor, lost, key, payload) on conflict do nothing returning id into claim;
  if claim is null then return coalesce(finn.claim_replay(slug, key, payload), 'conflict'); end if;
  if photo is not null then
    update finn.staged_media set state = 'attached' where id = photo and owner_id = actor and state = 'ready';
    if not found then raise exception 'Invalid claim image attachment'; end if;
  end if;
  insert into finn.claim_evidence (claim_id, detail, media_id) values (claim, detail, photo);
  return 'saved';
end $$;

create function finn.claim_action(slug text, claim uuid, action text, expected_version integer)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare actor uuid := finn.actor_id();
  item finn.reports%rowtype;
  target finn.claims%rowtype;
  participant text;
  linked finn.reports%rowtype;
begin
  if not finn.recovery_member(actor) then return 'forbidden'; end if;
  -- Every state-changing operation on a found item locks that item first.
  select * into item from finn.reports where public_slug = slug and campus_slug = 'necn' and kind = 'found'
    and publication_state = 'published' for update;
  if not found then return 'not_found'; end if;
  select * into target from finn.claims c where c.id = claim and c.found_id = item.id for update;
  if not found or (item.owner_id <> actor and target.claimant_id <> actor) then return 'not_found'; end if;
  participant := case when item.owner_id = actor then 'finder' else 'claimant' end;
  if target.version <> expected_version then return 'conflict'; end if;
  if action = 'confirm' and target.status = 'returned' and exists (
    select 1 from finn.handover_confirmations h where h.claim_id = claim and h.version = expected_version and h.actor_id = actor
  ) then return 'returned'; end if;
  if item.recovery_state not in ('open','reserved') then return 'conflict'; end if;
  if action = 'dispute' then
    if target.status not in ('pending','handover_pending') then return 'conflict'; end if;
    update finn.claims set status = 'disputed', version = version + 1 where id = claim;
    return 'disputed';
  end if;
  if exists (select 1 from finn.claims c where c.found_id = item.id and c.status = 'disputed') then return 'dispute_blocked'; end if;
  if target.linked_lost_id is not null then
    select * into linked from finn.reports l where l.id = target.linked_lost_id for update;
    if not found or linked.owner_id <> target.claimant_id or linked.kind <> 'lost'
      or linked.campus_slug <> 'necn' or linked.publication_state <> 'published' or linked.recovery_state <> 'open'
    then return 'conflict'; end if;
  end if;
  if action = 'start' then
    if participant <> 'finder' then return 'forbidden'; end if;
    if item.recovery_state <> 'open' or target.status <> 'pending' then return 'conflict'; end if;
    if target.linked_lost_id is not null and exists (select 1 from finn.claims c
      where c.linked_lost_id = target.linked_lost_id and c.status = 'handover_pending') then return 'conflict'; end if;
    update finn.claims set status = 'handover_pending', version = version + 1 where id = claim;
    update finn.reports set recovery_state = 'reserved' where id = item.id;
    return 'handover_pending';
  end if;
  if action <> 'confirm' or item.recovery_state <> 'reserved' or target.status <> 'handover_pending' then return 'conflict'; end if;
  insert into finn.handover_confirmations (claim_id, version, actor_id, participant)
    values (claim, expected_version, actor, participant) on conflict do nothing;
  if (select count(*) from finn.handover_confirmations h where h.claim_id = claim and h.version = expected_version) <> 2
    then return 'handover_pending'; end if;
  insert into finn.recoveries (found_id, claim_id, linked_lost_id) values (item.id, claim, target.linked_lost_id);
  update finn.reports set recovery_state = 'recovered' where id = item.id or id = target.linked_lost_id;
  update finn.claims set status = 'returned' where id = claim;
  update finn.claims set status = 'closed', version = version + 1
    where found_id = item.id and id <> claim and status = 'pending';
  insert into finn.item_events (report_id, event_type, actor_id, location)
    values (item.id, 'recovered', actor, item.custody);
  return 'returned';
end $$;

create function finn.submit_custody(slug text, key uuid, proposed text, details text)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare actor uuid := finn.actor_id();
  item finn.reports%rowtype;
  prior finn.custody_suggestions%rowtype;
begin
  if not finn.recovery_member(actor) then return 'forbidden'; end if;
  select * into item from finn.reports where public_slug = slug and campus_slug = 'necn' and kind = 'found'
    and publication_state = 'published' for update;
  if not found then return 'not_found'; end if;
  select * into prior from finn.custody_suggestions where author_id = actor and request_key = key;
  if found then
    if prior.found_id = item.id and prior.location = proposed and prior.note = details then return 'replay'; end if;
    return 'conflict';
  end if;
  if item.owner_id = actor then return 'forbidden'; end if;
  if item.recovery_state not in ('open','reserved') or (select count(*) from finn.custody_suggestions where found_id = item.id) >= 40
    then return 'conflict'; end if;
  insert into finn.custody_suggestions (found_id, author_id, request_key, base_version, location, note)
    values (item.id, actor, key, item.custody_version, proposed, details) on conflict do nothing;
  if not found then return 'conflict'; end if;
  return 'saved';
end $$;

create function finn.review_custody(slug text, suggestion uuid, action text)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare actor uuid := finn.actor_id();
  item finn.reports%rowtype;
  target finn.custody_suggestions%rowtype;
begin
  if not finn.recovery_member(actor) then return 'forbidden'; end if;
  select * into item from finn.reports where public_slug = slug and campus_slug = 'necn' and kind = 'found'
    and publication_state = 'published' and owner_id = actor for update;
  if not found then return 'not_found'; end if;
  select * into target from finn.custody_suggestions s where s.id = suggestion and s.found_id = item.id for update;
  if not found then return 'not_found'; end if;
  if target.status = action then return action; end if;
  if target.status <> 'pending' or action not in ('accepted','dismissed') then return 'conflict'; end if;
  if action = 'accepted' then
    if target.base_version <> item.custody_version or item.recovery_state not in ('open','reserved') then return 'conflict'; end if;
    update finn.reports set custody = target.location, custody_version = custody_version + 1 where id = item.id;
    insert into finn.item_events (report_id, event_type, actor_id, location)
      values (item.id, 'custody_reviewed', actor, target.location);
  end if;
  update finn.custody_suggestions set status = action where id = suggestion;
  return action;
end $$;

revoke execute on function finn.recovery_member(uuid), finn.found_gallery(text,boolean,text), finn.found_journey(text),
  finn.public_found_photo(text,integer), finn.recovery_panel(text), finn.claim_photo(text,uuid),
  finn.claim_replay(text,uuid,bytea), finn.submit_claim(text,uuid,bytea,text,uuid,text), finn.claim_action(text,uuid,text,integer),
  finn.submit_custody(text,uuid,text,text), finn.review_custody(text,uuid,text) from public;
grant execute on function finn.found_gallery(text,boolean,text), finn.found_journey(text), finn.public_found_photo(text,integer)
  to finn_guest;
grant execute on function finn.recovery_panel(text), finn.claim_photo(text,uuid), finn.claim_replay(text,uuid,bytea),
  finn.submit_claim(text,uuid,bytea,text,uuid,text), finn.claim_action(text,uuid,text,integer),
  finn.submit_custody(text,uuid,text,text), finn.review_custody(text,uuid,text) to finn_member;

commit;
