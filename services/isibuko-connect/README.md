# ISIBUKO account connectors

Your YouTube, Instagram, Facebook and TikTok accounts, through each platform's official
login. Tokens are encrypted on your machine (AES-256-GCM, `~/.isibuko-connect`), refreshed
automatically, and never printed.

```
python connect.py setup               # what to register on each platform, and the redirect URI
python connect.py login youtube       # consent page opens in your browser
python connect.py login instagram
python connect.py sync --out intake   # pulls everything connected into intake/records.jsonl
python connect.py status
python connect.py forget tiktok       # disconnect and delete the token
```

| Platform | What it brings in | Files? |
|---|---|---|
| YouTube | Your uploads, liked videos, subscriptions | No: metadata and embed links only, deleted after 30 days (YouTube API terms). Own originals come from Studio or Takeout. |
| Instagram | Your professional account's posts and reels | Yes: your own media |
| Facebook | Videos and photos of Pages you manage | Yes: your Pages' media |
| TikTok | Your own videos | No: the Display API gives embed links only. Upload originals yourself. |

**What it doesn't do:**
- It doesn't download other people's content or crawl feeds.
- It doesn't use your login to get around platform limits.

**How synced items are marked:**
- Other people's content is *view only*.
- Your own media is *owned, needs consent check*.

The factory's `intake` turns owned media into draft samples. They can't train anything until you
record consent from the people in them, an AI-training scope, and an independent label review.
Every sync is appended to `intake/audit.log`.
