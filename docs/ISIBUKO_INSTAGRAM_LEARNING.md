# ISIBUKO Instagram Learning System

Status: foundation implementation on feat/isibuko-instagram-learning-foundation.
Scope: ISIBUKO only. FUMOCA is explicitly out of scope.

## Product goal

Turn authorised Instagram content, creator submissions and user-uploaded media into a curated, attributable visual knowledge base for ISIBUKO. Knowledge supports hairstyle and hair-texture understanding, wigs, braiding techniques, garment/fabric attributes, fashion, accessories and styling. The system also provides a separate, stricter path for assembling training datasets.

This is not automatic foundation-model retraining. New content first becomes a permission-checked observation, then reviewed knowledge. Fine-tuning is a separate dataset-export process with explicit commercial training rights.

## Existing ISIBUKO capabilities to reuse

- src/lib/isibuko-ai/product-facts.ts: detected vs human-verified facts.
- src/lib/isibuko-ai/visual-review.ts: visual correction workflow.
- src/lib/isibuko-gen/rights.ts: commercial training admission checks.
- src/lib/isibuko-gen/annotate.ts: garment annotation contracts.
- src/lib/isibuko-ai/registry.ts: truthful model capability/status registry.
- src/lib/db.ts and migrations/*.sql: Neon/PGLite database and migration path.
- src/lib/auth/middleware.ts: verified Better Auth user identity.

Do not replace the existing mirror, MediaPipe workers, compositor, product catalogue, shirt-model experiment or provider contracts.

## Learning modes

1. Manual import: paste an Instagram post/Reel URL, or upload creator-authorised images/videos.
2. Connected account sync: connect an eligible professional account using Meta's supported OAuth/API permissions. Store credentials in a secret manager; database stores only a credential reference and granted scopes.
3. Discovery: discover content only through supported APIs, licensed partner feeds, or creator-submitted references. Do not scrape login sessions, private accounts, or evade rate limits.

A URL submission is metadata only until a permitted access method is available. Do not download media merely because a link is public. Public visibility is not a training licence. A creator-authorised image or short video can be uploaded separately for analysis; the first pass does not scrape Instagram or retain the original media.

## Processing lifecycle

received -> rights_review -> queued -> processing -> needs_review -> approved | rejected

Each submission has source provenance, a permission record, assets, processing jobs, model extraction output and reviewer feedback. Every claim retains the source and model/prompt version that produced it.

## Knowledge vs training

- Knowledge analysis requires explicit permission to analyse the media with AI and retain derived knowledge. Original-media storage is a separate permission.
- Commercial model training additionally requires original-media storage permission, an agreement whose scope explicitly includes AI training, explicit commercial-training permission, and separate person-imagery permission if people appear.
- Product-use permission does not imply AI-training permission.
- Unknown, revoked, expired or contradictory permissions block storage/analysis/training as applicable.
- Customer mirror frames are never silently collected for learning. Training consent must be separate from virtual try-on consent.

## Architecture

- UI: dedicated Learning Studio route, separate from the live mirror and existing /lab.
- API: authenticated TanStack Start server functions using authMiddleware.
- Database: app's existing Neon/PGLite Postgres migration mechanism. This repository does not use Supabase RLS for this app's core data path; all queries must include verified user_id.
- Media: private object-storage adapter. Do not put image/video bytes in Postgres or localStorage. Connect to R2 only after existing deployment credentials and signed upload/download patterns are verified.
- Extraction: server-only Google Gemini Interactions API adapter using GEMINI_API_KEY or GOOGLE_API_KEY. Default model is gemini-3.8-flash; override with ISIBUKO_LEARNING_GEMINI_MODEL. The API key remains server-side. Structured extraction uses the Interactions response_format JSON schema; videos use full-clip static processing. JPEG, PNG, WebP, MP4 and WebM uploads are accepted in the first pass with a 3 MB limit. Only structured extraction output is retained for human review; original media is not saved by this flow.
- Retrieval: begin with PostgreSQL metadata and text search. Add pgvector only after confirming extension availability in both Neon and PGLite or implementing a production-only vector path with a tested preview fallback.
- Training: export only independently reviewed, rights-cleared examples into versioned datasets.

## Instagram and Meta constraints

Instagram is not an unrestricted third-party content API. Connected account sync is limited to eligible account types and permissions granted by Meta. Implement an adapter around currently supported endpoints and review app-review requirements. For content from other creators, prefer direct creator submissions/licences or a permitted research/partner route. Never use cookies, password capture, private endpoints or bulk scraping.

## Privacy and POPIA

- Keep shopper camera frames on-device by default, consistent with FRAME_POLICY.
- Do not use shopper photos, face/body landmarks or embeddings for training by default.
- Separate try-on consent from data collection, AI analysis and training consent.
- Store minimal metadata and define retention; deletion must cascade through derived assets, extractions, knowledge and embeddings.
- Provide creator/rights-holder takedown and permission revocation.
- Restrict access to the submitting user and authorised reviewers; audit review and export actions.
- Avoid inferring sensitive personal traits from faces or appearance.

## Delivery gates

1. Database schema and pure permission/URL contracts.
2. Authenticated manual submission UI and status view.
3. Private media upload adapter and secure asset processing.
4. Gemini visual extraction for authorised JPEG, PNG, WebP, MP4 and WebM uploads with schema validation.
5. Review UI that reuses existing fact and annotation concepts.
6. Searchable knowledge service for ISIBUKO only.
7. Meta account connection and scheduled sync after API permissions are verified.
8. Versioned training lab export with independent review and rights checks.

No step should change the mirror camera loop or existing try-on output until a separate integration test proves it is safe.


## Runtime configuration

Set one server-side API key:
- GEMINI_API_KEY (preferred), or
- GOOGLE_API_KEY

Optional model override:
- ISIBUKO_LEARNING_GEMINI_MODEL=gemini-3.8-flash

Never expose these values through VITE_ variables or browser code. The first Learning Studio upload flow is limited to 3 MB per file because the original media is sent through a serverless server-function request. Larger creator videos should move to private object storage with signed uploads before the cap is raised.

## Current first-pass behaviour

- The user submits an Instagram reference URL and a rights/consent declaration.
- The user may separately upload a creator-authorised image or short MP4/WebM clip.
- The file is sent to Gemini for transient visual analysis; the original file is not stored by this route.
- The structured extraction is saved with provider/model/prompt provenance and remains in needs_review.
- The user can approve it into their own private knowledge library or reject it.
- The private knowledge search endpoint is user-scoped. This is not yet shared platform-wide learning and is not model fine-tuning.
