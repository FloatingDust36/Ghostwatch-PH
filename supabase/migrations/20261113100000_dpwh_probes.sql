-- Measuring how often DPWH's API answers GhostWatch's server (A17 fetch plan, step 1; ADR 0038).
-- The API's internal probe records each try here; Supabase's scheduler calls the probe every 30
-- minutes for a day. Staff and the public can't read it; only the API (service role) writes.

create table dpwh_probes (
  id bigint generated always as identity primary key,
  probed_at timestamptz not null default now(),
  source text not null,              -- where the request came from ('render', 'local')
  page_size int not null,
  answered boolean not null,
  challenged boolean not null,
  status int,
  seconds numeric,
  reason text
);
alter table dpwh_probes enable row level security;
revoke all on dpwh_probes from public, anon, authenticated;

create function record_dpwh_probe(
  p_source text, p_page_size int, p_answered boolean, p_challenged boolean,
  p_status int default null, p_seconds numeric default null, p_reason text default null
) returns void
language sql
as $$
  insert into dpwh_probes (source, page_size, answered, challenged, status, seconds, reason)
  values (p_source, p_page_size, p_answered, p_challenged, p_status, p_seconds, p_reason);
$$;

-- The scheduler's secret goes into Vault through the API's service role, never into a file.
create function store_scheduler_secret(p_secret text) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing uuid;
begin
  select id into existing from vault.secrets where name = 'ghostwatch_scheduler_secret';
  if existing is null then
    perform vault.create_secret(p_secret, 'ghostwatch_scheduler_secret',
      'Sent by Supabase''s scheduler to the API''s internal routes (ADR 0038)');
  else
    perform vault.update_secret(existing, p_secret);
  end if;
end;
$$;

revoke execute on function record_dpwh_probe(text, int, boolean, boolean, int, numeric, text),
  store_scheduler_secret(text) from public, anon, authenticated;
grant execute on function record_dpwh_probe(text, int, boolean, boolean, int, numeric, text),
  store_scheduler_secret(text) to service_role;
