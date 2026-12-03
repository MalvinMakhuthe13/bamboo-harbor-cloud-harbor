"""
ISIBUKO autonomous visual observation: a curiosity engine that "scrolls" through what each
platform permits, really watches what it picks, decides what to look at next, remembers,
notices what ISIBUKO cannot yet do, and proposes experiments to the training factory.

    python observe.py session --data research-data --watch 12      # one autonomous session
    python observe.py share https://youtu.be/...                    # add something you saw while scrolling
    python observe.py adapters                                      # what each platform allows

PLATFORM ADAPTERS. Each platform has its own adapter declaring how ISIBUKO may discover,
play, analyse and interact. Automated UI browsing (driving the app or website in your
logged-in session) is prohibited by all four platforms' terms without their written
permission, so each adapter records that clause and uses the approved mechanisms instead:

  YouTube    feeds: platform search, most-popular charts by category, creators' uploads
             (Data API) · watch: Gemini video understanding of the full public video by URL
             (picture + sound, timestamped), no download
  Instagram  feeds: public hashtag media, Business Discovery of creators (after Meta App
             Review) · watch: the post's image or video in memory · shared links: oEmbed
  Facebook   feeds: public Pages (after Page Public Content Access) · shared links: oEmbed
  TikTok     feeds: none for commercial apps · shared/linked videos: oEmbed (title, creator,
             thumbnail); playback only via the official embed for a person

SHARE INBOX. The one legitimate way to "doom-scroll" Instagram and TikTok with ISIBUKO: you
scroll in the apps as yourself and share what catches your eye; ISIBUKO takes it from there
(watches what it may, then follows its own curiosity from it).

SIX STAGES, counted separately for every item and every session:
  1 discovered   2 viewed   3 analysed   4 knowledge retained
  5 media authorised for dataset creation   6 data authorised for training
Platform content never reaches 5 or 6 on its own: that needs the creator's licence and the
people's consent, recorded through the Learning Studio / factory rights gate.
"""
from __future__ import annotations

import argparse
import datetime as dt
import heapq
import json
import math
import os
import re
import urllib.parse
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import platforms as P

HERE = Path(__file__).resolve().parent
STOP = set("a an the of for and or with to in on by from via using is are be can how this that it its your you my our we at as".split())

CLAUSES = {
    "youtube": "YouTube Terms: no access 'using any automated means (such as robots, botnets or scrapers)' except public search engines per robots.txt or with YouTube's prior written permission.",
    "instagram": "Instagram Terms of Use: no 'collecting information in an automated way without our express permission'.",
    "facebook": "Meta Terms 3.2.3: no access or collection 'using automated means (without our prior permission) … regardless of whether … undertaken while logged-in'. Platform APIs are the only allowed programmatic access.",
    "tiktok": "TikTok Terms: no automated methods to extract, scrape or export TikTok data or content without TikTok's written approval.",
}


# ---------------------------------------------------------------- adapters

@dataclass
class Adapter:
    name: str
    ui_browsing: dict
    feeds: list[str]
    watch: str
    interact: str
    ready: bool
    missing: str

    def card(self) -> dict:
        return {k: getattr(self, k) for k in ("name", "ui_browsing", "feeds", "watch", "interact", "ready", "missing")}


