/*
 * A production-like local server for dev/perf-firstload.mjs.
 *
 * Serves the BUILT site (www/, after `npm run build:web`) with brotli, the
 * way Netlify does, and forwards /api/fpl/* to the mock FPL server. The mock
 * serves the raw, unminified, uncompressed index.html, which would overstate
 * a cold load several times over. Node built-ins only.
 *
 *   python3 dev/mock_fpl.py &          # FPL data on :8700
 *   npm run build:web
 *   node dev/perf-serve.mjs &          # site on :8701
 *   BASE=http://127.0.0.1:8701 node dev/perf-firstload.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(process.env.ROOT || 'www');
const MOCK = process.env.MOCK || 'http://127.0.0.1:8700';
const PORT = +process.env.PORT || 8701;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    try {
      const r = await fetch(MOCK + req.url);
      const body = Buffer.from(await r.arrayBuffer());
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' });
      return res.end(body);
    } catch (e) { res.writeHead(502); return res.end(String(e)); }
  }
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html'); } catch (_) {}
  if (!fs.existsSync(file)) file = path.join(ROOT, 'index.html');
  const buf = fs.readFileSync(file);
  const type = TYPES[path.extname(file)] || 'application/octet-stream';
  const compress = /text|javascript|json|svg|manifest/.test(type) && /br/.test(req.headers['accept-encoding'] || '');
  res.writeHead(200, { 'content-type': type, ...(compress ? { 'content-encoding': 'br' } : {}) });
  res.end(compress ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : buf);
}).listen(PORT, () => console.log('perf-serve on http://127.0.0.1:' + PORT + ' from ' + ROOT));
