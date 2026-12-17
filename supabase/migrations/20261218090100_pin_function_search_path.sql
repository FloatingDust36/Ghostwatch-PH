-- Each function in the schema looks its tables up in that schema alone, whatever the caller's
-- search path is. Only the API's secret key can call them, so this closes a door nothing could
-- walk through today, and keeps it closed for a function made callable later.
--
-- No schema is named: it pins the functions of whichever schema the migration runs in, so the
-- test schema's functions stay in the test schema. A function made after this one needs the same
-- line in its own definition: set search_path = <its schema>, pg_temp

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as signature
    from pg_proc p
    where p.pronamespace = current_schema()::regnamespace
      and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    begin
      execute format('alter function %s set search_path = %I, pg_temp', f.signature, current_schema());
    exception when insufficient_privilege then
      null; -- a function Supabase owns
    end;
  end loop;
end
$$;
