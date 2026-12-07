begin;

create role finn_push nologin;
grant finn_push to finn_runtime;
grant usage on schema finn to finn_push;

create table finn.profile_display (
  user_id uuid primary key references finn.profiles,
  skin text not null check (skin in ('light','warm','brown','deep')),
  hair text not null check (hair in ('short','swept','curly','none')),
  glasses text not null check (glasses in ('none','round','square')),
  outfit text not null check (outfit in ('tee','collar','hoodie')),
  background text not null check (background in ('stone','sand','sage','lavender')),
  share_hero boolean not null default false,
  share_name boolean not null default false,
  check (share_hero or not share_name)
);
create view finn.verified_returns as
  select rr.found_id, rr.recovered_at, c.claimant_id, r.owner_id as finder_id
  from finn.recoveries rr join finn.claims c on c.id = rr.claim_id and c.found_id = rr.found_id
  join finn.reports r on r.id = rr.found_id and r.campus_slug = 'necn' and r.kind = 'found'
  join finn.handover_confirmations f on f.claim_id = c.id and f.version = c.version
    and f.participant = 'finder' and f.actor_id = r.owner_id
  join finn.handover_confirmations b on b.claim_id = c.id and b.version = c.version
    and b.participant = 'claimant' and b.actor_id = c.claimant_id
  where r.owner_id <> c.claimant_id and rr.linked_lost_id is not distinct from c.linked_lost_id
    and c.status in ('handover_pending','returned');

create table finn.recognitions (
  found_id uuid primary key references finn.recoveries,
  finder_id uuid not null references finn.profiles,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  check (expires_at = starts_at + interval '168 hours')
);
create index recognition_expiry on finn.recognitions (expires_at);
insert into finn.recognitions (found_id, finder_id, starts_at, expires_at)
  select found_id, finder_id, recovered_at, recovered_at + interval '168 hours' from finn.verified_returns;

create table finn.notice_events (
  id bigint generated always as identity primary key,
  event_key text not null unique,
  kind text not null check (kind in ('lost','claim','handover','dispute','claim_closed','custody_suggested',
    'custody_updated','custody_dismissed','recovered','match')),
  report_id uuid not null references finn.reports,
  created_at timestamptz not null default clock_timestamp(),
  expanded boolean not null default false
);
create index notice_unexpanded on finn.notice_events (id) where not expanded;
create table finn.notice_inbox (
  event_id bigint not null references finn.notice_events,
  recipient_id uuid not null references finn.profiles,
  read_at timestamptz,
  primary key (recipient_id,event_id)
);
create table finn.push_devices (
  id uuid primary key default gen_random_uuid(),
  device_hash bytea not null unique check (octet_length(device_hash) = 32),
  endpoint text not null unique check (char_length(endpoint) between 20 and 2048),
  p256dh text not null check (char_length(p256dh) = 87),
  auth text not null check (char_length(auth) = 22),
  session_hash bytea check (octet_length(session_hash) = 32),
  owner_id uuid references finn.profiles,
  campus_alerts boolean not null,
  private_alerts boolean not null,
  revision integer not null default 1,
  enabled_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz,
  check (campus_alerts or private_alerts),
  check ((not private_alerts and session_hash is null and owner_id is null)
    or (private_alerts and session_hash is not null and owner_id is not null))
);
create index push_by_owner on finn.push_devices (owner_id) where private_alerts;
create table finn.push_deliveries (
  event_id bigint not null references finn.notice_events,
  device_id uuid not null references finn.push_devices on delete cascade,
  revision integer not null,
  attempts integer not null default 0 check (attempts between 0 and 3),
  state text not null default 'pending' check (state in ('pending','working','sent','failed','cancelled')),
  available_at timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  primary key (event_id,device_id)
);
create index push_ready on finn.push_deliveries (available_at, event_id) where state in ('pending','working');

alter table finn.profile_display enable row level security;
alter table finn.recognitions enable row level security;
alter table finn.notice_events enable row level security;
alter table finn.notice_inbox enable row level security;
alter table finn.push_devices enable row level security;
alter table finn.push_deliveries enable row level security;

create function finn.avatar_json(d finn.profile_display) returns jsonb
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when d.user_id is not null then jsonb_build_object(
    'skin', d.skin, 'hair', d.hair, 'glasses', d.glasses, 'outfit', d.outfit, 'background', d.background
  ) end
$$;

