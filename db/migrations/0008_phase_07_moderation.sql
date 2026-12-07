begin;

create role finn_moderation_worker nologin;
grant finn_moderation_worker to finn_runtime;
grant usage on schema finn to finn_moderation_worker;

create table finn.report_fingerprints (
  report_id uuid primary key references finn.reports,
  owner_id uuid not null references finn.profiles,
  fingerprint bytea not null check (octet_length(fingerprint)=32),
  created_at timestamptz not null default now()
);
create index recent_owner_fingerprints on finn.report_fingerprints (owner_id,fingerprint,created_at desc);

create table finn.moderation_cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references finn.profiles,
  report_id uuid unique references finn.reports,
  reason text not null check (reason in ('private_detail','possible_duplicate','possible_spam','possible_abuse',
    'unclear_photo','photo_review','confirmed_solicitation')),
  signature bytea,
  submission_key uuid,
  action text check (action in ('warning','24_hours','7_days')),
  restriction_until timestamptz,
  vision text not null default 'not_requested' check (vision in ('not_requested','queued','working','unavailable','possible_screenshot','no_cue')),
  vision_attempts smallint not null default 0 check (vision_attempts between 0 and 2),
  vision_lease uuid,
  vision_until timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id,signature),
  unique (owner_id,submission_key),
  check ((reason='confirmed_solicitation' and report_id is null and signature is not null
      and octet_length(signature)=32 and submission_key is not null and action is not null)
    or (reason<>'confirmed_solicitation' and report_id is not null and signature is null and submission_key is null and action is null)),
  check ((restriction_until is not null) = coalesce(action in ('24_hours','7_days'),false))
);
create index moderation_owner on finn.moderation_cases (owner_id,created_at desc);
create index moderation_vision_ready on finn.moderation_cases (created_at,id) where vision in ('queued','working');

create table finn.moderation_appeals (
  case_id uuid primary key references finn.moderation_cases,
  author_id uuid not null references finn.profiles,
  explanation text not null check (char_length(btrim(explanation)) between 1 and 1200),
  created_at timestamptz not null default now()
);
create table finn.moderation_concerns (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references finn.profiles,
  report_id uuid not null references finn.reports,
  reason text not null check (reason in ('spam','irrelevant','abusive','privacy')),
  detail text not null check (char_length(detail)<=500),
  created_at timestamptz not null default now(),
  unique(author_id,report_id)
);
create index moderation_concern_owner on finn.moderation_concerns (author_id,created_at desc);

alter table finn.report_fingerprints enable row level security;
alter table finn.moderation_cases enable row level security;
alter table finn.moderation_appeals enable row level security;
alter table finn.moderation_concerns enable row level security;

-- Serializes the duplicate check and the report insert against other submissions from this account.
create function finn.choose_report_review(fingerprint bytea, hold_reason text) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare until_at timestamptz;
begin
  select p.restricted_until into until_at from finn.profiles p
    where p.user_id=finn.actor_id() and p.campus_slug='necn' for update;
  if not found or until_at > now() then return 'restricted'; end if;
  if hold_reason not in ('private_detail','possible_spam','possible_abuse','unclear_photo') and fingerprint is not null
    and exists (select from finn.report_fingerprints f join finn.reports r on r.id=f.report_id
      where f.owner_id=finn.actor_id() and f.fingerprint=choose_report_review.fingerprint
        and f.created_at >= now()-interval '24 hours' and r.recovery_state='open'
        and r.publication_state in ('published','held','pending_review')) then return 'possible_duplicate'; end if;
  return hold_reason;
end $$;

