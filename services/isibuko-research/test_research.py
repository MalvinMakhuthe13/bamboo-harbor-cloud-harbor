import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

import research as R

ARXIV = b"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
 <entry><id>http://arxiv.org/abs/2611.01234v1</id><published>2026-11-20T00:00:00Z</published>
  <title>Real-time hair segmentation for coily and curly textures on mobile</title>
  <summary>We present a mobile hair segmentation network that runs in real-time. It handles braids and locs. Code is released.</summary></entry>
 <entry><id>http://arxiv.org/abs/2611.09999v1</id><published>2026-11-21T00:00:00Z</published>
  <title>A survey of galaxy rotation curves</title><summary>Astronomy only.</summary></entry>
</feed>"""

GITHUB = json.dumps({"items": [
    {"id": 1, "html_url": "https://github.com/a/hairseg", "full_name": "a/hairseg", "description": "Real-time hair segmentation on mobile", "license": {"spdx_id": "Apache-2.0"}, "stargazers_count": 900, "pushed_at": "2026-11-25T00:00:00Z"},
    {"id": 2, "html_url": "https://github.com/b/vton", "full_name": "b/vton", "description": "virtual try-on diffusion, CC BY-NC-SA 4.0", "license": {"spdx_id": "NOASSERTION"}, "stargazers_count": 3000, "pushed_at": "2026-11-25T00:00:00Z"},
    {"id": 3, "html_url": "https://github.com/c/gpl", "full_name": "c/gplseg", "description": "hair segmentation mobile", "license": {"spdx_id": "GPL-3.0"}, "stargazers_count": 10, "pushed_at": "2026-11-25T00:00:00Z"},
]}).encode()

YOUTUBE = json.dumps({"items": [{"id": {"videoId": "abc123"}, "snippet": {"title": "Hair segmentation real-time demo mobile", "description": "hair segmentation on mobile", "publishedAt": "2026-11-01T00:00:00Z", "channelTitle": "Lab"}}]}).encode()


def fake_fetch(url, headers):
    if "arxiv.org" in url:
        return ARXIV
    if "api.github.com" in url:
        return GITHUB
    if "googleapis.com/youtube" in url:
        return YOUTUBE
    raise AssertionError(url)


class Licences(unittest.TestCase):
    def test_classes(self):
        self.assertEqual(R.licence_class("MIT")["class"], "green")
        self.assertEqual(R.licence_class("Apache-2.0")["class"], "green")
        self.assertEqual(R.licence_class("GPL-3.0")["class"], "yellow")
        self.assertEqual(R.licence_class("CC-BY-NC-4.0")["class"], "red")
        self.assertEqual(R.licence_class(None)["class"], "red")
        # a "permissive" code licence with non-commercial words in the description is red
        self.assertEqual(R.licence_class("MIT", "weights are for non-commercial research only")["class"], "red")


class Cycle(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.gaps = Path(R.__file__).parent / "gaps.json"
        self.env = {"ARXIV_PAUSE": "0", "YOUTUBE_API_KEY": "k", "MIN_RELEVANCE": "0.2"}

    def test_run_learns_gates_and_reports(self):
        report = R.run(self.tmp, self.gaps, fetch=fake_fetch, env=self.env, today=dt.date(2026, 12, 3), budget=2)
        items = [json.loads(l) for l in (self.tmp / "knowledge.jsonl").read_text().splitlines()]
        titles = {i["title"] for i in items}
        self.assertIn("a/hairseg", titles)
        self.assertNotIn("A survey of galaxy rotation curves", titles)  # irrelevant findings are dropped
        by = {i["title"]: i for i in items}
        self.assertEqual(by["a/hairseg"]["licence"]["class"], "green")
        # off-topic for today's capabilities: a try-on repo is not kept under hair research
        self.assertNotIn("b/vton", by)
        yt = [i for i in items if i["source"] == "youtube"][0]
        self.assertEqual(yt["expires"], "2027-01-02")  # YouTube data kept 30 days at most
        text = report.read_text()
        self.assertIn("Ready to try (permissive licence)", text)
        self.assertIn("a/hairseg", text)
        self.assertIn("Keep it only if it beats the current ISIBUKO baseline", text)
        # provenance on every item
        for i in items:
            for k in ("url", "found", "source", "licence", "extractor", "query", "capability"):
                self.assertIn(k, i)

    def test_no_duplicates_and_expiry(self):
        R.run(self.tmp, self.gaps, fetch=fake_fetch, env=self.env, today=dt.date(2026, 12, 3), budget=2)
        R.run(self.tmp, self.gaps, fetch=fake_fetch, env=self.env, today=dt.date(2026, 12, 4), budget=13)
        items = [json.loads(l) for l in (self.tmp / "knowledge.jsonl").read_text().splitlines()]
        ids = [i["id"] for i in items]
        self.assertEqual(len(ids), len(set(ids)))  # never stored twice
        by = {i["title"]: i for i in items}
        self.assertEqual(by["a/hairseg"]["found"], "2026-12-03")  # first sighting kept
        self.assertEqual(by["b/vton"]["licence"]["class"], "red")  # found under garment try-on, non-commercial
        R.run(self.tmp, self.gaps, fetch=fake_fetch, env={**self.env, "YOUTUBE_API_KEY": ""}, today=dt.date(2027, 1, 10), budget=1)
        items = [json.loads(l) for l in (self.tmp / "knowledge.jsonl").read_text().splitlines()]
        self.assertFalse(any(i["source"] == "youtube" for i in items))

    def test_failures_never_stop_the_run(self):
        def broken(url, headers):
            raise OSError("network down")

        report = R.run(self.tmp, self.gaps, fetch=broken, env=self.env, today=dt.date(2026, 12, 3), budget=2)
        self.assertIn("## Problems", report.read_text())


class Planning(unittest.TestCase):
    def test_priority_staleness_and_curiosity(self):
        caps = json.loads((Path(R.__file__).parent / "gaps.json").read_text())["capabilities"]
        today = dt.date(2026, 12, 3)
        state = {"last_studied": {c["id"]: today.isoformat() for c in caps}, "curiosity": [{"query": "coily hair matting dataset", "capability": "hair-segmentation"}]}
        state["last_studied"]["garment-tryon"] = "2026-11-01"
        picks = R.plan(caps, state, today, budget=3)
        ids = [c["id"] for c, _ in picks]
        self.assertEqual(ids[0], "garment-tryon")  # stale + high priority first
        self.assertIn(("hair-segmentation", "coily hair matting dataset"), [(c["id"], q) for c, q in picks])
        self.assertTrue(state["curiosity"][0].get("done"))
        # queries rotate between runs
        again = R.plan(caps, {**state, "last_studied": {}}, today, budget=20)
        self.assertGreater(len({q for _, q in again}), 5)


if __name__ == "__main__":
    unittest.main()
