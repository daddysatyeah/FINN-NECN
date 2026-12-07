begin;

alter table finn.claims drop constraint claims_status_check;
alter table finn.claims add constraint claims_status_check
  check (status in ('pending','handover_pending','disputed','returned','closed','withdrawn'));

-- A claimant can abandon their own claim. Once either party has said an
-- exchange took place, keep the claim on its existing review path.
create function finn.withdraw_claim(slug text, claim uuid, expected_version integer) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare item finn.reports%rowtype; target finn.claims%rowtype;
begin
  select * into item from finn.reports r where r.public_slug=slug and r.kind='found'
    and r.campus_slug='necn' and r.publication_state='published' for update;
  if not found then return 'not_found'; end if;
  select * into target from finn.claims c where c.id=claim and c.found_id=item.id
    and c.claimant_id=finn.actor_id() for update;
  if not found then return 'not_found'; end if;
  if target.status='withdrawn' then return 'withdrawn'; end if;
  if target.version<>expected_version or target.status not in ('pending','handover_pending','disputed')
    or item.recovery_state not in ('open','reserved') then return 'conflict'; end if;
  if exists(select from finn.handover_confirmations h where h.claim_id=target.id) then return 'dispute_blocked'; end if;

  update finn.claims c set status='withdrawn',version=c.version+1 where c.id=target.id;
  if item.recovery_state='reserved' and not exists(select from finn.claims c
    where c.found_id=item.id and c.status in ('handover_pending','disputed')) then
    update finn.reports r set recovery_state='open' where r.id=item.id;
  end if;
  return 'withdrawn';
end $$;

create function finn.withdraw_report(target uuid) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare item finn.reports%rowtype;
begin
  select * into item from finn.reports r where r.id=target and r.owner_id=finn.actor_id() and r.campus_slug='necn' for update;
  if not found then return 'not_found'; end if;
  if item.publication_state='withdrawn' then return 'withdrawn'; end if;
  if item.recovery_state<>'open' or item.publication_state not in ('held','pending_review','published')
    or exists(select from finn.claims c where (c.found_id=item.id and c.status in ('pending','handover_pending','disputed'))
      or (c.linked_lost_id=item.id and c.status in ('handover_pending','disputed')))
    then return 'conflict';
  end if;

  update finn.reports r set publication_state='withdrawn' where r.id=item.id;
  update finn.report_media a set public_photo_approved=false where a.report_id=item.id and a.public_photo_approved;
  update finn.moderation_cases c set photo_consent_at=null,
    vision=case when c.vision in ('queued','working') then 'not_requested' else c.vision end,
    vision_lease=null,vision_until=null where c.report_id=item.id;
  return 'withdrawn';
end $$;

create or replace function finn.recovery_panel(slug text) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'role', case when r.owner_id = p.user_id then 'finder' else 'student' end,
    'canWrite', finn.recovery_member(p.user_id),
    'disputed', exists (select 1 from finn.claims d where d.found_id = r.id and d.status = 'disputed'
      and (r.owner_id = p.user_id or d.claimant_id = p.user_id or exists (
        select 1 from finn.claims mine where mine.found_id = r.id and mine.claimant_id = p.user_id and mine.status = 'handover_pending'))),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'version', c.version,
      'createdAt', c.created_at, 'detail', case when c.status<>'withdrawn' or c.claimant_id=p.user_id then e.detail end,
      'hasPhoto', e.media_id is not null and (c.status<>'withdrawn' or c.claimant_id=p.user_id),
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

create or replace function finn.claim_photo(slug text, claim uuid)
returns table (storage_key text, byte_size integer, checksum bytea)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select sm.storage_key, sm.byte_size, sm.checksum
  from finn.claims c join finn.reports r on r.id = c.found_id
  join finn.claim_evidence e on e.claim_id = c.id join finn.staged_media sm on sm.id = e.media_id
  where c.id = claim and r.public_slug = slug and r.campus_slug = 'necn' and r.publication_state = 'published'
    and sm.state = 'attached' and (c.claimant_id = finn.actor_id() or (c.status<>'withdrawn' and r.owner_id = finn.actor_id()))
$$;

revoke execute on function finn.withdraw_claim(text,uuid,integer),finn.withdraw_report(uuid) from public;
grant execute on function finn.withdraw_claim(text,uuid,integer),finn.withdraw_report(uuid) to finn_member;

commit;
