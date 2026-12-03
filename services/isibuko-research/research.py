"""
ISIBUKO research engine: studies on its own, every day, without coaching.

Each run:
  1. PLAN     pick capabilities from gaps.json by priority and staleness, plus its own
              follow-up questions from earlier findings (curiosity).
  2. DISCOVER query permitted sources only:
                - arXiv API (open research papers, metadata + abstracts);
                - GitHub search API (public repositories, with their licence);
                - YouTube Data API (video metadata only, with an API key; kept ≤ 30 days
                  as YouTube's API terms require; nothing is downloaded).
              Instagram, TikTok and Facebook are NOT crawled: their terms forbid automated
              collection without written permission. Creator-authorised media for those
              goes through the Learning Studio (/learning).
  3. GATE     classify what each finding may be used for:
                green  = code/weights under a permissive licence (MIT, Apache, BSD...)
                yellow = copyleft or unclear — study, ask before using
                red    = non-commercial / no licence — learn the method only
  4. EXTRACT  what the method is, what it solves, which ISIBUKO capability it helps,
              open questions (Gemini if GEMINI_API_KEY is set, keyword rules otherwise).
  5. REMEMBER append to a knowledge base with full provenance; de-duplicate.
  6. REPORT   write reports/YYYY-MM-DD.md: what was learned, what to try (with the metric
              that would prove it), what to study only, and tomorrow's questions.

It never edits ISIBUKO's code, models or production data. Experiments it proposes are for a
person (or a separate, gated job) to run and measure.

    python research.py run --data ./research-data            # one research cycle
    python research.py run --data ./research-data --offline  # plan + report only
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Iterable

HERE = Path(__file__).resolve().parent
UA = "ISIBUKO-research/1.0 (+https://github.com/MalvinMakhuthe13)"
YOUTUBE_RETENTION_DAYS = 30

Fetch = Callable[[str, dict], bytes]


def http_get(url: str, headers: dict | None = None) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=30) as res:
        return res.read()


# ------------------------------------------------------------------ licences

PERMISSIVE = {"mit", "apache-2.0", "bsd-2-clause", "bsd-3-clause", "isc", "unlicense", "cc0-1.0", "zlib", "bsl-1.0", "0bsd", "cc-by-4.0", "openrail", "openrail-m", "creativeml-openrail-m"}
COPYLEFT = {"gpl-2.0", "gpl-3.0", "lgpl-2.1", "lgpl-3.0", "agpl-3.0", "mpl-2.0", "epl-2.0", "cc-by-sa-4.0", "osl-3.0", "eupl-1.2"}
NONCOMMERCIAL = re.compile(r"\b(nc|non[- ]?commercial|research[- ]only|academic[- ]only|cc-by-nc)", re.I)


def licence_class(spdx: str | None, text: str = "") -> dict:
    """green: usable commercially; yellow: copyleft/unclear, ask first; red: method only."""
    s = (spdx or "").strip().lower()
    if NONCOMMERCIAL.search(s) or NONCOMMERCIAL.search(text or ""):
        return {"class": "red", "spdx": spdx, "note": "Non-commercial terms: study the method, do not use the code, weights or data."}
    if s in PERMISSIVE:
        return {"class": "green", "spdx": spdx, "note": "Permissive licence on the code. Check model weights and training data licences separately."}
    if s in COPYLEFT:
        return {"class": "yellow", "spdx": spdx, "note": "Copyleft: using it can force ISIBUKO code open. Ask before using."}
    if s in ("", "none", "noassertion", "other"):
        return {"class": "red", "spdx": spdx or None, "note": "No clear licence means no permission: method only."}
    return {"class": "yellow", "spdx": spdx, "note": "Unrecognised licence: read it before use."}


# ------------------------------------------------------------------ findings

@dataclass
class Finding:
    source: str
    source_id: str
    url: str
    title: str
    text: str
    published: str
    licence: dict
    capability: str
    query: str
    extra: dict = field(default_factory=dict)

    @property
    def id(self) -> str:
        return hashlib.sha1(f"{self.source}:{self.source_id}".encode()).hexdigest()[:16]


def parse_arxiv(xml_bytes: bytes, capability: str, query: str) -> list[Finding]:
    ns = {"a": "http://www.w3.org/2005/Atom"}
    root = ET.fromstring(xml_bytes)
    out = []
    for e in root.findall("a:entry", ns):
        aid = (e.findtext("a:id", default="", namespaces=ns) or "").strip()
        title = re.sub(r"\s+", " ", e.findtext("a:title", default="", namespaces=ns) or "").strip()
        summary = re.sub(r"\s+", " ", e.findtext("a:summary", default="", namespaces=ns) or "").strip()
        if not aid or not title:
            continue
        out.append(
            Finding(
                source="arxiv",
                source_id=aid.rsplit("/", 1)[-1],
                url=aid,
                title=title,
                text=summary,
                published=(e.findtext("a:published", default="", namespaces=ns) or "")[:10],
                # A paper teaches a method; any code or weights carry their own licence.
                licence={"class": "method", "spdx": None, "note": "Paper: the method may be re-implemented; check any released code/weights before use."},
                capability=capability,
                query=query,
            )
        )
    return out


def parse_github(payload: bytes, capability: str, query: str) -> list[Finding]:
    data = json.loads(payload)
    out = []
    for r in data.get("items", [])[:20]:
        lic = (r.get("license") or {}).get("spdx_id")
        desc = r.get("description") or ""
        out.append(
            Finding(
                source="github",
                source_id=str(r.get("id")),
                url=r.get("html_url", ""),
                title=r.get("full_name", ""),
                text=desc,
                published=(r.get("pushed_at") or "")[:10],
                licence=licence_class(lic, desc),
                capability=capability,
                query=query,
                extra={"stars": r.get("stargazers_count", 0), "archived": r.get("archived", False)},
            )
        )
    return out


def parse_youtube(payload: bytes, capability: str, query: str, licence: str) -> list[Finding]:
    data = json.loads(payload)
    out = []
    for it in data.get("items", []):
        vid = (it.get("id") or {}).get("videoId")
        sn = it.get("snippet") or {}
        if not vid:
            continue
        out.append(
            Finding(
                source="youtube",
                source_id=vid,
                url=f"https://www.youtube.com/watch?v={vid}",
                title=sn.get("title", ""),
                text=sn.get("description", ""),
                published=(sn.get("publishedAt") or "")[:10],
                licence=(
                    {"class": "yellow", "spdx": "CC-BY-3.0 (YouTube)", "note": "Creative Commons on YouTube: reuse with attribution; check people's privacy before any training use."}
                    if licence == "creativeCommon"
                    else {"class": "red", "spdx": None, "note": "Standard YouTube licence: watch and learn the idea only; no downloading or training."}
                ),
                capability=capability,
                query=query,
                extra={"channel": sn.get("channelTitle", "")},
            )
        )
    return out


def discover(capability: dict, query: str, fetch: Fetch, env: dict) -> tuple[list[Finding], list[str]]:
    found: list[Finding] = []
    errors: list[str] = []
    q = urllib.parse.quote(query)
    try:
        terms = "+AND+".join(f"all:{urllib.parse.quote(w)}" for w in query.split()[:6])
        found += parse_arxiv(fetch(f"https://export.arxiv.org/api/query?search_query={terms}&sortBy=submittedDate&sortOrder=descending&max_results=8", {}), capability["id"], query)
        time.sleep(float(env.get("ARXIV_PAUSE", "3")))  # arXiv asks for a pause between calls
    except Exception as err:  # noqa: BLE001
        errors.append(f"arxiv '{query}': {err}")
    try:
        headers = {"Accept": "application/vnd.github+json"}
        if env.get("GITHUB_TOKEN"):
            headers["Authorization"] = f"Bearer {env['GITHUB_TOKEN']}"
        found += parse_github(fetch(f"https://api.github.com/search/repositories?q={q}+in:name,description+fork:false&per_page=10", headers), capability["id"], query)
    except Exception as err:  # noqa: BLE001
        errors.append(f"github '{query}': {err}")
    if env.get("YOUTUBE_API_KEY"):
        try:
            lic = env.get("YOUTUBE_LICENCE", "any")
            url = (
                "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=8&relevanceLanguage=en"
                f"&q={q}&key={urllib.parse.quote(env['YOUTUBE_API_KEY'])}"
                + ("&videoLicense=creativeCommon" if lic == "creativeCommon" else "")
            )
            found += parse_youtube(fetch(url, {}), capability["id"], query, lic)
        except Exception as err:  # noqa: BLE001
            errors.append(f"youtube '{query}': {err}")
    return found, errors


# ------------------------------------------------------------------ extraction

STOP = set("a an the of for and or with to in on by from via using based towards toward we our this that is are be can new real time".split())
SIGNALS = {
    "real-time": 2, "realtime": 2, "mobile": 2, "on-device": 2, "streaming": 2, "diffusion": 1, "try-on": 3, "tryon": 3,
    "identity": 1, "segmentation": 1, "hair": 1, "garment": 1, "temporal": 1, "few-step": 2, "distillation": 1, "dataset": 1,
}


def keywords(text: str, n: int = 8) -> list[str]:
    words = [w for w in re.findall(r"[a-z][a-z0-9\-]{2,}", text.lower()) if w not in STOP]
    counts: dict[str, int] = {}
    for w in words:
        counts[w] = counts.get(w, 0) + 1
    return [w for w, _ in sorted(counts.items(), key=lambda kv: -kv[1])[:n]]


def is_list(f: Finding) -> bool:
    """Curated "awesome" lists are reading lists, not methods to try."""
    return bool(re.search(r"\bawesome\b|curated list|collection of (resources|papers)|paper list|reading list", f"{f.title} {f.text}", re.I))


def relevance(f: Finding, capability: dict) -> float:
    """How well a finding matches what this capability is about. It must share at least two
    distinct terms with the query that found it (one word in common is noise)."""
    text = f"{f.title} {f.text}".lower()
    qwords = {w for w in f.query.lower().split() if w not in STOP and len(w) > 2}
    allwords = {w for q in capability.get("queries", []) for w in q.lower().split() if w not in STOP and len(w) > 2}
    own = sum(1 for w in qwords if w in text)
    if own < min(2, len(qwords)):
        return 0.0
    hit = own / max(1, len(qwords)) * 0.6 + sum(1 for w in allwords if w in text) / max(1, len(allwords)) * 0.3
    bonus = min(0.2, sum(v for k, v in SIGNALS.items() if k in text) / 15)
    stars = min(1.0, (f.extra.get("stars", 0) or 0) / 3000) * 0.1
    score = hit + bonus + stars
    if is_list(f):
        score *= 0.6
    return round(min(1.0, score), 3)


def extract_rules(f: Finding, capability: dict) -> dict:
    sentences = re.split(r"(?<=[.!?])\s+", f.text)
    return {
        "summary": " ".join(sentences[:2])[:500],
        "method": "",
        "helps": [capability["id"]],
        "open_questions": [],
        "keywords": keywords(f"{f.title} {f.text}"),
        "relevance": relevance(f, capability),
        "extractor": "rules-v1",
    }


def extract_gemini(f: Finding, capability: dict, api_key: str, fetch_post: Callable[[str, dict, bytes], bytes]) -> dict:
    model = os.environ.get("ISIBUKO_RESEARCH_MODEL", "gemini-3.1-flash-lite")
    prompt = (
        "You help ISIBUKO, a virtual try-on platform (hair of every texture, clothes, makeup, eyewear, jewellery, nails, shoes, rooms), "
        "decide what to learn from a research finding. Use only the text given; do not invent results. "
        f"Capability being researched: {capability['question']}.\n"
        f"Title: {f.title}\nSource: {f.source}\nText: {f.text[:3000]}\n"
        "Return JSON with: summary (2 sentences), method (how it works, 1-3 sentences), helps (list of capability ids from: "
        + ", ".join(c for c in ALL_CAPABILITIES)
        + "), open_questions (up to 3 short follow-up search queries), relevance (0-1 for ISIBUKO)."
    )
    schema = {
        "type": "object",
        "properties": {
            "summary": {"type": "string"},
            "method": {"type": "string"},
            "helps": {"type": "array", "items": {"type": "string"}},
            "open_questions": {"type": "array", "items": {"type": "string"}},
            "relevance": {"type": "number"},
        },
        "required": ["summary", "method", "helps", "open_questions", "relevance"],
    }
    body = json.dumps(
        {"model": model, "store": False, "input": [{"type": "text", "text": prompt}], "response_format": {"type": "text", "mime_type": "application/json", "schema": schema}}
    ).encode()
    raw = json.loads(fetch_post("https://generativelanguage.googleapis.com/v1beta/interactions", {"content-type": "application/json", "x-goog-api-key": api_key}, body))
    text = raw.get("output_text") or "".join(
        c.get("text", "") for s in raw.get("steps", []) if s.get("type") == "model_output" for c in s.get("content", []) if c.get("type") == "text"
    )
    out = json.loads(text)
    out["helps"] = [h for h in out.get("helps", []) if h in ALL_CAPABILITIES] or [capability["id"]]
    out["open_questions"] = [q[:80] for q in out.get("open_questions", [])][:3]
    out["relevance"] = max(0.0, min(1.0, float(out.get("relevance", 0))))
    out["keywords"] = keywords(f"{f.title} {f.text}")
    out["extractor"] = f"gemini:{model}"
    return out


def http_post(url: str, headers: dict, body: bytes) -> bytes:
    req = urllib.request.Request(url, data=body, headers={"User-Agent": UA, **headers}, method="POST")
    with urllib.request.urlopen(req, timeout=60) as res:
        return res.read()


ALL_CAPABILITIES: list[str] = []


# ------------------------------------------------------------------ memory

class Knowledge:
    def __init__(self, root: Path):
        self.root = root
        self.items_path = root / "knowledge.jsonl"
        self.state_path = root / "state.json"
        root.mkdir(parents=True, exist_ok=True)
        self.items: dict[str, dict] = {}
        if self.items_path.exists():
            for line in self.items_path.read_text().splitlines():
                if line.strip():
                    it = json.loads(line)
                    self.items[it["id"]] = it
        self.state = json.loads(self.state_path.read_text()) if self.state_path.exists() else {"last_studied": {}, "curiosity": [], "runs": 0}

    def has(self, fid: str) -> bool:
        return fid in self.items

    def add(self, it: dict):
        self.items[it["id"]] = it

    def purge_expired(self, today: dt.date) -> int:
        """YouTube API data may not be kept beyond 30 days; drop anything past its expiry."""
        gone = [k for k, v in self.items.items() if v.get("expires") and v["expires"] < today.isoformat()]
        for k in gone:
            del self.items[k]
        return len(gone)

    def save(self):
        tmp = self.items_path.with_suffix(".tmp")
        tmp.write_text("".join(json.dumps(v, ensure_ascii=False) + "\n" for v in sorted(self.items.values(), key=lambda x: x["found"])))
        tmp.replace(self.items_path)
        self.state_path.write_text(json.dumps(self.state, indent=1))


# ------------------------------------------------------------------ planning (with curiosity)

def plan(capabilities: list[dict], state: dict, today: dt.date, budget: int) -> list[tuple[dict, str]]:
    """Choose (capability, query) pairs: high priority and long-unstudied first, then up to
    two of the engine's own follow-up questions."""
    def score(c: dict) -> float:
        last = state["last_studied"].get(c["id"])
        days = (today - dt.date.fromisoformat(last)).days if last else 30
        return c.get("priority", 1) * min(days, 30)

    chosen: list[tuple[dict, str]] = []
    ranked = sorted(capabilities, key=score, reverse=True)
    curious = [q for q in state.get("curiosity", []) if not q.get("done")][:2]
    for c in ranked:
        if len(chosen) >= budget - len(curious):
            break
        if score(c) <= 0:
            continue
        rot = state.setdefault("query_turn", {}).get(c["id"], 0)
        qs = c.get("queries") or [c["question"]]
        chosen.append((c, qs[rot % len(qs)]))
        state["query_turn"][c["id"]] = rot + 1
    by_id = {c["id"]: c for c in capabilities}
    for q in curious:
        if q.get("capability") in by_id:
            chosen.append((by_id[q["capability"]], q["query"]))
            q["done"] = today.isoformat()
    return chosen


