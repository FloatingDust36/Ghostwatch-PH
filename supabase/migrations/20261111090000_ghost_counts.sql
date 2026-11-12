-- Ghost's daily counts (A18, ADR 0035): no conversation is stored, only how many turns, tool calls,
-- corrected and refused replies, and busy answers there were each day, for the evaluation.
create table ghost_counts (
  day date primary key default current_date,
  turns integer not null default 0,
  tool_calls integer not null default 0,
  corrected integer not null default 0,
  refused integer not null default 0,
  busy integer not null default 0
);
alter table ghost_counts enable row level security;  -- no policies: the API's secret key only

create function count_ghost(
  p_turns integer default 0,
  p_tool_calls integer default 0,
  p_corrected integer default 0,
  p_refused integer default 0,
  p_busy integer default 0
) returns void
language sql
as $$
  insert into ghost_counts (day, turns, tool_calls, corrected, refused, busy)
  values (current_date, p_turns, p_tool_calls, p_corrected, p_refused, p_busy)
  on conflict (day) do update set
    turns = ghost_counts.turns + excluded.turns,
    tool_calls = ghost_counts.tool_calls + excluded.tool_calls,
    corrected = ghost_counts.corrected + excluded.corrected,
    refused = ghost_counts.refused + excluded.refused,
    busy = ghost_counts.busy + excluded.busy;
$$;

revoke all on table ghost_counts from anon, authenticated;
revoke execute on function count_ghost(integer, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function count_ghost(integer, integer, integer, integer, integer)
  to service_role;
