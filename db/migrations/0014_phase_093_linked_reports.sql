begin;

create table finn.found_report_links (
  found_id uuid primary key references finn.reports,
  lost_id uuid not null references finn.reports,
  created_at timestamptz not null default now(),
  check (found_id<>lost_id)
);
create table finn.ownership_prompts (
  report_id uuid primary key references finn.reports,
  prompt text not null check (char_length(btrim(prompt)) between 1 and 240)
);
alter table finn.found_report_links enable row level security;
alter table finn.ownership_prompts enable row level security;

-- Lock the complaint for the rest of the Found submission transaction.
create function finn.lock_found_complaint(slug text) returns uuid
language sql security definer set search_path=pg_catalog,pg_temp as $$
  select id from finn.reports where public_slug=slug and kind='lost' and campus_slug='necn'
    and publication_state='published' and recovery_state='open' and owner_id<>finn.actor_id()
    and finn.actor_id() is not null for share
$$;

create function finn.set_found_context(target uuid, complaint text, question text) returns void
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare linked uuid;
begin
  if not exists(select from finn.reports where id=target and kind='found' and campus_slug='necn'
    and owner_id=finn.actor_id() and publication_state='held') then raise exception 'Found context unavailable'; end if;
  if complaint is not null then
    linked:=finn.lock_found_complaint(complaint);
    if linked is null then raise exception 'Complaint unavailable'; end if;
    insert into finn.found_report_links(found_id,lost_id) values(target,linked);
  end if;
  if question is not null then
    if not exists(select from finn.report_secrets s where s.report_id=target
      and lower(btrim(s.identifying_detail))<>lower(btrim(question))) then raise exception 'Private answer required'; end if;
    insert into finn.ownership_prompts(report_id,prompt) values(target,question);
  end if;
end $$;

create function finn.own_found_complaint(target uuid) returns text
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select lost.public_slug from finn.found_report_links l join finn.reports r on r.id=l.found_id
  join finn.reports lost on lost.id=l.lost_id and lost.publication_state='published'
  where r.id=target and r.campus_slug='necn' and r.owner_id=finn.actor_id()
$$;

revoke execute on function finn.lock_found_complaint(text),finn.set_found_context(uuid,text,text),finn.own_found_complaint(uuid) from public;
grant execute on function finn.lock_found_complaint(text),finn.set_found_context(uuid,text,text),finn.own_found_complaint(uuid) to finn_member;

commit;
