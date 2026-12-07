begin;

-- Provision this role and its named reviewers only in an isolated test database.
-- The ordinary finn_runtime role deliberately receives no membership or grants.
create role finn_local_reviewer nologin;
grant usage on schema finn to finn_local_reviewer;

create table finn.local_reviewers (
  actor_id uuid primary key references finn.profiles(user_id),
  expires_at timestamptz not null
);
create table finn.local_review_events (
  kind text not null check (kind in ('photo','appeal','dispute')),
  target_id uuid not null,
  request_key uuid not null,
  reviewer_id uuid not null references finn.profiles(user_id),
  version integer not null check (version > 0),
  decision text not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 600),
  created_at timestamptz not null default clock_timestamp(),
  primary key (kind,target_id,request_key)
);
alter table finn.local_reviewers enable row level security;
alter table finn.local_review_events enable row level security;
alter table finn.moderation_cases add column photo_review_version integer not null default 1;
alter table finn.moderation_appeals
  add column review_version integer not null default 1,
  add column review_state text not null default 'pending' check (review_state in ('pending','needs_evidence','reopened')),
  add column review_note text;

create function finn.local_review_allowed() returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select finn.recovery_member(finn.actor_id()) and exists (select from finn.local_reviewers
    where actor_id=finn.actor_id() and expires_at>now())
$$;

-- This view is private to the function owner. Cases own their evidence scope.
create view finn.local_review_targets as
  select 'photo'::text as kind,c.id,r.id as report_id,r.owner_id,null::uuid as other_actor,
    c.photo_review_version as version,coalesce(r.name,'Photo-only complaint') as title,c.created_at as at
  from finn.moderation_cases c join finn.reports r on r.id=c.report_id
  where r.campus_slug='necn' and r.publication_state='held'
    and exists(select from finn.report_media a where a.report_id=r.id)
  union all
  select 'appeal',c.id,r.id,a.author_id,null,a.review_version,coalesce(r.name,'Moderation appeal'),a.created_at
  from finn.moderation_appeals a join finn.moderation_cases c on c.id=a.case_id
  left join finn.reports r on r.id=c.report_id
  where a.withdrawn_at is null and a.review_state in ('pending','needs_evidence')
    and (c.action is not null or (r.campus_slug='necn' and r.publication_state in ('held','rejected')))
  union all
  select 'dispute',c.id,r.id,r.owner_id,c.claimant_id,c.version,r.name,c.created_at
  from finn.claims c join finn.reports r on r.id=c.found_id
  where r.campus_slug='necn' and r.publication_state='published' and c.status='disputed';

create function finn.local_review_queue() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(entry order by at,id),'[]'::jsonb) from (
    select t.at,t.id,jsonb_build_object('id',t.id,'kind',t.kind,'title',t.title,'version',t.version,'at',t.at) as entry
    from finn.local_review_targets t where finn.local_review_allowed()
      and t.owner_id<>finn.actor_id() and t.other_actor is distinct from finn.actor_id()
    order by t.at,t.id limit 30
  ) visible
$$;

create function finn.local_review_media(category text,target uuid)
returns table(slot integer,storage_key text,byte_size integer,checksum bytea)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  with visible as (
    select t.* from finn.local_review_targets t where t.kind=category and t.id=target and finn.local_review_allowed()
      and t.owner_id<>finn.actor_id() and t.other_actor is distinct from finn.actor_id()
  )
  select a.ordinal::integer,m.storage_key,m.byte_size,m.checksum
  from visible t join finn.report_media a on a.report_id=t.report_id
  join finn.staged_media m on m.id=a.media_id and m.state='attached'
  where t.kind in ('photo','appeal')
  union all
  select 0,m.storage_key,m.byte_size,m.checksum
  from visible t join finn.claim_evidence e on e.claim_id=t.id
  join finn.staged_media m on m.id=e.media_id and m.state='attached' where t.kind='dispute'
$$;

