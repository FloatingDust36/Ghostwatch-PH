-- Fetching from DPWH in an administrator's own browser (ADR 0050): a tool on DPWH's API page
-- reads the project list politely and sends it here with a fetch key. Each list page is compared
-- with the summaries seen before; new and changed projects are then fetched whole and imported.

-- Each fetch: its key (only a hash kept), who started it, until when it works, and how far it got.
create table fetches (
  id bigint generated always as identity primary key,
  key_hash text not null unique,
  started_by uuid references auth.users (id) on delete set null,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_page int not null default 0,
  total_pages int,
  total_projects int,
  read int not null default 0,
  new int not null default 0,
  changed int not null default 0,
  unchanged int not null default 0,
  imported int not null default 0,
  last_at timestamptz,
  stopped text
);

-- Each project's list summary, as last seen (fingerprinted, written one way): the next fetch
-- fetches a project whole only when its summary is new or different.
create table dpwh_summaries (
  contract_id text primary key,
  fingerprint text not null,
  seen_at timestamptz not null default now()
);

alter table fetches enable row level security;
alter table dpwh_summaries enable row level security;
revoke all on fetches, dpwh_summaries from anon, authenticated;
grant select, insert, update, delete on fetches, dpwh_summaries to service_role;

-- Start a fetch: its key's hash and when it stops working. Audited.
create or replace function start_fetch(p_actor uuid, p_key_hash text, p_expires_at timestamptz)
returns bigint
language plpgsql
as $$
declare
  v_id bigint;
begin
  insert into fetches (key_hash, started_by, expires_at)
  values (p_key_hash, p_actor, p_expires_at)
  returning id into v_id;
  insert into audit_log (actor, action, details)
  values (p_actor, 'start_fetch', jsonb_build_object('fetch_id', v_id));
  return v_id;
end;
$$;

-- The fetch a key belongs to, while it works (else null).
create or replace function fetch_for_key(p_key_hash text) returns jsonb
language sql
stable
as $$
  select to_jsonb(f) - 'key_hash'
  from fetches f
  where f.key_hash = p_key_hash and f.expires_at > now();
$$;

-- A list page seen: [{contract_id, fingerprint}]. Returns the contract IDs to fetch whole: new
-- (never seen, not in the map's data) or changed (summary differs from the one last seen). A
-- project the map has, seen for the first time, sets its baseline and counts as unchanged.
create or replace function fetch_page(
  p_fetch bigint, p_page int, p_total_pages int, p_total_projects int, p_rows jsonb
) returns jsonb
language plpgsql
as $$
declare
  v_new text[];
  v_changed text[];
  v_unchanged int;
begin
  with incoming as (
    select r->>'contract_id' as contract_id, r->>'fingerprint' as fingerprint
    from jsonb_array_elements(p_rows) r
  ), judged as (
    select i.contract_id, i.fingerprint,
      case
        when s.contract_id is null and k.contract_id is null then 'new'
        when s.contract_id is null then 'baseline'
        when s.fingerprint <> i.fingerprint then 'changed'
        else 'same'
      end as verdict
    from incoming i
    left join dpwh_summaries s on s.contract_id = i.contract_id
    left join known_projects k on k.contract_id = i.contract_id
  ), baseline as (
    insert into dpwh_summaries (contract_id, fingerprint)
    select contract_id, fingerprint from judged where verdict = 'baseline'
    on conflict (contract_id) do nothing
  )
  select
    coalesce(array_agg(contract_id) filter (where verdict = 'new'), '{}'),
    coalesce(array_agg(contract_id) filter (where verdict = 'changed'), '{}'),
    count(*) filter (where verdict in ('baseline', 'same'))
  into v_new, v_changed, v_unchanged
  from judged;

  -- A page seen again (carrying on after a stop) isn't counted twice.
  update fetches set
    read = read + case when p_page > last_page then jsonb_array_length(p_rows) else 0 end,
    new = new + case when p_page > last_page then cardinality(v_new) else 0 end,
    changed = changed + case when p_page > last_page then cardinality(v_changed) else 0 end,
    unchanged = unchanged + case when p_page > last_page then v_unchanged else 0 end,
    last_page = greatest(last_page, p_page),
    total_pages = p_total_pages,
    total_projects = p_total_projects,
    last_at = now(),
    stopped = null
  where id = p_fetch;
  return jsonb_build_object('new', to_jsonb(v_new), 'changed', to_jsonb(v_changed));
end;
$$;

-- A project fetched whole and imported: its summary is now the one seen.
create or replace function fetch_imported(p_fetch bigint, p_contract_id text, p_fingerprint text)
returns void
language sql
as $$
  insert into dpwh_summaries (contract_id, fingerprint, seen_at)
  values (p_contract_id, p_fingerprint, now())
  on conflict (contract_id) do update set fingerprint = excluded.fingerprint, seen_at = now();
  update fetches set imported = imported + 1, last_at = now() where id = p_fetch;
$$;

-- Why a fetch stopped (a check on DPWH's page, the end of the list, or stopped by hand).
create or replace function fetch_stopped(p_fetch bigint, p_reason text) returns void
language sql
as $$
  update fetches set stopped = p_reason, last_at = now() where id = p_fetch;
$$;

-- The newest fetch, for the Import Project tab.
create or replace function latest_fetch() returns jsonb
language sql
stable
as $$
  select to_jsonb(f) - 'key_hash' from fetches f order by f.id desc limit 1;
$$;
