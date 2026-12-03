"""SIMULATED platform responses: these tests prove ISIBUKO's logic (budgets, policies,
observation, comparison, follow-ups, expiry), not that a live platform accepted the calls."""
import base64
import datetime as dt
import json
import tempfile
import unittest
import urllib.parse
from pathlib import Path

import discover as D
import platforms as P

GAPS = Path(__file__).parent / "gaps.json"
CALLS: list[str] = []


def gemini_reply(obj):
    return json.dumps({"steps": [{"type": "model_output", "content": [{"type": "text", "text": json.dumps(obj)}]}]}).encode()


def fake(method, url, headers=None, body=None):
    CALLS.append(url)
    u = urllib.parse.urlparse(url)
    q = dict(urllib.parse.parse_qsl(u.query))
    if "youtube/v3/search" in url:
        if "channelId" in q:
            return json.dumps({"items": [{"id": {"videoId": "follow1"}, "snippet": {"title": "Follow-up video", "description": "", "channelTitle": "Coil Lab", "publishedAt": "2026-12-01"}}]}).encode()
        return json.dumps({"items": [
            {"id": {"videoId": f"v-{q['q'][:6]}"}, "snippet": {"title": f"How to: {q['q']}", "description": "Full demo. Also on TikTok: https://www.tiktok.com/@coillab/video/7300000000000000001 and IG @coil.lab", "channelTitle": "Coil Lab", "channelId": "UCcoil", "publishedAt": "2026-11-20"}},
        ]}).encode()
    if "ig_hashtag_search" in url:
        return json.dumps({"data": [{"id": f"h-{q['q']}"}]}).encode()
    if "/top_media" in url:
        return json.dumps({"data": [{"id": "ig9", "caption": "Knotless install, 6 hours #knotless", "media_type": "IMAGE", "media_url": "https://cdn.example/ig9.jpg", "permalink": "https://www.instagram.com/p/ig9", "timestamp": "2026-11-30", "like_count": 900}]}).encode()
    if url.startswith("https://cdn.example/"):
        return b"\xff\xd8fakejpeg"
    if "tiktok.com/oembed" in url:
        return json.dumps({"title": "Coil definition in 60s", "author_name": "coillab", "thumbnail_url": "https://cdn.example/tt.jpg", "html": "<blockquote>"}).encode()
    if "generativelanguage" in url:
        req = json.loads(body)
        text = req["input"][0]["text"]
        if text.startswith("Compare"):
            return gemini_reply({"agreements": ["Section in small parts"], "conflicts": ["[0] vs [1] on drying time"], "gaps": ["Low light?"], "best_next_queries": ["coily hair segmentation low light"]})
        kinds = [p["type"] for p in req["input"][1:]]
        return gemini_reply({
            "summary": "Shows sectioning and edge definition.",
            "techniques": ["sections of 2 cm", "comb-coil the edges"],
            "visual_facts": ["coils clump in 1 cm groups", "sheen highlights on curl crowns"],
            "domains": ["hair"],
            "new_domain": "hair accessories" if "tiktok" in text.lower() or kinds else "",
            "claims": ["takes 6 hours"],
            "open_questions": ["coil clump size by texture"],
            "data_ideas": ["consented close-ups of coil clumps under 3 lighting setups"],
            "relevance": 0.8,
        })
    raise AssertionError(url)


