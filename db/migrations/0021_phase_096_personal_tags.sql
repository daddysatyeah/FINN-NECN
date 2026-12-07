begin;

create table finn.personal_tags (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references finn.profiles(user_id) on delete cascade,
  request_key uuid not null,
  scan_code text not null unique check (scan_code ~ '^[A-Za-z0-9_-]{24}$'),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  created_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  last_alert_at timestamptz,
  unique(owner_id,request_key)
);
create index personal_tags_owner on finn.personal_tags(owner_id,created_at desc,id desc);
alter table finn.personal_tags enable row level security;

create table finn.tagged_reports (
  found_id uuid primary key references finn.reports(id) on delete cascade,
  tag_id uuid not null references finn.personal_tags(id) on delete cascade,
  linked_at timestamptz not null default clock_timestamp()
);
create index tagged_reports_recent on finn.tagged_reports(tag_id,linked_at desc);
alter table finn.tagged_reports enable row level security;

alter table finn.notice_events drop constraint notice_events_kind_check;
alter table finn.notice_events add constraint notice_events_kind_check
  check (kind in ('lost','claim','handover','dispute','claim_closed','claim_withdrawn','custody_suggested',
    'custody_updated','custody_dismissed','recovered','match','tag_found'));

create function finn.personal_tag_page(skip_rows integer) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  with page as (
    select id,label,created_at,revoked_at from finn.personal_tags where owner_id=finn.actor_id()
    order by created_at desc,id desc limit 21 offset greatest(0,least(skip_rows,5000))
  ), visible as (select * from page order by created_at desc,id desc limit 20)
  select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
    'id',id,'label',label,'createdAt',created_at,'revokedAt',revoked_at) order by created_at desc,id desc) from visible),'[]'),
    'more',(select count(*)=21 from page))
$$;

create function finn.create_personal_tag(request_id uuid, code text, item_label text) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid := finn.actor_id(); old_label text;
begin
  -- The profile lock serializes creation and the active-tag limit for this member.
  perform 1 from finn.profiles p where p.user_id=actor and p.campus_slug='necn' for update;
  if not found then return 'unavailable'; end if;
  select label into old_label from finn.personal_tags where owner_id=actor and request_key=request_id;
  if found then return case when old_label=item_label then 'replayed' else 'conflict' end; end if;
  if (select count(*) from finn.personal_tags t where t.owner_id=actor and t.revoked_at is null)>=20 then return 'limit'; end if;
  insert into finn.personal_tags(owner_id,request_key,scan_code,label) values(actor,request_id,code,item_label);
  return 'created';
end $$;

create function finn.revoke_personal_tag(target uuid) returns boolean
language sql security definer set search_path=pg_catalog,pg_temp as $$
  with changed as (update finn.personal_tags set revoked_at=coalesce(revoked_at,clock_timestamp())
    where id=target and owner_id=finn.actor_id() returning id)
  select exists(select from changed)
$$;

create function finn.personal_tag_code(target uuid) returns text
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select scan_code from finn.personal_tags where id=target and owner_id=finn.actor_id() and revoked_at is null
$$;

create function finn.personal_tag_active(code text) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select exists(select from finn.personal_tags t join finn.profiles p on p.user_id=t.owner_id
    where t.scan_code=code and t.revoked_at is null and p.campus_slug='necn')
$$;

create function finn.tag_report_access(code text, lock_tag boolean) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare tag uuid; actor uuid := finn.actor_id(); attempts integer; repeated boolean;
begin
  if actor is null then return 'unavailable'; end if;
  if lock_tag then
    select t.id into tag from finn.personal_tags t
      where t.scan_code=code and t.revoked_at is null and t.owner_id<>actor for update;
  else
    select t.id into tag from finn.personal_tags t
      where t.scan_code=code and t.revoked_at is null and t.owner_id<>actor;
  end if;
  if tag is null then return 'unavailable'; end if;
  select count(*),coalesce(bool_or(r.owner_id=actor and r.publication_state in ('held','pending_review','published')
    and r.recovery_state in ('open','reserved')),false) into attempts,repeated
    from finn.tagged_reports l join finn.reports r on r.id=l.found_id
    where l.tag_id=tag and l.linked_at>now()-interval '24 hours';
  if repeated then return 'duplicate'; end if;
  if attempts>=4 then return 'busy'; end if;
  return 'eligible';
end $$;

create function finn.maybe_notify_tag_owner(found_report uuid) returns void
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare tag uuid; recipient uuid;
begin
  select t.id,t.owner_id into tag,recipient from finn.tagged_reports l join finn.personal_tags t on t.id=l.tag_id
    join finn.reports r on r.id=l.found_id
    where l.found_id=found_report and t.revoked_at is null and t.owner_id<>r.owner_id and r.kind='found'
      and r.campus_slug='necn' and r.publication_state='published' and r.recovery_state='open'
      and (t.last_alert_at is null or t.last_alert_at<=clock_timestamp()-interval '24 hours')
    for update of t;
  if not found or exists(select from finn.notice_events where event_key='tag-found:'||found_report) then return; end if;
  perform finn.record_notice('tag_found','tag-found:'||found_report,found_report,array[recipient]);
  update finn.personal_tags set last_alert_at=clock_timestamp() where id=tag;
end $$;

create function finn.link_tagged_report(found_report uuid, code text) returns void
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not exists(select from finn.reports r where r.id=found_report and r.owner_id=finn.actor_id()
    and r.kind='found' and r.campus_slug='necn' and r.publication_state in ('held','published')
    and r.recovery_state='open' and r.created_at>=transaction_timestamp())
    or finn.tag_report_access(code,true)<>'eligible' then raise exception 'Tagged report unavailable'; end if;
  insert into finn.tagged_reports(found_id,tag_id) select found_report,t.id from finn.personal_tags t where t.scan_code=code;
  perform finn.maybe_notify_tag_owner(found_report);
end $$;

create function finn.on_tagged_report_publication() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  perform finn.maybe_notify_tag_owner(new.id);
  return new;
end $$;
create trigger tagged_report_publication after update of publication_state on finn.reports
  for each row when (old.publication_state is distinct from new.publication_state and new.publication_state='published' and new.kind='found')
  execute function finn.on_tagged_report_publication();

revoke execute on function finn.personal_tag_page(integer),finn.create_personal_tag(uuid,text,text),
  finn.revoke_personal_tag(uuid),finn.personal_tag_code(uuid),finn.personal_tag_active(text),
  finn.tag_report_access(text,boolean),finn.link_tagged_report(uuid,text),finn.maybe_notify_tag_owner(uuid),
  finn.on_tagged_report_publication() from public;
grant execute on function finn.personal_tag_page(integer),finn.create_personal_tag(uuid,text,text),finn.revoke_personal_tag(uuid),
  finn.personal_tag_code(uuid),finn.tag_report_access(text,boolean),finn.link_tagged_report(uuid,text) to finn_member;
grant execute on function finn.personal_tag_active(text) to finn_guest;

commit;
