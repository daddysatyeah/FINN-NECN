begin;

alter table finn.notice_events drop constraint notice_events_kind_check;
alter table finn.notice_events add constraint notice_events_kind_check
  check (kind in ('lost','claim','handover','dispute','claim_closed','claim_withdrawn','custody_suggested',
    'custody_updated','custody_dismissed','recovered','match'));

create or replace function finn.on_claim_notice() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare finder uuid; category text;
begin
  select owner_id into finder from finn.reports r where r.id=new.found_id and r.campus_slug='necn';
  if finder is null then return new; end if;
  if tg_op='INSERT' then
    perform finn.record_notice('claim','claim:'||new.id,new.found_id,array[finder]);
  elsif old.status <> new.status then
    category := case new.status when 'handover_pending' then 'handover' when 'disputed' then 'dispute'
      when 'closed' then 'claim_closed' when 'withdrawn' then 'claim_withdrawn' end;
    if category is not null then
      perform finn.record_notice(category,category||':'||new.id||':'||new.version,new.found_id,
        case when category='claim_closed' then array[new.claimant_id]
          when category='claim_withdrawn' then array[finder]
          else array[finder,new.claimant_id] end);
    end if;
  end if;
  return new;
end $$;

commit;
