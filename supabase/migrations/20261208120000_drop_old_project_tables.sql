-- Every project is one row of `projects` (A19, ADR 0079): the fingerprints, the published records
-- and the published projects live there, so the tables that held them separately go.

drop function if exists load_known_projects(jsonb, text);
drop table if exists published_records;
drop table if exists published_projects;
drop table if exists known_projects;
