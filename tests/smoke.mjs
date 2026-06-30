// tests/smoke.mjs — start the server, hit /health, hit /extract, exit.
// Useful for local debugging and as a sanity check after deployment.
process.env.PORT = process.env.PORT || '8081';

import('../tests/server.mjs');

const PORT = process.env.PORT;
const cases = [
  { path: '/health', method: 'GET' },
  { path: '/email-status', method: 'GET' },
];

await new Promise(r => setTimeout(r, 1000));

for (const c of cases) {
  try {
    const res = await fetch(`http://localhost:${PORT}${c.path}`);
    const body = await res.text();
    console.log(`[smoke] ${c.method} ${c.path} → ${res.status} ${body.slice(0, 200)}`);
  } catch (e) {
    console.error(`[smoke] ${c.method} ${c.path} → ERROR: ${e.message}`);
  }
}

try {
  console.log('[smoke] GET /extract?source=echo&id=wimbledon-championships-2026-roland-2026&n=1 (this takes ~5-10s for Chromium cold start)');
  const res = await fetch(`http://localhost:${PORT}/extract?source=echo&id=wimbledon-championships-2026-roland-2026&n=1`, { signal: AbortSignal.timeout(45000) });
  const body = await res.text();
  console.log(`[smoke] → ${res.status} ${body.slice(0, 300)}`);
} catch (e) {
  console.error(`[smoke] /extract failed: ${e.message}`);
}

process.exit(0);