# Visual Intelligence Engine (VIE)

Status: Architecture proposal / Phase 0
Scope: Shared visual-learning service for ISIBUKO and FUMOCA

## 1. Product objective

Build a source-agnostic, permission-aware visual knowledge system that can ingest creator-authorised Instagram content, user-submitted links and media, and other approved sources. It converts media into reviewed, attributable knowledge that ISIBUKO and FUMOCA can retrieve through a stable API.

VIE is a knowledge and retrieval system first. It does not automatically fine-tune a foundation model whenever content arrives. Fine-tuning is a later, curated workflow using explicitly permitted training material.

## 2. Architecture principles

- Source adapters are replaceable. Do not make the product depend on scraping Instagram.
- Preserve provenance, attribution, consent, retention policy and allowed uses for every source and asset.
- Separate raw assets, derived assets, machine observations, reviewed knowledge and training examples.
- Treat model output as an observation, not a verified fact.
- Require review for low-confidence, sensitive, contradictory or high-impact claims.
- Use tenant/application scopes: shared, isibuko, fumoca.
- Keep credentials server-side; never expose Meta tokens, model keys, R2 secrets or Supabase service-role keys to browsers.
- Keep GPU workloads optional. Use hosted multimodal inference for the initial release.
- Make jobs idempotent, retryable and observable.

## 3. System components

1. Source adapters: authorised Instagram account/media access where Meta permissions allow; manual URL submission; direct uploads; partner/creator submissions; future approved sources.
2. Ingestion API: validates source, permission basis, media type, URL policy, file size and application scope; creates a job.
3. Asset pipeline: stores permitted originals in object storage; extracts video frames/audio; fingerprints media; creates thumbnails and derivatives.
4. Intelligence extraction: multimodal model produces typed observations, entities, attributes, techniques, captions/transcripts and uncertainty.
5. Evaluation: schema validation, duplicate detection, confidence thresholds, provenance checks, contradiction detection and optional human review.
6. Knowledge service: PostgreSQL records plus pgvector embeddings; hybrid semantic and metadata search.
7. Application API: authenticated, scoped retrieval for ISIBUKO and FUMOCA.
8. Training lab: curated, permission-checked export of approved examples for specialist model evaluation/fine-tuning.

## 4. Instagram access strategy

Instagram is not a general-purpose unrestricted content firehose. Use only access methods and data that are permitted for the account, content and intended processing:
- Meta's supported Instagram APIs for eligible professional-account use cases and granted permissions.
- User-submitted media and URLs, with the submitter confirming they have the right to provide the material and subject to platform access rules.
- Creator/brand partnerships and direct content licences.
- Other sources with documented rights and API terms.

Do not implement login-cookie harvesting, private-account access, scraping behind authentication, rate-limit evasion or bulk downloading of third-party content. Public visibility alone does not grant copyright or model-training rights. Store source URLs and metadata when permitted; store media only where the permission basis allows it. Support takedown, deletion and retention workflows.

Meta Content Library/API is a separate controlled-access research product, not a general commercial ingestion endpoint; eligibility and environment restrictions must be checked before considering it.

## 5. Core data model

Initial logical entities (physical schema to be finalised after inspecting existing migrations and database conventions):

- vie_sources: source type, account/creator reference, display name, connection owner, permission state, scopes, status, last sync cursor.
- vie_submissions: submitted URL or upload, submitter, application scope, rights declaration, status, idempotency key.
- vie_assets: storage key, media type, checksum, duration/dimensions, parent asset, retention and rights metadata.
- vie_jobs: job type, status, attempts, lease, error code, timestamps.
- vie_extractions: model/provider/version, prompt version, raw structured output, confidence, validation status.
- vie_knowledge: canonical concept/claim, taxonomy, application scope, review status, provenance links, confidence and version.
- vie_embeddings: knowledge/asset reference, embedding model/version, vector and dimensions.
- vie_feedback: correction, reviewer, previous value, corrected value and audit trail.
- vie_permissions: rights basis, permitted purposes, training permission, storage permission, expiry and revocation state.
- vie_training_examples: curated example references, label set, approval state, dataset version and permitted training use.

All user-owned records must have an owner/tenant boundary and RLS policy. Do not assume a global shared pool is safe merely because the applications share the service.

## 6. API shape (proposed)

- POST /v1/submissions — submit URL or upload metadata.
- GET /v1/submissions/{id} — inspect status.
- POST /v1/submissions/{id}/retry — retry an eligible failed job.
- GET /v1/knowledge/search — hybrid search with application scope and filters.
- GET /v1/knowledge/{id} — fetch a knowledge record with provenance.
- POST /v1/knowledge/{id}/feedback — submit correction or review.
- GET /v1/jobs/{id} — job status.
- GET /v1/health — service health.

