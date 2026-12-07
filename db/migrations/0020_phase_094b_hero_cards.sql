begin;

create table finn.hero_verification_links (
  found_id uuid primary key references finn.recognitions(found_id),
  code text not null unique check (code ~ '^[A-Za-z0-9_-]{32}$')
);
alter table finn.hero_verification_links enable row level security;

-- Both sides must still appear in verified_returns. Earlier matches and claims are insufficient.
create view finn.current_hero_cards as
  select h.found_id, h.finder_id, r.public_slug, r.name as item_name, v.recovered_at, h.expires_at
  from finn.recognitions h join finn.verified_returns v on v.found_id=h.found_id and v.finder_id=h.finder_id
  join finn.reports r on r.id=h.found_id
  where h.starts_at <= now() and h.expires_at > now()
    and r.campus_slug='necn' and r.publication_state='published' and r.recovery_state='recovered';

create function finn.hero_card(target text) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('slug',h.public_slug,'item',h.item_name,'recoveredAt',h.recovered_at,
    'name',case when d.share_hero and d.share_name then p.full_name end,
    'avatar',d.graduate_avatar,'expiresAt',h.expires_at,'verification',l.code)
  from finn.current_hero_cards h join finn.profiles p on p.user_id=h.finder_id and p.campus_slug='necn'
  left join finn.profile_display d on d.user_id=h.finder_id
  left join finn.hero_verification_links l on l.found_id=h.found_id
  where h.finder_id=finn.actor_id() and (target is null or h.public_slug=target)
  order by h.recovered_at desc,h.found_id limit 1
$$;

create function finn.set_hero_verification(target text, new_code text) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare selected uuid;
begin
  select h.found_id into selected from finn.current_hero_cards h
  join finn.recognitions r on r.found_id=h.found_id
  where h.finder_id=finn.actor_id() and h.public_slug=target
  for update of r;
  if not found then return false; end if;
  if new_code is null then
    delete from finn.hero_verification_links where found_id=selected;
  else
    insert into finn.hero_verification_links(found_id,code) values(selected,new_code)
      on conflict (found_id) do nothing;
  end if;
  return true;
end $$;

create function finn.hero_verification(target text) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('recoveredOn',(h.recovered_at at time zone 'Asia/Kolkata')::date,'expiresAt',h.expires_at)
  from finn.hero_verification_links l join finn.current_hero_cards h on h.found_id=l.found_id
  where l.code=target
$$;

revoke all on function finn.hero_card(text), finn.set_hero_verification(text,text), finn.hero_verification(text) from public;
grant execute on function finn.hero_card(text), finn.set_hero_verification(text,text) to finn_member;
grant execute on function finn.hero_verification(text) to finn_guest;
commit;
