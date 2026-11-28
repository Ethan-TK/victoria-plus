(() => {
  'use strict';
  const root = window.__vdRoot, appEl = root.querySelector('.app');
  const $ = s => root.querySelector(s), $$ = s => root.querySelectorAll(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = n => Number(n).toLocaleString('en-AU');
  const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };

  // ---------- parties ----------
  const PARTIES = [
    [/labor/i, 'ALP', 'Labor', '#e0393e'], [/liberal/i, 'LIB', 'Liberal', '#2f66d0'], [/national/i, 'NAT', 'Nationals', '#d9a400'], [/green/i, 'GRN', 'Greens', '#1fae5c'],
    [/one nation/i, 'ON', 'One Nation', '#f58220'], [/socialist/i, 'VS', 'Vic. Socialists', '#a8122a'], [/animal/i, 'AJP', 'Animal Justice', '#d6409f'], [/cannabis/i, 'LCP', 'Legalise Cannabis', '#4d9a37'],
    [/family first/i, 'FF', 'Family First', '#b45309'], [/libertarian/i, 'LBT', 'Libertarian', '#e3c800'], [/fusion/i, 'FUS', 'Fusion', '#0e9aa7'],
  ];
  const IND = { code: 'IND', name: 'Independents & others', color: '#8a8f99' };
  const partyOf = n => { const s = String(n || '').trim(); if (!s) return IND; const p = PARTIES.find(x => x[0].test(s)); return p ? { code: p[1], name: p[2], color: p[3] } : IND; };

  // ---------- state ----------
  let districts = [], results = null, tab = 'map', selected = null, hover = null;
  let view = { x: 0, y: 0, k: 1 }, home = null, paths = new Map(), dpr = 1, anim = 0;
  let light = store.get('vd-light', false), labels = store.get('vd-labels', false);
  const canvas = $('#map'), ctx = canvas.getContext('2d'), tip = $('#tip'), panel = $('#panel');

  const standing = d => {
    const r = d.res; if (!r) return null;
    const tcp = r.tcp.reduce((a, c) => a + c.votes, 0) > 0;
    const list = tcp ? r.tcp : r.fp, total = list.reduce((a, c) => a + c.votes, 0);
    if (!(total > 0)) return null;
    const s = list.slice().sort((a, b) => b.votes - a.votes), second = s[1] || { votes: 0, cand: '', party: '' };
    const pts = (s[0].votes - second.votes) / total * 100;
    // How far to trust a lead. Votes are ranked, so first preferences alone never decide a seat, and the VEC's two-candidate count is only an early
    // indication (it covers part of the vote and uses the pair the VEC expects to finish first and second).
    // "Likely win" is my own rule of thumb, not the VEC's: a big 2CP lead on thousands of votes, and the earlier in the count, the bigger it has to be.
    const need = r.pct < 10 ? 25 : r.pct < 25 ? 15 : r.pct < 50 ? 8 : 4;
    const status = r.winner ? 'won' : !tcp ? 'early' : pts < 4 ? 'close' : (pts >= need && total >= 2000) ? 'likely' : 'lean';
    return { lead: s[0], second, total, share: s[0].votes / total, ptsMargin: pts, margin: s[0].votes - second.votes, basis: tcp ? 'two-candidate-preferred' : 'first preferences', tcp, status };
  };
  const STATUS_WORD = { won: 'Won', likely: 'Likely win', lean: 'Ahead', close: 'Too close to call', early: 'Early count' };
  const stripes = new Map();
  const stripePattern = (hex) => {                       // diagonal stripes for seats that are too close or too early to call
    if (stripes.has(hex)) return stripes.get(hex);
    const c = document.createElement('canvas'); c.width = c.height = 10; const g = c.getContext('2d');
    g.fillStyle = hex + '38'; g.fillRect(0, 0, 10, 10); g.strokeStyle = hex + 'd0'; g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(-2, 12); g.lineTo(12, -2); g.moveTo(-2, 2); g.lineTo(2, -2); g.moveTo(8, 12); g.lineTo(12, 8); g.stroke();
    const pat = ctx.createPattern(c, 'repeat'); stripes.set(hex, pat); return pat;
  };
  const shadeA = pts => pts < 2 ? .4 : pts < 5 ? .55 : pts < 10 ? .7 : pts < 20 ? .85 : 1;
  const hexA = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, '0');

  // ---------- data ----------
  async function loadBoundaries() {
    const raw = await VDX.boundaries();
    districts = raw.map(d => {
      const world = d.rings.map(r => r.map(([lon, lat]) => { const s = Math.sin(lat * Math.PI / 180); return [(lon + 180) / 360 * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256]; }));
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const r of world) for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      return { name: d.name, region: d.region, world, bb: [x0, y0, x1, y1], res: null };
    });
    const sel = $('#goto');
    for (const d of districts) sel.insertAdjacentHTML('beforeend', `<option>${esc(d.name)}</option>`);
  }
  let seenVersion = -1;
  function loadResults() {
    const r = VDX.snapshot();
    const counting = districts.filter(d => standing(d)).length;
    const asOf = r.updated ? new Date(r.updated).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : '';
    if (r.total) $('#status').textContent = `Loading districts ${r.progress}/${r.total}\u2026`;
    else $('#status').textContent = r.blocked ? (asOf ? `Showing results as of ${asOf} - ` : '') + 'The VEC is blocking requests from this network – retrying in 10 min' : r.updated ? `Live · updated ${new Date(r.updated).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', second: '2-digit' })} · ${Object.keys(r.districts).length}/${districts.length} districts loaded` : 'Waiting for the first results…';
    if (r.version === seenVersion) return;
    seenVersion = r.version; results = r;
    for (const d of districts) d.res = r.districts[d.name] || null;
    render();
  }

  // ---------- statewide numbers ----------
  function statewide() {
    const seats = new Map(), votes = new Map();
    let total = 0, enrolled = 0, counted = 0, early = 0, close = 0, won = 0, lean = 0;
    const ahead = new Map();
    for (const d of districts) {
      if (d.res) { enrolled += d.res.enrolled; total += d.res.total; }
      const s = standing(d);
      if (s && (s.status === 'won' || s.status === 'likely')) { counted++; if (s.status === 'won') won++; const p = partyOf(s.lead.party); seats.set(p.code, { p, n: (seats.get(p.code)?.n || 0) + 1 }); }
      else if (s && s.status === 'lean') { lean++; const p = partyOf(s.lead.party); ahead.set(p.code, { p, n: (ahead.get(p.code)?.n || 0) + 1 }); }
      else if (s && s.status === 'close') close++;
      else if (s) early++;
      if (d.res) for (const c of d.res.fp) { const p = partyOf(c.party); votes.set(p.code, { p, v: (votes.get(p.code)?.v || 0) + c.votes }); }
    }
    const fpTotal = [...votes.values()].reduce((a, b) => a + b.v, 0);
    const rows = [...new Set([...seats.keys(), ...ahead.keys(), ...votes.keys()])].map(code => ({ p: (seats.get(code) || ahead.get(code) || votes.get(code)).p, seats: seats.get(code)?.n || 0, ahead: ahead.get(code)?.n || 0, v: votes.get(code)?.v || 0 }));
    rows.sort((a, b) => b.seats - a.seats || b.ahead - a.ahead || b.v - a.v);
    return { rows, fpTotal, total, enrolled, counted, seats, ahead, early, close, won, lean };
  }

  // ---------- shared bits: pins, events, closest races ----------
  let pins = store.get('vd-pins', []);
  const ago = iso => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'now' : m < 60 ? m + ' min' : Math.round(m / 60) + ' h'; };
  const evIcon = e => `<span class="ev-ico" style="background:${partyOf(e.party).color}">${e.type === 'change' ? '\u21c4' : e.type === 'won' ? '\u2713' : '\u25cf'}</span>`;
  const evText = e => e.type === 'change' ? `<b>${esc(e.name)}</b> <span class="m">${esc(partyOf(e.party).code)} now leads (was ${esc(partyOf(e.fromParty).code)})</span>` : e.type === 'won' ? `<b>${esc(e.name)}</b> <span class="m">won by ${esc(partyOf(e.party).code)}</span>` : `<b>${esc(e.name)}</b> <span class="m">first votes: ${esc(partyOf(e.party).code)} ahead</span>`;
  const eventsHtml = (n) => { const ev = (results && results.events || []).slice(0, n); return ev.length ? ev.map(e => `<div class="list-row" data-go="${esc(e.name)}">${evIcon(e)}<div>${evText(e)}</div><span class="t">${ago(e.t)}</span></div>`).join('') : '<div class="tv-sub" style="padding:6px 0">Lead changes appear here as they happen.</div>'; };
  const closest = n => districts.map(d => ({ d, s: standing(d) })).filter(x => x.s && x.s.tcp && !(x.d.res && x.d.res.winner)).sort((a, b) => a.s.ptsMargin - b.s.ptsMargin).slice(0, n);
  const closestHtml = n => closest(n).map(({ d, s }) => `<div class="list-row" data-go="${esc(d.name)}"><i class="sw" style="background:${partyOf(s.lead.party).color}"></i><div><b>${esc(d.name)}</b> <span class="m">${esc(partyOf(s.lead.party).code)} +${fmt(s.margin)}</span></div><span class="t">${s.ptsMargin.toFixed(1)} pts</span></div>`).join('') || '<div class="tv-sub" style="padding:6px 0">Close races appear once votes are counted.</div>';
  function renderPins() {
    $('#pins').innerHTML = pins.map(n => districts.find(d => d.name === n)).filter(Boolean).map(d => { const s = standing(d); return `<div class="pin-chip"><button class="open" data-go="${esc(d.name)}"><i class="sw" style="background:${s ? partyOf(s.lead.party).color : '#8a8f99'}"></i><b>${esc(d.name)}</b><span class="m">${s ? esc(partyOf(s.lead.party).code) + ' +' + fmt(s.margin) : 'no votes yet'}</span></button><button class="x" data-unpin="${esc(d.name)}" aria-label="Unpin">\u00d7</button></div>`; }).join('');
  }
  const togglePin = n => { pins = pins.includes(n) ? pins.filter(x => x !== n) : [...pins, n]; store.set('vd-pins', pins); renderPins(); if (selected) renderPanel(); };
  root.addEventListener('click', e => {
    const go = e.target.closest('[data-go]'), un = e.target.closest('[data-unpin]');
    if (un) return togglePin(un.dataset.unpin);
    if (go) { const d = districts.find(x => x.name === go.dataset.go); if (d) { if (tab !== 'map') setTab('map'); select(d); } }
  });

  // ---------- panel ----------
  function renderPanel() {
    if (selected) return renderDistrict(selected);
    const w = statewide(), n = districts.length, have = districts.filter(d => d.res).length;
    const partial = have < n ? `<div class="note-card"><i></i><div><b>Partial results: ${have} of ${n} districts loaded</b><small>The VEC blocks pages read too quickly, so districts load slowly (about 8 a minute). Everything on this panel only covers the districts loaded so far.</small></div></div>` : '';
    const pct = w.enrolled ? w.total / w.enrolled * 100 : 0;
    const sn = c => w.seats.get(c)?.n || 0, alp = sn('ALP'), coa = sn('LIB') + sn('NAT'), other = w.counted - alp - coa;
    panel.innerHTML = `<div class="kicker">2026 live · ${pct.toFixed(1)}% of enrolled voters counted</div><h1>Victoria</h1>
      <div class="bar-line"><i style="width:${Math.min(100, pct).toFixed(1)}%"></i></div>
      ${partial}<div class="note-card"><i></i><div><b>${w.counted} of ${n}</b> seats won or likely wins<small>${w.won} declared by the VEC. A further ${w.lean} are ahead but not safe. ${w.close} are too close to call and ${w.early} have first preferences only (striped on the map). Voting is ranked, so only big leads are called, using a rule of thumb of mine, not the VEC's.</small></div></div>
      <div class="thead"><span>Party</span><span>1st prefs</span><span>Seats</span></div>
      ${w.rows.slice(0, 9).map(r => `<div class="prow"><div class="nm"><i class="sw" style="background:${r.p.color}"></i><div>${esc(r.p.name)}<small>${fmt(r.v)} votes</small></div></div><div class="pct">${w.fpTotal ? (r.v / w.fpTotal * 100).toFixed(1) : '0.0'}%</div><div class="seats">${r.seats}${r.ahead ? `<small>+${r.ahead} ahead</small>` : ''}</div><i class="ul" style="width:${w.fpTotal ? Math.min(100, r.v / w.fpTotal * 250) : 0}%;background:${r.p.color}"></i></div>`).join('')}
      <div class="bloc"><h4>${n} seats · <b style="color:var(--text)">45</b> to govern (won or likely wins only)</h4>
        <div class="blocbar"><i style="width:${alp / n * 100}%;background:#e0393e"></i><i style="width:${coa / n * 100}%;background:#2f66d0"></i><i style="width:${other / n * 100}%;background:#8a8f99"></i><i style="width:${w.lean / n * 100}%;background:repeating-linear-gradient(135deg,#8a8f9988 0 3px,#8a8f9930 3px 6px)"></i><span class="mark" style="left:${45 / n * 100}%"></span></div>
        <div class="blocs"><div><i class="sw" style="background:#e0393e"></i>Labor<b>${alp}</b></div><div><i class="sw" style="background:#2f66d0"></i>Liberal / Nationals<b>${coa}</b></div><div><i class="sw" style="background:#8a8f99"></i>Greens, independents &amp; others<b>${other}</b></div><div><i class="sw" style="background:var(--surface3)"></i>Not yet called<b>${n - w.counted}</b></div></div></div>
      <div class="sec">Closest races</div>${closestHtml(5)}
      <div class="sec">Latest updates</div>${eventsHtml(8)}
      <div class="foot">Source: Victorian Electoral Commission (provisional). Voting is preferential. Seats are only counted when the VEC declares a winner (Won) or the lead on its two-candidate-preferred count is big enough for me to call (Likely win: at least 25 points while under 10% of voters are counted, 15 under 25%, 8 under 50%, then 4, on at least 2,000 votes). Smaller leads show as Ahead (faint), under 4 points as too close, and first-preference-only counts as early (striped).</div>`;
  }
  function renderDistrict(d) {
    const r = d.res, s = standing(d);
    let h = `<button class="pin-btn" data-pin="${esc(d.name)}" aria-pressed="${pins.includes(d.name)}">${pins.includes(d.name) ? 'Pinned' : 'Pin'}</button><button class="back" id="back">‹ Victoria</button><div class="kicker">${esc(d.region)} region${r ? ` · ${r.pct.toFixed(1)}% of enrolled counted` : ''}</div><h1>${esc(d.name)}</h1>`;
    if (!r) { panel.innerHTML = h + '<p class="headline">No results yet.</p>'; return $('#back').onclick = () => select(null); }
    h += `<div class="bar-line"><i style="width:${Math.min(100, r.pct)}%"></i></div>`;
    if (r.winner) h += `<span class="chip" style="background:${partyOf(s?.lead.party).color}">Won by ${esc(r.winner)}</span>`;
    if (s) {
      const fpTop = r.fp.slice().sort((a, b) => b.votes - a.votes)[0], differs = s.tcp && fpTop && fpTop.cand !== s.lead.cand;
      const word = { won: 'Declared by the VEC.', likely: 'A lead this big is unlikely to be overturned (my estimate, not the VEC\'s).', lean: 'Ahead, but not by enough to call yet.', close: 'The count is very close.', early: 'Only first preferences are available so far.' }[s.status];
      h += `<div class="headline"><b>${esc(STATUS_WORD[s.status])}.</b> <b>${esc(s.lead.cand)}</b> is ahead by ${fmt(s.margin)} votes${s.second.cand ? ` over ${esc(s.second.cand)}` : ''} on ${s.basis}. ${s.status === 'won' ? '' : word + ' '}${s.status === 'won' ? '' : 'Preferences from other candidates and the votes still to be counted can change this.'}${differs ? ` ${esc(fpTop.cand)} leads on first preferences.` : ''}</div>`;
    }
    else h += '<div class="headline">Counting has started – no votes in yet.</div>';
    const fpTotal = r.fp.reduce((a, c) => a + c.votes, 0) || 1;
    h += '<div class="sec">First preferences</div>' + r.fp.slice().sort((a, b) => b.votes - a.votes).map(c => { const p = partyOf(c.party); return `<div class="cand"><div class="who"><i class="sw" style="background:${p.color}"></i><div>${esc(c.cand)}<small>${esc(c.party || 'Independent / no party')}</small></div></div><div class="v">${fmt(c.votes)}</div><div class="p">${c.pct.toFixed(1)}%</div><div class="share"><i style="width:${c.votes / fpTotal * 100}%;background:${p.color}"></i></div></div>`; }).join('');
    if (r.tcp.some(c => c.votes > 0)) {
      const t = r.tcp.reduce((a, c) => a + c.votes, 0) || 1;
      h += '<div class="sec">Two-candidate preferred</div>' + r.tcp.slice().sort((a, b) => b.votes - a.votes).map(c => { const p = partyOf(c.party); return `<div class="cand"><div class="who"><i class="sw" style="background:${p.color}"></i><div>${esc(c.cand)}<small>${esc(c.party)}</small></div></div><div class="v">${fmt(c.votes)}</div><div class="p">${c.pct.toFixed(1)}%</div><div class="share"><i style="width:${c.votes / t * 100}%;background:${p.color}"></i></div></div>`; }).join('');
    }
    h += `<div class="stats"><div><b>${fmt(r.formal)}</b><span>formal votes</span></div><div><b>${fmt(r.informal)}</b><span>informal votes</span></div><div><b>${fmt(r.total)}</b><span>total votes</span></div><div><b>${fmt(r.enrolled)}</b><span>enrolled voters</span></div></div>`;
    h += `<div class="foot">${r.updated ? 'VEC updated ' + esc(r.updated) + '. ' : ''}Provisional. <a href="https://www.vec.vic.gov.au/results/2026-results/district-election-page" target="_blank" rel="noopener">VEC results</a></div>`;
    panel.innerHTML = h; $('#back') && ($('#back').onclick = () => select(null));
  }
  panel.addEventListener('click', e => { if (e.target.id === 'back') select(null); const p = e.target.closest('[data-pin]'); if (p) togglePin(p.dataset.pin); });

  // ---------- map ----------
  const isPhone = () => matchMedia('(max-width:900px)').matches;
  function size() { const r = canvas.getBoundingClientRect(); dpr = window.devicePixelRatio || 1; canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr); }
  const free = () => { const W = canvas.width / dpr, H = canvas.height / dpr; if (appEl.classList.contains('tv')) return { l: 24, t: 24, r: W - 24, b: H - 24 }; return isPhone() ? { l: 12, t: 56, r: W - 12, b: H - 12 } : { l: 452, t: 70, r: W - 20, b: H - 20 }; };
  function fitTo(bb, pad = 0.9) {
    const f = free(), w = bb[2] - bb[0], h = bb[3] - bb[1], k = Math.min((f.r - f.l) / w, (f.b - f.t) / h) * pad;
    return { k, x: (f.l + f.r) / 2 - (bb[0] + bb[2]) / 2 * k, y: (f.t + f.b) / 2 - (bb[1] + bb[3]) / 2 * k };
  }
  const allBB = () => districts.reduce((b, d) => [Math.min(b[0], d.bb[0]), Math.min(b[1], d.bb[1]), Math.max(b[2], d.bb[2]), Math.max(b[3], d.bb[3])], [1e9, 1e9, -1e9, -1e9]);
  function flyTo(target, ms = 480) {
    cancelAnimationFrame(anim);
    const from = { ...view }, t0 = performance.now();
    const step = t => { const u = Math.min(1, (t - t0) / ms), e = u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; view = { k: from.k * Math.pow(target.k / from.k, e), x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e }; draw(); if (u < 1) anim = requestAnimationFrame(step); };
    anim = requestAnimationFrame(step);
  }
  function select(d, fly = true) {
    selected = d; renderPanel(); draw();
    if (fly) flyTo(d ? fitTo(d.bb, 0.82) : fitTo(allBB()));
  }
  function buildPaths() {
    paths.clear();
    for (const d of districts) { const p = new Path2D(); for (const r of d.world) { r.forEach(([x, y], i) => { const X = x * view.k + view.x, Y = y * view.k + view.y; if (i) p.lineTo(X, Y); else p.moveTo(X, Y); }); p.closePath(); } paths.set(d, p); }
  }
  function draw() {
    if (!districts.length) return;
    buildPaths();
    const css = getComputedStyle(appEl), cell = css.getPropertyValue('--cell').trim(), W = canvas.width / dpr, H = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.lineJoin = 'round';
    for (const d of districts) {
      const s = standing(d), p = paths.get(d);
      ctx.fillStyle = !s ? cell : (s.status === 'close' || s.status === 'early') ? stripePattern(partyOf(s.lead.party).color) : hexA(partyOf(s.lead.party).color, s.status === 'won' || s.status === 'likely' ? 1 : .45);
      ctx.fill(p, 'evenodd');
      ctx.lineWidth = .8; ctx.strokeStyle = light ? 'rgba(0,0,0,.35)' : 'rgba(255,255,255,.4)'; ctx.stroke(p);
    }
    for (const d of [hover, selected]) if (d) { ctx.lineWidth = d === selected ? 2.8 : 1.8; ctx.strokeStyle = light ? '#111' : '#fff'; ctx.stroke(paths.get(d)); }
    if (labels || view.k > 260) {
      ctx.font = '600 11px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const d of districts) {
        const x = (d.bb[0] + d.bb[2]) / 2 * view.k + view.x, y = (d.bb[1] + d.bb[3]) / 2 * view.k + view.y, w = (d.bb[2] - d.bb[0]) * view.k;
        if (x < 0 || y < 0 || x > W || y > H || w < 52) continue;
        ctx.fillStyle = light ? 'rgba(0,0,0,.8)' : 'rgba(255,255,255,.88)'; ctx.fillText(d.name, x, y);
      }
    }
  }
  const pick = (x, y) => districts.find(d => ctx.isPointInPath(paths.get(d), x * dpr, y * dpr, 'evenodd')) || null;
  function wireMap() {
    const pts = new Map(); let last = null, moved = 0, pinch = 0;
    const rel = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const zoomAt = (x, y, f) => { const k = Math.max(view.k * .5, Math.min(view.k * f, 9000)); const q = k / view.k; view.x = x - (x - view.x) * q; view.y = y - (y - view.y) * q; view.k = k; };
    canvas.addEventListener('pointerdown', e => { cancelAnimationFrame(anim); canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e)); last = rel(e); moved = 0; pinch = 0; });
    canvas.addEventListener('pointermove', e => {
      const p = rel(e);
      if (pts.has(e.pointerId)) {
        pts.set(e.pointerId, p);
        if (pts.size === 2) { const [a, b] = [...pts.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, dist / pinch); pinch = dist; moved += 5; draw(); }
        else if (last) { view.x += p[0] - last[0]; view.y += p[1] - last[1]; moved += Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]); last = p; draw(); tip.style.display = 'none'; }
      } else { const h = pick(p[0], p[1]); if (h !== hover) { hover = h; draw(); } showTip(h, p); }
    });
    canvas.addEventListener('pointerup', e => { const p = rel(e); if (pts.size === 1 && moved < 6) { const d = pick(p[0], p[1]); select(d && d === selected ? null : d); } pts.delete(e.pointerId); last = pts.size === 1 ? [...pts.values()][0] : null; pinch = 0; });
    canvas.addEventListener('pointercancel', e => { pts.delete(e.pointerId); last = null; pinch = 0; });
    canvas.addEventListener('pointerleave', () => { tip.style.display = 'none'; if (hover) { hover = null; draw(); } });
    canvas.addEventListener('wheel', e => { e.preventDefault(); cancelAnimationFrame(anim); const [x, y] = rel(e); zoomAt(x, y, Math.exp(-e.deltaY * .0015)); draw(); }, { passive: false });
    $('#zoomIn').onclick = () => { const f = free(); zoomAt((f.l + f.r) / 2, (f.t + f.b) / 2, 1.6); draw(); };
    $('#zoomOut').onclick = () => { const f = free(); zoomAt((f.l + f.r) / 2, (f.t + f.b) / 2, 1 / 1.6); draw(); };
    $('#reset').onclick = () => select(null);
    $('#goto').onchange = e => { const d = districts.find(x => x.name === e.target.value); if (d) select(d); e.target.value = ''; };
    $('#labelsBtn').onclick = () => setLabels(!labels);
  }
  function showTip(d, p) {
    if (!d) { tip.style.display = 'none'; return; }
    const s = standing(d);
    tip.innerHTML = `<b>${esc(d.name)}</b>` + (s ? `<br>${esc(s.lead.cand)} <span style="color:var(--muted)">${esc(partyOf(s.lead.party).code)}</span> ${(s.share * 100).toFixed(1)}% <span style="color:var(--muted)">· ${esc(STATUS_WORD[s.status].toLowerCase())}</span>` : '<br><span style="color:var(--muted)">No votes yet</span>');
    tip.style.display = 'block'; tip.style.left = Math.min(canvas.clientWidth - 250, p[0] + 14) + 'px'; tip.style.top = Math.max(8, p[1] + 14) + 'px';
  }
  function legend() {
    $('#legend').innerHTML = '<b>MARGIN</b>' + [['<2', .4], ['2–5', .55], ['5–10', .7], ['10–20', .85], ['20+', 1]].map(([t, a]) => `<i style="background:${hexA('#3b82f6', a)}"></i>${t}`).join(' ') + ' <i style="background:repeating-linear-gradient(135deg,#3b82f680 0 3px,#3b82f622 3px 6px);margin-left:6px"></i>close / early';
  }

  // ---------- districts table ----------
  let sortKey = 'name', sortDir = 1;
  function renderTable() {
    const q = $('#search').value.trim().toLowerCase();
    const rows = districts.filter(d => !q || d.name.toLowerCase().includes(q) || d.region.toLowerCase().includes(q)).map(d => ({ d, s: standing(d) }));
    const val = { name: x => x.d.name, region: x => x.d.region, leader: x => x.s ? x.s.lead.cand : '', party: x => x.s ? partyOf(x.s.lead.party).code : '', margin: x => x.s ? x.s.margin : -1, counted: x => x.d.res ? x.d.res.pct : -1 }[sortKey];
    rows.sort((a, b) => { const A = val(a), B = val(b); return (A < B ? -1 : A > B ? 1 : 0) * sortDir; });
    const th = (k, t) => `<th data-k="${k}">${t}${sortKey === k ? (sortDir > 0 ? ' ▴' : ' ▾') : ''}</th>`;
    $('#dtable').innerHTML = `<thead><tr>${th('name', 'District')}${th('region', 'Region')}${th('leader', 'Leading')}${th('party', 'Party')}${th('margin', 'Lead (votes)')}${th('counted', 'Counted')}</tr></thead><tbody>${rows.map(({ d, s }) => `<tr class="row" data-n="${esc(d.name)}"><td><b>${esc(d.name)}</b></td><td>${esc(d.region)}</td><td>${s ? esc(s.lead.cand) : '<span style="color:var(--faint)">–</span>'}</td><td>${s ? `<span class="sw" style="display:inline-block;background:${partyOf(s.lead.party).color};margin-right:6px"></span>${esc(partyOf(s.lead.party).code)}` : ''}</td><td class="num">${s ? fmt(s.margin) : ''}</td><td class="num">${d.res ? d.res.pct.toFixed(1) + '%' : ''}</td></tr>`).join('')}</tbody>`;
  }
  $('#dtable').addEventListener('click', e => {
    const th = e.target.closest('th'); if (th) { const k = th.dataset.k; sortDir = sortKey === k ? -sortDir : 1; sortKey = k; return renderTable(); }
    const tr = e.target.closest('tr.row'); if (tr) { setTab('map'); requestAnimationFrame(() => select(districts.find(d => d.name === tr.dataset.n))); }
  });
  $('#search').oninput = renderTable;

  // ---------- trends ----------
  function renderTrend() {
    const c = $('#trend'), w = c.clientWidth || 800, h = 360, d = window.devicePixelRatio || 1;
    c.width = w * d; c.height = h * d; const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
    const hist = (results && results.history) || [];
    const css = getComputedStyle(appEl), muted = css.getPropertyValue('--muted').trim(), line = css.getPropertyValue('--line2').trim();
    const series = [['ALP', 'Labor', '#e0393e'], ['COA', 'Liberal / Nationals', '#2f66d0'], ['GRN', 'Greens', '#1fae5c'], ['OTH', 'Others', '#8a8f99']];
    const pt = e => { const o = { ALP: 0, COA: 0, GRN: 0, OTH: 0 }; for (const [name, n] of Object.entries(e.leads)) { const p = partyOf(name); o[p.code === 'ALP' ? 'ALP' : p.code === 'LIB' || p.code === 'NAT' ? 'COA' : p.code === 'GRN' ? 'GRN' : 'OTH'] += n; } return o; };
    const L = 36, R = 10, T = 10, B = 26;
    g.strokeStyle = line; g.fillStyle = muted; g.font = '11px system-ui'; g.textAlign = 'right';
    for (let v = 0; v <= 88; v += 22) { const y = T + (h - T - B) * (1 - v / 88); g.beginPath(); g.moveTo(L, y); g.lineTo(w - R, y); g.stroke(); g.fillText(v, L - 6, y + 4); }
    if (hist.length < 2) { g.textAlign = 'center'; g.fillText('The chart fills in as results come in.', w / 2, h / 2); }
    else {
      const t0 = new Date(hist[0].t).getTime(), t1 = new Date(hist[hist.length - 1].t).getTime() || t0 + 1;
      for (const [key, , color] of series) {
        g.strokeStyle = color; g.lineWidth = 2.2; g.beginPath();
        hist.forEach((e, i) => { const x = L + (w - L - R) * ((new Date(e.t).getTime() - t0) / Math.max(1, t1 - t0)), y = T + (h - T - B) * (1 - pt(e)[key] / 88); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
        g.stroke();
      }
      g.fillStyle = muted; g.textAlign = 'left'; g.fillText(new Date(t0).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }), L, h - 8); g.textAlign = 'right'; g.fillText(new Date(t1).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }), w - R, h - 8);
    }
    $('#trendKey').innerHTML = series.map(([, name, color]) => `<span><i class="sw" style="background:${color}"></i>${name}</span>`).join('');
  }

  // ---------- chrome ----------
  function setTab(t) {
    tab = t;
    $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    $$('.view').forEach(v => v.classList.toggle('on', v.id === 'view-' + t));
    if (t === 'map') { size(); draw(); } if (t === 'districts') renderTable(); if (t === 'trends') renderTrend();
  }
  $$('.tabs button').forEach(b => b.onclick = () => setTab(b.dataset.tab));
  function setLight(on) { light = on; store.set('vd-light', on); appEl.className = 'app ' + (on ? 'light' : 'dark'); $('#lightSwitch').setAttribute('aria-checked', on); draw(); if (tab === 'trends') renderTrend(); }
  function setLabels(on) { labels = on; store.set('vd-labels', on); $('#labelSwitch').setAttribute('aria-checked', on); $('#labelsBtn').setAttribute('aria-pressed', on); draw(); }
  $('#settingsBtn').onclick = () => $('#settings').showModal();
  $('#settingsClose').onclick = () => $('#settings').close();
  $('#lightSwitch').onclick = () => setLight(!light);
  $('#labelSwitch').onclick = () => setLabels(!labels);
  function render() { renderPanel(); renderPins(); if (appEl.classList.contains('tv')) renderTv(); draw(); if (tab === 'districts') renderTable(); if (tab === 'trends') renderTrend(); }

  new ResizeObserver(() => { size(); if (home) { if (!selected && !userMoved) view = fitTo(allBB()); } draw(); if (tab === 'trends') renderTrend(); }).observe(canvas);
  let userMoved = false; canvas.addEventListener('pointerdown', () => { userMoved = true; });

  // ---------- TV mode ----------
  let tvTimer = 0, tvIdx = 0, idleTimer = 0;
  function renderTv() {
    const w = statewide(), n = districts.length, sn = c => w.seats.get(c)?.n || 0, alp = sn('ALP'), coa = sn('LIB') + sn('NAT'), other = w.counted - alp - coa, pct = w.enrolled ? w.total / w.enrolled * 100 : 0;
    const max = Math.max(1, ...w.rows.map(r => r.seats));
    $('#tvpanel').innerHTML = `<button class="tv-exit" id="tvExit">Exit \u2715</button><div><div class="tv-title">Victoria 2026</div><div class="tv-sub">${pct.toFixed(1)}% of enrolled voters counted \u00b7 ${w.counted}/${n} districts with votes \u00b7 45 to govern</div></div>
      <div>${w.rows.slice(0, 7).map(r => `<div class="tv-row"><span>${esc(r.p.name)}</span><span class="tv-bar"><i style="width:${r.seats / max * 100}%;background:${r.p.color}"></i></span><strong>${r.seats}</strong></div>`).join('')}</div>
      <div class="blocbar"><i style="width:${alp / n * 100}%;background:#e0393e"></i><i style="width:${coa / n * 100}%;background:#2f66d0"></i><i style="width:${other / n * 100}%;background:#8a8f99"></i><i style="width:${w.lean / n * 100}%;background:repeating-linear-gradient(135deg,#8a8f9988 0 3px,#8a8f9930 3px 6px)"></i><span class="mark" style="left:${45 / n * 100}%"></span></div>
      <div class="tv-sec">Closest races</div>${closestHtml(4)}<div class="tv-sec">Latest updates</div>${eventsHtml(6)}`;
  }
  function setTv(on) {
    appEl.classList.toggle('tv', on); clearInterval(tvTimer); clearTimeout(idleTimer); appEl.classList.remove('idle');
    if (on) {
      renderTv(); select(null, false); tvIdx = 0;
      try { document.getElementById('vd-host').requestFullscreen?.().catch(() => {}); } catch { /* not allowed */ }
      tvTimer = setInterval(() => { const list = closest(8); if (!list.length) { select(null); return; } tvIdx = (tvIdx + 1) % (list.length + 1); select(tvIdx === 0 ? null : list[tvIdx - 1].d); }, 18000);
    } else { try { if (document.fullscreenElement) document.exitFullscreen(); } catch { /* ignore */ } }
    setTimeout(() => { size(); view = selected ? fitTo(selected.bb, 0.82) : fitTo(allBB()); draw(); }, 300);
  }
  $('#tvBtn').onclick = () => setTv(true);
  root.addEventListener('click', e => { if (e.target.id === 'tvExit') setTv(false); });
  root.addEventListener('pointermove', () => { if (!appEl.classList.contains('tv')) return; appEl.classList.remove('idle'); clearTimeout(idleTimer); idleTimer = setTimeout(() => appEl.classList.add('idle'), 2500); });
  addEventListener('keydown', e => { if (!root.host.offsetParent && root.host.style.display === 'none') return; if ((e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.metaKey && !e.altKey && !/input|select|textarea/i.test(e.target.tagName)) setTv(!appEl.classList.contains('tv')); if (e.key === 'Escape' && appEl.classList.contains('tv')) { e.stopPropagation(); setTv(false); } }, true);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && appEl.classList.contains('tv')) setTv(false); });

  // ---------- what's new ----------
  const LOG = [['0.4.0', ['The VEC blocks pages read faster than about 20 in half a minute, which is why only the first ~24 districts ever loaded. The app now reads one page every 7 seconds (about 8 a minute) and says "Partial results: N of 88 districts loaded" until everything has arrived, so the statewide totals are never presented as complete when they are not. A full first load takes around 11 minutes; after that the numbers stay saved in your browser.']], ['0.3.4', ['Seat totals now work like the news sites\' "seats won": only the VEC\'s declared winners and big, safe leads (Likely win) are counted. Seats that are merely ahead are shown separately as "+N ahead" and faintly on the map, so the totals no longer count every early lead.']], ['0.3.3', ['Ranked voting is now taken into account in how seats are shown: only the VEC\'s declared winners are marked Won; a seat leading on the VEC\'s two-candidate-preferred count by 4+ points is Leading (lighter when under 10 points or under 8% of voters counted); under 4 points is Too close to call, and first-preference-only leads are Early count. Close and early seats are striped on the map and not added to the seat totals. District panels say when preferences could change the result.']], ['0.3.2', ['The map now fills in within seconds when you open it (a short burst of a few pages at a time), and anything older than 90 seconds is re-read straight away instead of showing old numbers while it catches up. The Loading counter shows progress.']], ['0.3.1', ['Seat counts now follow the two-candidate-preferred count, like published projections: a seat leading on first preferences alone is shown faintly on the map but not counted yet. The status line says when results are out of date.']], ['0.3.0', ['Smarter updates: close races refresh about every 40 seconds, other counting districts every one to two minutes, declared ones rarely, within a gentle limit of about one page every two seconds so the VEC does not block you.', 'Latest updates feed (lead changes, first votes, declared winners), closest races, pinned districts, TV mode (T) and this list.']], ['0.2.0', ['First full app: map, districts, trends, light mode, phone layout.']]];
  $('#logBody').innerHTML = LOG.map(([v, items]) => `<h4>${v}</h4><ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join('');
  $('#logBtn').onclick = () => $('#changelog').showModal(); $('#logClose').onclick = () => $('#changelog').close();

  let resultsTimer = 0;
  $('#closeBtn').onclick = () => window.__vdClose();
  window.__vdStop = () => { clearInterval(resultsTimer); VDX.stop(); };
  (async () => {
    setLight(light); setLabels(labels); legend(); wireMap();
    await loadBoundaries(); size(); view = home = fitTo(allBB()); renderPanel(); draw();
    VDX.start(); loadResults(); resultsTimer = setInterval(loadResults, 1500);
  })();
})();
