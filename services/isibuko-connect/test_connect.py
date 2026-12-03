import json
import os
import tempfile
import threading
import time
import unittest
import urllib.parse
import urllib.request
from pathlib import Path

os.environ["ISIBUKO_CONNECT_HOME"] = tempfile.mkdtemp()
os.environ["ISIBUKO_REDIRECT_PORT"] = "8799"
import connect as C  # noqa: E402


def fake_api(method, url, headers=None, body=None):
    u = urllib.parse.urlparse(url)
    if "oauth2.googleapis.com/token" in url:
        return {"access_token": "g-access", "refresh_token": "g-refresh", "expires_in": 3600, "scope": "youtube.readonly"}
    if "youtube/v3/channels" in url:
        return {"items": [{"contentDetails": {"relatedPlaylists": {"uploads": "UU1"}}}]}
    if "youtube/v3/playlistItems" in url:
        return {"items": [{"snippet": {"title": "My braids tutorial", "publishedAt": "2026-11-01", "resourceId": {"videoId": "own1"}}}]}
    if "youtube/v3/videos" in url:
        return {"items": [{"id": "liked1", "snippet": {"title": "Silk press demo", "publishedAt": "2026-10-01", "channelTitle": "Salon X"}}]}
    if "youtube/v3/subscriptions" in url:
        return {"items": [{"snippet": {"title": "Wig Academy", "publishedAt": "2025-01-01", "resourceId": {"channelId": "UCabc"}}}]}
    if "graph.instagram.com" in u.netloc and "/me/media" in u.path:
        return {"data": [{"id": "ig1", "caption": "New bob install", "media_type": "IMAGE", "media_url": "https://cdn.example/ig1.jpg", "permalink": "https://instagram.com/p/x", "timestamp": "2026-11-20"}]}
    if "open.tiktokapis.com/v2/video/list" in url:
        return {"data": {"videos": [{"id": "tt1", "title": "Knotless braids", "share_url": "https://tiktok.com/@me/video/tt1", "embed_link": "https://tiktok.com/embed/tt1", "create_time": 1764000000}]}}
    raise AssertionError(url)


class VaultTests(unittest.TestCase):
    def test_tokens_are_encrypted_at_rest(self):
        v = C.Vault()
        v.put("youtube", {"access_token": "super-secret-token"})
        raw = v.path.read_bytes()
        self.assertNotIn(b"super-secret", raw)
        self.assertEqual(v.get("youtube")["access_token"], "super-secret-token")
        self.assertEqual(oct(v.path.stat().st_mode)[-3:], "600")
        v.forget("youtube")
        self.assertIsNone(v.get("youtube"))


class LoginTests(unittest.TestCase):
    def test_pkce_login_round_trip(self):
        os.environ["GOOGLE_CLIENT_ID"] = "cid"
        os.environ["GOOGLE_CLIENT_SECRET"] = "sec"
        seen = {}

        def browser(url):
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(url).query))
            seen.update(q)

            def hit():
                time.sleep(0.2)
                urllib.request.urlopen(f"{C.REDIRECT}?code=abc&state={q['state']}").read()

            threading.Thread(target=hit, daemon=True).start()

        orig = C.http
        C.http = fake_api
        try:
            out = C.login("youtube", C.Vault(), open_browser=browser)
        finally:
            C.http = orig
        self.assertEqual(seen["code_challenge_method"], "S256")
        self.assertIn("youtube.readonly", seen["scope"])
        self.assertEqual(out["provider"], "youtube")
        self.assertEqual(C.Vault().get("youtube")["refresh_token"], "g-refresh")

    def test_forged_state_is_rejected(self):
        os.environ["INSTAGRAM_APP_ID"] = "a"
        os.environ["INSTAGRAM_APP_SECRET"] = "b"

        def browser(url):
            def hit():
                time.sleep(0.2)
                urllib.request.urlopen(f"{C.REDIRECT}?code=abc&state=forged").read()

            threading.Thread(target=hit, daemon=True).start()

        with self.assertRaises(SystemExit):
            C.login("instagram", C.Vault(), open_browser=browser)


class SyncTests(unittest.TestCase):
    def test_sync_respects_what_each_platform_allows(self):
        v = C.Vault()
        far = int(time.time()) + 10_000
        for p in ("youtube", "instagram", "tiktok"):
            v.put(p, {"access_token": f"{p}-tok", "expires_at": far})
        out = Path(tempfile.mkdtemp())
        summary = C.sync(out, v, fetch=fake_api, download=False)
        self.assertTrue(all("error" not in s for s in summary.values()), summary)
        recs = {r["id"]: r for r in map(json.loads, (out / "records.jsonl").read_text().splitlines())}
        # other people's YouTube videos: view only, never a file, deleted within 30 days
        liked = recs["youtube:liked1"]
        self.assertEqual(liked["use"], "view-only")
        self.assertIsNone(liked["media_url"])
        self.assertIsNotNone(liked["expires"])
        # your own uploads: owned, but training still needs consent + scope confirmation
        own = recs["youtube:own1"]
        self.assertEqual(own["use"], "owned-needs-consent-check")
        self.assertIsNone(own["rights"]["agreementScope"])
        # Instagram own posts: media file available
        self.assertEqual(recs["instagram:ig1"]["media_url"], "https://cdn.example/ig1.jpg")
        # TikTok: own, but no file from the API
        self.assertIsNone(recs["tiktok:tt1"]["media_url"])
        self.assertTrue((out / "audit.log").exists())

    def test_expired_google_token_is_refreshed(self):
        v = C.Vault()
        v.put("youtube", {"access_token": "old", "refresh_token": "r", "expires_at": int(time.time()) - 10})
        tok = C.access_token("youtube", v, fetch=fake_api)
        self.assertEqual(tok, "g-access")


if __name__ == "__main__":
    unittest.main()
