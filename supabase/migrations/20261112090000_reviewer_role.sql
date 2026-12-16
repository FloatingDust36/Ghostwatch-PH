-- The role that moderates reports and reviews red flags is "Reviewer". Renaming the
-- value keeps every account's role as it was.
alter type staff_role rename value 'investigator' to 'reviewer';
