"""
ISIBUKO account connectors: your YouTube, Instagram, Facebook and TikTok accounts, through each
platform's official login and API, with the tokens encrypted on your machine.

    python connect.py setup                      # prints what to register on each platform
    python connect.py login youtube              # opens the platform's consent page in your browser
    python connect.py sync --out ../isibuko-factory/factory-home/intake
    python connect.py status | forget <provider>
    python connect.py ig-id                      # the Instagram account id used for hashtag search

What each connector can lawfully do (and nothing more):

  YouTube    your subscriptions, liked videos, playlists and your own uploads, as metadata +
             embed links (YouTube API terms: no downloading, cached data refreshed or deleted
             within 30 days). Your own uploads' original files come from YouTube Studio /
             Google Takeout, dropped into the intake folder.
  Instagram  your professional account's own posts (photos, reels, carousels) including the
             media files; requires an Instagram professional (business/creator) account.
  Facebook   posts and videos of Pages you manage, including media files.
  TikTok     your own public videos as metadata + embed links (TikTok's Display API gives no
             file download); upload originals yourself if you want them for training.

Other people's content is never downloaded. Everything synced lands in the intake as
"view only" or "owned, needs consent check" — the training factory's rights gate decides
what may ever be trained on (people appearing in your own posts must have consented).
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import http.server as httpserver
import json
import os
import secrets
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HOME = Path(os.environ.get("ISIBUKO_CONNECT_HOME", Path.home() / ".isibuko-connect"))
REDIRECT_PORT = int(os.environ.get("ISIBUKO_REDIRECT_PORT", "8765"))
REDIRECT = f"http://127.0.0.1:{REDIRECT_PORT}/callback"
GRAPH = os.environ.get("META_GRAPH_VERSION", "v26.0")
UA = "ISIBUKO-connect/1.0"

PROVIDERS = {
    "youtube": {
        "auth": "https://accounts.google.com/o/oauth2/v2/auth",
        "token": "https://oauth2.googleapis.com/token",
        "scopes": ["https://www.googleapis.com/auth/youtube.readonly"],
        "client_id_env": "GOOGLE_CLIENT_ID",
        "client_secret_env": "GOOGLE_CLIENT_SECRET",
        "pkce": True,
        "extra": {"access_type": "offline", "prompt": "consent"},
        "register": "Google Cloud console → APIs & Services: enable 'YouTube Data API v3', create an OAuth client of type 'Desktop app'.",
    },
    "instagram": {
        "auth": "https://www.instagram.com/oauth/authorize",
        "token": "https://api.instagram.com/oauth/access_token",
        "scopes": ["instagram_business_basic"],
        "client_id_env": "INSTAGRAM_APP_ID",
        "client_secret_env": "INSTAGRAM_APP_SECRET",
        "pkce": False,
        "scope_sep": ",",
        "register": "Meta for Developers → create an app with 'Instagram API with Instagram login'; add the redirect URI. Your Instagram must be a professional account.",
    },
    "facebook": {
        "auth": f"https://www.facebook.com/{GRAPH}/dialog/oauth",
        "token": f"https://graph.facebook.com/{GRAPH}/oauth/access_token",
        # instagram_basic: Instagram hashtag search + Business Discovery (platform-wide public
        # content) once Meta approves 'Instagram Public Content Access' in App Review.
        "scopes": ["pages_show_list", "pages_read_engagement", "pages_read_user_content", "instagram_basic"],
        "client_id_env": "FACEBOOK_APP_ID",
        "client_secret_env": "FACEBOOK_APP_SECRET",
        "pkce": False,
        "scope_sep": ",",
        "register": "Meta for Developers → app with Facebook Login; add the redirect URI; you must manage the Pages you sync.",
    },
    "tiktok": {
        "auth": "https://www.tiktok.com/v2/auth/authorize/",
        "token": "https://open.tiktokapis.com/v2/oauth/token/",
        "scopes": ["user.info.basic", "video.list"],
        "client_id_env": "TIKTOK_CLIENT_KEY",
        "client_secret_env": "TIKTOK_CLIENT_SECRET",
        "client_id_param": "client_key",
        "pkce": True,
        "scope_sep": ",",
        "register": "TikTok for Developers → app with Login Kit + Display API (scopes user.info.basic, video.list); add the redirect URI.",
    },
}


# ---------------------------------------------------------------- encrypted token vault

class Vault:
    """Tokens encrypted with AES-256-GCM. The key comes from ISIBUKO_VAULT_KEY (base64, 32
    bytes) or a key file only your user can read. Tokens are never printed or logged."""

    def __init__(self, home: Path = HOME):
        self.home = home
        home.mkdir(parents=True, exist_ok=True)
        os.chmod(home, 0o700)
        self.path = home / "tokens.enc"
        self.key = self._key()

    def _key(self) -> bytes:
        env = os.environ.get("ISIBUKO_VAULT_KEY")
        if env:
            k = base64.b64decode(env)
            if len(k) != 32:
                raise SystemExit("ISIBUKO_VAULT_KEY must be 32 bytes, base64.")
            return k
        kp = self.home / "vault.key"
        if not kp.exists():
            kp.write_bytes(base64.b64encode(AESGCM.generate_key(bit_length=256)))
            os.chmod(kp, 0o600)
        return base64.b64decode(kp.read_bytes())

    def read(self) -> dict:
        if not self.path.exists():
            return {}
        raw = self.path.read_bytes()
        return json.loads(AESGCM(self.key).decrypt(raw[:12], raw[12:], b"isibuko-tokens"))

    def write(self, data: dict):
        nonce = secrets.token_bytes(12)
        blob = nonce + AESGCM(self.key).encrypt(nonce, json.dumps(data).encode(), b"isibuko-tokens")
        tmp = self.path.with_suffix(".tmp")
        tmp.write_bytes(blob)
        os.chmod(tmp, 0o600)
        tmp.replace(self.path)

    def put(self, provider: str, token: dict):
        d = self.read()
        d[provider] = {**token, "saved": int(time.time())}
        self.write(d)

    def get(self, provider: str) -> dict | None:
        return self.read().get(provider)

    def forget(self, provider: str):
        d = self.read()
        d.pop(provider, None)
        self.write(d)


# ---------------------------------------------------------------- HTTP

def http(method: str, url: str, headers: dict | None = None, body: bytes | None = None) -> dict:
    req = urllib.request.Request(url, data=body, headers={"User-Agent": UA, **(headers or {})}, method=method)
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read() or b"{}")


def form(d: dict) -> bytes:
    return urllib.parse.urlencode(d).encode()


# ---------------------------------------------------------------- login (authorization code + PKCE on a loopback port)

def login(provider: str, vault: Vault, open_browser=webbrowser.open) -> dict:
    p = PROVIDERS[provider]
    cid = os.environ.get(p["client_id_env"])
    secret = os.environ.get(p["client_secret_env"])
    if not cid or not secret:
        raise SystemExit(f"Set {p['client_id_env']} and {p['client_secret_env']} first. {p['register']}")
    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(64)
    params = {
        p.get("client_id_param", "client_id"): cid,
        "redirect_uri": REDIRECT,
        "response_type": "code",
        "scope": p.get("scope_sep", " ").join(p["scopes"]),
        "state": state,
        **p.get("extra", {}),
    }
    if p["pkce"]:
        params["code_challenge"] = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        params["code_challenge_method"] = "S256"
    got: dict = {}

    class H(httpserver.BaseHTTPRequestHandler):
        def do_GET(self):
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
            got.update(q)
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(b"<h2>ISIBUKO is connected. You can close this tab.</h2>")

        def log_message(self, *a):
            pass

    srv = httpserver.HTTPServer(("127.0.0.1", REDIRECT_PORT), H)
    th = threading.Thread(target=srv.handle_request, daemon=True)
    th.start()
    open_browser(p["auth"] + "?" + urllib.parse.urlencode(params))
    th.join(timeout=300)
    srv.server_close()
    if got.get("state") != state:
        raise SystemExit("Login cancelled or the security check failed.")
    if "code" not in got:
        raise SystemExit(f"The platform said: {got.get('error_description') or got.get('error') or 'no code'}")
    code = got["code"].split("#")[0]
    tok = exchange(provider, cid, secret, code, verifier)
    vault.put(provider, tok)
    return {"provider": provider, "scopes": tok.get("scope", ""), "expires_at": tok.get("expires_at")}


def exchange(provider: str, cid: str, secret: str, code: str, verifier: str) -> dict:
    p = PROVIDERS[provider]
    body = {p.get("client_id_param", "client_id"): cid, "client_secret": secret, "code": code, "grant_type": "authorization_code", "redirect_uri": REDIRECT}
    if p["pkce"]:
        body["code_verifier"] = verifier
    tok = http("POST", p["token"], {"Content-Type": "application/x-www-form-urlencoded"}, form(body))
    if provider == "instagram":  # 1-hour token -> 60-day token
        long = http("GET", "https://graph.instagram.com/access_token?" + urllib.parse.urlencode({"grant_type": "ig_exchange_token", "client_secret": secret, "access_token": tok["access_token"]}))
        tok = {**tok, **long}
    if provider == "facebook":
        long = http("GET", f"https://graph.facebook.com/{GRAPH}/oauth/access_token?" + urllib.parse.urlencode({"grant_type": "fb_exchange_token", "client_id": cid, "client_secret": secret, "fb_exchange_token": tok["access_token"]}))
        tok = {**tok, **long}
    if "expires_in" in tok:
        tok["expires_at"] = int(time.time()) + int(tok["expires_in"])
    return tok


def access_token(provider: str, vault: Vault, fetch=http) -> str:
    """A valid access token, refreshed when it is about to expire."""
    t = vault.get(provider)
    if not t:
        raise SystemExit(f"Not connected to {provider}. Run: python connect.py login {provider}")
    if t.get("expires_at") and t["expires_at"] - time.time() < 300:
        p = PROVIDERS[provider]
        cid, secret = os.environ.get(p["client_id_env"], ""), os.environ.get(p["client_secret_env"], "")
        if provider == "instagram":
            new = fetch("GET", "https://graph.instagram.com/refresh_access_token?" + urllib.parse.urlencode({"grant_type": "ig_refresh_token", "access_token": t["access_token"]}))
        elif t.get("refresh_token"):
            body = {p.get("client_id_param", "client_id"): cid, "client_secret": secret, "grant_type": "refresh_token", "refresh_token": t["refresh_token"]}
            new = fetch("POST", p["token"], {"Content-Type": "application/x-www-form-urlencoded"}, form(body))
        else:
            raise SystemExit(f"The {provider} login has expired. Run: python connect.py login {provider}")
        t = {**t, **new}
        if "expires_in" in new:
            t["expires_at"] = int(time.time()) + int(new["expires_in"])
        vault.put(provider, t)
    return t["access_token"]


# ---------------------------------------------------------------- sync -> intake records

def record(provider: str, ext_id: str, *, kind: str, url: str, title: str, created: str, owned: bool, media_url: str | None = None, embed: str | None = None, extra: dict | None = None) -> dict:
    """One intake record. 'owned' content may become training data after the consent check;
    anything else is view-only knowledge and is never downloaded."""
    return {
        "id": f"{provider}:{ext_id}",
        "provider": provider,
        "kind": kind,
        "url": url,
        "embed": embed,
        "title": (title or "")[:300],
        "created": created,
        "synced": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "use": "owned-needs-consent-check" if owned else "view-only",
        "media_url": media_url if owned else None,
        "expires": (dt.date.today() + dt.timedelta(days=30)).isoformat() if provider == "youtube" else None,
        "rights": {
            "rightsBasis": "isibuko-owned" if owned else None,
            "agreementScope": None,  # set only when you confirm it covers AI training
            "commercialTraining": None,
            "source": provider,
            "acquired": dt.date.today().isoformat(),
            "method": f"connector:{provider}-{kind}",
        },
        **({"extra": extra} if extra else {}),
    }


def sync_youtube(token: str, fetch=http) -> list[dict]:
    H = {"Authorization": f"Bearer {token}"}
    base = "https://www.googleapis.com/youtube/v3"
    out = []
    me = fetch("GET", f"{base}/channels?part=contentDetails,snippet&mine=true", H).get("items", [])
    uploads = me[0]["contentDetails"]["relatedPlaylists"].get("uploads") if me else None
    if uploads:
        for it in fetch("GET", f"{base}/playlistItems?part=snippet&maxResults=50&playlistId={uploads}", H).get("items", []):
            sn = it["snippet"]
            vid = sn["resourceId"]["videoId"]
            out.append(record("youtube", vid, kind="own-upload", url=f"https://www.youtube.com/watch?v={vid}", embed=f"https://www.youtube.com/embed/{vid}", title=sn.get("title", ""), created=sn.get("publishedAt", ""), owned=True, extra={"note": "Original file: export from YouTube Studio / Google Takeout into the intake folder."}))
    for it in fetch("GET", f"{base}/videos?part=snippet&myRating=like&maxResults=50", H).get("items", []):
        sn = it["snippet"]
        out.append(record("youtube", it["id"], kind="liked", url=f"https://www.youtube.com/watch?v={it['id']}", embed=f"https://www.youtube.com/embed/{it['id']}", title=sn.get("title", ""), created=sn.get("publishedAt", ""), owned=False, extra={"channel": sn.get("channelTitle")}))
    for it in fetch("GET", f"{base}/subscriptions?part=snippet&mine=true&maxResults=50", H).get("items", []):
        sn = it["snippet"]
        cid = sn["resourceId"]["channelId"]
        out.append(record("youtube", f"channel-{cid}", kind="subscription", url=f"https://www.youtube.com/channel/{cid}", title=sn.get("title", ""), created=sn.get("publishedAt", ""), owned=False))
    return out


def sync_instagram(token: str, fetch=http) -> list[dict]:
    fields = "id,caption,media_type,media_url,permalink,thumbnail_url,timestamp,children{media_url,media_type}"
    data = fetch("GET", f"https://graph.instagram.com/{GRAPH}/me/media?" + urllib.parse.urlencode({"fields": fields, "limit": 50, "access_token": token}))
    out = []
    for m in data.get("data", []):
        out.append(record("instagram", m["id"], kind=f"own-{m.get('media_type', 'post').lower()}", url=m.get("permalink", ""), title=m.get("caption", ""), created=m.get("timestamp", ""), owned=True, media_url=m.get("media_url"), extra={"children": [c.get("media_url") for c in (m.get("children") or {}).get("data", [])]}))
    return out


def sync_facebook(token: str, fetch=http) -> list[dict]:
    out = []
    pages = fetch("GET", f"https://graph.facebook.com/{GRAPH}/me/accounts?" + urllib.parse.urlencode({"access_token": token})).get("data", [])
    for pg in pages:
        ptok = pg.get("access_token", token)
        vids = fetch("GET", f"https://graph.facebook.com/{GRAPH}/{pg['id']}/videos?" + urllib.parse.urlencode({"fields": "id,description,source,permalink_url,created_time", "access_token": ptok})).get("data", [])
        for v in vids:
            out.append(record("facebook", v["id"], kind="page-video", url="https://www.facebook.com" + v.get("permalink_url", ""), title=v.get("description", ""), created=v.get("created_time", ""), owned=True, media_url=v.get("source"), extra={"page": pg.get("name")}))
        photos = fetch("GET", f"https://graph.facebook.com/{GRAPH}/{pg['id']}/photos?" + urllib.parse.urlencode({"type": "uploaded", "fields": "id,name,images,link,created_time", "access_token": ptok})).get("data", [])
        for ph in photos:
            best = max(ph.get("images", [{}]), key=lambda i: i.get("width", 0) or 0)
            out.append(record("facebook", ph["id"], kind="page-photo", url=ph.get("link", ""), title=ph.get("name", ""), created=ph.get("created_time", ""), owned=True, media_url=best.get("source"), extra={"page": pg.get("name")}))
    return out


def sync_tiktok(token: str, fetch=http) -> list[dict]:
    fields = "id,title,video_description,cover_image_url,share_url,embed_link,create_time,duration"
    data = fetch("POST", f"https://open.tiktokapis.com/v2/video/list/?fields={fields}", {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, json.dumps({"max_count": 20}).encode())
    out = []
    for v in (data.get("data") or {}).get("videos", []):
        created = dt.datetime.fromtimestamp(int(v.get("create_time", 0)), dt.timezone.utc).isoformat() if v.get("create_time") else ""
        # Own videos, but the Display API offers no file: embed/metadata only; upload originals yourself.
        out.append(record("tiktok", v["id"], kind="own-video", url=v.get("share_url", ""), embed=v.get("embed_link"), title=v.get("title") or v.get("video_description", ""), created=created, owned=False, extra={"own": True, "note": "Your own video; TikTok's API gives no file. Upload the original to use it for training."}))
    return out


SYNC = {"youtube": sync_youtube, "instagram": sync_instagram, "facebook": sync_facebook, "tiktok": sync_tiktok}


def sync(out_dir: Path, vault: Vault, fetch=http, download=True) -> dict:
    """Pull every connected account into intake/records.jsonl (+ own media files)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    rec_path = out_dir / "records.jsonl"
    known = {}
    if rec_path.exists():
        for line in rec_path.read_text().splitlines():
            if line.strip():
                r = json.loads(line)
                known[r["id"]] = r
    today = dt.date.today().isoformat()
    for k in [k for k, r in known.items() if r.get("expires") and r["expires"] < today]:
        del known[k]
    summary: dict = {}
    for provider in vault.read():
        try:
            recs = SYNC[provider](access_token(provider, vault, fetch), fetch)
        except SystemExit as err:
            summary[provider] = f"skipped: {err}"
            continue
        except Exception as err:  # noqa: BLE001
            summary[provider] = f"error: {err}"
            continue
        new = 0
        for r in recs:
            if r["id"] not in known:
                new += 1
                if download and r.get("media_url"):
                    r["file"] = fetch_media(r, out_dir / "media")
            known[r["id"]] = {**known.get(r["id"], {}), **r}
        summary[provider] = f"{len(recs)} items, {new} new"
    rec_path.write_text("".join(json.dumps(v, ensure_ascii=False) + "\n" for v in known.values()))
    (out_dir / "audit.log").open("a").write(json.dumps({"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "sync": summary}) + "\n")
    return summary


def fetch_media(r: dict, dest: Path) -> str | None:
    dest.mkdir(parents=True, exist_ok=True)
    try:
        with urllib.request.urlopen(urllib.request.Request(r["media_url"], headers={"User-Agent": UA}), timeout=60) as res:
            data = res.read(200 * 1024 * 1024)
            ctype = res.headers.get("Content-Type", "")
    except Exception:  # noqa: BLE001
        return None
    ext = ".mp4" if "video" in ctype else ".jpg"
    p = dest / (r["id"].replace(":", "_") + ext)
    p.write_bytes(data)
    return str(p)


def main(argv=None):
    a = list(sys.argv[1:] if argv is None else argv)
    cmd = a[0] if a else "status"
    vault = Vault()
    if cmd == "setup":
        print(f"Redirect URI to register everywhere: {REDIRECT}\n")
        for name, p in PROVIDERS.items():
            print(f"{name}: {p['register']}\n  then set {p['client_id_env']} and {p['client_secret_env']}\n")
    elif cmd == "login":
        print(login(a[1], vault))
    elif cmd == "sync":
        out = Path(a[a.index("--out") + 1]) if "--out" in a else Path("intake")
        print(json.dumps(sync(out, vault), indent=1))
    elif cmd == "ig-id":
        # The Instagram professional account id that hashtag search runs as.
        tok = access_token("facebook", vault)
        for pg in http("GET", f"https://graph.facebook.com/{GRAPH}/me/accounts?" + urllib.parse.urlencode({"fields": "name,instagram_business_account", "access_token": tok})).get("data", []):
            ig = (pg.get("instagram_business_account") or {}).get("id")
            print(f"{pg.get('name')}: {ig or 'no linked Instagram professional account'}")
        print("Set INSTAGRAM_BUSINESS_ID to the id you want ISIBUKO to search as.")
    elif cmd == "forget":
        vault.forget(a[1])
        print(f"{a[1]} disconnected and its token deleted.")
    else:
        for name in PROVIDERS:
            t = vault.get(name)
            print(f"{name}: {'connected' if t else 'not connected'}" + (f", expires {dt.datetime.fromtimestamp(t['expires_at']).date()}" if t and t.get("expires_at") else ""))


if __name__ == "__main__":
    main()