create function finn.profile_overview() returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('avatar', finn.avatar_json(d), 'shareHero', coalesce(d.share_hero,false),
    'shareName', coalesce(d.share_name,false),
    'lost', (select count(*) from finn.reports r where r.owner_id=p.user_id and r.campus_slug='necn' and r.kind='lost'),
    'found', (select count(*) from finn.reports r where r.owner_id=p.user_id and r.campus_slug='necn' and r.kind='found'),
    'recovered', (select count(*) from finn.verified_returns v where p.user_id in (v.finder_id,v.claimant_id)))
  from finn.profiles p left join finn.profile_display d on d.user_id=p.user_id
  where p.user_id=finn.actor_id() and p.campus_slug='necn'
$$;

create function finn.save_profile_display(skin text, hair text, glasses text, outfit text, bg text, hero boolean, real_name boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if not exists (select from finn.profiles p where p.user_id=finn.actor_id() and p.campus_slug='necn') then return false; end if;
  insert into finn.profile_display (user_id,skin,hair,glasses,outfit,background,share_hero,share_name)
    values (finn.actor_id(),skin,hair,glasses,outfit,bg,hero,real_name)
  on conflict (user_id) do update set skin=excluded.skin,hair=excluded.hair,glasses=excluded.glasses,
    outfit=excluded.outfit,background=excluded.background,share_hero=excluded.share_hero,share_name=excluded.share_name;
  return true;
end $$;

create function finn.member_activity(section text, skip_rows integer) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with activity as (
    select r.id, r.name, r.created_at as at,
      case when r.publication_state='published' then r.public_slug end as slug,
      case when r.publication_state='published' then r.recovery_state else r.publication_state end as status,
      r.kind as role
    from finn.reports r where section in ('lost','found') and r.kind=section and r.owner_id=finn.actor_id() and r.campus_slug='necn'
    union all
    select c.id, case when r.publication_state='published' then r.name end, c.created_at,
      case when r.publication_state='published' then r.public_slug end, c.status, 'claimant'
    from finn.claims c join finn.reports r on r.id=c.found_id
    where section='claims' and c.claimant_id=finn.actor_id() and r.campus_slug='necn'
    union all
    select r.id, case when r.publication_state='published' then r.name end, v.recovered_at,
      case when r.publication_state='published' then r.public_slug end, 'recovered',
      case when v.finder_id=finn.actor_id() then 'finder' else 'claimant' end
    from finn.verified_returns v join finn.reports r on r.id=v.found_id
    where section='history' and finn.actor_id() in (v.finder_id,v.claimant_id)
  ), page as (
    select *, row_number() over(order by at desc,id desc) as n from activity
    order by at desc,id desc limit 21 offset greatest(0,least(skip_rows,5000))
  )
  select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(page)-'n' order by n) from page where n <= skip_rows+20),'[]'::jsonb),
    'more',exists(select from page where n=skip_rows+21))
$$;

create function finn.campus_heroes() returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with current_heroes as (
    select distinct on (h.finder_id) h.finder_id,h.starts_at,h.expires_at
    from finn.recognitions h join finn.profile_display d on d.user_id=h.finder_id and d.share_hero
    join finn.reports r on r.id=h.found_id and r.campus_slug='necn' and r.publication_state='published' and r.recovery_state='recovered'
    where h.starts_at <= now() and h.expires_at > now() order by h.finder_id,h.starts_at desc,h.found_id
  ), featured as (
    select coalesce(case when d.share_name then p.full_name end,'Campus Hero') as name,
      finn.avatar_json(d) as avatar,h.starts_at,h.expires_at
    from current_heroes h join finn.profiles p on p.user_id=h.finder_id and p.campus_slug='necn'
    join finn.profile_display d on d.user_id=p.user_id order by h.starts_at desc limit 100
  )
  select coalesce(jsonb_agg(jsonb_build_object('name',name,'avatar',avatar,'recognizedAt',starts_at,'expiresAt',expires_at)
    order by starts_at desc),'[]'::jsonb) from featured
$$;

create function finn.record_notice(kind text, event_key text, report uuid, recipients uuid[]) returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare notice bigint;
begin
  insert into finn.notice_events (kind,event_key,report_id) values (kind,event_key,report)
    on conflict do nothing returning id into notice;
  if notice is not null and kind <> 'lost' then
    insert into finn.notice_inbox (event_id,recipient_id)
    select notice,p.user_id from finn.profiles p where p.campus_slug='necn' and p.user_id=any(recipients);
  end if;