# ------------------------------------------------------------------ the cycle

def run(data: Path, gaps_path: Path, fetch: Fetch = lambda u, h: http_get(u, h), env: dict | None = None, today: dt.date | None = None, budget: int = 6, offline: bool = False) -> Path:
    env = dict(os.environ) if env is None else env
    today = today or dt.date.today()
    caps = json.loads(gaps_path.read_text())["capabilities"]
    ALL_CAPABILITIES[:] = [c["id"] for c in caps]
    kb = Knowledge(data)
    purged = kb.purge_expired(today)
    picks = plan(caps, kb.state, today, budget)
    new: list[dict] = []
    errors: list[str] = []
    gemini = env.get("GEMINI_API_KEY") or env.get("GOOGLE_API_KEY")
    for cap, query in ([] if offline else picks):
        found, errs = discover(cap, query, fetch, env)
        errors += errs
        for f in found:
            if kb.has(f.id):
                continue
            try:
                ex = extract_gemini(f, cap, gemini, http_post) if gemini else extract_rules(f, cap)
            except Exception as err:  # noqa: BLE001 - a bad extraction never stops the run
                errors.append(f"extract {f.url}: {err}")
                ex = extract_rules(f, cap)
            if ex["relevance"] < float(env.get("MIN_RELEVANCE", "0.25")):
                continue
            item = {
                "id": f.id,
                "found": today.isoformat(),
                "source": f.source,
                "url": f.url,
                "title": f.title,
                "published": f.published,
                "capability": cap["id"],
                "domain": cap["domain"],
                "query": query,
                "licence": f.licence,
                **{k: ex[k] for k in ("summary", "method", "helps", "open_questions", "keywords", "relevance", "extractor") if k in ex},
                "extra": f.extra,
                "reading_list": is_list(f),
                "expires": (today + dt.timedelta(days=YOUTUBE_RETENTION_DAYS)).isoformat() if f.source == "youtube" else None,
            }
            kb.add(item)
            new.append(item)
            for q in ex.get("open_questions", []):
                if q and all(q != c["query"] for c in kb.state["curiosity"]):
                    kb.state["curiosity"].append({"query": q, "capability": cap["id"], "from": f.id, "added": today.isoformat()})
        kb.state["last_studied"][cap["id"]] = today.isoformat()
    kb.state["curiosity"] = kb.state["curiosity"][-200:]
    kb.state["runs"] = kb.state.get("runs", 0) + 1
    kb.save()
    return write_report(data, today, caps, picks, new, errors, purged, offline)