class Discovery(unittest.TestCase):
    def setUp(self):
        CALLS.clear()
        self.data = Path(tempfile.mkdtemp())
        self.env = {"YOUTUBE_API_KEY": "k", "GEMINI_API_KEY": "g", "META_USER_TOKEN": "m", "INSTAGRAM_BUSINESS_ID": "1784"}

    def test_platform_wide_cycle(self):
        out = D.run(self.data, GAPS, fetch=fake, env=self.env, tokens={}, today=dt.date(2026, 12, 3), budget=3)
        src = out["sources"]
        self.assertTrue(src["youtube"]["ran"] and src["youtube"]["found"] >= 3)  # searched across the platform
        self.assertTrue(src["instagram"]["ran"])                                   # public hashtag media
        self.assertTrue(src["tiktok"]["ran"])                                      # link found inside a YouTube description
        self.assertFalse(src["facebook"]["ran"])                                   # not approved -> not run, and said so
        items = [json.loads(l) for l in (self.data / "observations.jsonl").read_text().splitlines()]
        yt = next(i for i in items if i["platform"] == "youtube" and i["observation"])
        self.assertEqual(yt["observation"]["observed_with"], "gemini:gemini-3.5-flash:youtube-url")
        ig = next(i for i in items if i["platform"] == "instagram")
        self.assertIn("in-memory-media", ig["observation"]["observed_with"])
        for i in items:  # four operations, separately recorded
            self.assertFalse(i["retention"]["media_stored"])
            self.assertFalse(i["training"]["allowed"])
            self.assertIn("via", i["discovered"])
        self.assertFalse(any(f.suffix in (".jpg", ".mp4") for f in self.data.rglob("*")))  # no media on disk
        report = Path(out["report"]).read_text()
        self.assertIn("facebook**: not run", report)
        self.assertIn("conflicts:", report)
        state = json.loads((self.data / "discovery_state.json").read_text())
        self.assertIn("UCcoil", state["creators"])                              # new creator to follow
        self.assertIn("coil.lab", state["creators"])                            # handle seen in a description
        self.assertTrue(any(q["why"] == "comparison gap/conflict" for q in state["questions"]))
        briefs = json.loads((self.data / "factory_briefs.json").read_text())["briefs"]
        self.assertTrue(briefs and all(b["consent_required"] for b in briefs))

    def test_follow_ups_creators_and_emerging_domains_next_run(self):
        D.run(self.data, GAPS, fetch=fake, env=self.env, tokens={}, today=dt.date(2026, 12, 3), budget=3)
        CALLS.clear()
        D.run(self.data, GAPS, fetch=fake, env=self.env, tokens={}, today=dt.date(2026, 12, 4), budget=3)
        self.assertTrue(any("channelId=UCcoil" in c for c in CALLS))  # it follows the creator it found
        self.assertTrue(any("coil+clump+size" in c or "coil%20clump" in c or "coil+clump" in c for c in CALLS))  # its own question
        props = json.loads((self.data / "gaps.proposed.json").read_text())
        self.assertIn("hair accessories", props)  # a category nobody hardcoded

    def test_instagram_budget_and_expiry(self):
        ig = P.Instagram(fake, token="m", ig_user="1784", ledger=self.data / "ledger.json")
        day = dt.date(2026, 12, 3)
        for i in range(30):
            ig.hashtag(f"tag{i}", day)
        with self.assertRaises(RuntimeError):
            ig.hashtag("onemore", day)
        ig.hashtag("tag3", day)  # re-querying a tag in the window costs nothing
        self.assertEqual(ig.budget_left(day + dt.timedelta(days=7))[0], 30)
        D.run(self.data, GAPS, fetch=fake, env=self.env, tokens={}, today=day, budget=2)
        D.run(self.data, GAPS, fetch=fake, env={**self.env, "YOUTUBE_API_KEY": "", "INSTAGRAM_BUSINESS_ID": ""}, tokens={}, today=day + dt.timedelta(days=31), budget=1)
        items = [json.loads(l) for l in (self.data / "observations.jsonl").read_text().splitlines() if l.strip()]
        self.assertFalse(any(i["platform"] == "youtube" for i in items))  # YouTube API data gone after 30 days

    def test_matrix_reports_honestly(self):
        m = D.matrix({}, {})
        self.assertIn("| youtube |", m)
        self.assertIn("| no |", m)
        self.assertIn("non-commercial academic", m)


if __name__ == "__main__":
    unittest.main()
