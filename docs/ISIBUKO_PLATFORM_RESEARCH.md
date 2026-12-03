# ISIBUKO platform research: what it can do on each platform

Your accounts are the access points; research is platform-wide wherever the platform offers a
way to do that for a commercial app. Four operations are kept separate for every item:
**discover**, **observe**, **retain**, **train**. The rules live in one place
(`services/isibuko-research/platforms.py` → `POLICY`), and every stored item records which rule it fell under.

## Capability matrix (checked 3 December 2026)

| | YouTube | Instagram | Facebook | TikTok |
|---|---|---|---|---|
| **Discover** | Whole platform: search all public videos; follow creators it finds | Public posts by hashtag (top and recent); public Business/Creator accounts by username | Public Pages and their posts (search) | No search API for commercial apps. Picks up public TikTok links found in other sources |
| **Observe** | Watches public videos (picture and sound) through Gemini by URL, with no download; metadata and descriptions through the API | Caption, plus the post's image or video analysed in memory and discarded | Post text and image analysed in memory and discarded | Public oEmbed (title, creator, thumbnail); playback only through the official embed |
| **Retain** | ISIBUKO's own notes and the link. API data deleted after 30 days. No media | Notes and link (90 days). No media | Notes and link (90 days). No media | Notes and link (90 days). No media |
| **Train** | No, unless the creator licenses footage (consent gate) | No: Meta's terms bar training competing products on Platform Data; creators hold copyright | No (same) | No |
| **Needs** | YouTube API key or your Google login; Gemini key to watch | Facebook login with `instagram_basic`, an Instagram professional account linked to a Page, and **Meta App Review approval of "Instagram Public Content Access"**. Limited to 30 hashtags per 7 days, budgeted automatically | Facebook login and **Meta App Review approval of "Page Public Content Access"** with business verification | Nothing for oEmbed. Platform-wide TikTok search would need TikTok to open commercial access (the Research API is academic-only) |
| **Built** | Yes | Yes | Yes (off until you mark it approved) | Yes |
| **Tested against the real platform** | **No:** no API key here yet. The endpoint answered (it refused without a key), so it is reachable | **No:** needs your Meta app and its review | **No** | **No:** TikTok is blocked from this workspace |
| **Tested against simulated responses** | Yes | Yes | Yes | Yes |

Earlier connectors (`services/isibuko-connect`, built last time):

| What | Status |
|---|---|
| Logins for all four platforms | Built; tested only against simulated logins |
| Sync of your own posts and media | Built; tested only against simulated responses |
| Facebook login | Now also asks for `instagram_basic`, which platform-wide Instagram discovery needs |
| `python connect.py ig-id` (new) | Finds the Instagram account id to search as |

## What one research cycle does

1. **Questions.** It pursues gaps in `gaps.json`, its own follow-up questions, and conflicts it found between sources.
2. **Discovery** on every platform that is connected and approved.
3. **Observation** of the most promising new items, producing ISIBUKO's own notes: techniques, visual facts, checkable claims, and data ISIBUKO would need.
4. **Comparison** across sources for each capability: agreements, conflicts and gaps. These become the next questions.
5. **Evolution.**
   - It follows creators whose work proved useful.
   - It picks up Instagram handles and TikTok links mentioned in what it read.
   - Fields seen twice that nobody listed become proposed domains (`gaps.proposed.json`).
6. **Feeding the factory.** It writes capture briefs (`factory_briefs.json`) that appear in the factory's nightly "what the factory needs from you". These are things to film or photograph with consent; nothing observed on a platform becomes training data.
7. **Expiry.** Each platform's retention rule is applied every run.

It runs nightly in `.github/workflows/isibuko-research.yml` once that file is on `main` and the
secrets are set. It can also run on your workstation: `python services/isibuko-research/discover.py run`.

## Still yours to do (each unlocks a column)

1. **YouTube:** in Google Cloud, enable YouTube Data API v3 and create an API key. Put it in `YOUTUBE_API_KEY` (GitHub secret or your machine). Add `GEMINI_API_KEY` so it can watch videos.
2. **Instagram and Facebook:**
   - create a Meta app;
   - link your Instagram professional account to a Facebook Page;
   - request **Instagram Public Content Access** and **Page Public Content Access** in App Review, describing ISIBUKO's research use honestly;
   - complete business verification.

   Meta lists brand hashtag campaigns, public sentiment and contest entries as the approved uses, so approval for research is not guaranteed.
3. **TikTok:** nothing works platform-wide until TikTok offers commercial access. If you partner with a university in an eligible region, the Research API becomes possible for *their* non-commercial research only.
