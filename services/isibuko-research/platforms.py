"""
Platform-wide discovery through your authorised connections.

Four separate operations, each with its own permission (see POLICY):

  DISCOVER  find content anywhere on the platform (search, hashtags, creators, links)
  OBSERVE   look at it through an approved mechanism, in memory, without downloading it
  RETAIN    what may be stored, and for how long
  TRAIN     whether it may ever enter ISIBUKO's training data

Your connected accounts are the access points; they are not the boundary of what is
searched. What each platform lets a commercial app do is still the platform's call, so every
source reports exactly what it could and could not do on each run.
"""
from __future__ import annotations

import base64
import datetime as dt
import json
import os
import re
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

UA = "ISIBUKO-research/1.1"
GRAPH = os.environ.get("META_GRAPH_VERSION", "v26.0")

# One place that says what is allowed. Every source and the knowledge store obey it.
POLICY = {
    "youtube": {
        "discover": "Whole platform: YouTube Data API search over all public videos and channels.",
        "observe": "Public videos analysed by URL with Gemini video understanding (no download); titles, descriptions, tags, public comments via the API.",
        "retain": "API data (titles, descriptions, stats) refreshed or deleted within 30 days; ISIBUKO keeps its own derived knowledge with the video link as provenance. No media is stored.",
        "train": "Never from others' videos (no download right). Only creator-licensed or ISIBUKO-owned footage enters training, through the consent gate.",
        "needs": "YouTube Data API key or OAuth (youtube.readonly); Gemini API key for observation.",
        "retain_days": 30,
        "media_retention": False,
        "trainable": False,
    },
    "instagram": {
        "discover": "Public posts by hashtag (top and recent) and public Business/Creator accounts by username (Business Discovery).",
        "observe": "Captions and the post's media URL analysed in memory, then discarded.",
        "retain": "Post link, caption excerpt and ISIBUKO's derived notes. No media stored.",
        "train": "No. Meta's Platform Terms bar using Platform Data to train products that compete with Meta's; creators also hold copyright.",
        "needs": "Facebook Login token with instagram_basic, an Instagram professional account linked to a Page, and App Review approval of 'Instagram Public Content Access'. 30 unique hashtags per rolling 7 days.",
        "retain_days": 90,
        "media_retention": False,
        "trainable": False,
        "hashtag_budget": 30,
    },
    "facebook": {
        "discover": "Public Pages (search) and their public posts and videos, only with Page Public Content Access. Groups: no API for reading others' groups.",
        "observe": "Post text and media URLs analysed in memory, then discarded.",
        "retain": "Post link and ISIBUKO's derived notes. No media stored.",
        "train": "No (Meta Platform Terms; creators' copyright).",
        "needs": "Facebook Login token and App Review approval of 'Page Public Content Access' with business verification.",
        "retain_days": 90,
        "media_retention": False,
        "trainable": False,
    },
    "tiktok": {
        "discover": "No search API for commercial apps (the Research API is for non-commercial academic researchers). ISIBUKO picks up public TikTok links found in other sources and reads them with TikTok's public oEmbed endpoint.",
        "observe": "oEmbed title, creator and thumbnail (analysed in memory); playback only through the official embed for a person to watch.",
        "retain": "Video link, title and ISIBUKO's derived notes. No media stored.",
        "train": "No.",
        "needs": "Nothing for oEmbed. Platform-wide search would need TikTok to grant commercial API access (not currently offered).",
        "retain_days": 90,
        "media_retention": False,
        "trainable": False,
    },
}

Fetch = Callable[[str, str, dict, bytes | None], bytes]


def http(method: str, url: str, headers: dict | None = None, body: bytes | None = None) -> bytes:
    req = urllib.request.Request(url, data=body, headers={"User-Agent": UA, **(headers or {})}, method=method)
    with urllib.request.urlopen(req, timeout=60) as res:
        return res.read()


@dataclass
class Seen:
    """One piece of content discovered on a platform."""

    platform: str
    ext_id: str
    url: str
    title: str
    text: str
    creator: str
    published: str
    kind: str  # video | image | post | channel | account
    media_url: str | None = None  # observed in memory only, never stored
    via: str = ""  # how it was discovered (query, hashtag, creator, link-in-…)
    extra: dict = field(default_factory=dict)

    @property
    def id(self) -> str:
        return f"{self.platform}:{self.ext_id}"


@dataclass
class SourceReport:
    platform: str
    ran: bool
    found: int = 0
    note: str = ""


# ---------------------------------------------------------------- YouTube (whole platform)

