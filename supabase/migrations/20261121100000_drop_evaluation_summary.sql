-- The Evaluation tab is gone (ADR 0048): nothing reads the counts behind it any more. The fact
-- checks and red-flag reviews it counted stay; the audit log still shows each one.

drop function if exists evaluation_summary();
