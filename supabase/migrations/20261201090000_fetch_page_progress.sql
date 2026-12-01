-- A fetch keeps where its page stands (the page being checked, how many of its projects are done,
-- and how many it holds), so Resume after a stop or a reload shows the same numbers and carries on
-- from the next project instead of starting the page over.

alter table fetches
  add column page int not null default 0,
  add column page_done int not null default 0,
  add column page_size int not null default 0;

-- A fetch that carries on from the last one also carries its page's progress.
create or replace function start_fetch(p_actor uuid, p_key_hash text, p_expires_at timestamptz)
returns bigint
language plpgsql
as $$
declare
  v_id bigint;
  v fetches;
begin
  select * into v from fetches order by id desc limit 1;
  if v.id is not null and coalesce(v.stopped, '') not like 'Done%' then
    insert into fetches (key_hash, started_by, expires_at, last_page, total_pages, total_projects,
                         read, checked, new, changed, unchanged, imported,
                         page, page_done, page_size)
    values (p_key_hash, p_actor, p_expires_at, v.last_page, v.total_pages, v.total_projects,
            v.read, v.checked, v.new, v.changed, v.unchanged, v.imported,
            v.page, v.page_done, v.page_size)
    returning id into v_id;
  else
    insert into fetches (key_hash, started_by, expires_at)
    values (p_key_hash, p_actor, p_expires_at)
    returning id into v_id;
  end if;
  insert into audit_log (actor, action, details)
  values (p_actor, 'start_fetch', jsonb_build_object('fetch_id', v_id));
  return v_id;
end;
$$;
