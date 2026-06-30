// extract.mjs — pure-Node library: extractOne + cache + mailer.
// No http server. Importable from Vercel handlers and local server.
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import path from 'node:path';

dotenv.config();

const URL_RE = /^https?:\/\/(lb\d+)\.strmd\.st\/secure\/([A-Za-z0-9]+)\/([a-z]+)\/stream\/([^/]+)\/(\d+)\/playlist\.m3u8.*$/;
const EXTRACT_TTL_MS = 10 * 60 * 1000;
const EXTRACT_TIMEOUT_MS = 28_000;
const EMAIL_TO = process.env.EMAIL_TO || 'hussienessam04@gmail.com';

// ponytail: lazy Chromium init. Uses plain Playwright (works on Linux + Docker).
// @sparticuz/chromium was dropped: it needs an AWS Lambda layer for libnss3 etc.,
// which Vercel Hobby doesn't provide. Railway / Docker / local Linux all work.
let chromium, browserPromise;
async function initBrowser() {
  if (browserPromise) return browserPromise;
  browserPromise = (async () => {
    const playwright = await import('playwright');
    chromium = playwright.chromium;
    return chromium;
  })();
  return browserPromise;
}

// ponytail: simple TTL cache.
const cache = new Map();
export function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.t > EXTRACT_TTL_MS) { cache.delete(key); return null; }
  cache.delete(key); cache.set(key, entry);
  return entry;
}
export function cacheSet(key, value) {
  cache.set(key, { v: value, t: Date.now() });
  if (cache.size > 256) cache.delete(cache.keys().next().value);
}

export async function extractOne(source, id, n) {
  const browser = await initBrowser();
  const launchArgs = process.env.PLAYWRIGHT_CHROMIUM_ARGS
    ? process.env.PLAYWRIGHT_CHROMIUM_ARGS.split(' ')
    : ['--no-sandbox', '--disable-blink-features=AutomationControlled'];
  const b = await browser.launch({ args: launchArgs });
  try {
    const ctx = await b.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 720 },
      locale: 'en-US',
    });
    const page = await ctx.newPage();
    let m3u8 = null, playlist = null, fastFail = false;
    let totalResps = 0;
    const log = (s) => process.stderr.write(s + '\n');

    // ponytail: intercept .m3u8 requests at the route layer so we capture the URL
    // even if the upstream playlist fetch 503s or fails.
    await page.route('**/*.m3u8*', async (route) => {
      const req = route.request();
      m3u8 = req.url();
      log(`[route] .m3u8 request → ${m3u8}`);
      try {
        const resp = await route.fetch();
        playlist = await resp.text();
        log(`[debug] m3u8 ${resp.status()} ${playlist.length}B; hasHtml=${playlist.includes('<html>')}; starts: ${JSON.stringify(playlist.slice(0, 80))}`);
        if (playlist.length > 200 && !playlist.includes('<html>')) {
          log(`[debug] ACCEPTED`);
        } else {
          playlist = null;
          if (playlist.length < 50) fastFail = true;
        }
        await route.fulfill({ status: resp.status(), body: playlist ?? '', headers: resp.headers() });
      } catch (e) {
        log(`[debug] route error: ${e.message}`);
        await route.continue();
      }
    });

    page.on('response', async (res) => {
      totalResps++;
      const u = res.url();
      if (u.includes('/fetch') || totalResps < 20) {
        log(`[resp #${totalResps}] ${res.status()} ${u.slice(0, 100)}`);
      }
    });
    const embedUrl = `https://embed.st/embed/${source}/${id}/${n}`;
    log(`[server] extract ${embedUrl}`);
    try {
      await page.goto(embedUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const start = Date.now();
      while (!m3u8 && !fastFail && Date.now() - start < EXTRACT_TIMEOUT_MS) {
        await page.waitForTimeout(500);
      }
    } catch (e) { log(`[server] nav error: ${e.message}`); }
    const matched = m3u8?.match(URL_RE);
    let segments = [];
    if (playlist) {
      const m = playlist.match(/^(.+\.ts.*)$/m);
      if (m) segments.push(m[1].startsWith('http') ? m[1] : new URL(m[1], m3u8).href);
    }
    return {
      embedUrl,
      m3u8,
      parsed: matched ? { lb: matched[1], token: matched[2], source: matched[3], id: matched[4], n: parseInt(matched[5], 10) } : null,
      playlistLen: playlist?.length || 0,
      playlist: playlist?.slice(0, 4000) || null,
      segments,
    };
  } finally {
    await b.close();
  }
}

// ponytail: SMTP relay (Phase 3b parity).
const SMTP_USER = (process.env.SMTP_USER || '').trim();
const SMTP_PASS = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
const SMTP_HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '587', 10);
let mailer = null;
function initMailer() {
  if (!SMTP_USER || !SMTP_PASS) return null;
  // ponytail: explicit short timeouts. Default nodemailer timeouts are 0
  // (no timeout), which on Railway means a single bad connection
  // (e.g., Gmail blocklists Railway's outbound IP) hangs the email
  // request for the full Railway function timeout (60s on Hobby).
  // Capping at 8s lets /send-logs fail fast with a clear SMTP error.
  mailer = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    requireTLS: SMTP_PORT === 587,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 8_000,
  });
  console.log(`[mail] SMTP ready: ${SMTP_HOST}:${SMTP_PORT} user=${SMTP_USER} passLen=${SMTP_PASS.length}`);
  return mailer;
}
initMailer();
export function getMailer() { return mailer; }

export { URL_RE, EXTRACT_TIMEOUT_MS, EMAIL_TO };