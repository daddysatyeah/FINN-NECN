begin;

create table finn.ownership_responses (
  claim_id uuid primary key references finn.claims,
  answer text not null check (char_length(btrim(answer)) between 1 and 600)
);
create table finn.handover_codes (
  claim_id uuid not null references finn.claims,
  version integer not null,
  verifier bytea not null check (octet_length(verifier)=32),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  issues smallint not null default 1 check (issues between 1 and 3),
  used_at timestamptz,
  primary key (claim_id,version)
);
create table finn.claim_timeline (
  claim_id uuid not null references finn.claims,
  version integer not null,
  event text not null check (event in ('submitted','handover_pending','disputed','withdrawn','pending','returned','closed')),
  at timestamptz not null default clock_timestamp(),
  primary key (claim_id,version,event)
);
alter table finn.ownership_responses enable row level security;
alter table finn.handover_codes enable row level security;
alter table finn.claim_timeline enable row level security;

-- Only the original submission timestamp is known for pre-migration histories.
insert into finn.claim_timeline(claim_id,version,event,at)
  select id,1,'submitted',created_at from finn.claims;
create function finn.record_claim_timeline() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='INSERT' then
    insert into finn.claim_timeline(claim_id,version,event,at) values(new.id,new.version,'submitted',new.created_at);
  elsif old.status<>new.status then
    insert into finn.claim_timeline(claim_id,version,event) values(new.id,new.version,new.status) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger claim_timeline_after_write after insert or update of status on finn.claims
  for each row execute function finn.record_claim_timeline();

create function finn.submit_claim_with_response(slug text,key uuid,payload bytea,detail text,photo uuid,lost_slug text,response text)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare result text;
begin
  if response is not null and not exists(select from finn.ownership_prompts p join finn.reports r on r.id=p.report_id
    where r.public_slug=slug and r.campus_slug='necn' and r.kind='found' and r.publication_state='published'
      and r.owner_id<>finn.actor_id()) then return 'invalid_challenge'; end if;
  result:=finn.submit_claim(slug,key,payload,detail,photo,lost_slug);
  if result='saved' and response is not null then
    insert into finn.ownership_responses(claim_id,answer)
      select id,response from finn.claims c where c.claimant_id=finn.actor_id() and c.request_key=key;
  end if;
  return result;
end $$;

create function finn.recovery_details(slug text) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select base.panel || jsonb_build_object(
    'challengePrompt',q.prompt,'expectedAnswer',case when q.prompt is not null and r.owner_id=finn.actor_id() then secret.identifying_detail end,
    'claims',coalesce((select jsonb_agg(entry || jsonb_build_object(
      'challengeResponse',case when c.status<>'withdrawn' or c.claimant_id=finn.actor_id() then response.answer end,
      'requiresCode',exists(select from finn.handover_codes code where code.claim_id=c.id and code.version=c.version
        and c.status='handover_pending'),
      'timeline',(select coalesce(jsonb_agg(jsonb_build_object('event',events.event,'at',events.at,'version',events.version)
        order by events.at,events.version,events.event),'[]'::jsonb) from (
          select t.event,t.at,t.version from finn.claim_timeline t where t.claim_id=c.id
          union all select h.participant||'_confirmed',h.confirmed_at,h.version from finn.handover_confirmations h where h.claim_id=c.id
        ) events)
    ) order by (entry->>'createdAt'),c.id)
    from jsonb_array_elements(base.panel->'claims') entry
    join finn.claims c on c.id=(entry->>'id')::uuid and c.found_id=r.id
      and (r.owner_id=finn.actor_id() or c.claimant_id=finn.actor_id())
    left join finn.ownership_responses response on response.claim_id=c.id),'[]'::jsonb))
  from finn.reports r cross join lateral (select finn.recovery_panel(slug) as panel) base
  left join finn.ownership_prompts q on q.report_id=r.id
  left join finn.report_secrets secret on secret.report_id=r.id and r.owner_id=finn.actor_id()
  where r.public_slug=slug and base.panel is not null
$$;

