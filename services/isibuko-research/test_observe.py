"""SIMULATED platform and Gemini responses. These tests check ISIBUKO's own logic (curiosity,
six-stage ledger, memory links, gap detection, proposals, adapters' refusals); they are not
evidence that any live platform was reached."""
import datetime as dt
import json
import tempfile
import unittest
import urllib.parse
from pathlib import Path

import observe as O

GAPS = Path(__file__).parent / "gaps.json"
CALLS = []


def gem(obj):
    return json.dumps({"steps": [{"type": "model_output", "content": [{"type": "text", "text": json.dumps(obj)}]}]}).encode()


def fake(method, url, headers=None, body=None):
    CALLS.append(url)
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(url).query))
    if "youtube/v3/search" in url:
        if "channelId" in q:
            return json.dumps({"items": [{"id": {"videoId": "chan-new"}, "snippet": {"title": "Lace melting with skin-tone tint", "description": "lace wig hairline tint", "channelTitle": "Lace Lab", "channelId": "UClace", "publishedAt": "2026-12-01"}}]}).encode()
        return json.dumps({"items": [
            {"id": {"videoId": "v1"}, "snippet": {"title": "Melting a lace frontal hairline", "description": "wig hairline lace tint bleach knots. Also https://www.tiktok.com/@lacelab/video/7300000000000000002", "channelTitle": "Lace Lab", "channelId": "UClace", "publishedAt": "2026-11-20"}},
            {"id": {"videoId": "v2"}, "snippet": {"title": "Cooking pasta", "description": "kitchen recipe", "channelTitle": "Chef", "channelId": "UCchef", "publishedAt": "2026-11-20"}},
        ]}).encode()
    if "youtube/v3/videos" in url and q.get("chart") == "mostPopular":
        return json.dumps({"items": [{"id": "p1", "snippet": {"title": "Silk press on 4C hair, before and after", "description": "hair straight silk press heat", "channelTitle": "Salon ZA", "channelId": "UCza", "publishedAt": "2026-12-02"}}]}).encode()
    if "tiktok.com/oembed" in url:
        return json.dumps({"title": "Lace tint in 30s", "author_name": "lacelab", "thumbnail_url": "https://cdn.example/t.jpg"}).encode()
    if url.startswith("https://cdn.example/"):
        return b"jpeg"
    if "generativelanguage" in url:
        req = json.loads(body)
        uri = next((p.get("uri") for p in req["input"] if p.get("uri")), "")
        return gem({
            "summary": f"Demonstrates bleaching lace knots and tinting lace to the skin tone ({uri[-2:]}).",
            "steps": ["00:12 bleach applied to knots", "01:40 lace tinted with foundation", "03:05 edges laid with gel"],
            "techniques": ["bleach the lace knots so the hairline looks like scalp", "tint the lace to match the wearer's skin tone"],
            "visual_facts": ["individual hairs emerge from a skin-coloured base", "baby hairs curve along the edge"],
            "domains": ["hair"],
            "new_domain": "",
            "claims": ["knots bleached for 10 minutes"],
            "open_questions": ["how to render baby hairs on a live hairline"],
            "data_ideas": ["consented close-ups of lace hairlines on different skin tones"],
            "relevance": 0.9,
        })
    raise AssertionError(url)


class ObservationSession(unittest.TestCase):
    def setUp(self):
        CALLS.clear()
        self.data = Path(tempfile.mkdtemp())
        self.env = {"YOUTUBE_API_KEY": "k", "GEMINI_API_KEY": "g"}

    def session(self, day=dt.date(2026, 12, 3), env=None, inbox=()):
        s = O.Session(self.data, GAPS, fetch=fake, env=self.env if env is None else env, tokens={}, today=day)
        s.seed(list(inbox))
        return s, s.run(watch_budget=5)

    def test_end_to_end_logic(self):
        s, out = self.session(inbox=["https://youtu.be/sharedX1"])
        led = out["ledger"]
        self.assertGreaterEqual(led["1 discovered"], 3)
        self.assertGreaterEqual(led["2 viewed"], 3)
        self.assertEqual(led["2 viewed"], led["3 analysed"])
        self.assertEqual(led.get("5 dataset-authorised", 0), 0)
        self.assertEqual(led.get("6 training-authorised", 0), 0)
        # the pasta video was scrolled past, not watched
        self.assertFalse(any("v2" in u and "generativelanguage" in u for u in CALLS))
        report = Path(out["report"]).read_text()
        self.assertIn("Automated app/website browsing: not permitted", report)
        self.assertIn("01:40 lace tinted with foundation", report)               # it understood the steps
        self.assertIn("can't reproduce yet", report)                             # lace tinting isn't in the inventory
        self.assertIn("raised while watching", report)                           # its own next question
        mem = [json.loads(l) for l in (self.data / "observation_memory.jsonl").read_text().splitlines()]
        self.assertTrue(any(m["links"] for m in mem))                            # later findings link to earlier ones
        self.assertTrue(all(m["media_stored"] is False for m in mem))
        props = json.loads((self.data / "factory_proposals.json").read_text())["proposals"]
        self.assertTrue(props and "authorised data" in props[0]["status"])
        self.assertIn("UClace", json.loads((self.data / "observation_state.json").read_text())["creators"])

    def test_next_session_continues_its_own_curiosity(self):
        self.session()
        CALLS.clear()
        self.session(day=dt.date(2026, 12, 4))
        self.assertTrue(any("channelId=UClace" in c for c in CALLS))              # follows the creator it chose
        self.assertTrue(any("baby+hairs" in c for c in CALLS))                     # chases its own question

    def test_without_keys_it_says_so_and_watches_nothing(self):
        s, out = self.session(env={})
        self.assertEqual(out["watched"], 0)
        self.assertIn("YOUTUBE_API_KEY", Path(out["report"]).read_text())

    def test_every_adapter_refuses_ui_automation(self):
        for name, a in O.adapters({}, {}).items():
            self.assertFalse(a.ui_browsing["allowed"], name)
            self.assertTrue(a.ui_browsing["clause"])


if __name__ == "__main__":
    unittest.main()