class YouTube:
    name = "youtube"

    def __init__(self, fetch: Fetch = http, api_key: str | None = None, token: str | None = None):
        self.fetch, self.key, self.token = fetch, api_key, token

    @property
    def ready(self) -> bool:
        return bool(self.key or self.token)

    def _get(self, path: str, params: dict) -> dict:
        if self.key:
            params = {**params, "key": self.key}
        headers = {"Authorization": f"Bearer {self.token}"} if (self.token and not self.key) else {}
        return json.loads(self.fetch("GET", f"https://www.googleapis.com/youtube/v3/{path}?" + urllib.parse.urlencode(params), headers, None))

    def search(self, query: str, n: int = 10, since_days: int | None = 365) -> list[Seen]:
        params = {"part": "snippet", "type": "video", "q": query, "maxResults": n, "relevanceLanguage": "en", "safeSearch": "strict", "videoEmbeddable": "true"}
        if since_days:
            params["publishedAfter"] = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=since_days)).strftime("%Y-%m-%dT%H:%M:%SZ")
        data = self._get("search", params)
        out = []
        for it in data.get("items", []):
            vid = (it.get("id") or {}).get("videoId")
            sn = it.get("snippet") or {}
            if vid:
                out.append(Seen("youtube", vid, f"https://www.youtube.com/watch?v={vid}", sn.get("title", ""), sn.get("description", ""), sn.get("channelTitle", ""), (sn.get("publishedAt") or "")[:10], "video", via=f"search:{query}", extra={"channelId": sn.get("channelId")}))
        return out

    def channel_videos(self, channel_id: str, n: int = 8) -> list[Seen]:
        """Follow a promising creator: their latest videos."""
        data = self._get("search", {"part": "snippet", "type": "video", "channelId": channel_id, "order": "date", "maxResults": n})
        return [
            Seen("youtube", it["id"]["videoId"], f"https://www.youtube.com/watch?v={it['id']['videoId']}", it["snippet"].get("title", ""), it["snippet"].get("description", ""), it["snippet"].get("channelTitle", ""), (it["snippet"].get("publishedAt") or "")[:10], "video", via=f"creator:{channel_id}", extra={"channelId": channel_id})
            for it in data.get("items", [])
            if (it.get("id") or {}).get("videoId")
        ]


# ---------------------------------------------------------------- Instagram (hashtags + business discovery)

class Instagram:
    """Needs a Facebook Login token with instagram_basic and an IG professional account id,
    plus Meta's approval of Instagram Public Content Access. Respects the 30-hashtags-per-7-days
    limit with its own ledger, so the budget is spent on the most useful tags."""

    name = "instagram"

    def __init__(self, fetch: Fetch = http, token: str | None = None, ig_user: str | None = None, ledger: Path | None = None):
        self.fetch, self.token, self.ig_user, self.ledger = fetch, token, ig_user, ledger

    @property
    def ready(self) -> bool:
        return bool(self.token and self.ig_user)

    def _get(self, path: str, params: dict) -> dict:
        q = urllib.parse.urlencode({**params, "access_token": self.token})
        return json.loads(self.fetch("GET", f"https://graph.facebook.com/{GRAPH}/{path}?{q}", {}, None))

    def budget_left(self, today: dt.date) -> tuple[int, list[str]]:
        used = json.loads(self.ledger.read_text()) if self.ledger and self.ledger.exists() else {}
        recent = {t: d for t, d in used.items() if (today - dt.date.fromisoformat(d)).days < 7}
        return POLICY["instagram"]["hashtag_budget"] - len(recent), sorted(recent)

    def _spend(self, tag: str, today: dt.date):
        if not self.ledger:
            return
        used = json.loads(self.ledger.read_text()) if self.ledger.exists() else {}
        used.setdefault(tag, today.isoformat())
        self.ledger.write_text(json.dumps(used))

    def hashtag(self, tag: str, today: dt.date, edge: str = "top_media") -> list[Seen]:
        tag = re.sub(r"[^a-z0-9_]", "", tag.lower())
        left, recent = self.budget_left(today)
        if tag not in recent and left <= 0:
            raise RuntimeError("Instagram hashtag budget (30 per 7 days) is used up.")
        hid = (self._get("ig_hashtag_search", {"user_id": self.ig_user, "q": tag}).get("data") or [{}])[0].get("id")
        self._spend(tag, today)
        if not hid:
            return []
        fields = "id,caption,media_type,media_url,permalink,timestamp,like_count,comments_count"
        data = self._get(f"{hid}/{edge}", {"user_id": self.ig_user, "fields": fields, "limit": 25})
        return [
            Seen("instagram", m["id"], m.get("permalink", ""), (m.get("caption") or "")[:120], m.get("caption") or "", "", (m.get("timestamp") or "")[:10], (m.get("media_type") or "post").lower(), media_url=m.get("media_url"), via=f"hashtag:#{tag}", extra={"likes": m.get("like_count")})
            for m in data.get("data", [])
        ]

    def creator(self, username: str) -> list[Seen]:
        """Business Discovery: a public Business/Creator account's recent posts."""
        username = re.sub(r"[^A-Za-z0-9._]", "", username)
        f = f"business_discovery.username({username}){{username,followers_count,media.limit(12){{id,caption,media_type,media_url,permalink,timestamp,like_count}}}}"
        bd = self._get(self.ig_user, {"fields": f}).get("business_discovery") or {}
        return [
            Seen("instagram", m["id"], m.get("permalink", ""), (m.get("caption") or "")[:120], m.get("caption") or "", bd.get("username", username), (m.get("timestamp") or "")[:10], (m.get("media_type") or "post").lower(), media_url=m.get("media_url"), via=f"creator:@{username}")
            for m in (bd.get("media") or {}).get("data", [])
        ]