def adapters(env: dict, tokens: dict) -> dict[str, Adapter]:
    yt_ready = bool(env.get("YOUTUBE_API_KEY") or tokens.get("youtube"))
    meta = bool(tokens.get("facebook") or env.get("META_USER_TOKEN"))
    gem = bool(env.get("GEMINI_API_KEY") or env.get("GOOGLE_API_KEY"))
    ui = lambda p: {"allowed": False, "clause": CLAUSES[p], "unlock": "the platform's written permission"}
    return {
        "youtube": Adapter("youtube", ui("youtube"), ["search", "most-popular by category (ZA + global)", "creator uploads"], "Gemini watches the full public video by URL" + ("" if gem else " (needs GEMINI_API_KEY)"), "none (read-only)", yt_ready and gem, "" if yt_ready and gem else "YOUTUBE_API_KEY (or Google login) and GEMINI_API_KEY"),
        "instagram": Adapter("instagram", ui("instagram"), ["public hashtag media", "creator Business Discovery"], "post media analysed in memory", "none", meta and bool(env.get("INSTAGRAM_BUSINESS_ID")), "" if meta and env.get("INSTAGRAM_BUSINESS_ID") else "Meta app + App Review (Instagram Public Content Access) + INSTAGRAM_BUSINESS_ID"),
        "facebook": Adapter("facebook", ui("facebook"), ["public Pages (search)"], "post media analysed in memory", "none", meta and env.get("FACEBOOK_PPCA_APPROVED") == "1", "" if meta and env.get("FACEBOOK_PPCA_APPROVED") == "1" else "Meta App Review (Page Public Content Access)"),
        "tiktok": Adapter("tiktok", ui("tiktok"), ["(no commercial feed)", "links you share or that appear elsewhere"], "oEmbed metadata + thumbnail", "none", True, "platform-wide search needs commercial access TikTok does not offer"),
    }


# ---------------------------------------------------------------- memory with links between findings

def tokens_of(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z][a-z0-9\-]{2,}", (text or "").lower()) if w not in STOP]


class Memory:
    """What ISIBUKO has understood, and how each new finding connects to earlier ones."""

    def __init__(self, path: Path):
        self.path = path
        self.items: list[dict] = [json.loads(l) for l in path.read_text().splitlines() if l.strip()] if path.exists() else []
        self._df: Counter = Counter()
        for it in self.items:
            self._df.update(set(it.get("tokens", [])))

    def _vec(self, toks: list[str]) -> dict[str, float]:
        n = max(1, len(self.items))
        tf = Counter(toks)
        return {t: c * (math.log((n + 1) / (self._df.get(t, 0) + 1)) + 1) for t, c in tf.items()}

    def related(self, toks: list[str], k: int = 3) -> list[tuple[float, dict]]:
        v = self._vec(toks)
        nv = math.sqrt(sum(x * x for x in v.values())) or 1
        scored = []
        for it in self.items:
            u = self._vec(it.get("tokens", []))
            dot = sum(v.get(t, 0) * w for t, w in u.items())
            nu = math.sqrt(sum(x * x for x in u.values())) or 1
            scored.append((dot / (nv * nu), it))
        return sorted(scored, key=lambda s: -s[0])[:k]

    def novelty(self, toks: list[str]) -> float:
        rel = self.related(toks, 1)
        return 1.0 - (rel[0][0] if rel else 0.0)

    def add(self, it: dict):
        self.items.append(it)
        self._df.update(set(it.get("tokens", [])))
        with self.path.open("a") as f:
            f.write(json.dumps(it, ensure_ascii=False) + "\n")


# ---------------------------------------------------------------- what ISIBUKO can already do

def can_reproduce(technique: str, inventory: list[dict]) -> tuple[bool, str]:
    """Rule match of an observed technique against ISIBUKO's current capabilities (the
    observer's own judgement is preferred when available)."""
    t = set(tokens_of(technique))
    best, best_id = 0.0, ""
    for c in inventory:
        k = set(tokens_of(" ".join([c["can"], *c.get("keywords", [])])))
        if not k:
            continue
        s = len(t & k) / max(1, min(len(t), len(k)))
        if s > best:
            best, best_id = s, c["id"]
    return best >= 0.5, best_id


# ---------------------------------------------------------------- the curiosity loop

@dataclass(order=True)
class Action:
    priority: float
    kind: str = field(compare=False)  # feed | watch | follow | question
    payload: dict = field(compare=False, default_factory=dict)
    why: str = field(compare=False, default="")


