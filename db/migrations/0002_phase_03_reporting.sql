begin;

alter table finn.staged_media drop constraint staged_media_state_check;
alter table finn.staged_media add constraint staged_media_state_check
  check (state in ('pending', 'ready', 'attached', 'delete_pending'));

create policy insert_own_report on finn.reports for insert to finn_member
  with check (owner_id = finn.actor_id() and campus_slug = 'necn'
    and publication_state in ('published', 'held')
    and exists (select 1 from finn.profiles where user_id = finn.actor_id()
      and (restricted_until is null or restricted_until <= now())));
grant insert (id, owner_id, campus_slug, public_slug, kind, name, description, location, custody, publication_state)
  on finn.reports to finn_member;

create table finn.report_submissions (
  actor_id uuid not null references finn.profiles (user_id),
  idempotency_key uuid not null,
  request_hash bytea not null check (octet_length(request_hash) = 32),
  report_id uuid not null unique references finn.reports deferrable initially deferred,
  primary key (actor_id, idempotency_key)
);
alter table finn.report_submissions enable row level security;
create policy own_submissions on finn.report_submissions to finn_member
  using (actor_id = finn.actor_id()) with check (actor_id = finn.actor_id());
grant select, insert on finn.report_submissions to finn_member;

create table finn.report_media (
  report_id uuid not null references finn.reports,
  ordinal smallint not null check (ordinal between 0 and 5),
  media_id uuid not null unique references finn.staged_media,
  public_photo_approved boolean not null default false,
  primary key (report_id, ordinal)
);
alter table finn.report_media enable row level security;
create policy own_report_media on finn.report_media to finn_member
  using (exists (select 1 from finn.reports r where r.id = report_id and r.owner_id = finn.actor_id()))
  with check (exists (select 1 from finn.reports r where r.id = report_id and r.owner_id = finn.actor_id())
    and exists (select 1 from finn.staged_media m
      where m.id = media_id and m.owner_id = finn.actor_id() and m.state = 'attached'));
grant select, insert (report_id, ordinal, media_id) on finn.report_media to finn_member;

create policy insert_own_report_secrets on finn.report_secrets for insert to finn_member
  with check (exists (select 1 from finn.reports r where r.id = report_id and r.owner_id = finn.actor_id()));
grant insert on finn.report_secrets to finn_member;

create table finn.item_events (
  report_id uuid not null references finn.reports,
  event_type text not null check (event_type = 'initial_custody'),
  actor_id uuid not null references finn.profiles (user_id),
  location text not null check (char_length(location) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (report_id, event_type)
);
alter table finn.item_events enable row level security;
create policy insert_own_initial_custody on finn.item_events for insert to finn_member
  with check (actor_id = finn.actor_id() and exists (select 1 from finn.reports r
    where r.id = report_id and r.kind = 'found' and r.owner_id = finn.actor_id() and r.custody = item_events.location));
grant insert (report_id, event_type, actor_id, location) on finn.item_events to finn_member;

-- The owner can enqueue once after publication. Phase 06 owns delivery.
create table finn.report_outbox (
  report_id uuid not null references finn.reports,
  event_type text not null check (event_type = 'lost_report_published'),
  created_at timestamptz not null default now(),
  primary key (report_id, event_type)
);

create function finn.queue_lost_publication() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if new.kind = 'lost' and new.publication_state = 'published' then
    insert into finn.report_outbox (report_id, event_type)
    values (new.id, 'lost_report_published') on conflict do nothing;
  end if;
  return new;
end $$;
revoke execute on function finn.queue_lost_publication() from public;
create trigger report_publication_outbox after insert or update of publication_state on finn.reports
for each row execute function finn.queue_lost_publication();

-- The server uses this narrow projection to proxy an explicitly cleared photo.
-- Delivery credentials and storage identifiers never enter the client DTO.
create function finn.public_lost_photo(requested_slug text)
returns table(storage_key text, byte_size integer, checksum bytea)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select m.storage_key, m.byte_size, m.checksum
  from finn.reports r join finn.report_media a on a.report_id = r.id
    join finn.staged_media m on m.id = a.media_id
  where r.public_slug = requested_slug and r.campus_slug = 'necn' and r.kind = 'lost'
    and r.publication_state = 'published' and r.recovery_state in ('open', 'reserved')
    and a.ordinal = 0 and a.public_photo_approved
    and m.state = 'attached'
$$;
revoke execute on function finn.public_lost_photo(text) from public;
grant execute on function finn.public_lost_photo(text) to finn_guest;

commit;
