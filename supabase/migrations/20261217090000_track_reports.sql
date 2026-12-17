-- Tracking many codes in one call, for "My reports": one object keyed by the code's hash, with
-- what track_report gives for each hash that has a report. A hash with no report is left out.
--
-- No schema is named: the same SQL builds the test schema.

create function track_reports(p_code_hashes text[]) returns jsonb
language sql
stable
as $$
  select coalesce(jsonb_object_agg(r.code_hash, track_report(r.code_hash)), '{}'::jsonb)
  from reports r
  where r.code_hash = any(p_code_hashes);
$$;

revoke execute on function track_reports(text[]) from public, anon, authenticated;
grant execute on function track_reports(text[]) to service_role;
