begin;

alter table finn.moderation_cases add column photo_consent_at timestamptz;
alter table finn.moderation_appeals add column withdrawn_at timestamptz;

-- Advisory work receives every attachment under one short lease. No photo
-- result grants clearance or changes publication state.
create or replace function finn.lease_moderation_image(lease uuid)
returns table(case_id uuid,storage_key text,byte_size integer,checksum bytea)
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  update finn.moderation_cases c set vision='unavailable',vision_lease=null,vision_until=null
    where c.vision='working' and c.vision_until<=now() and c.vision_attempts>=2;
  return query with next_job as (
    select c.id,c.report_id from finn.moderation_cases c join finn.reports r on r.id=c.report_id
      and r.campus_slug='necn' and r.publication_state='held'
    where c.vision_attempts<2 and (c.vision='queued' or (c.vision='working' and c.vision_until<=now()))
    order by c.created_at,c.id limit 1 for update of c skip locked
  ), take as (
    update finn.moderation_cases c set vision='working',vision_attempts=c.vision_attempts+1,
      vision_lease=lease,vision_until=now()+interval '60 seconds'
    from next_job j where c.id=j.id returning c.id,j.report_id
  )
  select t.id,m.storage_key,m.byte_size,m.checksum from take t
  left join finn.report_media a on a.report_id=t.report_id
  left join finn.staged_media m on m.id=a.media_id and m.state='attached'
  order by a.ordinal;
end $$;

create function finn.record_photo_consent(report uuid) returns void
language sql security definer set search_path=pg_catalog,pg_temp as $$
  update finn.moderation_cases c set photo_consent_at=coalesce(c.photo_consent_at,now())
  where c.report_id=report and c.owner_id=finn.actor_id()
    and exists(select from finn.report_media a where a.report_id=report)
$$;

create or replace function finn.moderation_status() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('restrictedUntil',case when p.restricted_until>now() then p.restricted_until end,
    'cases',coalesce((select jsonb_agg(entry order by at desc) from (
      select c.created_at as at, jsonb_build_object('id',c.id,'name',r.name,'at',c.created_at,'reason',c.reason,
        'vision',c.vision,'state',case when c.action is not null then 'confirmed'
          when r.publication_state='pending_review' then 'held' else r.publication_state end,
        'action',c.action,'until',c.restriction_until,'appealAt',a.created_at,'appealWithdrawnAt',a.withdrawn_at,
        'reportId',r.id,'kind',r.kind,'photoConsentAt',c.photo_consent_at) as entry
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

create or replace function finn.submit_moderation_appeal(target uuid, reason_text text) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare prior finn.moderation_appeals%rowtype;
begin
  if not exists (select from finn.moderation_cases c left join finn.reports r on r.id=c.report_id
    where c.id=target and c.owner_id=finn.actor_id()
      and (c.action is not null or r.publication_state in ('held','pending_review','rejected'))) then return 'not_found'; end if;
  insert into finn.moderation_appeals (case_id,author_id,explanation) values(target,finn.actor_id(),reason_text)
    on conflict do nothing;
  if found then return 'pending'; end if;
  select * into prior from finn.moderation_appeals a where a.case_id=target and a.author_id=finn.actor_id();
  return case when prior.withdrawn_at is not null then 'withdrawn'
    when prior.explanation=reason_text then 'pending' else 'conflict' end;
end $$;

create function finn.withdraw_moderation_appeal(target uuid) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  update finn.moderation_appeals a set withdrawn_at=coalesce(a.withdrawn_at,now())
  where a.case_id=target and a.author_id=finn.actor_id();
  return case when found then 'withdrawn' else 'not_found' end;
end $$;

revoke execute on function finn.record_photo_consent(uuid),finn.withdraw_moderation_appeal(uuid) from public;
grant execute on function finn.record_photo_consent(uuid),finn.withdraw_moderation_appeal(uuid) to finn_member;

commit;
