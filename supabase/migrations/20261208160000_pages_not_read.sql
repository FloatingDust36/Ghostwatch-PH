-- A long document is read at its start and end and at the pages the AI asked for (A19, ADR 0083),
-- so a published document finding says how many pages the document has, which were read, and
-- which were not. They go in the finding's `facts`, which the public reads.
do $$
declare
  def text;
begin
  select pg_get_functiondef(p.oid) into def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = current_schema() and p.proname = 'publish_project';
  if position($old$d->>'reader', '{}'::jsonb,$old$ in def) = 0 then
    raise exception 'publish_project does not have the line this changes';
  end if;
  execute replace(
    def,
    $old$d->>'reader', '{}'::jsonb,$old$,
    $new$d->>'reader', jsonb_build_object(
           'pages', d->'pages', 'read_pages', d->'read_pages', 'not_read', d->'not_read'),$new$);
end;
$$;
