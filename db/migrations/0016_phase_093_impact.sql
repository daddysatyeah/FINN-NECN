begin;
create function finn.campus_impact() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  with verified as (
    select v.finder_id,extract(epoch from v.recovered_at-r.created_at) as seconds
    from finn.verified_returns v join finn.reports r on r.id=v.found_id
    where r.campus_slug='necn' and r.publication_state='published' and r.recovery_state='recovered'
      and v.recovered_at>=r.created_at
  )
  select jsonb_build_object('recovered',count(*),
    'heroes',case when count(*)=0 then 0 when count(distinct finder_id)>=5 then count(distinct finder_id) end,
    'medianHours',case when count(*)>=5 then ceil(percentile_cont(.5) within group(order by seconds)/3600) end)
  from verified
$$;
revoke execute on function finn.campus_impact() from public;
grant execute on function finn.campus_impact() to finn_guest;
commit;