All routes require authenticated user or service identity, explicit application scope, request limits and audit logging.

## 7. Processing lifecycle

received -> rights_check -> queued -> asset_processing -> extracting -> evaluating -> needs_review | approved | rejected -> indexed

Failures are retryable with bounded attempts and dead-letter handling. A job must not be indexed before permission and validation gates pass.

## 8. Application-specific knowledge domains

ISIBUKO:
- hair styles, braiding methods, hair texture descriptors, wig construction, garment categories, garment construction, fit/style attributes, accessories and visual styling.
- Do not infer protected personal attributes from faces or appearance.
- Keep product facts distinct from visual guesses.

FUMOCA:
- capture methods, camera paths, reconstruction conditions, photogrammetry workflows, Gaussian-splat quality observations, materials, object categories, scene composition and spatial capture tips.
- Distinguish demonstrated facts from speculative inferences; do not treat an Instagram clip as calibrated reconstruction ground truth.

Shared:
- general visual vocabulary, media-processing knowledge and cross-domain concepts that have an explicit shared-use permission.

## 9. Security, privacy and governance

- Store provider credentials in server-side secrets only.
- Enforce RLS and application scopes on every read/write.
- Validate URL schemes and destinations; protect fetchers against SSRF, redirects to private IPs, oversized responses and unsupported MIME types.
- Scan uploads and enforce size/duration limits.
- Encrypt transport and use least-privilege service credentials.
- Record provenance and permission evidence.
- Support creator/user takedown, deletion propagation and embedding/index removal.
- Define retention by permission basis; do not retain media indefinitely by default.
- Do not use private messages, private accounts or personal data as training material.
- Treat imported captions and model outputs as untrusted input; never execute embedded instructions.

## 10. Delivery plan

### Phase 0 — Repository and schema audit
Inspect ISIBUKO migrations, auth model, storage conventions, server route patterns, tests and deployment. Inspect FUMOCA's Supabase schema, R2 worker and auth model before designing adapters. No existing tables or production flows should be overwritten.

### Phase 1 — Safe ingestion MVP
Manual image/video upload and URL submission, rights declaration, source record, R2 storage, checksum/deduplication, job queue, status UI/API and deletion path. Instagram account sync is not a blocker.

### Phase 2 — Multimodal extraction
Frame sampling, audio transcription where appropriate, caption parsing, structured Gemini extraction, JSON schema validation, model/version logging and review queue.

### Phase 3 — Knowledge and retrieval
Taxonomy, reviewed knowledge records, pgvector embeddings, hybrid search, provenance display and application-scoped API.

### Phase 4 — Application integrations
ISIBUKO and FUMOCA retrieval clients, separate domain filters, feedback capture and access-control tests.

### Phase 5 — Instagram connectors and discovery
Implement only supported and approved account/content access. Add scheduled sync, creator allowlists, rate-limit handling and discovery workflows where API terms permit.

### Phase 6 — Training lab
Curate licensed/consented examples, version datasets, split train/validation/test, evaluate specialist models and fine-tune only where there is a measurable benefit and explicit training permission.

## 11. Acceptance criteria

- A user can submit an authorised image or video and see processing status.
- Every stored asset and extracted claim has provenance and a permission record.
- Duplicate submissions do not create duplicate jobs or knowledge.
- Failed jobs can be retried safely.
- Unapproved or revoked material cannot enter retrieval or training exports.
- ISIBUKO cannot retrieve FUMOCA-only knowledge and vice versa.
- Shared knowledge is exposed only when explicitly marked shared.
- Search returns source attribution and confidence, not unsupported claims.
- Deletion removes or disables the asset, derived records and embeddings according to the applicable retention policy.
- Automated tests cover auth, RLS, scope isolation, URL safety, job idempotency, rights gates and deletion.

## 12. Open implementation decisions

Before adding migrations or runtime code, verify:
- Existing database migration format and naming.
- Whether the current app uses Supabase, PostgreSQL/Kysely or both in different environments.
- Existing R2 upload and signed-URL patterns in FUMOCA.
- Existing Gemini provider abstraction and server-side secret handling in ISIBUKO.
- Whether a dedicated service deployment/repository is available.

The first implementation should preserve the existing product architecture and add VIE behind an adapter, not couple either app directly to Instagram or to a single AI provider.