create function finn.record_report_review(report uuid, fingerprint bytea, hold_reason text, check_photo boolean)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare item finn.reports%rowtype;
begin
  select * into item from finn.reports r
    where r.id=report and r.owner_id=finn.actor_id() and r.campus_slug='necn';
  if not found then raise exception 'Report review authorization failed'; end if;
  -- Repeated holds must not restart the duplicate window for the original report.
  if fingerprint is not null and hold_reason<>'possible_duplicate' then
    insert into finn.report_fingerprints (report_id,owner_id,fingerprint) values(report,item.owner_id,fingerprint)
      on conflict do nothing;
  end if;
  if item.publication_state='held' and hold_reason<>'clear' then
    insert into finn.moderation_cases (owner_id,report_id,reason,vision)
      values (item.owner_id,report,hold_reason,case when check_photo and hold_reason='photo_review' then 'queued' else 'not_requested' end)
      on conflict do nothing;
  end if;
end $$;

-- Only the service can record a confirmed rule violation. No model or member role can call this function.
create function finn.confirm_report_solicitation(actor uuid, request_key uuid, signature bytea) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare existing_action text; decision text; restrictions timestamptz; new_until timestamptz; prior_count integer;
begin
  select p.restricted_until into restrictions from finn.profiles p
    where p.user_id=actor and p.campus_slug='necn' for update;
  if not found then return 'restricted'; end if;
  select c.action into existing_action from finn.moderation_cases c where c.owner_id=actor and c.action is not null
    and (c.signature=confirm_report_solicitation.signature or c.submission_key=request_key)
    order by c.created_at limit 1;
  if found then return existing_action; end if;
  if restrictions > now() then return 'restricted'; end if;
  select count(*) into prior_count from finn.moderation_cases c where c.owner_id=actor and c.action is not null;
  decision := case prior_count when 0 then 'warning' when 1 then '24_hours' else '7_days' end;
  new_until := case decision when '24_hours' then now()+interval '24 hours' when '7_days' then now()+interval '168 hours' end;
  insert into finn.moderation_cases (owner_id,reason,signature,submission_key,action,restriction_until)
    values(actor,'confirmed_solicitation',signature,request_key,decision,new_until);
  if new_until is not null then update finn.profiles set restricted_until=new_until where user_id=actor; end if;
  return decision;
end $$;

create function finn.moderation_status() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('restrictedUntil',case when p.restricted_until>now() then p.restricted_until end,
    'cases',coalesce((select jsonb_agg(entry order by at desc) from (
      select c.created_at as at, jsonb_build_object('id',c.id,'name',r.name,'at',c.created_at,'reason',c.reason,
        'vision',c.vision,'state',case when c.action is not null then 'confirmed'
          when r.publication_state='pending_review' then 'held' else r.publication_state end,
        'action',c.action,'until',c.restriction_until,'appealAt',a.created_at) as entry
      from finn.moderation_cases c left join finn.reports r on r.id=c.report_id
      left join finn.moderation_appeals a on a.case_id=c.id
      where c.owner_id=p.user_id order by c.created_at desc,c.id limit 50
    ) cases),'[]'::jsonb),
    'concerns',coalesce((select jsonb_agg(entry order by at desc) from (
      select c.created_at as at,jsonb_build_object('id',c.id,'reason',c.reason,'at',c.created_at) as entry
      from finn.moderation_concerns c where c.author_id=p.user_id order by c.created_at desc,c.id limit 30
    ) concerns),'[]'::jsonb))
  from finn.profiles p where p.user_id=finn.actor_id() and p.campus_slug='necn'
$$;

create function finn.submit_moderation_appeal(target uuid, reason_text text) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare prior text;
begin
  if not exists (select from finn.moderation_cases c where c.id=target and c.owner_id=finn.actor_id()) then return 'not_found'; end if;
  insert into finn.moderation_appeals (case_id,author_id,explanation) values(target,finn.actor_id(),reason_text)
    on conflict do nothing;
  if found then return 'pending'; end if;
  select a.explanation into prior from finn.moderation_appeals a where a.case_id=target and a.author_id=finn.actor_id();
  return case when prior=reason_text then 'pending' else 'conflict' end;
end $$;

