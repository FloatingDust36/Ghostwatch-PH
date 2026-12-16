-- Supabase's scheduler (pg_cron) and its way to call the API (pg_net), for the DPWH probe and
-- the full-record check. The secret the calls carry is in Vault, not here.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
