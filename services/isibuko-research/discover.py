"""
ISIBUKO's autonomous platform research cycle.

    python discover.py run --data research-data          # one cycle (nightly)
    python discover.py matrix                             # what each platform allows, and what is set up here

Each cycle:
  1. QUESTIONS  from gaps.json (priority × staleness), its own follow-ups, conflicts it found,
                and emerging domains it noticed.
  2. DISCOVER   on every connected platform: YouTube search (whole platform) and creators it
                is following up; Instagram hashtags (within the 30-per-week budget) and creators
                mentioned in captions; Facebook public Pages (if approved); TikTok links found
                anywhere, read through oEmbed.
  3. OBSERVE    the most promising items through approved mechanisms (YouTube by URL; media
                in memory), producing ISIBUKO's own notes: techniques, visual facts, claims.
  4. COMPARE    notes per capability: agreements, conflicts, gaps, next queries.
  5. EVOLVE     new questions, creators to follow, and new domains proposed (gaps.proposed.json),
                so categories are not hardcoded.
  6. FEED       the training factory: data briefs (what consented photos/videos to collect)
                and spec proposals for new tasks — proposals, never automatic changes.
  7. RECORD     every item with discovery / observation / retention / training status and
                provenance; expire what the platform's terms say must expire.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
from pathlib import Path

import platforms as P

HERE = Path(__file__).resolve().parent


def connected_tokens() -> dict:
    """Tokens from the encrypted vault written by services/isibuko-connect (if present)."""
    try:
        sys.path.insert(0, str(HERE.parent / "isibuko-connect"))
        import connect  # type: ignore

        v = connect.Vault()
        return {p: connect.access_token(p, v) for p in v.read()}
    except BaseException:  # noqa: BLE001 - no vault / not connected is fine
        return {}


def build_sources(fetch, env: dict, tokens: dict, ledger: Path):
    yt = P.YouTube(fetch, api_key=env.get("YOUTUBE_API_KEY"), token=tokens.get("youtube"))
    ig = P.Instagram(fetch, token=tokens.get("facebook") or env.get("META_USER_TOKEN"), ig_user=env.get("INSTAGRAM_BUSINESS_ID"), ledger=ledger)
    fb = P.Facebook(fetch, token=tokens.get("facebook") or env.get("META_USER_TOKEN"))
    tt = P.TikTok(fetch)
    return yt, ig, fb, tt


class Store:
    def __init__(self, root: Path):
        self.root = root
        root.mkdir(parents=True, exist_ok=True)
        self.path = root / "observations.jsonl"
        self.state_path = root / "discovery_state.json"
        self.items = {}
        if self.path.exists():
            for line in self.path.read_text().splitlines():
                if line.strip():
                    it = json.loads(line)
                    self.items[it["id"]] = it
        self.state = json.loads(self.state_path.read_text()) if self.state_path.exists() else {"last": {}, "questions": [], "creators": {}, "proposed_domains": {}, "runs": 0}

    def expire(self, today: dt.date) -> int:
        gone = [k for k, v in self.items.items() if v.get("retain_until") and v["retain_until"] < today.isoformat()]
        for k in gone:
            del self.items[k]
        return len(gone)

    def save(self):
        self.path.write_text("".join(json.dumps(v, ensure_ascii=False) + "\n" for v in self.items.values()))
        self.state_path.write_text(json.dumps(self.state, indent=1))


def questions(caps: list[dict], state: dict, today: dt.date, budget: int) -> list[tuple[dict, str, str]]:
    """(capability, query, why) — priority × staleness, then its own follow-ups and conflicts."""
    def score(c):
        last = state["last"].get(c["id"])
        days = (today - dt.date.fromisoformat(last)).days if last else 30
        return c.get("priority", 1) * min(days, 30)

    out = []
    by_id = {c["id"]: c for c in caps}
    own = [q for q in state["questions"] if not q.get("done")]
    for q in own[: max(1, budget // 2)]:
        if q["capability"] in by_id:
            out.append((by_id[q["capability"]], q["query"], q.get("why", "follow-up")))
            q["done"] = today.isoformat()
    for c in sorted(caps, key=score, reverse=True):
        if len(out) >= budget:
            break
        turn = state.setdefault("turn", {}).get(c["id"], 0)
        qs = c.get("queries") or [c["question"]]
        out.append((c, qs[turn % len(qs)], "scheduled"))
        state["turn"][c["id"]] = turn + 1
    return out


def run(data: Path, gaps: Path, fetch=P.http, env: dict | None = None, tokens: dict | None = None, today: dt.date | None = None, budget: int = 6, observe_top: int = 8) -> dict:
    env = dict(os.environ) if env is None else env
    today = today or dt.date.today()
    tokens = connected_tokens() if tokens is None else tokens
    g = json.loads(gaps.read_text())
    caps = g["capabilities"]
    domains = sorted({c["domain"] for c in caps})
    store = Store(data)
    expired = store.expire(today)
    yt, ig, fb, tt = build_sources(fetch, env, tokens, data / "instagram_hashtags.json")
    obs = P.Observer(env.get("GEMINI_API_KEY") or env.get("GOOGLE_API_KEY"), fetch)
    reports = {n: P.SourceReport(n, False) for n in ("youtube", "instagram", "facebook", "tiktok")}
    problems: list[str] = []
    found: list[tuple[dict, P.Seen]] = []

    plan = questions(caps, store.state, today, budget)
    for cap, query, why in plan:
        batch: list[P.Seen] = []
        if yt.ready:
            try:
                batch += yt.search(query)
                reports["youtube"].ran = True
            except Exception as err:  # noqa: BLE001
                problems.append(f"youtube '{query}': {err}")
        if ig.ready:
            for tag in P.hashtags_for(query)[:1]:
                try:
                    batch += ig.hashtag(tag, today)
                    reports["instagram"].ran = True
                except Exception as err:  # noqa: BLE001
                    problems.append(f"instagram #{tag}: {err}")
        if fb.ready:
            try:
                batch += fb.search_pages(query)
                reports["facebook"].ran = True
            except Exception as err:  # noqa: BLE001
                problems.append(f"facebook '{query}': {err}")
        for s in batch:
            found.append((cap, s))
        store.state["last"][cap["id"]] = today.isoformat()

    # Follow creators it has found useful before (new creators come from observation below).
    for cid, info in list(store.state["creators"].items())[:3]:
        try:
            if info["platform"] == "youtube" and yt.ready:
                found += [(next(c for c in caps if c["id"] == info["capability"]), s) for s in yt.channel_videos(cid, 4)]
            if info["platform"] == "instagram" and ig.ready:
                found += [(next(c for c in caps if c["id"] == info["capability"]), s) for s in ig.creator(cid)]
        except Exception as err:  # noqa: BLE001
            problems.append(f"creator {cid}: {err}")

    # TikTok: links that appeared in anything else it found.
    links = sorted({u for _, s in found for u in P.links_to_tiktok(s.text)})
    if links:
        tk = tt.from_links(links)
        reports["tiktok"].ran = True
        cap0 = found[0][0] if found else caps[0]
        found += [(cap0, s) for s in tk]

    for name in reports:
        reports[name].found = sum(1 for _, s in found if s.platform == name)

    # Observe the most promising new items.
    new = [(c, s) for c, s in found if s.id not in store.items]
    new.sort(key=lambda cs: cs[1].extra.get("likes") or 0, reverse=True)
    notes_by_cap: dict[str, list[dict]] = {}
    observed = 0
    for cap, s in new:
        pol = P.POLICY[s.platform]
        item = {
            "id": s.id,
            "platform": s.platform,
            "url": s.url,
            "title": s.title[:200],
            "creator": s.creator,
            "published": s.published,
            "kind": s.kind,
            "capability": cap["id"],
            "discovered": {"on": today.isoformat(), "via": s.via},
            "observation": None,
            "retention": {"media_stored": False, "rule": pol["retain"]},
            "retain_until": (today + dt.timedelta(days=pol["retain_days"])).isoformat(),
            "training": {"allowed": False, "why": pol["train"]},
        }
        if obs.ready and observed < observe_top:
            try:
                note = obs.observe(s, cap["question"], domains)
                observed += 1
                item["observation"] = {k: note.get(k) for k in ("summary", "techniques", "visual_facts", "domains", "new_domain", "claims", "open_questions", "data_ideas", "relevance", "observed_with")}
                notes_by_cap.setdefault(cap["id"], []).append({**item["observation"], "platform": s.platform})
                for q in (note.get("open_questions") or [])[:2]:
                    store.state["questions"].append({"query": q, "capability": cap["id"], "why": f"raised by {s.id}", "added": today.isoformat()})
                nd = (note.get("new_domain") or "").strip().lower()
                if nd and nd not in domains:
                    d = store.state["proposed_domains"].setdefault(nd, {"seen": 0, "examples": []})
                    d["seen"] += 1
                    d["examples"] = (d["examples"] + [s.url])[-5:]
                if (note.get("relevance") or 0) >= 0.7:
                    key = s.extra.get("channelId") if s.platform == "youtube" else s.creator
                    if key:
                        store.state["creators"][key] = {"platform": s.platform, "capability": cap["id"], "since": today.isoformat()}
                    for h in P.instagram_handles(s.text)[:2]:
                        store.state["creators"].setdefault(h, {"platform": "instagram", "capability": cap["id"], "since": today.isoformat()})
            except Exception as err:  # noqa: BLE001
                problems.append(f"observe {s.id}: {err}")
        store.items[s.id] = item

    comparisons = {}
    for cid, notes in notes_by_cap.items():
        if obs.ready and len(notes) >= 2:
            try:
                comp = obs.compare(cid, notes)
                comparisons[cid] = comp
                for q in comp.get("best_next_queries", [])[:2]:
                    store.state["questions"].append({"query": q, "capability": cid, "why": "comparison gap/conflict", "added": today.isoformat()})
            except Exception as err:  # noqa: BLE001
                problems.append(f"compare {cid}: {err}")

    store.state["questions"] = store.state["questions"][-300:]
    store.state["runs"] = store.state.get("runs", 0) + 1
    store.save()
    briefs = feed_factory(data, store, comparisons, today)
    proposals = propose_domains(data, store)
    report = write_report(data, today, plan, reports, store, notes_by_cap, comparisons, briefs, proposals, problems, expired, obs.ready)
    return {"report": str(report), "sources": {k: vars(v) for k, v in reports.items()}, "observed": observed, "problems": problems}


def feed_factory(data: Path, store: Store, comparisons: dict, today: dt.date) -> list[dict]:
    """What the training factory should collect next, from what research learned. Briefs are
    for consented capture sessions; nothing observed on a platform becomes training data."""
    briefs = []
    for it in store.items.values():
        o = it.get("observation") or {}
        for idea in (o.get("data_ideas") or [])[:2]:
            briefs.append({"capability": it["capability"], "collect": idea, "learned_from": it["url"], "consent_required": True})
    out = data / "factory_briefs.json"
    out.write_text(json.dumps({"updated": today.isoformat(), "briefs": briefs[-100:]}, indent=1))
    return briefs[-100:]


def propose_domains(data: Path, store: Store) -> dict:
    """Domains seen at least twice become proposals (a person adds them to gaps.json)."""
    props = {d: v for d, v in store.state["proposed_domains"].items() if v["seen"] >= 2}
    (data / "gaps.proposed.json").write_text(json.dumps(props, indent=1))
    return props


def write_report(data, today, plan, reports, store, notes_by_cap, comparisons, briefs, proposals, problems, expired, observing) -> Path:
    L = [f"# ISIBUKO platform research — {today.isoformat()}", ""]
    L.append("## Sources this run")
    for r in reports.values():
        L.append(f"- **{r.platform}**: {'ran, ' + str(r.found) + ' found' if r.ran else 'not run — ' + P.POLICY[r.platform]['needs']}")
    if not observing:
        L.append("- **observation**: off — set GEMINI_API_KEY so ISIBUKO can watch and read what it finds.")
    L += ["", "## Questions it pursued"] + [f"- {q} ({c['id']}; {why})" for c, q, why in plan]
    L += ["", "## What it learned"]
    for cid, notes in notes_by_cap.items():
        L.append(f"### {cid}")
        for n in notes[:6]:
            L.append(f"- ({n['platform']}) {n.get('summary', '')}")
            for t in (n.get("techniques") or [])[:3]:
                L.append(f"  - technique: {t}")
        comp = comparisons.get(cid)
        if comp:
            L += [f"- agreements: {'; '.join(comp.get('agreements', [])[:3])}", f"- conflicts: {'; '.join(comp.get('conflicts', [])[:3]) or 'none'}", f"- gaps: {'; '.join(comp.get('gaps', [])[:3])}"]
    if not notes_by_cap:
        L.append("- nothing observed this run")
    L += ["", "## For the training factory (consented capture briefs)"] + ([f"- {b['capability']}: {b['collect']}" for b in briefs[-10:]] or ["- none yet"])
    L += ["", "## Emerging domains (proposed, not yet added)"] + ([f"- {d} (seen {v['seen']}×)" for d, v in proposals.items()] or ["- none"])
    following = store.state["creators"]
    L += ["", f"## Creators it is following up: {len(following)}", f"Questions queued: {sum(1 for q in store.state['questions'] if not q.get('done'))} · items on record: {len(store.items)} · expired by platform rules: {expired}"]
    if problems:
        L += ["", "## Problems"] + [f"- {p}" for p in problems[:15]]
    out = data / "reports" / f"platforms-{today.isoformat()}.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(L) + "\n")
    return out


def matrix(env: dict, tokens: dict) -> str:
    rows = ["| Platform | Discover | Observe | Retain | Train | Needs | Set up here |", "|---|---|---|---|---|---|---|"]
    set_up = {
        "youtube": bool(env.get("YOUTUBE_API_KEY") or tokens.get("youtube")),
        "instagram": bool((tokens.get("facebook") or env.get("META_USER_TOKEN")) and env.get("INSTAGRAM_BUSINESS_ID")),
        "facebook": bool((tokens.get("facebook") or env.get("META_USER_TOKEN")) and env.get("FACEBOOK_PPCA_APPROVED") == "1"),
        "tiktok": True,
    }
    for p, pol in P.POLICY.items():
        rows.append(f"| {p} | {pol['discover']} | {pol['observe']} | {pol['retain']} | {pol['train']} | {pol['needs']} | {'yes' if set_up[p] else 'no'} |")
    return "\n".join(rows)


def main(argv=None):
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--data", default="research-data")
    r.add_argument("--gaps", default=str(HERE / "gaps.json"))
    r.add_argument("--budget", type=int, default=6)
    sub.add_parser("matrix")
    a = ap.parse_args(argv)
    if a.cmd == "matrix":
        print(matrix(dict(os.environ), connected_tokens()))
    else:
        print(json.dumps(run(Path(a.data), Path(a.gaps), budget=a.budget), indent=1))


if __name__ == "__main__":
    main()
