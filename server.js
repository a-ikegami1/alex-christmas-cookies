import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { handleCookies } from './api/cookies.js';

const port = Number(process.env.PORT || 3000);
const origin = process.env.APP_ORIGIN || `http://localhost:${port}`;
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/assets/gift-wrap.jpg', ['assets/gift-wrap.jpg', 'image/jpeg']],
  ['/assets/winter-village.jpg', ['assets/winter-village.jpg', 'image/jpeg']]
]);

createServer(async (req, res) => {
  try {
    const url = new URL(origin);
    const path = new URL(req.url, origin);
    url.pathname = path.pathname;
    url.search = path.search;
    if (url.pathname === '/api/cookies') {
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      const response = await handleCookies(new Request(url, {
        method: req.method,
        headers: req.headers,
        ...(hasBody && { body: Readable.toWeb(req), duplex: 'half' })
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const file = files.get(url.pathname);
    if (!file || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end('Page unavailable.');
      return;
    }
    const body = await readFile(new URL(`./public/${file[0]}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': file[1], 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(500).end('Couldn’t open this page.');
  }
}).listen(port, '127.0.0.1', () => console.log(`Alex’s Christmas Cookie Club at ${origin}`));