end $$;

create function finn.on_lost_notice() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.event_type='lost_report_published' and exists (select from finn.reports r where r.id=new.report_id
     and r.kind='lost' and r.campus_slug='necn' and r.publication_state='published' and r.recovery_state='open') then
    perform finn.record_notice('lost','lost:'||new.report_id,new.report_id,null);
  end if;
  return new;
end $$;
create trigger published_lost_notice after insert on finn.report_outbox for each row execute function finn.on_lost_notice();

create function finn.on_claim_notice() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare finder uuid; category text;
begin
  select owner_id into finder from finn.reports r where r.id=new.found_id and r.campus_slug='necn';
  if finder is null then return new; end if;
  if tg_op='INSERT' then
    perform finn.record_notice('claim','claim:'||new.id,new.found_id,array[finder]);
  elsif old.status <> new.status then
    category := case new.status when 'handover_pending' then 'handover' when 'disputed' then 'dispute'
      when 'closed' then 'claim_closed' end;
    if category is not null then
      perform finn.record_notice(category,category||':'||new.id||':'||new.version,new.found_id,
        case when category='claim_closed' then array[new.claimant_id] else array[finder,new.claimant_id] end);
    end if;
  end if;
  return new;
end $$;
create trigger claim_notice after insert or update of status on finn.claims for each row execute function finn.on_claim_notice();

create function finn.on_custody_notice() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare finder uuid; recipients uuid[];
begin
  select owner_id into finder from finn.reports r where r.id=new.found_id and r.campus_slug='necn';
  if finder is null then return new; end if;
  if tg_op='INSERT' then
    perform finn.record_notice('custody_suggested','custody_suggested:'||new.id,new.found_id,array[finder]);
  elsif old.status <> new.status and new.status='accepted' then
    select array_agg(c.claimant_id) into recipients from finn.claims c
      where c.found_id=new.found_id and c.status in ('pending','handover_pending','disputed');
    perform finn.record_notice('custody_updated','custody_updated:'||new.id,new.found_id,array[finder,new.author_id]||recipients);
  elsif old.status <> new.status and new.status='dismissed' then
    perform finn.record_notice('custody_dismissed','custody_dismissed:'||new.id,new.found_id,array[new.author_id]);
  end if;
  return new;
end $$;
create trigger custody_notice after insert or update of status on finn.custody_suggestions for each row execute function finn.on_custody_notice();

create function finn.on_recovery_notice() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare verified finn.verified_returns%rowtype;
begin
  select * into verified from finn.verified_returns v where v.found_id=new.found_id;
  if found then
    insert into finn.recognitions (found_id,finder_id,starts_at,expires_at)
      values (verified.found_id,verified.finder_id,verified.recovered_at,verified.recovered_at+interval '168 hours')
      on conflict do nothing;
    perform finn.record_notice('recovered','recovered:'||new.found_id,new.found_id,array[verified.finder_id,verified.claimant_id]);
  end if;
  return new;
end $$;
create trigger recovery_notice after insert on finn.recoveries for each row execute function finn.on_recovery_notice();

create function finn.notice_page(recipient uuid, filter_kind text, skip_rows integer) returns jsonb
language sql stable set search_path = pg_catalog, pg_temp as $$
  with page as (
    select e.id, e.kind,e.created_at as at,
      case when r.publication_state='published' then r.public_slug end as slug,i.read_at is not null as read
    from finn.notice_events e join finn.reports r on r.id=e.report_id and r.campus_slug='necn'
    left join finn.notice_inbox i on i.event_id=e.id and i.recipient_id=recipient
    where ((e.kind='lost' and r.kind='lost' and r.publication_state='published') or i.recipient_id is not null)
      and (filter_kind='all' or e.kind=filter_kind)
    order by e.id desc limit 21 offset greatest(0,least(skip_rows,5000))
  ), visible as (select * from page order by id desc limit 20)
  select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
    'id',id::text,'kind',kind,'at',at,'slug',slug,'read',read
  ) order by id desc) from visible),'[]'::jsonb),'more',(select count(*)=21 from page))
$$;

