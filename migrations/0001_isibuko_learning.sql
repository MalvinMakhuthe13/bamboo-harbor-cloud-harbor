-- ISIBUKO visual learning pipeline.
-- Neon/PGLite schema. Every application query MUST scope by verified user_id.
-- No Instagram credentials or media bytes are stored in these tables.

create table if not exists isibuko_learning_connections (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  provider text not null check (provider in ('instagram')),
  external_account_id text,
  username text,
  credential_ref text,
  granted_scopes text[] not null default '{}',
  status text not null default 'pending'
    check (status in ('pending','connected','reauthorization_required','disconnected','error')),
  sync_cursor text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider, external_account_id)
);

create table if not exists isibuko_learning_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  connection_id uuid references isibuko_learning_connections(id) on delete set null,
  channel text not null check (channel in ('instagram_account','instagram_link','manual_upload','creator_submission','discovery')),
  content_url text,
  external_content_id text,
  media_kind text not null check (media_kind in ('image','carousel','video','reel','unknown')),
  application_scope text not null default 'isibuko' check (application_scope = 'isibuko'),
  domain text not null default 'unclassified'
    check (domain in ('hair','hairstyle','braiding','wig','garment','fashion','fabric','accessory','beauty','styling','unclassified')),
  content_contains_people boolean not null default true,
  status text not null default 'received'
    check (status in ('received','rights_review','queued','processing','needs_review','approved','rejected','failed','deleted')),
  rights_status text not null default 'pending'
    check (rights_status in ('pending','cleared','restricted','revoked')),
  caption_text text,
  creator_handle text,
  creator_name text,
  submitted_by text not null,
  idempotency_key text,
  source_published_at timestamptz,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  unique (user_id, idempotency_key)
);

create index if not exists isibuko_learning_submissions_user_status_idx
  on isibuko_learning_submissions (user_id, status, submitted_at desc);
create index if not exists isibuko_learning_submissions_domain_idx
  on isibuko_learning_submissions (user_id, domain, submitted_at desc);

create table if not exists isibuko_learning_permissions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  submission_id uuid not null references isibuko_learning_submissions(id) on delete cascade,
  rights_basis text check (rights_basis in ('isibuko-owned','commercially-licensed')),
  rights_holder text not null default '',
  agreement_reference text not null default '',
  agreement_scope text check (agreement_scope in ('ai-training','product-use')),
  commercial_training boolean not null default false,
  consent_id text not null default '',
  allows_storage boolean not null default false,
  allows_ai_analysis boolean not null default false,
  allows_knowledge_retention boolean not null default false,
  allows_training boolean not null default false,
  allows_person_imagery boolean,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (submission_id)
);

create index if not exists isibuko_learning_permissions_user_idx
  on isibuko_learning_permissions (user_id, submission_id);

create table if not exists isibuko_learning_assets (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  submission_id uuid not null references isibuko_learning_submissions(id) on delete cascade,
  parent_asset_id uuid references isibuko_learning_assets(id) on delete cascade,
  asset_kind text not null check (asset_kind in ('original','frame','thumbnail','audio','transcript','mask','annotation')),
  storage_provider text check (storage_provider in ('r2','other')),
  storage_key text,
  sha256 text,
  mime_type text,
  byte_size bigint check (byte_size is null or byte_size >= 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  frame_timestamp_ms integer check (frame_timestamp_ms is null or frame_timestamp_ms >= 0),
  retention_until timestamptz,
  created_at timestamptz not null default now(),
  check (sha256 is null or sha256 ~ '^[a-f0-9]{64}$')
);

create index if not exists isibuko_learning_assets_submission_idx
  on isibuko_learning_assets (user_id, submission_id);
create unique index if not exists isibuko_learning_assets_hash_idx
  on isibuko_learning_assets (user_id, sha256, asset_kind)
  where sha256 is not null;

create table if not exists isibuko_learning_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  submission_id uuid not null references isibuko_learning_submissions(id) on delete cascade,
  job_type text not null check (job_type in ('ingest','extract','evaluate','index','delete')),
  status text not null default 'queued'
    check (status in ('queued','running','succeeded','failed','cancelled','dead_letter')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  error_code text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (submission_id, job_type)
);

create index if not exists isibuko_learning_jobs_queue_idx
  on isibuko_learning_jobs (status, available_at, created_at)
  where status in ('queued','failed');

create table if not exists isibuko_learning_extractions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  submission_id uuid not null references isibuko_learning_submissions(id) on delete cascade,
  asset_id uuid references isibuko_learning_assets(id) on delete set null,
  provider_id text not null,
  model_id text not null,
  model_version text,
  prompt_version text not null,
  output jsonb not null,
  confidence numeric(4,3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  validation_status text not null default 'pending'
    check (validation_status in ('pending','valid','invalid','needs_review')),
  created_at timestamptz not null default now()
);

create index if not exists isibuko_learning_extractions_submission_idx
  on isibuko_learning_extractions (user_id, submission_id, created_at desc);

create table if not exists isibuko_learning_knowledge (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  submission_id uuid not null references isibuko_learning_submissions(id) on delete cascade,
  extraction_id uuid references isibuko_learning_extractions(id) on delete set null,
  domain text not null check (domain in ('hair','hairstyle','braiding','wig','garment','fashion','fabric','accessory','beauty','styling')),
  concept_key text not null,
  title text not null,
  description text,
  facts jsonb not null default '{}'::jsonb,
  confidence numeric(4,3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  review_status text not null default 'pending'
    check (review_status in ('pending','approved','rejected','superseded')),
  reviewer_user_id text,
  reviewed_at timestamptz,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists isibuko_learning_knowledge_search_idx
  on isibuko_learning_knowledge (user_id, domain, review_status, concept_key);
create index if not exists isibuko_learning_knowledge_approved_idx
  on isibuko_learning_knowledge (domain, concept_key)
  where review_status = 'approved';

create table if not exists isibuko_learning_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  knowledge_id uuid not null references isibuko_learning_knowledge(id) on delete cascade,
  action text not null check (action in ('approve','correct','reject')),
  correction jsonb,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists isibuko_learning_training_examples (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  submission_id uuid not null references isibuko_learning_submissions(id) on delete cascade,
  asset_id uuid not null references isibuko_learning_assets(id) on delete cascade,
  permission_id uuid not null references isibuko_learning_permissions(id) on delete restrict,
  dataset_name text not null,
  label_data jsonb not null default '{}'::jsonb,
  split text check (split in ('train','validation','test')),
  status text not null default 'pending'
    check (status in ('pending','eligible','excluded','revoked')),
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists isibuko_learning_training_dataset_idx
  on isibuko_learning_training_examples (user_id, dataset_name, split, status);
