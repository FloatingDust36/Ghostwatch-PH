-- Runs driven by an administrator's page, step by step through the API (A17, ADR 0031). Each run
-- keeps its progress (`work`), so any administrator's page can carry on a run left halfway; a
-- run nobody has touched for 90 seconds is taken up again. Steps are numbered as they come.

alter table runs add column work jsonb not null default '{}'::jsonb;
alter table runs add column touched_at timestamptz;

-- The next run for this page: one left halfway (untouched for 90 seconds), else the oldest queued.
create function take_run(p_runner text) returns jsonb
language plpgsql
as $$
declare
  v_run runs;
  w working_projects;
begin
  perform worker_heartbeat(p_runner);
  select * into v_run from runs
  where state = 'running' and (touched_at is null or touched_at < now() - interval '90 seconds')
  order by requested_at, id limit 1 for update skip locked;
  if v_run.id is null then
    select * into v_run from runs where state = 'queued'
    order by requested_at, id limit 1 for update skip locked;
  end if;
  if v_run.id is null then
    return null;
  end if;
  update runs set state = 'running', worker = p_runner, touched_at = now(),
                  started_at = coalesce(started_at, now())
  where id = v_run.id;
  update working_projects set state = 'running', updated_at = now()
  where contract_id = v_run.contract_id;
  return jsonb_build_object('run_id', v_run.id, 'contract_id', v_run.contract_id);
end;
$$;

-- Everything a step needs: the run, its progress, the project's record, uploaded documents.
create function run_for_step(p_run_id bigint) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'run_id', r.id, 'state', r.state, 'contract_id', r.contract_id, 'work', r.work,
    'source', w.source, 'comparison', w.comparison, 'record', w.record,
    'imported_at', (select uploaded_at from imports where id = w.import_id),
    'import_sha256', (select sha256 from imports where id = w.import_id),
    'steps', (select count(*) from run_steps s where s.run_id = r.id),
    'uploaded_documents', coalesce((
      select jsonb_object_agg(u.doc_type, jsonb_build_object(
        'storage_path', u.storage_path, 'sha256', u.sha256, 'uploaded_at', u.uploaded_at))
      from uploaded_documents u where u.contract_id = r.contract_id), '{}'::jsonb))
  from runs r join working_projects w using (contract_id)
  where r.id = p_run_id;
$$;

-- A step done: its line in the trail (numbered after the last), and the run's progress so far.
create function record_step(
  p_run_id bigint,
  p_name text,
  p_status text,
  p_summary text,
  p_detail jsonb,
  p_work jsonb
) returns void
language plpgsql
as $$
begin
  if p_name is not null then
    insert into run_steps (run_id, position, name, status, summary, detail)
    values (p_run_id,
            coalesce((select max(position) from run_steps where run_id = p_run_id), 0) + 1,
            p_name, p_status, p_summary, coalesce(p_detail, '{}'::jsonb));
  end if;
  update runs set work = coalesce(p_work, work), touched_at = now() where id = p_run_id;
end;
$$;

revoke execute on function take_run(text), run_for_step(bigint),
  record_step(bigint, text, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function take_run(text), run_for_step(bigint),
  record_step(bigint, text, text, text, jsonb, jsonb) to service_role;
