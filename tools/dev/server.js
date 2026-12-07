// Yerel deneme sunucusu (yalnızca geliştirme için, yayına girmez).
// web/ klasörünü sunar ve POST /api isteklerini Code.gs'i bellekteki sahte bir sheet üzerinde çalıştırarak cevaplar.
// Gerçek Google Sheet'e hiç dokunmaz.
//   node tools/dev/server.js            → http://localhost:8787/index.html?api=/api
//   /__time?t=2026-12-10T12:00:00Z      → sahte saati ayarla (&tick=1 kilit/yayın tetikleyicisini çalıştırır)
//   /__time                             → gerçek saate dön
//   /__sheet                            → sahte sheet'in içeriğini göster
const http = require('http');
const fs = require('fs');
const path = require('path');
const createEnv = require('./fakegas');

const ROOT = path.join(__dirname, '..', '..', 'web');
const CODE = path.join(__dirname, '..', '..', 'apps-script', 'Code.gs');
const PORT = +process.env.PORT || 8787;
const env = createEnv(CODE);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => setTimeout(() => {          // Apps Script gecikmesini taklit eder
      const out = env.ctx.doPost({ postData: { contents: body } });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(out.t);
    }, 300));
    return;
  }
  if (u.pathname === '/__time') {
    const t = u.searchParams.get('t');
    env.setNow(t ? Date.parse(t) : null);
    if (u.searchParams.get('tick')) env.ctx.tick();
    res.end('ok');
    return;
  }
  if (u.pathname === '/__sheet') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(Object.entries(env.sheets).map(([n, s]) => '## ' + n + '\n' + s.data.map(r => r.join(' | ')).join('\n')).join('\n\n'));
    return;
  }
  let p = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!p.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  if (p.endsWith(path.sep) || p === ROOT) p = path.join(p, 'index.html');
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end('bulunamadı'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => console.log('AlbumLog deneme sunucusu: http://localhost:' + PORT + '/index.html?api=/api'));
