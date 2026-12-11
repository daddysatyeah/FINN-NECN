begin;

-- Safety correction: SigLIP no_cue is not a safety clearance. Preserve the
-- existing authorized photo-review publication path. No data is changed.
create or replace function finn.finish_moderation_image(target uuid, lease uuid, cue text) returns void
language sql security definer set search_path=pg_catalog,pg_temp as $$
  update finn.moderation_cases c set vision=cue,vision_lease=null,vision_until=null
  where c.id=target and c.vision='working' and c.vision_lease=lease and c.vision_until>now()
    and cue in ('unavailable','possible_screenshot','no_cue')
    and exists(select from finn.reports r where r.id=c.report_id and r.publication_state='held')
$$;

revoke execute on function finn.finish_moderation_image(uuid,uuid,text) from public;
grant execute on function finn.finish_moderation_image(uuid,uuid,text) to finn_moderation_worker;

commit;