def write_report(data: Path, today: dt.date, caps: list[dict], picks, new: list[dict], errors: list[str], purged: int, offline: bool) -> Path:
    by_cap = {c["id"]: c for c in caps}
    lines = [f"# ISIBUKO research — {today.isoformat()}", ""]
    lines.append(f"Studied today: {', '.join(sorted({c['id'] for c, _ in picks})) or 'nothing'}" + (" (offline: planning only)" if offline else ""))
    lines.append(f"New findings kept: {len(new)} · expired and deleted (YouTube 30-day rule): {purged} · problems: {len(errors)}")
    lines.append("")
    lists = [n for n in new if n.get("reading_list")]
    new = [n for n in new if not n.get("reading_list")]
    green = sorted([n for n in new if n["licence"]["class"] == "green"], key=lambda n: -n["relevance"])
    method = sorted([n for n in new if n["licence"]["class"] in ("method", "red")], key=lambda n: -n["relevance"])
    yellow = [n for n in new if n["licence"]["class"] == "yellow"]
    lines.append("## Ready to try (permissive licence)")
    lines += [f"- **{n['title']}** ({n['source']}, {n['licence'].get('spdx')}) → {n['capability']}. {n['summary'][:240]} [{n['url']}]({n['url']})" for n in green[:10]] or ["- none today"]
    lines.append("")
    lines.append("## Learn the method only (papers, non-commercial or unlicensed)")
    lines += [f"- **{n['title']}** → {n['capability']}. {(n.get('method') or n['summary'])[:240]} [{n['url']}]({n['url']})" for n in method[:10]] or ["- none today"]
    lines.append("")
    if yellow:
        lines.append("## Ask before using (copyleft or unclear)")
        lines += [f"- {n['title']} — {n['licence']['note']} [{n['url']}]({n['url']})" for n in yellow[:8]]
        lines.append("")
    if lists:
        lines.append("## Reading lists found")
        lines += [f"- {n['title']} → {n['capability']} [{n['url']}]({n['url']})" for n in lists[:6]]
        lines.append("")
    lines.append("## Proposed experiments (nothing runs or ships without these measurements)")
    seen = set()
    for n in green[:5] + method[:3]:
        cap = by_cap.get(n["capability"])
        if not cap or n["id"] in seen or n["relevance"] < 0.5:
            continue
        seen.add(n["id"])
        if n["licence"]["class"] == "green":
            how = f"Try **{n['title']}** (code {n['licence'].get('spdx')}; confirm its model weights and training data allow commercial use too)"
        else:
            how = f"Study and re-implement the method of **{n['title']}** ourselves, on our own data (do not use its code, weights or datasets)"
        lines.append(f"- {how} for *{cap['question']}*. Keep it only if it beats the current ISIBUKO baseline on: {cap['metric']}.")
    if not seen:
        lines.append("- none today")
    lines.append("")
    lines.append("## Questions it will chase next")
    state = json.loads((data / "state.json").read_text())
    pending = [q for q in state.get("curiosity", []) if not q.get("done")][:8]
    lines += [f"- {q['query']} ({q['capability']})" for q in pending] or ["- none yet"]
    if errors:
        lines += ["", "## Problems", *[f"- {e}" for e in errors[:15]]]
    out = data / "reports" / f"{today.isoformat()}.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n")
    return out


def main(argv: Iterable[str] | None = None):
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--data", default="research-data")
    r.add_argument("--gaps", default=str(HERE / "gaps.json"))
    r.add_argument("--budget", type=int, default=6, help="capability/query pairs per run")
    r.add_argument("--offline", action="store_true")
    a = ap.parse_args(list(argv) if argv is not None else None)
    report = run(Path(a.data), Path(a.gaps), budget=a.budget, offline=a.offline)
    print(f"report: {report}")


if __name__ == "__main__":
    sys.exit(main())
