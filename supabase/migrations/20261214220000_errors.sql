-- What broke in the API, kept here and sent to no one else (ADR 0098). The row carries nothing
-- read from the request: no body, no form fields, no query string, no headers, no network
-- address. A stack trace holds the code's own lines, not the values that passed through them.
--
-- No schema is named: the same SQL builds the test schema.

create table errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- The route's pattern, not the address asked for: "/staff/runs/{run_id}/record".
  route text not null check (char_length(route) <= 200),
  method text not null check (char_length(method) <= 10),
  -- The exception's class, e.g. "KeyError".
  kind text not null check (char_length(kind) <= 100),
  message text check (char_length(message) <= 500),
  trace text check (char_length(trace) <= 20000),
  -- The run or the map build it happened in, where there was one.
  run_id bigint,
  build_id bigint
);

create index errors_at_idx on errors (at desc);

revoke all on errors from anon, authenticated;
-- The API reaches the table only through the two functions below, but they run as the caller
-- (security invoker), so the secret key's role needs the table itself. The test schema has no
-- default privileges to do this for us.
grant select, insert, delete on errors to service_role;
alter table errors enable row level security;

-- How long a crash loop may fill the table: the newest rows of the last month, and no more.
-- (The free database is 500 MB; 2,000 traces is a few MB.)
create function record_error(
  p_route text,
  p_method text,
  p_kind text,
  p_message text,
  p_trace text,
  p_run_id bigint default null,
  p_build_id bigint default null
) returns void
language plpgsql
as $$
begin
  insert into errors (route, method, kind, message, trace, run_id, build_id)
  values (left(p_route, 200), left(p_method, 10), left(p_kind, 100),
          left(p_message, 500), left(p_trace, 20000), p_run_id, p_build_id);
  delete from errors
  where at < now() - interval '30 days'
     or id <= (select id from errors order by id desc offset 2000 limit 1);
end;
$$;

-- Newest first, for the administrator's page.
create function error_page(p_before bigint default null, p_limit int default 50)
returns jsonb
language sql stable
as $$
  select coalesce(jsonb_agg(to_jsonb(e) order by e.id desc), '[]'::jsonb)
  from (
    select id, at, route, method, kind, message, trace, run_id, build_id
    from errors
    where p_before is null or id < p_before
    order by id desc
    limit greatest(1, least(coalesce(p_limit, 50), 200))
  ) e;
$$;

revoke execute on function record_error(text, text, text, text, text, bigint, bigint),
  error_page(bigint, int) from public, anon, authenticated;
grant execute on function record_error(text, text, text, text, text, bigint, bigint),
  error_page(bigint, int) to service_role;
