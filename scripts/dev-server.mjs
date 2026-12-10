// Local dev server: serves public/ and routes /api/* to the Netlify Function handlers.
// Usage: RELAYER_KEY=... DEMO_SESSION_KEY=... RPC_URL=http://127.0.0.1:8545 node scripts/dev-server.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const routes = {
  '/api/agent': (await import('../netlify/functions/agent.mjs')).default,
  '/api/parse': (await import('../netlify/functions/parse.mjs')).default,
  '/api/relay': (await import('../netlify/functions/relay.mjs')).default,
  '/api/owner': (await import('../netlify/functions/owner.mjs')).default,
};
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (routes[url.pathname]) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await routes[url.pathname](new Request(url, { method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  const f = path.join('public', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!f.startsWith('public') || !fs.existsSync(f)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(process.env.PORT || 8899, () => console.log('dev on', process.env.PORT || 8899));
