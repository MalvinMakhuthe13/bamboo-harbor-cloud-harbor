# ISIBUKO repository audit (3 December 2026)

## The repository today: three separate histories

| Line | Branches | What is in it |
|---|---|---|
| **Foundation** (most complete) | `feat/isibuko-instagram-learning-foundation` (372 commits), `feat/visual-intelligence-engine-foundation`, `ai/isibuko-generative-foundation`, several `cursor/*` and `grok/*` branches | Mirror, Studio, Wardrobe, Annotate, Asset editor, Bench, Lab, Learning Studio (Gemini extraction, provenance, rights gates, Postgres + auth), the isibuko-ai garment and dress meshes, live-ai contracts, isibuko-gen rights and foundation, services/isibuko-infer, CI |
| **Live realism** | `claude/own-tryon-engine` | Photo-fit and live renderer: head-turn wrap, hair swing, room light, shadows, occlusion, afro hidden, flat-lay clothes skinned to the body with fold transfer. Also Spaces (rooms and cars), the GPU render server, and the ISIBUKO AI training scaffolding |
| **main** | `main` | One squashed commit (Grok, "Wire the mirror to Lucy VTON"). It contains **none** of the two lines above |

These lines share no common history, so they cannot simply be merged. Work done in one is
invisible in the others.

## What the requested plan assumed, checked against the code

- **Provider abstraction, registry, Gemini integration, self-hosted adapter:** partly, in the foundation line (`live-ai/contracts`, `isibuko-gen/platform`, `isibuko-learning/gemini.server`, `services/isibuko-infer`). Not on main.
- **Learning from social media:** the foundation line has a manual, consented import path (Learning Studio). Automated crawling of Instagram, TikTok or Facebook is not possible within their terms, even with your own login.
- **Autonomous research loop:** missing before this change. Added: `services/isibuko-research` plus the nightly workflow.
- **Universal Select / Reference / Recreate / Customise / Compare / Save:** missing before this change. Added: `/looks`, built on a domain registry.
- **Benchmarks:** the foundation has `/bench`. There are no per-texture or per-domain quality benchmarks yet.

## Added in `claude/universal-looks-and-research` (based on the foundation line)

1. **Looks (`/looks`):** nine domains (hair, clothes, makeup, eyewear, jewellery, nails, footwear, headwear, rooms). New domains plug in through `registerDomain`.
   - The hair catalogue covers 38 styles across every length and texture. Every style is offered to everyone; the rules forbid inferring hair from ethnicity.
   - Reference upload, where the shopper chooses which aspects to borrow. The reference person's identity is explicitly never copied.
   - Catalogue + reference + product combined, customise controls, before/after slider, favourites and download.
   - The server builds the instruction itself; the browser cannot override the identity rules.
2. **Render providers:** ISIBUKO's own GPU server (`services/isibuko-render`, `/v1/edit`, open Apache models) first, then Gemini image editing. Photos are not stored, and the shopper consents per render.
3. **Research engine:** plans from `gaps.json` (13 capabilities across all domains), with curiosity follow-ups.
   - Sources: arXiv, GitHub and YouTube metadata.
   - A licence gate sorts findings into green, yellow, red or method-only.
   - The knowledge base records provenance, and YouTube data is kept 30 days.
   - Daily reports include proposed experiments, each tied to a metric.
   - It never changes code or models.

## The most valuable next steps

1. **Pick one trunk.**
   - Recommended: the foundation line, with `claude/universal-looks-and-research` merged into it.
   - Then port the live-realism modules from `claude/own-tryon-engine` (`realism-core`, `live-render`, `garment`, `segment`, spaces) into it as a self-contained engine.
   - Put the result on `main`. Main as it stands would lose most of the work if deployed.
2. **Turn on the nightly research:** merge the workflow file to `main`, and add the `GEMINI_API_KEY` and `YOUTUBE_API_KEY` repository secrets.
3. **Turn on photoreal Looks:** set `GEMINI_API_KEY` in Vercel (works immediately, roughly US$0.04–0.13 per picture), or set up the RunPod render server (`ISIBUKO_GPU_URL`).
4. **Build benchmarks before claiming improvements:**
   - Collect a consented test set covering straight, wavy, curly and coily hair, short and long, and several lighting and device conditions.
   - Score every domain by its `gaps.json` metric, reported per group, not as one average.
