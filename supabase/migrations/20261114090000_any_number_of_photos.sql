-- A report may carry any number of photos: each is shrunk to about 0.4 MB, and the API caps one
-- report's photos at 50 MB together as sent.
alter table report_photos drop constraint report_photos_position_check;
alter table report_photos add constraint report_photos_position_check check (position >= 1);
