-- The five-argument publish_report (before reports were linked to projects) has no use: the API
-- calls the six-argument version (20261109130000_report_matching.sql).
drop function publish_report(uuid, bigint, text, text, text[]);
