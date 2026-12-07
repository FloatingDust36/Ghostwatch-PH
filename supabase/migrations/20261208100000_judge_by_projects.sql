-- A fetched record is new, changed or unchanged against what the project's row says was published
-- (A19, ADR 0079): `projects.published_fingerprint`, which every project of the first load has too.
-- `known_projects` is no longer read.

create or replace function judge_record(p_contract_id text, p_fingerprint text)
returns text
language sql
stable
as $$
  select case
    when x.known is null then 'new'
    when x.known = p_fingerprint then 'unchanged'
    else 'changed' end
  from (
    select (select published_fingerprint from projects where contract_id = p_contract_id) as known
  ) x;
$$;
