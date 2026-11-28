(() => {
  'use strict';
  if (window.__vicPlus) return;
  window.__vicPlus = true;

  // ---------------------------------------------------------------------------
  // Victoria 2026: a live map of the 88 Legislative Assembly districts on the VEC's results pages.
  // Results are read from the VEC's own district result pages (same site, so no cross-site requests).
  // Boundaries: Vicmap Admin State Assembly polygons, Victorian Electoral Commission, CC BY 4.0.
  // ---------------------------------------------------------------------------
  const LIST_URL = '/results/2026-results/district-election-page';
  const REFRESH_MS = 150000;                       // a full pass over 88 pages every 2.5 minutes
  const GAP_MS = 260;                              // gentle: about four pages a second at most

  const PARTIES = [
    [/labor/i, 'ALP', '#e0393e'], [/liberal/i, 'LIB', '#2563c9'], [/national/i, 'NAT', '#d4a000'], [/green/i, 'GRN', '#1fae5c'],
    [/one nation/i, 'ON', '#f58220'], [/socialist/i, 'VS', '#a8122a'], [/animal/i, 'AJP', '#d6409f'], [/cannabis/i, 'LCP', '#4d9a37'],
    [/family first/i, 'FF', '#b45309'], [/libertarian/i, 'LIBT', '#e3c800'], [/fusion/i, 'FUS', '#0e9aa7'], [/freedom|sustainable australia|derryn|legalise/i, 'OTH', '#8a8f99'],
  ];
  const partyOf = (name) => { const s = String(name || '').trim(); if (!s) return { code: 'IND', color: '#8a8f99' }; const p = PARTIES.find(x => x[0].test(s)); return p ? { code: p[1], color: p[2] } : { code: 'OTH', color: '#8a8f99' }; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = s => Number(String(s).replace(/[^\d.]/g, '')) || 0;
  const fmt = n => Number(n).toLocaleString('en-AU');

  // ---------- data ----------
  let districts = null;                              // [{name, region, rings:[[ [lon,lat]\u2026 ]]}]
  async function loadBoundaries() {
    if (districts) return districts;
    const bin = Uint8Array.from(atob(VIC_DATA), c => c.charCodeAt(0));
    const text = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    districts = JSON.parse(text);
    // Web Mercator world coordinates at zoom 0 (256 px across)
    for (const d of districts) {
      d.world = d.rings.map(r => r.map(([lon, lat]) => { const s = Math.sin(lat * Math.PI / 180); return [(lon + 180) / 360 * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256]; }));
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const r of d.world) for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      d.bb = [x0, y0, x1, y1];
      d.res = null;
    }
    return districts;
  }

  // ---------- reading a district's result page ----------
  function parseDistrict(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const text = (doc.querySelector('main') || doc.body).textContent.replace(/\s+/g, ' ');
    const out = { fp: [], tcp: [], formal: 0, total: 0, pct: 0, enrolled: 0, updated: '', winner: '' };
    const grab = (re) => { const m = text.match(re); return m ? m[1] : ''; };
    out.formal = num(grab(/Formal votes:\s*([\d,]+)/));
    out.total = num(grab(/Total votes:\s*([\d,]+)/));
    out.pct = num(grab(/Total votes:[^(]*\(([\d.]+)% of total enrolled/));
    out.enrolled = num(grab(/Total enrolled voters:\s*([\d,]+)/));
    out.updated = grab(/Last updated:\s*([A-Za-z]+,? \d+ [A-Za-z]+ \d{4} [\d:]+)/);
    const sc = text.match(/Successful candidate\s+(.*?)\s+Votes counted/);
    if (sc && !/will display|here when/i.test(sc[1])) out.winner = sc[1].trim();
    for (const t of doc.querySelectorAll('table')) {
      const head = [...t.querySelectorAll('th')].map(th => th.textContent.replace(/\s+/g, ' ').trim().toLowerCase());
      const rows = [...t.querySelectorAll('tbody tr, tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent.replace(/\s+/g, ' ').trim())).filter(r => r.length >= 3);
      if (head.some(h => h.includes('1st pref')) && !out.fp.length) {
        out.fp = rows.map(r => ({ cand: r[0], party: r.length >= 4 ? r[1] : '', votes: num(r[r.length - 2]), pct: num(r[r.length - 1]) }));
      } else if (head.some(h => h.includes('preferred votes')) && !out.tcp.length) {
        out.tcp = rows.map(r => ({ party: r[0], cand: r[1], votes: num(r[2]), pct: num(r[3]) }));
      }
    }
    return out;
  }
  // who is ahead, and by how much (two-candidate-preferred once it has votes, first preferences until then)
  function standing(res) {
    if (!res) return null;
    const tcpVotes = res.tcp.reduce((a, c) => a + c.votes, 0);
    const list = tcpVotes > 0 ? res.tcp : res.fp;
    const total = list.reduce((a, c) => a + c.votes, 0);
    if (!(total > 0)) return null;
    const s = list.slice().sort((a, b) => b.votes - a.votes);
    return { lead: s[0], second: s[1], share: s[0].votes / total, margin: s[0].votes - (s[1] ? s[1].votes : 0), basis: tcpVotes > 0 ? 'two-candidate-preferred' : 'first preferences' };
  }

  // ---------- the overlay ----------
  const CSS = `
  #vp-btn{position:fixed;right:14px;bottom:14px;z-index:99998;border:0;border-radius:999px;padding:12px 18px;background:#0b2a55;color:#fff;font:700 14px system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35);cursor:pointer}
  #vp{position:fixed;inset:0;z-index:99999;display:none;flex-direction:column;background:#0c0d10;color:#f3f4f6;font:500 14px/1.35 system-ui,sans-serif}
  #vp.on{display:flex}
  #vp header{display:flex;align-items:center;gap:10px;padding:10px 14px;background:#16181d;border-bottom:1px solid rgba(255,255,255,.1);flex-wrap:wrap}
  #vp h1{font-size:16px;margin:0;font-weight:700}
  #vp .sub{opacity:.65;font-size:12px}
  #vp .tally{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}
  #vp .tally span{padding:3px 9px;border-radius:999px;font-weight:700;font-size:12.5px;color:#fff}
  #vp button.x{border:1px solid rgba(255,255,255,.25);background:transparent;color:#fff;border-radius:8px;padding:6px 12px;font:600 13px system-ui;cursor:pointer}
  #vp .body{position:relative;flex:1;min-height:0}
  #vp canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}
  #vp .tip{position:absolute;pointer-events:none;background:#16181d;border:1px solid rgba(255,255,255,.2);border-radius:9px;padding:7px 10px;font-size:12.5px;max-width:240px;box-shadow:0 6px 18px rgba(0,0,0,.4);display:none}
  #vp .panel{position:absolute;left:12px;top:12px;width:330px;max-width:calc(100% - 24px);max-height:calc(100% - 24px);overflow:auto;background:rgba(22,24,29,.96);border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:14px;display:none}
  #vp .panel.on{display:block}
  #vp .panel h2{margin:0 0 2px;font-size:18px}
  #vp .panel table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}
  #vp .panel td{padding:4px 2px;border-top:1px solid rgba(255,255,255,.08)}
  #vp .panel td:last-child,#vp .panel td:nth-last-child(2){text-align:right;font-variant-numeric:tabular-nums}
  #vp .sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
  #vp .legend{position:absolute;right:12px;bottom:12px;background:rgba(22,24,29,.9);border-radius:10px;padding:6px 10px;font-size:11.5px;display:flex;gap:10px;flex-wrap:wrap;max-width:60%}
  @media (max-width:700px){#vp .panel{left:8px;right:8px;top:auto;bottom:8px;width:auto;max-height:46%}#vp .legend{left:8px;right:auto;bottom:auto;top:8px;max-width:calc(100% - 16px)}}
  `;

  let overlay, canvas, ctx, tip, panel, view = { x: 0, y: 0, k: 1 }, selected = null, hover = null, paths = new Map(), dpr = 1;
  let loading = false, timer = 0, lastPass = '';

  function buildOverlay() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const btn = document.createElement('button'); btn.id = 'vp-btn'; btn.textContent = 'Results map'; document.body.appendChild(btn);
    overlay = document.createElement('div'); overlay.id = 'vp';
    overlay.innerHTML = `<header><div><h1>Victoria 2026 \xb7 lower house</h1><div class="sub" id="vp-sub">Loading\u2026</div></div><div class="tally" id="vp-tally"></div><button class="x" id="vp-refresh">Refresh</button><button class="x" id="vp-close">Close</button></header>
      <div class="body"><canvas></canvas><div class="tip"></div><div class="panel"></div><div class="legend" id="vp-legend"></div></div>`;
    document.body.appendChild(overlay);
    canvas = overlay.querySelector('canvas'); ctx = canvas.getContext('2d'); tip = overlay.querySelector('.tip'); panel = overlay.querySelector('.panel');
    btn.onclick = open;
    overlay.querySelector('#vp-close').onclick = close;
    overlay.querySelector('#vp-refresh').onclick = () => pass(true);
    addEventListener('keydown', e => { if (e.key === 'Escape' && overlay.classList.contains('on')) close(); });
    wireMap();
    new ResizeObserver(() => { size(); draw(); }).observe(overlay.querySelector('.body'));
  }

  async function open() {
    overlay.classList.add('on');
    document.documentElement.style.overflow = 'hidden';
    await loadBoundaries();
    size(); fit(); draw();
    pass(false);
    clearInterval(timer); timer = setInterval(() => pass(false), REFRESH_MS);
  }
  function close() { overlay.classList.remove('on'); document.documentElement.style.overflow = ''; clearInterval(timer); }

  // ---------- map: pan, zoom, hit test ----------
  function size() {
    const r = canvas.parentElement.getBoundingClientRect(); dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr); canvas.style.width = r.width + 'px'; canvas.style.height = r.height + 'px';
  }
  function fit() {
    if (!districts) return;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const d of districts) { x0 = Math.min(x0, d.bb[0]); y0 = Math.min(y0, d.bb[1]); x1 = Math.max(x1, d.bb[2]); y1 = Math.max(y1, d.bb[3]); }
    const W = canvas.width / dpr, H = canvas.height / dpr, k = Math.min(W / (x1 - x0), H / (y1 - y0)) * 0.92;
    view = { k, x: W / 2 - (x0 + x1) / 2 * k, y: H / 2 - (y0 + y1) / 2 * k };
  }
  function buildPaths() {
    paths.clear();
    for (const d of districts) {
      const p = new Path2D();
      for (const r of d.world) { r.forEach(([x, y], i) => { const X = x * view.k + view.x, Y = y * view.k + view.y; if (i) p.lineTo(X, Y); else p.moveTo(X, Y); }); p.closePath(); }
      paths.set(d, p);
    }
  }
  function shade(hex, a) { return hex + Math.round(Math.max(0.35, Math.min(1, a)) * 255).toString(16).padStart(2, '0'); }
  function draw() {
    if (!districts || !ctx) return;
    buildPaths();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineJoin = 'round';
    for (const d of districts) {
      const s = standing(d.res), p = paths.get(d);
      ctx.fillStyle = s ? shade(partyOf(s.lead.party).color, 0.45 + 0.55 * Math.min(1, (s.share - 0.5) / 0.2 + 0.2)) : '#2a2d35';
      ctx.fill(p, 'evenodd');
      ctx.lineWidth = d === selected ? 2.6 : d === hover ? 2 : 0.8;
      ctx.strokeStyle = d === selected ? '#ffffff' : d === hover ? '#ffffffcc' : 'rgba(255,255,255,.35)';
      ctx.stroke(p);
    }
  }
  function pick(x, y) {
    for (const d of districts) if (ctx.isPointInPath(paths.get(d), x * dpr, y * dpr, 'evenodd')) return d;
    return null;
  }
  function wireMap() {
    const pts = new Map(); let last = null, moved = 0, pinch = 0;
    const rel = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const zoomAt = (x, y, f) => { const k = Math.max(view.k * 0.6, Math.min(view.k * f, 4000)); const r = k / view.k; view.x = x - (x - view.x) * r; view.y = y - (y - view.y) * r; view.k = k; };
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e)); last = rel(e); moved = 0; pinch = 0; });
    canvas.addEventListener('pointermove', e => {
      const p = rel(e);
      if (pts.has(e.pointerId)) {
        pts.set(e.pointerId, p);
        if (pts.size === 2) {
          const [a, b] = [...pts.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (pinch) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, dist / pinch);
          pinch = dist; moved += 5; draw();
        } else if (pts.size === 1 && last) { view.x += p[0] - last[0]; view.y += p[1] - last[1]; moved += Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]); last = p; draw(); }
      } else {
        const h = pick(p[0], p[1]);
        if (h !== hover) { hover = h; draw(); }
        showTip(h, p);
      }
    });
    const up = e => {
      const p = rel(e);
      if (pts.size === 1 && moved < 6) { selected = pick(p[0], p[1]); showPanel(selected); draw(); }
      pts.delete(e.pointerId); last = null; pinch = 0; if (pts.size === 1) last = [...pts.values()][0];
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', e => { pts.delete(e.pointerId); last = null; pinch = 0; });
    canvas.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
    canvas.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = rel(e); zoomAt(x, y, Math.exp(-e.deltaY * 0.0015)); draw(); }, { passive: false });
    canvas.addEventListener('dblclick', e => { const [x, y] = rel(e); zoomAt(x, y, 1.8); draw(); });
  }
  function showTip(d, p) {
    if (!d) { tip.style.display = 'none'; return; }
    const s = standing(d.res);
    tip.innerHTML = `<b>${esc(d.name)}</b>` + (s ? `<br>${esc(s.lead.cand)} <span style="opacity:.7">${esc(partyOf(s.lead.party).code)}</span> ${(s.share * 100).toFixed(1)}%` : '<br><span style="opacity:.7">No votes counted yet</span>');
    tip.style.display = 'block';
    const W = canvas.clientWidth; tip.style.left = Math.min(W - 250, p[0] + 14) + 'px'; tip.style.top = Math.max(8, p[1] + 14) + 'px';
  }
  function showPanel(d) {
    if (!d) { panel.classList.remove('on'); return; }
    const r = d.res, s = standing(r);
    let h = `<h2>${esc(d.name)}</h2><div class="sub">${esc(d.region)} region</div>`;
    if (!r) h += '<p>Waiting for results\u2026</p>';
    else {
      h += `<div class="sub">${fmt(r.total)} votes counted${r.pct ? ' (' + r.pct + '% of enrolled)' : ''} \xb7 ${r.updated ? 'updated ' + esc(r.updated) : ''}</div>`;
      if (r.winner) h += `<p><b>Successful candidate: ${esc(r.winner)}</b></p>`;
      else if (s) h += `<p><b>${esc(s.lead.cand)}</b> leads by ${fmt(s.margin)} on ${esc(s.basis)}</p>`;
      h += '<table>' + r.fp.slice().sort((a, b) => b.votes - a.votes).map(c => `<tr><td><span class="sw" style="background:${partyOf(c.party).color}"></span>${esc(c.cand)}<br><span style="opacity:.6;font-size:11.5px">${esc(c.party || 'Independent / no party')}</span></td><td>${fmt(c.votes)}</td><td>${c.pct.toFixed(1)}%</td></tr>`).join('') + '</table>';
      if (r.tcp.some(c => c.votes > 0)) h += '<div class="sub" style="margin-top:10px">Two-candidate preferred</div><table>' + r.tcp.map(c => `<tr><td><span class="sw" style="background:${partyOf(c.party).color}"></span>${esc(c.cand)}</td><td>${fmt(c.votes)}</td><td>${c.pct.toFixed(1)}%</td></tr>`).join('') + '</table>';
    }
    h += `<p style="margin-top:10px"><a style="color:#8ab4ff" href="${esc(d.url || '#')}" target="_blank" rel="noopener">Open the VEC page</a></p>`;
    panel.innerHTML = h; panel.classList.add('on');
  }

  // ---------- fetching ----------
  async function discover() {
    if (districts.every(d => d.url)) return;
    const html = await (await fetch(LIST_URL, { credentials: 'same-origin' })).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const a of doc.querySelectorAll('a.results-area-link[data-area-name]')) {
      const name = a.getAttribute('data-area-name').replace(/\s+District$/i, '').trim().toLowerCase();
      const d = districts.find(x => x.name.toLowerCase() === name);
      if (d) d.url = a.getAttribute('href');
    }
  }
  async function pass(force) {
    if (loading) return;
    loading = true;
    const sub = overlay.querySelector('#vp-sub');
    try {
      await discover();
      let n = 0;
      for (const d of districts) {
        if (!overlay.classList.contains('on')) break;
        if (!d.url) continue;
        try {
          const res = await fetch(d.url, { credentials: 'same-origin' });
          if (res.ok) d.res = parseDistrict(await res.text());
        } catch { /* leave the last result */ }
        n++;
        sub.textContent = `Updating\u2026 ${n} of ${districts.length}`;
        if (n % 6 === 0) { draw(); tally(); }
        await new Promise(r => setTimeout(r, GAP_MS));
      }
      lastPass = new Date().toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
    } finally { loading = false; }
    sub.textContent = `Updated ${lastPass} \xb7 refreshes every ${REFRESH_MS / 60000} min \xb7 source: Victorian Electoral Commission (provisional results)`;
    draw(); tally(); if (selected) showPanel(selected);
  }
  function tally() {
    const t = new Map(); let counted = 0;
    for (const d of districts) { const s = standing(d.res); if (!s) continue; counted++; const p = partyOf(s.lead.party); t.set(p.code, { n: (t.get(p.code)?.n || 0) + 1, color: p.color }); }
    overlay.querySelector('#vp-tally').innerHTML = [...t.entries()].sort((a, b) => b[1].n - a[1].n).map(([c, v]) => `<span style="background:${v.color}">${esc(c)} ${v.n}</span>`).join('') + `<span style="background:#3a3d46">${counted}/${districts.length} counted</span>`;
    overlay.querySelector('#vp-legend').innerHTML = [...new Set(PARTIES.slice(0, 8).map(p => p[1]))].map(c => { const p = PARTIES.find(x => x[1] === c); return `<span><i class="sw" style="background:${p[2]}"></i>${c}</span>`; }).join('') + '<span>Shade = size of lead</span>';
  }

  const start = () => { buildOverlay(); };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();
