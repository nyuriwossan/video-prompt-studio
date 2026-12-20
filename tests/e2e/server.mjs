// e2e用の静的サーバー。GitHub Pages の配置（同じオリジンに複数の工房が並ぶ）を再現する。
//   /video-prompt-studio/          ← dist（本番）
//   /video-prompt-studio/staging/  ← dist-staging（検証版）
//   /other-workshop/               ← 既存工房の代わり（IndexedDB・localStorage・Cache Storageに印を付ける）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? '.');
const port = Number(process.argv[3] ?? 4319);
const map = [
  ['/video-prompt-studio/staging/', path.join(root, 'dist-staging')],
  ['/video-prompt-studio/', path.join(root, 'dist')],
  ['/other-workshop/', path.join(root, 'tests/e2e/other-workshop')],
];
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

http
  .createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/video-prompt-studio') return res.writeHead(301, { Location: '/video-prompt-studio/' }).end();
    for (const [prefix, dir] of map) {
      if (!url.startsWith(prefix)) continue;
      let f = path.join(dir, url.slice(prefix.length));
      if (!f.startsWith(dir)) break;
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
      if (!fs.existsSync(f)) break;
      res.writeHead(200, { 'Content-Type': types[path.extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(f).pipe(res);
    }
    res.writeHead(404).end('not found');
  })
  .listen(port, () => console.log(`e2e server http://localhost:${port}`));