create function finn.public_notices(filter_kind text, skip_rows integer) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select finn.notice_page(null,filter_kind,skip_rows)
$$;
create function finn.member_notices(filter_kind text, skip_rows integer) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select finn.notice_page(finn.actor_id(),filter_kind,skip_rows)
$$;
create function finn.read_notice(notice bigint) returns boolean
language sql security definer set search_path = pg_catalog, pg_temp as $$
  with changed as (update finn.notice_inbox set read_at=coalesce(read_at,now())
    where recipient_id=finn.actor_id() and event_id=notice returning event_id)
  select exists(select from changed)
$$;

revoke execute on function finn.avatar_json(finn.profile_display),finn.profile_overview(),
  finn.save_profile_display(text,text,text,text,text,boolean,boolean),finn.member_activity(text,integer),
  finn.campus_heroes(),finn.record_notice(text,text,uuid,uuid[]),finn.on_lost_notice(),finn.on_claim_notice(),
  finn.on_custody_notice(),finn.on_recovery_notice(),finn.notice_page(uuid,text,integer),
  finn.public_notices(text,integer),finn.member_notices(text,integer),finn.read_notice(bigint) from public;
grant execute on function finn.profile_overview(),finn.save_profile_display(text,text,text,text,text,boolean,boolean),
  finn.member_activity(text,integer),finn.member_notices(text,integer),finn.read_notice(bigint) to finn_member;
grant execute on function finn.campus_heroes(),finn.public_notices(text,integer) to finn_guest;

create function finn.push_device_status(device bytea, session_key bytea) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('campus',d.campus_alerts,'private',d.private_alerts,
    'privateConnected',coalesce(d.session_hash=session_key and s.expires_at>now(),false))
  from finn.push_devices d left join finn.sessions s on s.id_hash=d.session_hash
  where d.device_hash=device and (d.expires_at is null or d.expires_at>now())
$$;

create function finn.save_push_device(device bytea, session_key bytea, address text, public_key text, auth_key text,
  campus boolean, private_mode boolean, expiration timestamptz) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare member uuid;
begin
  if private_mode then
    select s.user_id into member from finn.sessions s join finn.profiles p on p.user_id=s.user_id and p.campus_slug='necn'
      where s.id_hash=session_key and s.expires_at>now();
    if member is null then return 'forbidden'; end if;
  end if;
  begin
    insert into finn.push_devices as d (device_hash,endpoint,p256dh,auth,session_hash,owner_id,campus_alerts,private_alerts,expires_at)
      values (device,address,public_key,auth_key,case when private_mode then session_key end,member,campus,private_mode,expiration)
    on conflict (device_hash) do update set endpoint=excluded.endpoint,p256dh=excluded.p256dh,auth=excluded.auth,
      session_hash=excluded.session_hash,owner_id=excluded.owner_id,campus_alerts=excluded.campus_alerts,
      private_alerts=excluded.private_alerts,expires_at=excluded.expires_at,revision=d.revision+1,enabled_at=clock_timestamp()
    where row(d.endpoint,d.p256dh,d.auth,d.session_hash,d.owner_id,d.campus_alerts,d.private_alerts,d.expires_at)
      is distinct from row(excluded.endpoint,excluded.p256dh,excluded.auth,excluded.session_hash,excluded.owner_id,
        excluded.campus_alerts,excluded.private_alerts,excluded.expires_at);
  exception when unique_violation then
    return 'conflict';
  end;
  return 'saved';
end $$;

create function finn.remove_push_device(device bytea) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  delete from finn.push_devices where device_hash=device
$$;

create function finn.push_allowed(event bigint, device uuid, edition integer) returns boolean
language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from finn.notice_events e join finn.reports r on r.id=e.report_id and r.campus_slug='necn'
    join finn.push_devices d on d.id=device and d.revision=edition
    where e.id=event and e.created_at > now()-interval '24 hours' and d.enabled_at<=e.created_at
      and (d.expires_at is null or d.expires_at>now())
      and (
        (e.kind='lost' and d.campus_alerts and r.kind='lost' and r.publication_state='published' and r.recovery_state='open') or
        (e.kind not in ('lost','match') and d.private_alerts and r.publication_state='published'
          and exists(select from finn.notice_inbox i where i.event_id=e.id and i.recipient_id=d.owner_id)
          and exists(select from finn.sessions s where s.id_hash=d.session_hash and s.user_id=d.owner_id and s.expires_at>now()))
      )
  )
$$;

