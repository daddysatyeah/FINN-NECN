begin;

-- A verified image cue is advisory only.  A clean result may publish an
-- otherwise valid report transactionally; uncertain, unavailable and
-- screenshot results remain private for review.
create or replace function finn.finish_moderation_image(target uuid, lease uuid, cue text) returns void
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare report_uuid uuid; total integer; attached integer; consent timestamptz;
begin
  select c.report_id into report_uuid
    from finn.moderation_cases c
    where c.id=target and c.vision='working' and c.vision_lease=lease and c.vision_until>now()
    for update;
  if report_uuid is null or cue not in ('unavailable','possible_screenshot','no_cue') then return; end if;

  if cue='no_cue' then
    select c.photo_consent_at into consent from finn.moderation_cases c where c.id=target;
    select count(*),count(m.id) into total,attached
      from finn.report_media a left join finn.staged_media m on m.id=a.media_id and m.state='attached'
      where a.report_id=report_uuid;
    if consent is not null and total > 0 and total=attached
      and total between 1 and 6 then
      update finn.report_media set public_photo_approved=true where report_id=report_uuid;
      update finn.reports set publication_state='published'
        where id=report_uuid and publication_state='held';
    end if;
  end if;
  update finn.moderation_cases set vision=cue,vision_lease=null,vision_until=null
    where id=target;
end $$;

revoke execute on function finn.finish_moderation_image(uuid,uuid,text) from public;
grant execute on function finn.finish_moderation_image(uuid,uuid,text) to finn_moderation_worker;

commit;
