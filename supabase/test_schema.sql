-- The API's tests run in a `test` schema of the same Supabase project (docs/plans/2026-11-08-reports.md).
-- Not a migration: run by hand (SQL editor) to build it, or to rebuild it after a migration changes.
-- It must also be listed under Project Settings → Data API → Exposed schemas.
--
-- 1. Start fresh:
drop schema if exists test cascade;
create schema test;
grant usage on schema test to anon, authenticated, service_role;
-- 2. Run every file in supabase/migrations/ that builds tables or functions (not the buckets one),
--    in order, each after:
--      set search_path to test;
--    From 20261121120000_live_updates.sql, only the part from "-- The triggers" on: the private
--    schema and the Realtime policy are shared, made once by the migration itself.
-- 3. Then the test-only parts:
grant truncate on test.reports, test.report_photos, test.report_events, test.published_reports,
  test.staff, test.audit_log, test.fetches, test.dpwh_summaries, test.watcher_applications,
  test.errors
  to service_role;

-- Empties the test schema; the tests call it before each run.
create function test.reset() returns void
language sql
as $$
  truncate test.audit_log, test.report_events, test.report_photos, test.published_reports,
    test.staff, test.reports, test.fetches, test.dpwh_summaries, test.watcher_applications,
    test.errors;
$$;
revoke execute on function test.reset() from public, anon, authenticated;
grant execute on function test.reset() to service_role;
