-- Reports no longer carry a kind of problem (ADR 0042), step 2 of 2: run once the API no longer
-- sends one. Removes the old submit_report and the kind each report and published report kept.
drop function submit_report(text, text, double precision, double precision, text, text, report_kind, text, jsonb);

alter table published_reports drop column kind;
alter table reports drop column kind;
drop type report_kind;
