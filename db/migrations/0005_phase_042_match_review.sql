begin;

select pg_advisory_xact_lock(47290104);

alter table finn.possible_matches
  add column decision text,
  add column policy_id text,
  add constraint possible_matches_decision check (
    (decision is null and policy_id is null) or
    (decision is not null and policy_id is not null and (
      (decision = 'manual_review' and mode = 'text-to-image') or
      (decision = 'photo_candidate' and mode in ('image-to-image', 'combined'))
    ))
  );

-- Replace the read projection. Legacy rows have no decision or policy ID
-- and stay invisible. Only current, public found reports can be returned.
drop function finn.own_report_matching(uuid);
create function finn.own_report_matching(requested_key uuid)
returns table(lost_name text, lost_description text, state text, source_mode text, candidates jsonb, fallback_pool jsonb)
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select lost.name, lost.description,
    case when j.last_error is not null and j.state in ('pending','working') then 'unavailable' else coalesce(j.state,'pending') end,
    case when lf.signals ? 'image' and lf.signals ? 'text' then 'combined'
      when lf.signals ? 'image' then 'image-to-image'
      when lf.signals ? 'text' then 'text-to-image' end,
    coalesce(current_results.items,'[]'::jsonb),
    coalesce(public_pool.items,'[]'::jsonb)
  from finn.report_submissions s join finn.reports lost on lost.id = s.report_id
  left join finn.match_jobs j on j.report_id = lost.id
  left join finn.match_features lf on lf.report_id = lost.id and lf.revision = j.revision and j.state = 'ready'
  left join lateral (
    select jsonb_agg(
      jsonb_build_object('slug', item.slug, 'name', item.name, 'evidence', item.evidence, 'mode', item.mode, 'decision', item.decision)
      order by item.rank_score desc, item.slug
    ) as items from (
      select found.public_slug as slug, found.name, m.evidence, m.mode, m.decision, m.rank_score
      from finn.possible_matches m join finn.reports found on found.id = m.found_id
      join finn.match_jobs fj on fj.report_id = found.id and fj.state = 'ready' and fj.revision = m.found_revision
      where m.lost_id = lost.id and m.lost_revision = j.revision and m.model_id = lf.model_id
        and m.policy_id = 'phase-04.2-v1'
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

-- Only the acceptance policy changed. Reuse current embeddings and re-rank
-- lost reports. In-flight leases cannot commit after the policy migration.
update finn.match_jobs j
set state = 'pending', attempts = 0, available_at = now(), lease_id = null, lease_until = null, last_error = null
from finn.reports r
where r.id = j.report_id and r.campus_slug = 'necn' and r.kind = 'lost'
  and r.publication_state = 'published' and r.recovery_state = 'open'
  and j.state in ('ready', 'working');

commit;
