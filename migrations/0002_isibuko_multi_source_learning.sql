-- Generalise ISIBUKO learning submissions to authorised multi-platform sources.
-- URLs remain references; this does not enable scraping or platform API access.

alter table isibuko_learning_submissions
  add column if not exists source_platform text not null default 'instagram'
  check (source_platform in ('instagram','youtube','facebook','tiktok','pinterest','website','other'));

alter table isibuko_learning_submissions
  drop constraint if exists isibuko_learning_submissions_channel_check;

alter table isibuko_learning_submissions
  add constraint isibuko_learning_submissions_channel_check
  check (channel in ('instagram_account','instagram_link','source_link','manual_upload','creator_submission','discovery'));

alter table isibuko_learning_connections
  drop constraint if exists isibuko_learning_connections_provider_check;

alter table isibuko_learning_connections
  add constraint isibuko_learning_connections_provider_check
  check (provider in ('instagram','youtube','facebook','tiktok','pinterest'));

create index if not exists isibuko_learning_submissions_source_idx
  on isibuko_learning_submissions (user_id, source_platform, submitted_at desc);