class Session:
    def __init__(self, data: Path, gaps: Path, fetch=P.http, env: dict | None = None, tokens: dict | None = None, today: dt.date | None = None):
        self.env = dict(os.environ) if env is None else env
        self.tokens = {} if tokens is None else tokens
        self.today = today or dt.date.today()
        self.data = data
        data.mkdir(parents=True, exist_ok=True)
        self.fetch = fetch
        self.caps = json.loads(gaps.read_text())["capabilities"]
        self.domains = sorted({c["domain"] for c in self.caps})
        inv_path = HERE / "capabilities_now.json"
        self.inventory = json.loads(inv_path.read_text())["capabilities"] if inv_path.exists() else []
        self.mem = Memory(data / "observation_memory.jsonl")
        self.ad = adapters(self.env, self.tokens)
        self.yt = P.YouTube(fetch, api_key=self.env.get("YOUTUBE_API_KEY"), token=self.tokens.get("youtube"))
        self.ig = P.Instagram(fetch, token=self.tokens.get("facebook") or self.env.get("META_USER_TOKEN"), ig_user=self.env.get("INSTAGRAM_BUSINESS_ID"), ledger=data / "instagram_hashtags.json")
        self.tt = P.TikTok(fetch)
        self.obs = P.Observer(self.env.get("GEMINI_API_KEY") or self.env.get("GOOGLE_API_KEY"), fetch)
        self.agenda: list[Action] = []
        self.seen: set[str] = {it["id"] for it in self.mem.items}
        self.queued: set[str] = set()
        self.timeline: list[str] = []
        self.ledger = Counter()
        self.items: list[dict] = []
        self.gaps_found: list[dict] = []
        self.proposals: list[dict] = []
        self.next_up: list[str] = []
        state_p = data / "observation_state.json"
        self.state = json.loads(state_p.read_text()) if state_p.exists() else {"questions": [], "creators": {}, "sessions": 0}

    def log(self, msg: str):
        self.timeline.append(msg)

    def push(self, a: Action):
        # One action per thing: the same question or creator is never queued twice.
        p = a.payload
        ident = p.get("query") or p.get("url") or p.get("id") or (p.get("seen") or {}).get("ext_id") or json.dumps(p, sort_keys=True)
        key = f"{a.kind}:{ident}"
        if key in self.queued:
            return
        self.queued.add(key)
        heapq.heappush(self.agenda, Action(-a.priority, a.kind, a.payload, a.why))

    # -- seeding: what to look at first
    def seed(self, inbox: list[str]):
        for url in inbox:
            self.push(Action(1.0, "shared", {"url": url}, "you shared it"))
        for q in [q for q in self.state["questions"] if not q.get("done")][:4]:
            self.push(Action(0.8, "question", q, f"its own open question (from {q.get('from', 'earlier')})"))
        for cid, info in list(self.state["creators"].items())[:3]:
            self.push(Action(0.7, "follow", {"platform": info["platform"], "id": cid, "capability": info["capability"]}, "a creator that proved useful before"))
        last = self.state.get("last", {})
        def stale(c):
            d = last.get(c["id"])
            return c.get("priority", 1) * min(30, (self.today - dt.date.fromisoformat(d)).days if d else 30)
        for c in sorted(self.caps, key=stale, reverse=True)[:3]:
            self.push(Action(0.5 + 0.05 * c.get("priority", 1), "feed", {"capability": c["id"], "query": (c.get("queries") or [c["question"]])[self.state.get("turn", {}).get(c["id"], 0) % len(c.get("queries") or [1])]}, f"capability gap '{c['id']}' not studied for a while"))
        if self.ad["youtube"].ready:
            self.push(Action(0.45, "popular", {"category": "26"}, "what is trending in How-to & Style (South Africa)"))

    def cap(self, cid: str) -> dict:
        return next((c for c in self.caps if c["id"] == cid), self.caps[0])

    # -- the loop
    def run(self, watch_budget: int = 12, step_budget: int = 60) -> dict:
        watched = 0
        steps = 0
        while self.agenda and steps < step_budget and watched < watch_budget:
            steps += 1
            a = heapq.heappop(self.agenda)
            try:
                if a.kind == "watch":
                    watched += self.do_watch(a)
                else:
                    self.do_discover(a)
            except Exception as err:  # noqa: BLE001 - one failure never ends the session
                self.log(f"✗ {a.kind} failed: {err}")
        self.state["sessions"] = self.state.get("sessions", 0) + 1
        self.next_up = [f"{x.kind}: {x.payload.get('query') or x.payload.get('url') or x.payload.get('id') or x.payload.get('title', '')} — {x.why}" for x in heapq.nsmallest(8, self.agenda)]
        for x in self.agenda:  # carry unfinished curiosity into the next session
            if x.kind == "question" and not any(q["query"] == x.payload.get("query") for q in self.state["questions"]):
                self.state["questions"].append(x.payload)
        self.state["questions"] = self.state["questions"][-300:]
        (self.data / "observation_state.json").write_text(json.dumps(self.state, indent=1))
        return self.finish()

    def do_discover(self, a: Action):
        p = a.payload
        found: list[P.Seen] = []
        cap = self.cap(p.get("capability") or "")
        if a.kind == "shared":
            found = self.resolve_shared(p["url"])
            cap = self.guess_capability(" ".join(s.title + " " + s.text for s in found)) if found else cap
        elif a.kind in ("feed", "question"):
            q = p["query"]
            if a.kind == "question":
                p["done"] = self.today.isoformat()
                for sq in self.state["questions"]:
                    if sq.get("query") == q:
                        sq["done"] = self.today.isoformat()
            if self.ad["youtube"].ready:
                found += self.yt.search(q, n=8)
            if self.ad["instagram"].ready:
                for tag in P.hashtags_for(q)[:1]:
                    found += self.ig.hashtag(tag, self.today)
            self.state.setdefault("last", {})[cap["id"]] = self.today.isoformat()
            turn = self.state.setdefault("turn", {})
            turn[cap["id"]] = turn.get(cap["id"], 0) + 1
        elif a.kind == "follow":
            if p["platform"] == "youtube" and self.ad["youtube"].ready:
                found += self.yt.channel_videos(p["id"], 6)
            elif p["platform"] == "instagram" and self.ad["instagram"].ready:
                found += self.ig.creator(p["id"])
        elif a.kind == "popular" and self.ad["youtube"].ready:
            data = json.loads(self.fetch("GET", "https://www.googleapis.com/youtube/v3/videos?" + urllib.parse.urlencode({"part": "snippet", "chart": "mostPopular", "videoCategoryId": p["category"], "regionCode": "ZA", "maxResults": 15, **({"key": self.env["YOUTUBE_API_KEY"]} if self.env.get("YOUTUBE_API_KEY") else {})}), {"Authorization": f"Bearer {self.tokens['youtube']}"} if self.tokens.get("youtube") and not self.env.get("YOUTUBE_API_KEY") else {}, None))
            found = [P.Seen("youtube", it["id"], f"https://www.youtube.com/watch?v={it['id']}", it["snippet"]["title"], it["snippet"].get("description", ""), it["snippet"].get("channelTitle", ""), it["snippet"].get("publishedAt", "")[:10], "video", via="most-popular:26:ZA", extra={"channelId": it["snippet"].get("channelId")}) for it in data.get("items", [])]
        if not found:
            self.log(f"· {a.kind} '{p.get('query') or p.get('url') or p.get('id') or p.get('category')}' → nothing reachable ({self.reachability()})")
            return
        self.log(f"→ {a.kind} '{p.get('query') or p.get('url') or p.get('id') or 'popular'}' ({a.why}): discovered {len(found)}")
        for s in found:
            if s.id in self.seen:
                continue
            self.ledger["1 discovered"] += 1
            toks = tokens_of(f"{s.title} {s.text}")
            # File it under whichever capability it actually speaks to.
            best = self.guess_capability(f"{s.title} {s.text}") if toks else cap
            item_cap = best if self.relevance(toks, best) > self.relevance(toks, cap) else cap
            rel = self.relevance(toks, item_cap)
            nov = self.mem.novelty(toks)
            if rel < 0.08 and a.kind != "shared":
                continue  # scrolled past: not about anything ISIBUKO is learning
            self.seen.add(s.id)
            score = 0.25 + 0.5 * rel + 0.25 * nov
            self.push(Action(score, "watch", {"seen": s.__dict__, "capability": item_cap["id"]}, f"relevance {rel:.2f} to {item_cap['id']}, novelty {nov:.2f}"))

    def relevance(self, toks: list[str], cap: dict) -> float:
        want = set(tokens_of(" ".join([cap["question"], *cap.get("queries", [])])))
        broad = set(tokens_of(" ".join(c["question"] for c in self.caps)))
        t = set(toks)
        return min(1.0, len(t & want) / max(1, min(6, len(want))) + 0.3 * len(t & broad) / max(1, len(t)))

    def guess_capability(self, text: str) -> dict:
        toks = tokens_of(text)
        return max(self.caps, key=lambda c: self.relevance(toks, c))

    def resolve_shared(self, url: str) -> list[P.Seen]:
        if re.search(r"youtu\.?be", url):
            vid = re.search(r"(?:v=|youtu\.be/|shorts/)([\w-]{6,})", url)
            if not vid:
                return []
            return [P.Seen("youtube", vid.group(1), f"https://www.youtube.com/watch?v={vid.group(1)}", "", "", "", "", "video", via="shared-by-you")]
        if "tiktok.com" in url:
            return [P.Seen(**{**s.__dict__, "via": "shared-by-you"}) for s in self.tt.from_links([url])]
        if "instagram.com" in url or "facebook.com" in url:
            tok = self.env.get("META_APP_TOKEN")
            if not tok:
                self.log(f"· shared {url}: Meta oEmbed needs META_APP_TOKEN (app with 'oEmbed Read'); kept in the inbox")
                return []
            kind = "instagram_oembed" if "instagram.com" in url else "oembed_post"
            o = json.loads(self.fetch("GET", f"https://graph.facebook.com/{P.GRAPH}/{kind}?" + urllib.parse.urlencode({"url": url, "access_token": tok}), {}, None))
            plat = "instagram" if "instagram.com" in url else "facebook"
            return [P.Seen(plat, url, url, o.get("title", "") or o.get("author_name", ""), o.get("title", ""), o.get("author_name", ""), "", "image", media_url=o.get("thumbnail_url"), via="shared-by-you")]
        return []

    def do_watch(self, a: Action) -> int:
        s = P.Seen(**a.payload["seen"])
        cap = self.cap(a.payload["capability"])
        item = {
            "id": s.id, "platform": s.platform, "url": s.url, "title": s.title[:200], "creator": s.creator,
            "capability": cap["id"], "discovered_via": s.via, "on": self.today.isoformat(),
            "stages": {"discovered": True, "viewed": False, "analysed": False, "retained": False, "dataset_authorised": False, "training_authorised": False},
            "why": a.why,
        }
        self.items.append(item)
        if not self.obs.ready:
            self.log(f"· would watch {s.url} ({a.why}) but observation is off: GEMINI_API_KEY not set")
            return 0
        note = self.obs.observe(s, cap["question"], self.domains)
        item["stages"]["viewed"] = True
        self.ledger["2 viewed"] += 1
        if not note.get("summary"):
            self.log(f"✗ watched {s.url} but understood nothing usable")
            return 1
        item["stages"]["analysed"] = True
        self.ledger["3 analysed"] += 1
        item["understood"] = {k: note.get(k) for k in ("summary", "steps", "techniques", "visual_facts", "claims", "domains", "new_domain", "relevance", "observed_with")}
        toks = tokens_of(" ".join([note.get("summary", ""), *note.get("techniques", []), *note.get("visual_facts", [])]))
        rel = self.mem.related(toks, 2)
        links = [{"id": r["id"], "similarity": round(sc, 2)} for sc, r in rel if sc > 0.2]
        # Gaps: techniques ISIBUKO cannot yet reproduce.
        new_gaps = []
        for t in note.get("techniques", [])[:6]:
            ok, closest = can_reproduce(t, self.inventory)
            if not ok:
                new_gaps.append({"technique": t, "closest_capability": closest or None, "seen_in": s.url, "capability": cap["id"]})
        self.gaps_found += new_gaps
        pol = P.POLICY[s.platform]
        self.mem.add({"id": s.id, "url": s.url, "platform": s.platform, "capability": cap["id"], "on": self.today.isoformat(), "summary": note.get("summary", ""), "techniques": note.get("techniques", []), "visual_facts": note.get("visual_facts", []), "claims": note.get("claims", []), "tokens": toks[:200], "links": links, "retain_until": (self.today + dt.timedelta(days=pol["retain_days"])).isoformat(), "media_stored": False})
        item["stages"]["retained"] = True
        self.ledger["4 knowledge retained"] += 1
        self.log(f"✓ watched {s.url} [{s.platform}] — {note.get('summary', '')[:160]}" + (f" (connects to {', '.join(l['id'] for l in links)})" if links else ""))
        if new_gaps:
            self.log(f"  ! {len(new_gaps)} technique(s) ISIBUKO can't reproduce yet: " + "; ".join(g["technique"][:70] for g in new_gaps[:3]))
        # Decide what to look at next.
        for q in (note.get("open_questions") or [])[:2]:
            qd = {"query": q, "capability": cap["id"], "from": s.id, "added": self.today.isoformat()}
            self.state["questions"].append(qd)
            self.push(Action(0.6 + 0.2 * float(note.get("relevance") or 0), "question", qd, f"raised while watching {s.id}"))
        if float(note.get("relevance") or 0) >= 0.7:
            cid = s.extra.get("channelId") if s.platform == "youtube" else s.creator
            if cid and cid not in self.state["creators"]:
                self.state["creators"][cid] = {"platform": s.platform, "capability": cap["id"], "since": self.today.isoformat()}
                self.push(Action(0.65, "follow", {"platform": s.platform, "id": cid, "capability": cap["id"]}, f"{s.creator or cid} was highly relevant"))
        for link in P.links_to_tiktok(s.text):
            self.push(Action(0.55, "shared", {"url": link}, f"linked from {s.id}"))
        return 1

    def reachability(self) -> str:
        off = [f"{n}: {a.missing}" for n, a in self.ad.items() if not a.ready and a.missing]
        return "; ".join(off) if off else "all adapters ready"

    def finish(self) -> dict:
        # Experiments for the factory: one per cluster of techniques ISIBUKO can't reproduce.
        by_cap: dict[str, list[dict]] = {}
        for g in self.gaps_found:
            by_cap.setdefault(g["capability"], []).append(g)
        for cid, gs in by_cap.items():
            c = self.cap(cid)
            self.proposals.append({
                "capability": cid,
                "cannot_yet": [g["technique"] for g in gs[:6]],
                "evidence": sorted({g["seen_in"] for g in gs})[:6],
                "experiment": f"Build/extend an ISIBUKO model for '{c['question']}' covering: {', '.join(g['technique'][:50] for g in gs[:3])}.",
                "data_needed": "Consented, ISIBUKO-owned or creator-licensed captures demonstrating these techniques (platform content itself is not trainable).",
                "accept_if": c["metric"],
                "status": "proposed — needs a person to approve and authorised data",
            })
        (self.data / "factory_proposals.json").write_text(json.dumps({"updated": self.today.isoformat(), "proposals": self.proposals}, indent=1))
        rep = self.report()
        return {"report": str(rep), "ledger": dict(self.ledger), "watched": self.ledger["2 viewed"], "proposals": len(self.proposals), "adapters": {n: a.ready for n, a in self.ad.items()}}

    def report(self) -> Path:
        L = [f"# ISIBUKO observation session — {self.today.isoformat()}", "", "## Adapters"]
        for n, a in self.ad.items():
            L.append(f"- **{n}**: {'ready' if a.ready else 'not ready — ' + a.missing}. Automated app/website browsing: not permitted ({a.ui_browsing['clause'][:90]}…). Using: {', '.join(a.feeds)}; watch: {a.watch}.")
        L += ["", "## Six stages"]
        for k in ("1 discovered", "2 viewed", "3 analysed", "4 knowledge retained", "5 dataset-authorised", "6 training-authorised"):
            L.append(f"- {k}: {self.ledger.get(k, 0)}")
        L.append("- (5 and 6 stay at 0 for platform content until a creator licenses it and the people in it consent, through the Learning Studio and factory rights gate.)")
        L += ["", "## What happened, in order"] + [f"{i + 1}. {t}" for i, t in enumerate(self.timeline)] or ["- nothing"]
        L += ["", "## What it understood"]
        for it in self.items:
            u = it.get("understood")
            if u:
                L.append(f"- [{it['title'] or it['url']}]({it['url']}) ({it['platform']}, {it['capability']}): {u.get('summary', '')}")
                for st in (u.get("steps") or [])[:5]:
                    L.append(f"  - {st}")
                for t in (u.get("techniques") or [])[:3]:
                    L.append(f"  - technique: {t}")
        if not any(it.get("understood") for it in self.items):
            L.append("- nothing yet")
        L += ["", "## Techniques ISIBUKO can't reproduce yet → proposed experiments"]
        L += [f"- **{p['capability']}**: {p['experiment']} Accept only if: {p['accept_if']}" for p in self.proposals] or ["- none this session"]
        L += ["", "## What it decided to investigate next"] + ([f"- {n}" for n in self.next_up] or ["- nothing queued"])
        out = self.data / "reports" / f"observation-{self.today.isoformat()}.md"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text("\n".join(L) + "\n")
        return out


