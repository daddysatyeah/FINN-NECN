begin;
create function finn.inspect_matching_candidate(requested_key uuid,candidate_slug text) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('lostName',l.name,'lostSlug',l.public_slug,'lostPhoto',lost_photo.ordinal=0,
    'foundName',f.name,'foundPhoto',found_photo.ordinal,'lostSignals',lf.signals,'foundSignals',ff.signals,
    'evidence',candidate->'evidence','mode',scoped.source_mode)
  from finn.own_report_matching(requested_key) scoped cross join lateral jsonb_array_elements(scoped.candidates) candidate
  join finn.reports f on f.public_slug=candidate_slug and candidate->>'slug'=f.public_slug
  join finn.report_submissions s on s.actor_id=finn.actor_id() and s.idempotency_key=requested_key
  join finn.reports l on l.id=s.report_id
  join finn.possible_matches m on m.lost_id=l.id and m.found_id=f.id
  join finn.match_features lf on lf.report_id=l.id and lf.revision=m.lost_revision and lf.model_id=m.model_id
  join finn.match_features ff on ff.report_id=f.id and ff.revision=m.found_revision and ff.model_id=m.model_id
  left join lateral (select a.ordinal from finn.report_media a join finn.staged_media sm on sm.id=a.media_id
    where a.report_id=l.id and a.public_photo_approved and sm.state='attached' order by a.ordinal limit 1) lost_photo on true
  left join lateral (select a.ordinal from finn.report_media a join finn.staged_media sm on sm.id=a.media_id
    where a.report_id=f.id and a.public_photo_approved and sm.state='attached' order by a.ordinal limit 1) found_photo on true
  where scoped.state='ready' and
    (scoped.source_mode='text-to-image' and candidate->>'decision'='manual_review' and candidate->>'mode'=scoped.source_mode
    or scoped.source_mode='image-to-image' and candidate->>'decision'='photo_candidate' and candidate->>'mode'=scoped.source_mode)
$$;
revoke execute on function finn.inspect_matching_candidate(uuid,text) from public;
grant execute on function finn.inspect_matching_candidate(uuid,text) to finn_member;
commit;
