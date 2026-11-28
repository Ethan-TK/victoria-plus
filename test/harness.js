// Local test harness: serves the built userscript on a fake VEC results page, with district pages taken from test/fixtures (no VEC traffic).
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const districts = JSON.parse(fs.readFileSync(path.join(root, 'data/districts.json'), 'utf8')).map(d => d.name);
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/district.html'), 'utf8');
const mildura = fs.readFileSync(path.join(__dirname, 'fixtures/mildura.html'), 'utf8');
const slug = n => n.replace(/ /g, '-');
const list = '<html><body><main>' + districts.map(n => `<a href="/results/2026-results/district-election-page/results-by-district/${slug(n)}-District-results" class="results-area-link" data-area-id="{X}" data-area-name="${n} District">${n}</a>`).join('') + '</main></body></html>';
const hash = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  if (u === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); return r.end('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>fake vec</title><body><h1>VEC results (test page)</h1><script src="/victoria-plus.user.js?' + Date.now() + '"></script>'); }
  if (u === '/victoria-plus.user.js') { r.setHeader('content-type', 'text/javascript; charset=utf-8'); return r.end(fs.readFileSync(path.join(root, 'victoria-plus.user.js'))); }
  if (u === '/results/2026-results/district-election-page') { r.setHeader('content-type', 'text/html; charset=utf-8'); return r.end(list); }
  const m = u.match(/results-by-district\/(.+)-District-results/);
  if (m) {
    const name = m[1].replace(/-/g, ' '), h = hash(name);
    if (name === 'Mildura') { r.setHeader('content-type', 'text/html; charset=utf-8'); return r.end(mildura); }
    // vary the counts per district so the map shows a mix of leads
    let html = fixture.replace(/(<td[^>]*>)\s*(\d[\d,]*)\s*(<\/td>)/g, (all, a, n, b) => a + String(Math.max(1, Math.round(Number(n.replace(/,/g, '')) * (0.4 + ((h >> (n.length % 7)) % 13) / 8)))) + b);
    r.setHeader('content-type', 'text/html; charset=utf-8'); return setTimeout(() => r.end(html), 60);
  }
  r.statusCode = 404; r.end('no');
}).listen(8792, () => console.log('harness on http://localhost:8792'));
