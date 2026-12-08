-- The map's files are built once a day (A19, ADR 0084): at 3:00 in the morning in the Philippines
-- (19:00 UTC) Supabase's scheduler calls the API, which builds only if a published project waits.
-- The secret it carries is in Vault (ADR 0038) and the same one is set on the API.

create or replace function start_map_build(p_actor uuid) returns jsonb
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
  values (p_actor, 'build_map',
          jsonb_build_object('build_id', v_id, 'scheduled', p_actor is null));
  return jsonb_build_object('id', v_id, 'started_at', v_started);
end;
$$;

select cron.schedule(
  'daily_map_build',
  '0 19 * * *',
  $job$
  select net.http_post(
    url := 'https://ghostwatch-api.onrender.com/internal/map-build',
    headers := jsonb_build_object(
      'X-Scheduler-Secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'ghostwatch_scheduler_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
  $job$);
