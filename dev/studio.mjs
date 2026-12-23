/* The private Social Studio, on this computer only.
     npm run studio      then open http://localhost:8710/?panel=social
   Serves the private build (www-studio/) to this machine alone and passes
   /api/* to the live site, so the cards use live data. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve('www-studio'), LIVE = process.env.STUDIO_API || 'https://gameweekedge.co.uk', PORT = 8710;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/track') { res.writeHead(204); return res.end(); }
  if (url.pathname.startsWith('/api/')) {
    try {
      const r = await fetch(LIVE + req.url);
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { res.writeHead(502); return res.end('Could not reach the live site'); }
  }
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) file = path.join(ROOT, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(fs.readFileSync(file));
}).listen(PORT, '127.0.0.1', () => console.log('Studio ready: http://localhost:' + PORT + '/?panel=social   (Ctrl+C to stop)'));
