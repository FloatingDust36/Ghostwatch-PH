-- The DPWH probe (the A17 fetch plan's first step) is gone: nothing called it, and the fetch runs in
-- the administrator's browser. Its measurements and the function that recorded them go with it.

drop function if exists record_dpwh_probe(text, int, boolean, boolean, int, numeric, text);
drop table if exists dpwh_probes;