create function finn.handover_with_code(slug text,target uuid,action text,expected integer,provided bytea)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=finn.actor_id(); item finn.reports%rowtype; claim finn.claims%rowtype;
  active finn.handover_codes%rowtype; outcome text;
begin
  if not finn.recovery_member(actor) then return 'forbidden'; end if;
  select * into item from finn.reports r where r.public_slug=slug and r.campus_slug='necn' and r.kind='found'
    and r.publication_state='published' for update;
  if not found then return 'not_found'; end if;
  select * into claim from finn.claims c where c.id=target and c.found_id=item.id for update;
  if not found or (item.owner_id<>actor and claim.claimant_id<>actor) then return 'not_found'; end if;
  if claim.version<>expected then return 'conflict'; end if;
  select * into active from finn.handover_codes h where h.claim_id=target and h.version=expected;

  if action in ('issue_code','confirm_code') then
    if claim.status<>'handover_pending' or item.recovery_state<>'reserved'
      or exists(select from finn.claims c where c.found_id=item.id and c.status='disputed') then return 'conflict'; end if;
    if provided is null or octet_length(provided)<>32 then return 'conflict'; end if;
  end if;
  if action='issue_code' then
    if item.owner_id<>actor then return 'forbidden'; end if;
    if active.used_at is not null or exists(select from finn.handover_confirmations h
      where h.claim_id=target and h.version=expected and h.participant='claimant') then return 'code_used'; end if;
    if active.attempts>=5 or active.issues>=3 or active.issued_at>now()-interval '20 seconds' then return 'code_limited'; end if;
    insert into finn.handover_codes(claim_id,version,verifier,expires_at) values(target,expected,provided,now()+interval '10 minutes')
      on conflict (claim_id,version) do update set verifier=excluded.verifier,issued_at=now(),expires_at=excluded.expires_at,
        issues=finn.handover_codes.issues+1;
    return 'code_issued';
  elsif action='confirm_code' then
    if claim.claimant_id<>actor then return 'forbidden'; end if;
    if active.claim_id is null then return 'code_required'; end if;
    if active.used_at is not null then return 'code_used'; end if;
    if active.attempts>=5 then return 'code_limited'; end if;
    if active.expires_at<=now() then return 'code_expired'; end if;
    if active.verifier<>provided then
      update finn.handover_codes set attempts=attempts+1 where claim_id=target and version=expected;
      return 'invalid_code';
    end if;
    outcome:=finn.claim_action(slug,target,'confirm',expected);
    if outcome in ('handover_pending','returned') then
      update finn.handover_codes set used_at=now() where claim_id=target and version=expected;
    end if;
    return outcome;
  elsif action='confirm' and claim.claimant_id=actor and claim.status='handover_pending' and active.claim_id is not null then
    return 'code_required';
  end if;
  return finn.claim_action(slug,target,action,expected);
end $$;

create function finn.recovery_duration(slug text) returns bigint
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select floor(extract(epoch from k.recovered_at-f.created_at))::bigint
  from finn.recoveries k join finn.reports f on f.id=k.found_id
  join finn.reports r on r.id=f.id or r.id=k.linked_lost_id
  where r.campus_slug='necn' and r.public_slug=slug and r.publication_state='published'
    and r.recovery_state='recovered' and k.recovered_at>=f.created_at
$$;

revoke execute on function finn.record_claim_timeline(),finn.submit_claim_with_response(text,uuid,bytea,text,uuid,text,text),
  finn.recovery_details(text),finn.handover_with_code(text,uuid,text,integer,bytea),finn.recovery_duration(text) from public;
revoke execute on function finn.claim_action(text,uuid,text,integer),finn.submit_claim(text,uuid,bytea,text,uuid,text) from finn_member;
grant execute on function finn.submit_claim_with_response(text,uuid,bytea,text,uuid,text,text),finn.recovery_details(text),
  finn.handover_with_code(text,uuid,text,integer,bytea) to finn_member;
grant execute on function finn.recovery_duration(text) to finn_guest;

commit;