# ---------------------------------------------------------------- Facebook (public Pages, if approved)

class Facebook:
    name = "facebook"

    def __init__(self, fetch: Fetch = http, token: str | None = None):
        self.fetch, self.token = fetch, token

    @property
    def ready(self) -> bool:
        return bool(self.token) and os.environ.get("FACEBOOK_PPCA_APPROVED") == "1"

    def _get(self, path: str, params: dict) -> dict:
        q = urllib.parse.urlencode({**params, "access_token": self.token})
        return json.loads(self.fetch("GET", f"https://graph.facebook.com/{GRAPH}/{path}?{q}", {}, None))

    def search_pages(self, query: str, n: int = 5) -> list[Seen]:
        pages = self._get("pages/search", {"q": query, "fields": "id,name,link", "limit": n}).get("data", [])
        out = []
        for p in pages:
            for post in self._get(f"{p['id']}/posts", {"fields": "id,message,permalink_url,created_time,full_picture", "limit": 6}).get("data", []):
                out.append(Seen("facebook", post["id"], post.get("permalink_url", ""), (post.get("message") or "")[:120], post.get("message") or "", p.get("name", ""), (post.get("created_time") or "")[:10], "post", media_url=post.get("full_picture"), via=f"page-search:{query}"))
        return out


# ---------------------------------------------------------------- TikTok (public links via oEmbed)

TIKTOK_URL = re.compile(r"https?://(?:www\.|vm\.|m\.)?tiktok\.com/[^\s\"'<>)]+")


class TikTok:
    name = "tiktok"

    def __init__(self, fetch: Fetch = http):
        self.fetch = fetch

    def from_links(self, urls: list[str]) -> list[Seen]:
        out = []
        for u in urls[:20]:
            try:
                o = json.loads(self.fetch("GET", "https://www.tiktok.com/oembed?" + urllib.parse.urlencode({"url": u}), {}, None))
            except Exception:  # noqa: BLE001 - removed or private videos simply drop out
                continue
            vid = re.search(r"/video/(\d+)", u)
            out.append(Seen("tiktok", vid.group(1) if vid else u, u, o.get("title", ""), o.get("title", ""), o.get("author_name", ""), "", "video", media_url=o.get("thumbnail_url"), via="link-in-other-source", extra={"embed": o.get("html", "")[:400]}))
        return out


def links_to_tiktok(text: str) -> list[str]:
    return sorted(set(TIKTOK_URL.findall(text or "")))


INSTA_HANDLE = re.compile(r"(?:instagram\.com/|(?<![\w.])@)([A-Za-z0-9._]{3,30})")


def instagram_handles(text: str) -> list[str]:
    return sorted({h.rstrip(".") for h in INSTA_HANDLE.findall(text or "")})


# ---------------------------------------------------------------- observation (in memory, nothing stored)

