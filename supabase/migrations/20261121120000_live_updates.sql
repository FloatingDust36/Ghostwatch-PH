-- Pages that update by themselves (ADR 0049): Supabase Realtime, "Broadcast from the database".
-- A trigger sends a small message when a report changes; pages listening on its topic fetch again.
-- Messages carry a report's number, status, and project, never its text or anything personal.
--
--   watchers:<schema>  private: a report arrived or changed (the Review reports tab)
--   reports:<schema>   public: a report was published or taken down (Reports, the map, home)
--
-- <schema> is the table's own schema, so the test schema's changes never reach the live site.

-- Who may listen to the watchers' topic: an active watcher (of that schema's staff).
create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.is_active_watcher(p_schema text) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_schema
    when 'public' then exists (
      select 1 from public.staff s where s.user_id = (select auth.uid()) and s.active)
    when 'test' then exists (
      select 1 from test.staff s where s.user_id = (select auth.uid()) and s.active)
    else false
  end;
$$;
revoke execute on function private.is_active_watcher(text) from public, anon;
grant execute on function private.is_active_watcher(text) to authenticated;

create policy "active watchers hear report changes"
on realtime.messages
for select
to authenticated
using (
  realtime.topic() in ('watchers:public', 'watchers:test')
  and (select private.is_active_watcher(split_part(realtime.topic(), ':', 2)))
);

-- The triggers (in each schema that has the tables: public here; test by hand, test_schema.sql).
create or replace function report_changed() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_now record := coalesce(new, old);
begin
  perform realtime.send(
    jsonb_build_object(
      'id', row_now.id,
      'status', case when tg_op = 'DELETE' then 'deleted' else row_now.status::text end),
    'report',
    'watchers:' || tg_table_schema,
    true);
  return null;
end;
$$;

create trigger report_changed
after insert or delete or update of status on reports
for each row execute function report_changed();

create or replace function published_report_changed() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_now record := coalesce(new, old);
begin
  perform realtime.send(
    jsonb_build_object('report_id', row_now.report_id, 'contract_id', row_now.contract_id),
    case when tg_op = 'DELETE' then 'removed' else 'published' end,
    'reports:' || tg_table_schema,
    false);
  return null;
end;
$$;

create trigger published_report_changed
after insert or update or delete on published_reports
for each row execute function published_report_changed();

-- Trigger functions only: not callable through the API.
revoke execute on function report_changed() from public, anon, authenticated;
revoke execute on function published_report_changed() from public, anon, authenticated;