create function finn.local_review_case(category text,target uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('id',t.id,'kind',t.kind,'title',t.title,'version',t.version,'at',t.at,
    'photos',(select coalesce(jsonb_agg(m.slot order by m.slot),'[]'::jsonb) from finn.local_review_media(category,target) m),
    'facts',case category
      when 'photo' then jsonb_build_array(
        jsonb_build_object('label','Description','text',coalesce(r.description,'')),
        jsonb_build_object('label','Location','text',coalesce(r.location,'')),
        jsonb_build_object('label','Current custody','text',coalesce(r.custody,'')),
        jsonb_build_object('label','Hold reason','text',c.reason),
        jsonb_build_object('label','Image advisory','text',c.vision),
        jsonb_build_object('label','Consent to share','text',case when c.photo_consent_at is null then 'Missing' else 'Recorded' end))
      when 'appeal' then jsonb_build_array(
        jsonb_build_object('label','Original reason','text',c.reason),
        jsonb_build_object('label','Original action','text',coalesce(c.action,r.publication_state,'')),
        jsonb_build_object('label','Appeal','text',a.explanation))
      else jsonb_build_array(
        jsonb_build_object('label','Claim evidence','text',coalesce(e.detail,'')),
        jsonb_build_object('label','Handover confirmation','text',case when flags.confirmed then 'Already recorded' else 'None recorded' end))
    end,
    'actions',case category
      when 'photo' then to_jsonb(case when c.reason='photo_review' and c.photo_consent_at is not null
        then array['approve','reject'] else array['reject'] end)
      when 'appeal' then to_jsonb(case when c.reason='photo_review' and r.publication_state='rejected'
        then array['request_evidence','reopen_photo'] else array['request_evidence'] end)
      else to_jsonb(case when flags.confirmed then array['keep_pending'] else array['keep_pending','resume_verification'] end)
    end)
  from finn.local_review_targets t left join finn.reports r on r.id=t.report_id
  left join finn.moderation_cases c on category in ('photo','appeal') and c.id=t.id
  left join finn.moderation_appeals a on category='appeal' and a.case_id=t.id
  left join finn.claim_evidence e on category='dispute' and e.claim_id=t.id
  cross join lateral (select exists(select from finn.handover_confirmations h
    where category='dispute' and h.claim_id=t.id) as confirmed) flags
  where t.kind=category and t.id=target and finn.local_review_allowed()
    and t.owner_id<>finn.actor_id() and t.other_actor is distinct from finn.actor_id()
$$;

create function finn.decide_local_review(category text,target uuid,key uuid,expected integer,choice text,note text,verified_count integer)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare reviewer uuid := finn.actor_id(); item finn.reports%rowtype; moderation finn.moderation_cases%rowtype;
  appeal finn.moderation_appeals%rowtype; claim finn.claims%rowtype; replay finn.local_review_events%rowtype;
  total integer; attached integer;
begin
  if not finn.local_review_allowed() then return 'not_found'; end if;
  perform from finn.local_reviewers l where l.actor_id=reviewer and l.expires_at>now() for share;
  if not found then return 'not_found'; end if;
  if target is null or key is null or expected is null or expected<1 or note is null
    or char_length(btrim(note)) not between 1 and 600 then return 'conflict'; end if;

  -- Serialize retries for the same review case. Report locks also serialize
  -- withdrawal, publication, competing claims and mutual confirmation.
  perform pg_advisory_xact_lock(hashtextextended(category||':'||target,0));
  select * into replay from finn.local_review_events x where x.kind=category and x.target_id=target and x.request_key=key;
  if found then
    if replay.reviewer_id<>reviewer then return 'not_found'; end if;
    return case when replay.version=expected and replay.decision=choice and replay.reason=note then choice else 'conflict' end;
  end if;

  if category in ('photo','appeal') then
    select * into moderation from finn.moderation_cases c where c.id=target and c.owner_id<>reviewer;
    if not found then return 'not_found'; end if;
    if moderation.report_id is not null then
      select * into item from finn.reports r where r.id=moderation.report_id and r.campus_slug='necn' for update;
      if not found then return 'not_found'; end if;
    end if;
    select * into moderation from finn.moderation_cases c where c.id=target for update;
    if category='photo' then
      if item.publication_state is distinct from 'held' or moderation.photo_review_version<>expected then return 'conflict'; end if;
      select count(*),count(m.id) into total,attached from finn.report_media a
        left join finn.staged_media m on m.id=a.media_id and m.state='attached' where a.report_id=item.id;
      if total=0 then return 'not_found'; end if;
      if choice='approve' then
        if moderation.reason<>'photo_review' or moderation.photo_consent_at is null or total<>attached or total<>verified_count
          or verified_count is null or (item.kind='lost' and total<>1) or (item.kind='found' and total not between 1 and 6)
          then return 'conflict'; end if;
        update finn.report_media set public_photo_approved=true where report_id=item.id;
        update finn.reports set publication_state='published' where id=item.id;
      elsif choice='reject' then
        update finn.reports set publication_state='rejected' where id=item.id;
      else return 'conflict'; end if;
      update finn.moderation_cases set photo_review_version=photo_review_version+1,
        vision=case when vision in ('queued','working') then 'not_requested' else vision end,
        vision_lease=null,vision_until=null where id=target;
    else
      select * into appeal from finn.moderation_appeals a where a.case_id=target and a.author_id<>reviewer for update;
      if not found then return 'not_found'; end if;
      if appeal.withdrawn_at is not null or appeal.review_state='reopened' or appeal.review_version<>expected
        or (moderation.action is null and coalesce(item.publication_state not in ('held','rejected'),true)) then return 'conflict'; end if;
      if choice='request_evidence' then
        update finn.moderation_appeals set review_state='needs_evidence',review_note=note,
          review_version=review_version+1 where case_id=target;
      elsif choice='reopen_photo' and moderation.reason='photo_review' and item.publication_state='rejected' then
        update finn.moderation_appeals set review_state='reopened',review_note=note,
          review_version=review_version+1 where case_id=target;
        update finn.reports set publication_state='held' where id=item.id;
      else return 'conflict'; end if;
    end if;
  elsif category='dispute' then
    select r.* into item from finn.reports r join finn.claims c on c.found_id=r.id
      where c.id=target and r.campus_slug='necn' and r.publication_state='published'
        and r.owner_id<>reviewer and c.claimant_id<>reviewer for update of r;
    if not found then return 'not_found'; end if;
    select * into claim from finn.claims c where c.id=target and c.found_id=item.id for update;
    if not found then return 'not_found'; end if;
    if claim.status<>'disputed' or claim.version<>expected or item.recovery_state not in ('open','reserved') then return 'conflict'; end if;
    if choice='resume_verification' then
      if exists(select from finn.handover_confirmations h where h.claim_id=claim.id) then return 'conflict'; end if;
      update finn.claims set status='pending',version=version+1 where id=target;
      if item.recovery_state='reserved' and not exists(select from finn.claims c
        where c.found_id=item.id and c.status in ('handover_pending','disputed')) then
        update finn.reports set recovery_state='open' where id=item.id;
      end if;
    elsif choice<>'keep_pending' then return 'conflict'; end if;
  else return 'not_found'; end if;

  insert into finn.local_review_events (kind,target_id,request_key,reviewer_id,version,decision,reason)
    values(category,target,key,reviewer,expected,choice,note);
  return choice;
end $$;

-- Members may supply new information only when it has been requested.
create or replace function finn.submit_moderation_appeal(target uuid, reason_text text) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare prior finn.moderation_appeals%rowtype;
begin
  if not exists(select from finn.moderation_cases c left join finn.reports r on r.id=c.report_id
    where c.id=target and c.owner_id=finn.actor_id()
      and (c.action is not null or r.publication_state in ('held','pending_review','rejected'))) then return 'not_found'; end if;
  insert into finn.moderation_appeals(case_id,author_id,explanation) values(target,finn.actor_id(),reason_text) on conflict do nothing;
  if found then return 'pending'; end if;
  select * into prior from finn.moderation_appeals a where a.case_id=target and a.author_id=finn.actor_id() for update;
  if prior.withdrawn_at is not null then return 'withdrawn'; end if;
  if prior.review_state='reopened' then return 'conflict'; end if;
  if prior.review_state='needs_evidence' and prior.explanation<>reason_text then
    update finn.moderation_appeals set explanation=reason_text,review_state='pending',review_note=null,
      review_version=review_version+1 where case_id=target;
    return 'pending';
  end if;
  return case when prior.review_state='needs_evidence' then 'needs_evidence'
    when prior.explanation=reason_text then 'pending' else 'conflict' end;
end $$;

create or replace function finn.withdraw_moderation_appeal(target uuid) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  update finn.moderation_appeals a set withdrawn_at=coalesce(a.withdrawn_at,now())
  where a.case_id=target and a.author_id=finn.actor_id() and a.review_state<>'reopened';
  return case when found then 'withdrawn' else 'not_found' end;
end $$;

create or replace function finn.moderation_status() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('restrictedUntil',case when p.restricted_until>now() then p.restricted_until end,
    'cases',coalesce((select jsonb_agg(entry order by at desc) from (
      select c.created_at as at,jsonb_build_object('id',c.id,'name',r.name,'at',c.created_at,'reason',c.reason,
        'vision',c.vision,'state',case when c.action is not null then 'confirmed'
          when r.publication_state='pending_review' then 'held' else r.publication_state end,
        'action',c.action,'until',c.restriction_until,'appealAt',a.created_at,'appealWithdrawnAt',a.withdrawn_at,
        'reportId',r.id,'kind',r.kind,'photoConsentAt',c.photo_consent_at,'appealState',a.review_state,
        'appealNote',a.review_note,'photoReviewNote',case when r.publication_state='rejected' then (
          select x.reason from finn.local_review_events x where x.kind='photo' and x.target_id=c.id and x.decision='reject'
          order by x.created_at desc limit 1) end) as entry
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

revoke execute on function finn.local_review_allowed(),finn.local_review_queue(),finn.local_review_case(text,uuid),
  finn.local_review_media(text,uuid),finn.decide_local_review(text,uuid,uuid,integer,text,text,integer) from public;
grant execute on function finn.local_review_allowed(),finn.local_review_queue(),finn.local_review_case(text,uuid),
  finn.local_review_media(text,uuid),finn.decide_local_review(text,uuid,uuid,integer,text,text,integer) to finn_local_reviewer;

commit;