create function finn.submit_moderation_concern(slug text, reason_text text, note text) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare target uuid;
begin
  if not exists(select from finn.profiles p where p.user_id=finn.actor_id() and p.campus_slug='necn'
    and (p.restricted_until is null or p.restricted_until<=now())) then return 'restricted'; end if;
  select r.id into target from finn.reports r where r.public_slug=slug and r.campus_slug='necn'
    and r.publication_state='published' and r.owner_id<>finn.actor_id();
  if not found then return 'not_found'; end if;
  insert into finn.moderation_concerns (author_id,report_id,reason,detail) values(finn.actor_id(),target,reason_text,note)
    on conflict do nothing;
  return 'pending';
end $$;

create function finn.support_report_status() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('reports',coalesce(jsonb_agg(row_json order by at desc),'[]'::jsonb))
  from (
    select r.created_at as at, jsonb_build_object('kind',r.kind,'name',r.name,'at',r.created_at,
      'state',case when r.publication_state='published' then r.recovery_state else r.publication_state end,
      'slug',case when r.publication_state='published' then r.public_slug end) as row_json
    from finn.reports r where r.owner_id=finn.actor_id() and r.campus_slug='necn'
    order by r.created_at desc,r.id limit 12
  ) recent
$$;

create function finn.lease_moderation_image(lease uuid)
returns table(case_id uuid,storage_key text,byte_size integer,checksum bytea)
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  update finn.moderation_cases c set vision='unavailable',vision_lease=null,vision_until=null
    where c.vision='working' and c.vision_until<=now() and c.vision_attempts>=2;
  return query with next_job as (
    select c.id,m.storage_key,m.byte_size,m.checksum from finn.moderation_cases c join finn.reports r on r.id=c.report_id
      and r.campus_slug='necn' and r.publication_state='held'
    join finn.report_media a on a.report_id=r.id and a.ordinal=0
    join finn.staged_media m on m.id=a.media_id and m.state='attached'
    where c.vision_attempts<2 and (c.vision='queued' or (c.vision='working' and c.vision_until<=now()))
    order by c.created_at,c.id limit 1 for update of c skip locked
  ), take as (
    update finn.moderation_cases c set vision='working',vision_attempts=c.vision_attempts+1,
      vision_lease=lease,vision_until=now()+interval '60 seconds'
    from next_job j where c.id=j.id returning c.id
  )
  select j.id,j.storage_key,j.byte_size,j.checksum from next_job j join take t on t.id=j.id;
end $$;

create function finn.finish_moderation_image(target uuid, lease uuid, cue text) returns void
language sql security definer set search_path=pg_catalog,pg_temp as $$
  update finn.moderation_cases c set vision=cue,vision_lease=null,vision_until=null
  where c.id=target and c.vision='working' and c.vision_lease=lease and c.vision_until>now()
    and cue in ('unavailable','possible_screenshot','no_cue')
    and exists(select from finn.reports r where r.id=c.report_id and r.publication_state='held')
$$;

revoke execute on function finn.choose_report_review(bytea,text),finn.record_report_review(uuid,bytea,text,boolean),
  finn.confirm_report_solicitation(uuid,uuid,bytea),finn.moderation_status(),finn.submit_moderation_appeal(uuid,text),
  finn.submit_moderation_concern(text,text,text),finn.support_report_status(),finn.lease_moderation_image(uuid),
  finn.finish_moderation_image(uuid,uuid,text) from public;
grant execute on function finn.choose_report_review(bytea,text),finn.record_report_review(uuid,bytea,text,boolean),
  finn.moderation_status(),finn.submit_moderation_appeal(uuid,text),finn.submit_moderation_concern(text,text,text),
  finn.support_report_status() to finn_member;
grant execute on function finn.confirm_report_solicitation(uuid,uuid,bytea) to finn_service;
grant execute on function finn.lease_moderation_image(uuid),finn.finish_moderation_image(uuid,uuid,text) to finn_moderation_worker;

commit;
