# ISIBUKO research engine

It studies every night without coaching, and every morning you get a report
(`research/knowledge` branch → `reports/YYYY-MM-DD.md`). Each report says:

- **Ready to try:** code with a licence you may use commercially.
- **Learn the method only:** papers, and non-commercial or unlicensed work.
- **Ask before using:** copyleft or unclear licences.
- **Proposed experiments:** each one comes with the measurement that must improve before it is adopted.
- **Questions it will chase next:** its own curiosity.

## How it decides what to study

`gaps.json` lists what ISIBUKO is trying to get better at, across every domain (hair of every texture, clothes, video try-on, makeup, eyewear, nails and jewellery, shoes, lighting, tracking, rooms):

- Each capability has a priority, search queries and the metric that proves progress.
- The engine studies the highest-priority, longest-unstudied capabilities first.
- It rotates queries between runs.
- It follows up questions raised by its own findings.

To research a new domain, add a capability to `gaps.json`.

## Where it looks, and where it doesn't

| Source | How | What's kept |
|---|---|---|
| arXiv | Official API | Title, abstract, link |
| GitHub | Official search API | Name, description, licence, stars, link |
| YouTube | Data API (`YOUTUBE_API_KEY`) | Title, description, link: **metadata only, deleted after 30 days** (YouTube API terms) |
| Instagram, TikTok, Facebook | **Not crawled** | Their terms forbid automated collection without written permission; logging in as you does not change that |

Creator-authorised media from social platforms goes in through the Learning Studio (`/learning`), with consent and provenance. No one in any video is identified or profiled; only methods and techniques are recorded.

## Safety

- It only writes to its own data folder or branch.
- Nothing it learns changes ISIBUKO's code, models or customer data.
- A proposed experiment is adopted only when a person runs it and it beats the baseline on the stated metric.

## Run it

- **Locally (for example on your RTX workstation):** `python services/isibuko-research/research.py run --data research-data`. It needs only the Python standard library.
- **Nightly on GitHub:** `.github/workflows/isibuko-research.yml`. It starts once that file is on the default branch (`main`).
- **Tests:** `cd services/isibuko-research && python -m unittest -v test_research`.
