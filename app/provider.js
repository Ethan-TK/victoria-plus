// Where the numbers come from: the VEC's own district result pages, read by the visitor's browser (same site, so no cross-site
// requests and no server). The VEC security system blocks automated traffic after about 20 pages, so this is deliberately slow: about one page every
// seven seconds in total, spent where it matters (close races and districts that are changing refresh most often).
const VDX = (() => {
  const LIST = '/results/2026-results/district-election-page';
  const GAP_MS = 7000, HIDDEN_GAP_MS = 14000, BLOCK_MS = 900000;
  const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private */ } } };
  const cached = ls.get('vd-res-v1', null);
  const FRESH_MS = 600000, FILL_PARALLEL = 1, FILL_STAGGER_MS = 7000;
  const st = { updated: cached ? cached.updated : null, districts: cached ? cached.districts : {}, history: ls.get('vd-hist-v1', []), events: ls.get('vd-events-v1', []), version: 0, progress: 0, total: 0, blocked: false, fetched: 0, at: null };
  const at = cached && cached.at ? cached.at : {};   // when each district was last fetched (kept with the cached results)
  let links = null, running = false, stopped = true, timer = 0, boundaries = null, lastSave = 0;
  const num = s => Number(String(s).replace(/[^\d.]/g, '')) || 0;
  const txt = el => el.textContent.replace(/\s+/g, ' ').trim();

  async function loadBoundaries() {
    if (boundaries) return boundaries;
    const bin = Uint8Array.from(atob(VIC_DATA), c => c.charCodeAt(0));
    boundaries = JSON.parse(await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
    return boundaries;
  }

  function parseDistrict(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const text = txt(doc.querySelector('main') || doc.body);
    const grab = re => { const m = text.match(re); return m ? m[1] : ''; };
    const out = { fp: [], tcp: [], formal: num(grab(/Formal votes:\s*([\d,]+)/)), informal: num(grab(/Informal votes:\s*([\d,]+)/)), total: num(grab(/Total votes:\s*([\d,]+)/)),
      pct: num(grab(/Total votes:[^(]*\(([\d.]+)% of total enrolled/)), enrolled: num(grab(/Total enrolled voters:\s*([\d,]+)/)), updated: grab(/Last updated:\s*([A-Za-z]+,? \d+ [A-Za-z]+ \d{4} [\d:]+)/), winner: '' };
    const sc = text.match(/Successful candidate\s+(.*?)\s+Votes counted/);
    if (sc && !/will display|here when/i.test(sc[1])) out.winner = sc[1].trim();
    for (const t of doc.querySelectorAll('table')) {
      const head = [...t.querySelectorAll('th')].map(th => txt(th).toLowerCase());
      const rows = [...t.querySelectorAll('tr')].map(tr => [...tr.querySelectorAll('td')].map(txt)).filter(r => r.length >= 3);
      if (head.some(h => h.includes('1st pref')) && !out.fp.length) out.fp = rows.map(r => ({ cand: r[0], party: r.length >= 4 ? r[1] : '', votes: num(r[r.length - 2]), pct: num(r[r.length - 1]) }));
      else if (head.some(h => h.includes('preferred votes')) && !out.tcp.length) out.tcp = rows.map(r => ({ party: r[0], cand: r[1], votes: num(r[2]), pct: num(r[3]) }));
    }
    return out;
  }

  const isBlock = (res, body) => res.status === 403 || res.status === 429 || res.status === 999 || (body != null && /Access Denied/i.test(body.slice(0, 600)) && !/<main/i.test(body));
  async function discover() {
    const res = await fetch(LIST, { credentials: 'same-origin' });
    const body = await res.text();
    if (isBlock(res, body)) throw Object.assign(new Error('blocked'), { blocked: true });
    const doc = new DOMParser().parseFromString(body, 'text/html');
    const found = [];
    for (const a of doc.querySelectorAll('a.results-area-link[data-area-name]')) found.push({ name: a.getAttribute('data-area-name').replace(/\s+District$/i, '').trim(), href: a.getAttribute('href') });
    if (found.length < 80) throw new Error('district list incomplete');
    links = found;
  }

  // who is ahead in a district's numbers (two-candidate-preferred once it has votes, first preferences until then)
  function lead(res) {
    if (!res) return null;
    const list = res.tcp.some(c => c.votes > 0) ? res.tcp : res.fp, total = list.reduce((a, c) => a + c.votes, 0);
    if (!(total > 0)) return null;
    const s = list.slice().sort((a, b) => b.votes - a.votes);
    return { cand: s[0].cand, party: s[0].party, pts: (s[0].votes - (s[1] ? s[1].votes : 0)) / total * 100 };
  }
  const sig = r => r ? r.total + '|' + r.winner + '|' + r.tcp.map(c => c.votes).join(',') : '';
  function note(name, before, after) {
    const a = lead(before), b = lead(after), t = new Date().toISOString();
    const add = ev => { st.events.unshift({ t, name, ...ev }); if (st.events.length > 60) st.events.length = 60; };
    if (after && after.winner && !(before && before.winner)) add({ type: 'won', who: after.winner, party: b ? b.party : '' });
    else if (!a && b) add({ type: 'first', who: b.cand, party: b.party });
    else if (a && b && a.cand !== b.cand) add({ type: 'change', who: b.cand, party: b.party, from: a.cand, fromParty: a.party });
  }
  function leaders() {
    const leads = {}; let counted = 0;
    for (const d of Object.values(st.districts)) { if (!d.tcp.some(c => c.votes > 0)) continue; const l = lead(d); if (!l) continue; counted++; const k = l.party || 'Independent'; leads[k] = (leads[k] || 0) + 1; }
    return { counted, leads };
  }

  // how long a district can go before it is read again
  function every(name) {
    const d = st.districts[name];
    if (!d) return 0;                                   // never read
    if (d.winner) return 900000;                        // declared: only now and then
    const l = lead(d);
    if (!l) return 150000;                              // no votes yet
    return l.pts < 3 ? 40000 : l.pts < 8 ? 70000 : 130000;
  }

  function save(force) {
    if (!force && Date.now() - lastSave < 8000) return;
    lastSave = Date.now();
    const { counted, leads } = leaders(), last = st.history[st.history.length - 1];
    if (!last || last.counted !== counted || JSON.stringify(last.leads) !== JSON.stringify(leads)) { st.history.push({ t: st.updated, counted, leads }); if (st.history.length > 600) st.history.splice(0, st.history.length - 600); }
    ls.set('vd-res-v1', { updated: st.updated, districts: st.districts, at }); ls.set('vd-hist-v1', st.history); ls.set('vd-events-v1', st.events);
  }

  // read one district and fold it in
  async function fetchOne(l) {
    const res = await fetch(l.href, { credentials: 'same-origin', cache: 'no-cache' });
    const body = await res.text();
    if (isBlock(res, body)) throw Object.assign(new Error('blocked'), { blocked: true });
    at[l.name] = Date.now();
    if (!res.ok) return;
    const next = parseDistrict(body), prev = st.districts[l.name];
    if (prev && sig(prev) !== sig(next)) note(l.name, prev, next);
    st.districts[l.name] = next; st.version++; st.updated = new Date().toISOString(); st.fetched++;
  }

  // When the app opens, anything missing or older than a minute and a half is read straight away, a few pages at once, so the whole map
  // fills in within seconds (one short burst). After that, updates are one page at a time within a gentle limit.
  async function fill() {
    const todo = links.filter(l => !st.districts[l.name] || Date.now() - (at[l.name] || 0) > FRESH_MS);
    st.progress = 0; st.total = todo.length;
    let next = 0;
    const worker = async () => {
      while (next < todo.length && !stopped && !st.blocked) {
        const l = todo[next++];
        try { await fetchOne(l); } catch (e) { if (e.blocked) { st.blocked = true; return; } }
        st.progress++;
        await new Promise(r => setTimeout(r, FILL_STAGGER_MS * FILL_PARALLEL));
      }
    };
    await Promise.all(Array.from({ length: FILL_PARALLEL }, (_, k) => new Promise(r => setTimeout(r, k * FILL_STAGGER_MS)).then(worker)));
    st.progress = 0; st.total = 0;
    save(true);
  }

  async function tick() {
    if (running || stopped) return;
    running = true;
    let gap = GAP_MS;
    try {
      if (!links) await discover();
      if (!filled) { filled = true; await fill(); if (st.blocked) throw Object.assign(new Error('blocked'), { blocked: true }); }
      const now = Date.now();
      // the district that is furthest past its due time
      let pick = null, worst = -Infinity;
      for (const l of links) { const over = now - (at[l.name] || 0) - every(l.name); if (over > worst) { worst = over; pick = l; } }
      if (pick && worst >= 0) { await fetchOne(pick); save(false); } else gap = 1500;
      st.blocked = false;
    } catch (e) {
      if (e.blocked) { st.blocked = true; gap = BLOCK_MS; filled = false; }
    }
    st.version++; running = false;
    if (!stopped) timer = setTimeout(tick, document.hidden ? Math.max(gap, HIDDEN_GAP_MS) : gap);
  }
  let filled = false;

  return {
    boundaries: loadBoundaries,
    snapshot: () => st,
    start() { if (!stopped) return; stopped = false; clearTimeout(timer); timer = setTimeout(tick, 200); },
    stop() { stopped = true; clearTimeout(timer); },
  };
})();