def inbox_take(data: Path) -> list[str]:
    p = data / "share_inbox.txt"
    if not p.exists():
        return []
    urls = [l.strip() for l in p.read_text().splitlines() if l.strip().startswith("http")]
    p.write_text("")
    return urls


def main(argv=None):
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("session")
    s.add_argument("--data", default="research-data")
    s.add_argument("--gaps", default=str(HERE / "gaps.json"))
    s.add_argument("--watch", type=int, default=12)
    sh = sub.add_parser("share")
    sh.add_argument("url")
    sh.add_argument("--data", default="research-data")
    sub.add_parser("adapters")
    a = ap.parse_args(argv)
    if a.cmd == "share":
        Path(a.data).mkdir(parents=True, exist_ok=True)
        with (Path(a.data) / "share_inbox.txt").open("a") as f:
            f.write(a.url.strip() + "\n")
        print("Added. ISIBUKO looks at it in the next session.")
    elif a.cmd == "adapters":
        from discover import connected_tokens

        print(json.dumps({n: ad.card() for n, ad in adapters(dict(os.environ), connected_tokens()).items()}, indent=1))
    else:
        from discover import connected_tokens

        sess = Session(Path(a.data), Path(a.gaps), tokens=connected_tokens())
        sess.seed(inbox_take(Path(a.data)))
        print(json.dumps(sess.run(watch_budget=a.watch), indent=1))


if __name__ == "__main__":
    main()
