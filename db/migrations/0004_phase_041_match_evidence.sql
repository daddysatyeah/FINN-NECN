begin;

-- Invalidate previous decisions by revision and let the worker rebuild versioned
-- features from the same publication-approved inputs. Keep intent deduplication.
select pg_advisory_xact_lock(47290104);
update finn.match_jobs j
set revision = j.revision + 1, state = 'pending', attempts = 0, available_at = now(),
    lease_id = null, lease_until = null, last_error = null
from finn.reports r
where r.id = j.report_id and r.campus_slug = 'necn' and r.publication_state = 'published'
  and r.recovery_state = 'open'
  and (j.state = 'working' or exists (select 1 from finn.match_features f where f.report_id = j.report_id));

commit;
