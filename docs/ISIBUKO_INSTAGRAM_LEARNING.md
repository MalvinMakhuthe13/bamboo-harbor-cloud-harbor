# ISIBUKO Multi-Source Learning System

Status: foundation implementation on feat/isibuko-instagram-learning-foundation.
Scope: ISIBUKO only. FUMOCA is explicitly out of scope.

## Product goal

Turn authorised content from Instagram, YouTube, Facebook, TikTok, Pinterest, websites, creator submissions and user-uploaded media into a curated, attributable visual knowledge base for ISIBUKO. Knowledge supports hairstyle and hair-texture understanding, wigs, braiding techniques, garment/fabric attributes, fashion, accessories and styling. The system also provides a separate, stricter path for assembling training datasets.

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

1. Manual source reference: record a URL from Instagram, YouTube, Facebook, TikTok, Pinterest or a public tutorial website. A URL is provenance only; it is not fetched or scraped.
2. Creator-authorised media: upload media supplied by its rights holder or a person with documented permission for the intended analysis.
3. Connected account sync: add platform-specific adapters only where the official API grants the required scopes and the account/content owner authorises access. Credentials belong in a secret manager; the database stores only a credential reference and granted scopes.
4. Licensed discovery: use approved partner feeds, creator submissions or platform APIs with explicit rights. Do not scrape login sessions, private accounts, or evade rate limits.

A URL submission from any supported platform is metadata only until a permitted access method is available. Do not download media merely because a link is public. Public visibility is not a training licence. A creator-authorised image or short video can be uploaded separately for analysis; the current first pass does not scrape or automatically download content from any platform and does not retain the original media.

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

## Platform access constraints

Each platform has separate API terms, eligibility rules, scopes, rate limits and commercial-use restrictions. This release stores source platform and URL provenance but does not connect to Instagram, YouTube, Facebook, TikTok or Pinterest APIs. Build each account-sync adapter only against the platform's currently supported official APIs, after validating the exact permission scope and commercial use. For other creators' content, prefer direct creator submissions/licences or a permitted partner route. Never use cookies, password capture, private endpoints or bulk scraping.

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


## Multi-platform source adapter status

The Learning Studio now accepts source references for Instagram, YouTube, Facebook, TikTok, Pinterest and public tutorial websites. The server validates that the URL host matches the selected platform and records `source_platform` for provenance. This is not platform integration: it does not fetch captions, transcripts, frames, downloads or creator profiles from those URLs. The user must upload separately authorised media for visual extraction.

Next integration gates:
- YouTube Data API / authorised creator workflows for metadata and captions where permitted.
- Meta-supported Instagram and Facebook APIs for eligible connected accounts and granted scopes.
- TikTok's supported developer APIs and creator-authorised export workflows.
- Pinterest APIs only where the account, content and use case are eligible.
- A generic website adapter that fetches only explicitly permitted pages, respects robots/terms, blocks private-network targets and never treats a page's visibility as a licence.


## Verified platform API design notes (November 2026)

These are adapter constraints, not blanket permissions to ingest content:

- **YouTube:** The Data API can list caption tracks, but retrieving caption text uses `captions.download` and requires OAuth. Google's documentation states that the authenticated user must have permission to edit the video. Therefore, do not assume that a public YouTube URL lets ISIBUKO download its transcript. Prefer creator OAuth for the channel owner, creator-provided transcript files, or licensed transcript feeds.
- **Facebook / Instagram:** Meta's Graph API is permission- and asset-scoped. The Page Videos reference currently documents reading restrictions for that edge; do not build a generic public video downloader. Use the supported endpoints and scopes actually available to the connected Page/Instagram professional account, or use creator-supplied media.
- **TikTok:** The Display API's `video.list` scope returns an authorised user's public video metadata. It is not a general-purpose media download or transcript API. For visual learning, require creator-provided media or a separately authorised content route.
- **Pinterest:** The Pins API's list/get endpoints are scoped to Pins owned by the OAuth token's user account or assets shared with that account. Do not assume arbitrary public Pin media is available for model training.

Official references:
- YouTube captions: https://developers.google.com/youtube/data/guides/implementation/captions
- YouTube captions download: https://developers.google.com/youtube/data/reference/rest/v3/captions/download
- Meta Page Videos: https://developers.facebook.com/docs/graph-api/reference/page/videos
- TikTok Display API: https://developers.tiktok.com/docs/en/display-api-overview
- Pinterest List Pins: https://developers.pinterest.com/docs/api/v5/pins-list/

Product implication: build a **creator-authorised import** workflow first. A platform connection may discover or display metadata, but only media/transcripts that the API and licence actually allow should enter Gemini analysis or the learning corpus.