class Observer:
    """Looks at content through approved mechanisms and returns ISIBUKO's own notes.
    Media bytes live only inside this call."""

    def __init__(self, api_key: str | None, fetch: Fetch = http, model: str | None = None):
        self.key = api_key
        self.fetch = fetch
        self.model = model or os.environ.get("ISIBUKO_OBSERVE_MODEL", "gemini-3.5-flash")

    @property
    def ready(self) -> bool:
        return bool(self.key)

    def observe(self, s: Seen, question: str, domains: list[str]) -> dict:
        prompt = (
            "You are ISIBUKO's research observer. ISIBUKO builds visual try-on for every kind of person and product "
            "(hair of every texture, faces and skin appearance, garments and fabrics, makeup, nails, jewellery, eyewear, footwear, "
            "bodies and movement, materials, lighting, rooms and objects). Study this content for TECHNIQUES and VISUAL KNOWLEDGE only. "
            "Do not identify, name or describe any person's identity; do not transcribe long passages. "
            f"Research question: {question}\n"
            f"Known domains: {', '.join(domains)}. If the content is about a visual field not in that list, name it as a new domain.\n"
            f"Title: {s.title}\nCreator: {s.creator}\nText: {s.text[:2000]}\n"
            "Return JSON: summary (2 sentences), steps (for videos: list of 'mm:ss what happens' for the key moments of the demonstration or transformation), techniques (list of short how-it-is-done statements), visual_facts (list of observable "
            "properties: shapes, materials, motion, lighting), domains (list), new_domain (string or empty), claims (list of checkable claims), "
            "open_questions (up to 3 search queries), data_ideas (what photos/videos ISIBUKO would need to learn this, with consent), relevance (0-1)."
        )
        parts: list[dict] = [{"type": "text", "text": prompt}]
        if s.platform == "youtube":
            parts.append({"type": "video", "uri": s.url})  # Gemini reads public YouTube videos by URL
        elif s.media_url and s.kind in ("image", "carousel_album", "post", "video"):
            try:
                raw = self.fetch("GET", s.media_url, {}, None)
                if len(raw) <= 15 * 1024 * 1024:
                    mime = "video/mp4" if s.kind == "video" and s.platform != "tiktok" else "image/jpeg"
                    parts.append({"type": "video" if mime.startswith("video") else "image", "mime_type": mime, "data": base64.b64encode(raw).decode()})
                del raw  # never kept
            except Exception:  # noqa: BLE001 - text-only observation is still useful
                pass
        schema = {
            "type": "object",
            "properties": {
                "summary": {"type": "string"},
                "steps": {"type": "array", "items": {"type": "string"}},
                "techniques": {"type": "array", "items": {"type": "string"}},
                "visual_facts": {"type": "array", "items": {"type": "string"}},
                "domains": {"type": "array", "items": {"type": "string"}},
                "new_domain": {"type": "string"},
                "claims": {"type": "array", "items": {"type": "string"}},
                "open_questions": {"type": "array", "items": {"type": "string"}},
                "data_ideas": {"type": "array", "items": {"type": "string"}},
                "relevance": {"type": "number"},
            },
            "required": ["summary", "techniques", "domains", "relevance"],
        }
        body = json.dumps({"model": self.model, "store": False, "input": parts, "response_format": {"type": "text", "mime_type": "application/json", "schema": schema}}).encode()
        raw = json.loads(self.fetch("POST", "https://generativelanguage.googleapis.com/v1beta/interactions", {"content-type": "application/json", "x-goog-api-key": self.key}, body))
        text = raw.get("output_text") or "".join(c.get("text", "") for st in raw.get("steps", []) if st.get("type") == "model_output" for c in st.get("content", []) if c.get("type") == "text")
        out = json.loads(text)
        out["observed_with"] = f"gemini:{self.model}" + (":youtube-url" if s.platform == "youtube" else ":in-memory-media" if len(parts) > 1 else ":text")
        return out

    def compare(self, capability: str, notes: list[dict]) -> dict:
        """Across sources: what agrees, what conflicts, what nobody answers."""
        listing = "\n".join(f"[{i}] ({n['platform']}) {n['summary']} Techniques: {'; '.join(n.get('techniques', [])[:4])}" for i, n in enumerate(notes[:20]))
        prompt = f"Compare these research notes about '{capability}'. Return JSON: agreements (list), conflicts (list, cite note numbers), gaps (list of unanswered questions), best_next_queries (up to 4)."
        schema = {"type": "object", "properties": {k: {"type": "array", "items": {"type": "string"}} for k in ("agreements", "conflicts", "gaps", "best_next_queries")}, "required": ["agreements", "conflicts", "gaps", "best_next_queries"]}
        body = json.dumps({"model": self.model, "store": False, "input": [{"type": "text", "text": prompt + "\n" + listing}], "response_format": {"type": "text", "mime_type": "application/json", "schema": schema}}).encode()
        raw = json.loads(self.fetch("POST", "https://generativelanguage.googleapis.com/v1beta/interactions", {"content-type": "application/json", "x-goog-api-key": self.key}, body))
        text = raw.get("output_text") or "".join(c.get("text", "") for st in raw.get("steps", []) if st.get("type") == "model_output" for c in st.get("content", []) if c.get("type") == "text")
        return json.loads(text)


def hashtags_for(query: str) -> list[str]:
    """'box braids tutorial' -> ['boxbraids', 'boxbraidstutorial'] (short, popular-looking tags)."""
    words = [w for w in re.findall(r"[a-z0-9]+", query.lower()) if w not in {"real", "time", "how", "to", "the", "a", "for", "and", "of", "with", "on"}]
    tags = []
    if len(words) >= 2:
        tags.append("".join(words[:2]))
    if words:
        tags.append("".join(words[:3]))
    return list(dict.fromkeys(t for t in tags if 4 <= len(t) <= 30))
