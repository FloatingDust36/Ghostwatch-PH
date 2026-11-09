-- Measuring the document reading and the red flags from staff reviews (A11 part,
-- docs/specs/A11-evaluation-from-reviews.md). Staff mark each fact the AI read as right or wrong;
-- with the red flags' reviews (A17), they give the Evaluation tab its numbers. Staff only.

create table fact_checks (
  contract_id text not null,
  doc_type text not null check (doc_type in
    ('contract_agreement', 'notice_of_award', 'notice_to_proceed', 'advertisement')),
  fact text not null check (fact ~ '^[a-z_]{1,40}$'),
  verdict text not null check (verdict in ('right', 'wrong')),
  checked_by uuid references auth.users (id) on delete set null,
  checked_at timestamptz not null default now(),
  primary key (contract_id, doc_type, fact)
);
alter table fact_checks enable row level security;
revoke all on fact_checks from anon, authenticated;
grant select, insert, update, delete on fact_checks to service_role;

create function check_fact(
  p_actor uuid,
  p_contract_id text,
  p_doc_type text,
  p_fact text,
  p_verdict text
) returns void
language plpgsql
as $$
begin
  insert into fact_checks (contract_id, doc_type, fact, verdict, checked_by)
  values (p_contract_id, p_doc_type, p_fact, p_verdict, p_actor)
  on conflict (contract_id, doc_type, fact) do update
    set verdict = excluded.verdict, checked_by = excluded.checked_by, checked_at = now();
  insert into audit_log (actor, action, details)
  values (p_actor, 'check_fact', jsonb_build_object(
    'contract_id', p_contract_id, 'doc_type', p_doc_type, 'fact', p_fact, 'verdict', p_verdict));
end;
$$;

-- The counts behind the Evaluation tab, over every draft (published or not). Red-flag keys are
-- the ones the admin screen reviews them by: code:component:field for the record's, and
-- doc_type:code:position for a document's.
create function evaluation_summary() returns jsonb
language sql stable
as $$
  with documents as (
    select w.contract_id, d
    from working_projects w,
         jsonb_array_elements(coalesce(w.draft->'documents', '[]'::jsonb)) d
  ),
  flags as (
    select w.contract_id, 'ledger' as source, f->>'code' as code,
           (f->>'code') || ':' || coalesce(f->>'component', '') || ':' || coalesce(f->>'field', '')
             as flag_key
    from working_projects w,
         jsonb_array_elements(coalesce(w.draft->'entry'->'record'->'red_flags', '[]'::jsonb)) f
    union all
    select x.contract_id, coalesce(f->>'by', 'rules'), f->>'code',
           (x.d->>'doc_type') || ':' || (f->>'code') || ':' || (k - 1)
    from documents x,
         jsonb_array_elements(coalesce(x.d->'red_flags', '[]'::jsonb)) with ordinality as t(f, k)
  ),
  facts as (
    select x.contract_id, x.d->>'doc_type' as doc_type, fact.key as fact
    from documents x, jsonb_each(coalesce(x.d->'facts', '{}'::jsonb)) fact
    where x.d->>'status' = 'read'
  )
  select jsonb_build_object(
    'documents', coalesce((
      select jsonb_object_agg(status, n) from (
        select x.d->>'status' as status, count(*) as n from documents x group by 1) s), '{}'::jsonb),
    'flags', coalesce((
      select jsonb_agg(jsonb_build_object(
          'source', source, 'code', code, 'raised', raised, 'held', held, 'not_held', not_held)
        order by source, code)
      from (
        select f.source, f.code, count(*) as raised,
               count(*) filter (where r.status in ('reviewed', 'escalated')) as held,
               count(*) filter (where r.status = 'dismissed') as not_held
        from flags f
        left join flag_reviews r on r.contract_id = f.contract_id and r.flag_key = f.flag_key
        group by f.source, f.code) g), '[]'::jsonb),
    'facts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'fact', fact, 'read', n, 'right', right_n, 'wrong', wrong_n) order by fact)
      from (
        select f.fact, count(*) as n,
               count(*) filter (where c.verdict = 'right') as right_n,
               count(*) filter (where c.verdict = 'wrong') as wrong_n
        from facts f
        left join fact_checks c
          on c.contract_id = f.contract_id and c.doc_type = f.doc_type and c.fact = f.fact
        group by f.fact) g), '[]'::jsonb));
$$;

-- One project for the admin screen, now with its facts' checks.
create or replace function working_project(p_contract_id text) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'contract_id', w.contract_id, 'source', w.source, 'comparison', w.comparison,
    'description', w.description, 'state', w.state, 'draft', w.draft,
    'updated_at', w.updated_at,
    'published_at', (select published_at from published_projects p
                     where p.contract_id = w.contract_id),
    'run', (
      select jsonb_build_object(
        'id', r.id, 'state', r.state, 'requested_at', r.requested_at,
        'started_at', r.started_at, 'finished_at', r.finished_at, 'error', r.error,
        'steps', coalesce((
          select jsonb_agg(jsonb_build_object(
              'position', s.position, 'name', s.name, 'status', s.status,
              'summary', s.summary, 'detail', s.detail, 'finished_at', s.finished_at)
            order by s.position)
          from run_steps s where s.run_id = r.id), '[]'::jsonb))
      from runs r where r.contract_id = w.contract_id order by r.id desc limit 1),
    'reviews', coalesce((
      select jsonb_object_agg(f.flag_key, jsonb_build_object(
        'status', f.status, 'note', f.note, 'reviewed_at', f.reviewed_at,
        'reviewed_by', (select email from staff s where s.user_id = f.reviewed_by)))
      from flag_reviews f where f.contract_id = w.contract_id), '{}'::jsonb),
    'fact_checks', coalesce((
      select jsonb_object_agg(c.doc_type || ':' || c.fact, c.verdict)
      from fact_checks c where c.contract_id = w.contract_id), '{}'::jsonb),
    'uploaded_documents', coalesce((
      select jsonb_agg(u.doc_type) from uploaded_documents u
      where u.contract_id = w.contract_id), '[]'::jsonb),
    'worker_seen_at', (select max(seen_at) from workers))
  from working_projects w where w.contract_id = p_contract_id;
$$;

revoke execute on function check_fact(uuid, text, text, text, text), evaluation_summary()
  from public, anon, authenticated;
grant execute on function check_fact(uuid, text, text, text, text), evaluation_summary()
  to service_role;
