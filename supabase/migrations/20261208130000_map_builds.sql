-- The map's files are built in pieces, from what administrators published (A19, ADR 0081). The
-- pieces go to a public Storage bucket: `map` for the live site, `map-test` for tests and
-- trying things out. Each build is a row, and only one runs at a time.

insert into storage.buckets (id, name, public, file_size_limit)
values ('map', 'map', true, 52428800), ('map-test', 'map-test', true, 52428800)
on conflict (id) do nothing;

create table map_builds (
  id bigint generated always as identity primary key,
  started_by uuid,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  state text not null check (state in ('running', 'done', 'failed')),
  -- How many projects it folded into the files, how many files it wrote.
  changed integer,
  files integer,
  error text
);
create unique index map_builds_one_running on map_builds ((true)) where state = 'running';
alter table map_builds enable row level security;
revoke all on map_builds from anon, authenticated;
grant select, insert, update, delete on map_builds to service_role;

-- Starts a build: null when one is already running (one that has run over 30 minutes died with the
-- server that was running it, and is marked failed).
create function start_map_build(p_actor uuid) returns jsonb
language plpgsql
as $$
declare
  v_id bigint;
  v_started timestamptz;
begin
  update map_builds set state = 'failed', finished_at = now(),
    error = 'It did not finish: the server stopped.'
  where state = 'running' and started_at < now() - interval '30 minutes';
  begin
    insert into map_builds (started_by, state) values (p_actor, 'running')
    returning id, started_at into v_id, v_started;
  exception when unique_violation then
    return null;
  end;
  insert into audit_log (actor, action, details)
  values (p_actor, 'build_map', jsonb_build_object('build_id', v_id));
  return jsonb_build_object('id', v_id, 'started_at', v_started);
end;
$$;

create function finish_map_build(p_id bigint, p_changed integer, p_files integer, p_error text)
returns void
language sql
as $$
  update map_builds
  set state = case when p_error is null then 'done' else 'failed' end,
      finished_at = now(), changed = p_changed, files = p_files, error = p_error
  where id = p_id;
$$;

-- What a build worked out for the projects it folded in: their point values, and their sites in
-- the order of the map's files. One transaction.
create function save_point_values(p_projects jsonb, p_sites jsonb) returns integer
language plpgsql
as $$
declare
  v_count integer;
begin
  update projects p
  set award = r.award, red_flags = r.red_flags, band = r.band,
      category_group = r.category_group, project_status = r.project_status
  from jsonb_to_recordset(p_projects) as r(
    contract_id text, award real, red_flags integer, band smallint, category_group smallint,
    project_status smallint)
  where p.contract_id = r.contract_id;
  get diagnostics v_count = row_count;
  delete from project_sites where contract_id in (
    select r.contract_id from jsonb_to_recordset(p_projects) as r(contract_id text));
  insert into project_sites
    (contract_id, position, longitude, latitude, barangay, municipality, province, region, water)
  select r.contract_id, r.position, r.longitude, r.latitude, r.barangay, r.municipality,
         r.province, r.region, r.water
  from jsonb_to_recordset(p_sites) as r(
    contract_id text, position smallint, longitude real, latitude real, barangay integer,
    municipality integer, province smallint, region smallint, water smallint);
  return v_count;
end;
$$;

revoke execute on function start_map_build(uuid), finish_map_build(bigint, integer, integer, text),
  save_point_values(jsonb, jsonb) from public, anon, authenticated;
grant execute on function start_map_build(uuid), finish_map_build(bigint, integer, integer, text),
  save_point_values(jsonb, jsonb) to service_role;
