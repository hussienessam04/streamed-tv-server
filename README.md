# streamed-tv-server

Standalone extract proxy for [streamed.pk](https://streamed.pk). Runs as
a single Node.js HTTP server with Playwright Chromium. Designed for
**Docker** deployment — works anywhere that can run Docker (Railway,
Hetzner, DigitalOcean, your laptop, …).

Pure-Chromium, no serverless hacks. Pairs with the StreamedTV Android
client.

## Why Docker, not Vercel

Earlier attempts to deploy on Vercel Hobby hit `libnss3.so: cannot open
shared object file` — `@sparticuz/chromium` was designed for AWS Lambda
layers that Vercel doesn't ship, and Vercel Hobby can't install system
packages. Docker sidesteps the whole problem by using a base image with
Chromium + all system libs pre-installed.

## What it does

```
[Android TV app] ──HTTP──> /extract?source=echo&id=...&n=1
                          │
                          ├─ Playwright Chromium (full browser, not stripped)
                          │   loads embed.st/embed/<s>/<id>/<n>
                          │   page POSTs /fetch → encrypted blob
                          │   page loads lock.wasm → decrypts → m3u8 URL
                          │   page.route captures the m3u8 request → returns URL
                          │
                          └─ 10-min in-memory LRU cache
[Android TV app] <──{ m3u8, parsed } ─┘
```

## Deploy — three options

### Option A — Railway.app (easiest, free trial)

1. Sign in at **https://railway.app/** with GitHub
2. **New Project → Deploy from GitHub repo**
3. Create a new GitHub repo with this folder as its root (or just use a
   temp repo, push the files, then point Railway at it)
4. Railway auto-detects `Dockerfile`, builds the image (~3 min cold),
   deploys
5. After deploy → **Variables** tab → add:

| Name | Value |
|---|---|
| `SMTP_USER` | `hussienessam04@gmail.com` |
| `SMTP_PASS` | your 16-char Gmail App Password (no spaces — see https://myaccount.google.com/apppasswords, requires 2FA) |

6. Click **Settings → Networking → Generate Domain** to get your public URL

Free trial: $5 credit (~30+ days of personal TV use, since the server
idles when idle). After trial runs out, it's $5/mo.

### Option B — Any Docker host

```bash
docker build -t streamed-tv-server .
docker run -d --name streamed-tv-server -p 8080:8080 \
  -e SMTP_USER=hussienessam04@gmail.com \
  -e SMTP_PASS=your_app_password \
  streamed-tv-server
```

Then expose port 8080 behind nginx/caddy/cloudflare.

### Option C — Local laptop (already works)

If the TV + laptop are on the same network, you can run this container
locally and use the LAN IP as the extract server URL. No cloud needed.

## Smoke-test after deploy

```bash
# Replace with your actual URL (Railway: <project>.up.railway.app)
URL=https://your-service.up.railway.app

curl $URL/health
# → {"ok":true,"smtp":true,"host":"..."}

curl "$URL/extract?source=echo&id=wimbledon-championships-2026-roland-2026&n=1"
# → {"m3u8":"https://lb6.strmd.st/...","parsed":{"lb":"lb6",...},"cached":false}
```

First extract takes 5–10 s (Chromium cold start). Subsequent hits
within 10 min return in <100 ms via the cache.

## Point the TV app at it

In the TV app: **Settings → Extract server URL** → paste your URL → **Test** → should show `OK 200 — server reachable**.

## Files

```
Dockerfile              — Playwright's official image + Node deps
railway.toml            — Railway auto-detects the Dockerfile
.dockerignore           — excludes node_modules etc
api/extract.mjs         — legacy Vercel handler (kept for reference; not used by Docker)
lib/extract.mjs         — shared library: extractOne + cache + mailer
tests/server.mjs        — http server for Docker / Railway / local
tests/smoke.mjs         — local smoke test
vercel.json             — legacy Vercel config (kept for reference)
package.json            — deps: playwright (full), nodemailer, dotenv
```

## Configuration (env vars)

| Var | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Listen port |
| `EMAIL_TO` | `hussienessam04@gmail.com` | Logs destination |
| `SMTP_USER` | (none) | Gmail address for email relay |
| `SMTP_PASS` | (none) | Gmail App Password (16 chars) |
| `SMTP_HOST` | `smtp.gmail.com` | SMTP server |
| `SMTP_PORT` | `587` | SMTP port (465 for SSL) |
| `PLAYWRIGHT_CHROMIUM_ARGS` | `--no-sandbox --disable-blink-features=AutomationControlled` | Space-separated Chromium flags |

## Limitations

- **Cold start**: first request after the container starts (or restarts) takes 5–10 s for Chromium boot. After that, near-instant.
- **Memory**: Chromium uses ~300-500 MB at runtime. Docker host should have ≥ 1 GB free.
- **No pure-Node decoder yet**: still uses Chromium. See full-repo's AGENTS.md Phase 4 for the ongoing reverse-engineering work to drop Chromium entirely.