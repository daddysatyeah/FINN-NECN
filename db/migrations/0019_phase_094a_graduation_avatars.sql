begin;

alter table finn.profile_display add column graduate_avatar text
  check (graduate_avatar in ('graduate-female','graduate-male'));

-- Retire the unapproved catalog write even on databases that applied the prototype migration.
drop function if exists finn.save_sticker_avatar(jsonb);

create or replace function finn.avatar_json(d finn.profile_display) returns jsonb
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when d.user_id is not null then jsonb_build_object(
    'skin', d.skin, 'hair', d.hair, 'glasses', d.glasses, 'outfit', d.outfit, 'background', d.background
  ) || case when d.graduate_avatar is null then '{}'::jsonb
            else jsonb_build_object('graduate', d.graduate_avatar) end end
$$;

create function finn.save_graduation_avatar(selection text, hero boolean, real_name boolean) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare actor uuid := finn.actor_id();
begin
  if actor is null or not exists(select 1 from finn.profiles where user_id=actor and campus_slug='necn') then
    return false;
  end if;
  insert into finn.profile_display(user_id,skin,hair,glasses,outfit,background,graduate_avatar,share_hero,share_name)
    values (actor,'warm','short','none','tee','stone',selection,hero,real_name)
    on conflict (user_id) do update set graduate_avatar=excluded.graduate_avatar,
      share_hero=excluded.share_hero,share_name=excluded.share_name;
  return true;
end $$;

revoke all on function finn.save_graduation_avatar(text,boolean,boolean) from public;
grant execute on function finn.save_graduation_avatar(text,boolean,boolean) to finn_member;
commit;
