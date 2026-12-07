begin;

create table finn.session_renewals (
  session_hash bytea primary key references finn.sessions(id_hash) on delete cascade,
  sealed_token text check (char_length(sealed_token) between 40 and 12000),
  hard_expiry timestamptz not null,
  lease_id uuid,
  check ((sealed_token is null) = (lease_id is not null))
);
revoke all on finn.session_renewals from public;
grant select, insert, update on finn.session_renewals to finn_service;
grant update (expires_at) on finn.sessions to finn_service;

commit;
