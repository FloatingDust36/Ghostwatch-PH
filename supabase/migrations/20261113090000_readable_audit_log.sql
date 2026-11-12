-- A readable, filterable audit log (A12-B8 spec item 7).
-- 1. A team change records what the member had before ("was": null for someone new), so the log
--    can say "Invited", "Made administrator", "Removed access", or "Gave access back".
-- 2. The log is read a page at a time, filtered by action, by who did it, and by dates
--    (Philippine time).

create or replace function set_staff(p_actor uuid, p_user_id uuid, p_email text, p_role staff_role, p_active boolean)
returns void
language plpgsql
as $$
declare
  v_was staff;
begin
  select * into v_was from staff where user_id = p_user_id;
  insert into staff (user_id, email, role, active)
  values (p_user_id, p_email, p_role, p_active)
  on conflict (user_id) do update set email = excluded.email, role = excluded.role, active = excluded.active;
  insert into audit_log (actor, action, details)
  values (p_actor, 'set_staff', jsonb_build_object(
    'user_id', p_user_id, 'email', p_email, 'role', p_role, 'active', p_active,
    'was', case when v_was.user_id is null then null
                else jsonb_build_object('role', v_was.role, 'active', v_was.active) end));
end;
$$;

drop function audit_page(bigint, int);

-- Newest first. p_before: the last id of the previous page; p_actions: only these; p_skip_actions:
-- all but these; p_actor: only this watcher; p_from / p_to: dates in Philippine time, inclusive.
create function audit_page(
  p_before bigint default null,
  p_limit int default 50,
  p_actions text[] default null,
  p_skip_actions text[] default null,
  p_actor uuid default null,
  p_from date default null,
  p_to date default null
) returns jsonb
language sql stable
as $$
  select coalesce(jsonb_agg(entry order by id desc), '[]'::jsonb)
  from (
    select a.id, jsonb_build_object(
      'id', a.id, 'at', a.created_at, 'action', a.action, 'report_id', a.report_id,
      'details', a.details, 'actor', a.actor,
      'actor_email', (select s.email from staff s where s.user_id = a.actor)) as entry
    from audit_log a
    where (p_before is null or a.id < p_before)
      and (p_actions is null or a.action = any (p_actions))
      and (p_skip_actions is null or a.action <> all (p_skip_actions))
      and (p_actor is null or a.actor = p_actor)
      and (p_from is null or a.created_at >= p_from::timestamp at time zone 'Asia/Manila')
      and (p_to is null or a.created_at < (p_to + 1)::timestamp at time zone 'Asia/Manila')
    order by a.id desc
    limit least(greatest(p_limit, 1), 200)
  ) page;
$$;

revoke execute on function audit_page(bigint, int, text[], text[], uuid, date, date)
  from public, anon, authenticated;
grant execute on function audit_page(bigint, int, text[], text[], uuid, date, date)
  to service_role;
