-- The API (service role) writes and reads the DPWH probes, like every other private table.
grant select, insert, update, delete on dpwh_probes to service_role;
grant usage on sequence dpwh_probes_id_seq to service_role;