create function finn.expand_push_events() returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare event record; processed integer := 0;
begin
  for event in select e.id,e.kind from finn.notice_events e where not e.expanded order by e.id limit 20 for update skip locked loop
    insert into finn.push_deliveries (event_id,device_id,revision)
    select event.id,d.id,d.revision from finn.push_devices d
    where ((event.kind='lost' and d.campus_alerts) or (event.kind not in ('lost','match') and d.private_alerts))
      and finn.push_allowed(event.id,d.id,d.revision) on conflict do nothing;
    update finn.notice_events e set expanded=true where e.id=event.id;
    processed := processed+1;
  end loop;
  return processed;
end $$;

create function finn.lease_push_delivery(lease uuid)
returns table(event_id text,device_id uuid,revision integer,endpoint text,p256dh text,auth text,kind text,slug text,attempt integer)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update finn.push_deliveries q set state='failed',lease_id=null,lease_until=null
    where q.state='working' and q.lease_until<=now() and q.attempts>=3;
  return query with eligible as (
    select q.event_id,q.device_id from finn.push_deliveries q
    where q.attempts<3 and ((q.state='pending' and q.available_at<=now()) or (q.state='working' and q.lease_until<=now()))
    order by q.available_at,q.event_id,q.device_id limit 30 for update skip locked
  ), cancelled as (
    update finn.push_deliveries q set state='cancelled',lease_id=null,lease_until=null from eligible v
    where q.event_id=v.event_id and q.device_id=v.device_id and not finn.push_allowed(q.event_id,q.device_id,q.revision)
  ), leased as (
    update finn.push_deliveries q set state='working',attempts=q.attempts+1,lease_id=lease,lease_until=now()+interval '40 seconds'
    from (select v.event_id,v.device_id from eligible v join finn.push_deliveries candidate
      on candidate.event_id=v.event_id and candidate.device_id=v.device_id
      where finn.push_allowed(candidate.event_id,candidate.device_id,candidate.revision)
      order by candidate.available_at,v.event_id,v.device_id limit 1) chosen
    where q.event_id=chosen.event_id and q.device_id=chosen.device_id returning q.*
  )
  select q.event_id::text,q.device_id,q.revision,d.endpoint,d.p256dh,d.auth,e.kind,
    case when e.kind='lost' then r.public_slug end,q.attempts
  from leased q join finn.push_devices d on d.id=q.device_id
    join finn.notice_events e on e.id=q.event_id join finn.reports r on r.id=e.report_id;
end $$;

create function finn.confirm_push_delivery(event bigint, device uuid, lease uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists(select from finn.push_deliveries q where q.event_id=event and q.device_id=device
    and q.lease_id=lease and q.lease_until>now() and q.state='working' and finn.push_allowed(event,device,q.revision))
$$;

create function finn.finish_push_delivery(event bigint, device uuid, lease uuid, outcome text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare task finn.push_deliveries%rowtype;
begin
  if outcome='expired' then perform 1 from finn.push_devices d where d.id=device for update; end if;
  select * into task from finn.push_deliveries q where q.event_id=event and q.device_id=device
    and q.lease_id=lease and q.state='working' for update;
  if not found then return; end if;
  if outcome='expired' then delete from finn.push_devices d where d.id=device and d.revision=task.revision; end if;
  update finn.push_deliveries q set state=case
      when outcome='sent' then 'sent' when outcome='cancelled' then 'cancelled'
      when outcome='retry' and q.attempts<3 then 'pending' else 'failed' end,
    available_at=now()+case when q.attempts=1 then interval '30 seconds' else interval '2 minutes' end,
    lease_id=null,lease_until=null
  where q.event_id=event and q.device_id=device and q.lease_id=lease;
end $$;

revoke execute on function finn.push_device_status(bytea,bytea),finn.save_push_device(bytea,bytea,text,text,text,boolean,boolean,timestamptz),
  finn.remove_push_device(bytea),finn.push_allowed(bigint,uuid,integer),finn.expand_push_events(),finn.lease_push_delivery(uuid),
  finn.confirm_push_delivery(bigint,uuid,uuid),finn.finish_push_delivery(bigint,uuid,uuid,text) from public;
grant execute on function finn.push_device_status(bytea,bytea),finn.save_push_device(bytea,bytea,text,text,text,boolean,boolean,timestamptz),
  finn.remove_push_device(bytea) to finn_service;
grant execute on function finn.expand_push_events(),finn.lease_push_delivery(uuid),
  finn.confirm_push_delivery(bigint,uuid,uuid),finn.finish_push_delivery(bigint,uuid,uuid,text) to finn_push;

commit;
