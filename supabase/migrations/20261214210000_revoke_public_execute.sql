-- Two functions were added without the revoke/grant pair every other function here has:
-- report_list (20261121110000_past_reports.sql) and forget_photos (20261204100000_photo_review.sql).
-- Both were callable with the publishable key.
--
-- report_list reads the reports table, whose rows are unmoderated citizen reports (RA 10173,
-- ADR 0026). Row-level security already refuses them to anon, so nothing leaked; this restores the
-- second lock, so that a later policy on reports can't open the function by accident.
-- forget_photos returns trigger and can't meaningfully be called at all: revoked to keep the
-- security report free of noise.
--
-- No schema is named: the same SQL builds the test schema.

revoke execute on function report_list(text), forget_photos() from public, anon, authenticated;
grant execute on function report_list(text) to service_role;

-- rls_auto_enable is an event trigger that turns row-level security on for every new table in
-- public. It lives only in public (event triggers are database-wide, not per schema) and was made
-- outside these migrations, so it may not exist on a rebuilt database.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end;
$$;
