// tests/server.mjs — standalone HTTP server for Docker / Railway / local.
// Same routes as the Vercel function (api/extract.mjs), but serves
// directly on PORT. This is what `npm start` and `docker run` use.
import http from 'node:http';
import { URL } from 'node:url';
import { extractOne, cacheGet, cacheSet, getMailer, EMAIL_TO } from '../lib/extract.mjs';

const PORT = parseInt(process.env.PORT || '8080', 10);

function readBody(req, maxBytes = 200000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > maxBytes) { req.destroy(); reject(new Error('body too big')); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (u.pathname === '/' || u.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, smtp: !!getMailer(), host: process.env.RAILWAY_STATIC_URL || 'docker' }));
      return;
    }
    if (u.pathname === '/email-status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ smtpConfigured: !!getMailer(), emailTo: EMAIL_TO }));
      return;
    }
    if (req.method === 'POST' && u.pathname === '/send-logs') {
      const mailer = getMailer();
      if (!mailer) { res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'smtp not configured' })); return; }
      // ponytail: race the SMTP send against a 15s deadline so /send-logs
      // never hangs the TV's tap-to-email action. If Gmail is unreachable
      // (common when Railway's outbound IP is blocklisted) the user gets a
      // fast "send failed — try Copy/Share" message instead of a freeze.
      try {
        const body = JSON.parse(await readBody(req) || '{}');
        const subject = String(body.subject || 'StreamedTV logs').slice(0, 200);
        const text = String(body.body || '');
        if (!text) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'body empty' })); return; }
        const sendPromise = mailer.sendMail({ from: process.env.SMTP_USER, to: EMAIL_TO, subject, text });
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('smtp timeout (15s) — Gmail may be unreachable from Railway. Use Copy/Share instead.')), 15_000)
        );
        await Promise.race([sendPromise, timeoutPromise]);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, bytes: text.length }));
      } catch (e) {
        const isAuth = /535|Invalid login|BadCredentials|EAUTH/i.test(e.message || '');
        const hint = isAuth
          ? 'Gmail auth failed. Make sure 2FA is ON and you used an App Password (16 chars).'
          : 'SMTP send failed. Tap Copy/Share and email the logs yourself.';
        res.writeHead(isAuth ? 401 : 500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: e.message, hint }));
      }
      return;
    }
    if (u.pathname !== '/extract') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found', use: '/extract?source=<s>&id=<id>&n=<n>' }));
      return;
    }
    const source = u.searchParams.get('source');
    const id = u.searchParams.get('id');
    const n = u.searchParams.get('n') || '1';
    if (!source || !id) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'missing source or id' })); return; }
    const cacheKey = `${source}|${id}|${n}`;
    const cached = cacheGet(cacheKey);
    if (cached) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...cached, cached: true }, null, 2));
      return;
    }
    const result = await extractOne(source, id, n);
    cacheSet(cacheKey, result);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...result, cached: false }, null, 2));
  } catch (e) {
    process.stderr.write(`[server] error: ${e.message}\n${e.stack}\n`);
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] listening on 0.0.0.0:${PORT}`);
  console.log(`[server] curl 'http://localhost:${PORT}/health'`);
  console.log(`[server] curl 'http://localhost:${PORT}/extract?source=echo&id=wimbledon-championships-2026-roland-2026&n=1'`);
});