// Where the numbers come from: the VEC's own district result pages, read by the visitor's browser (same site, so no cross-site
// requests and no server). One page per district, gently spaced, a full pass every few minutes while the app is open.
const VDX = (() => {
  const LIST = '/results/2026-results/district-election-page';
  const GAP_MS = 650, POLL_MS = 150000, BLOCK_MS = 300000;
  const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private */ } } };
  const cached = ls.get('vd-res-v1', null);
  const st = { updated: cached ? cached.updated : null, districts: cached ? cached.districts : {}, history: ls.get('vd-hist-v1', []), version: 0, progress: 0, blocked: false };
  let links = null, running = false, stopped = true, timer = 0, boundaries = null;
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

  async function discover() {
    const res = await fetch(LIST, { credentials: 'same-origin' });
    if (!res.ok) throw Object.assign(new Error('list ' + res.status), { status: res.status });
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const found = [];
    for (const a of doc.querySelectorAll('a.results-area-link[data-area-name]')) found.push({ name: a.getAttribute('data-area-name').replace(/\s+District$/i, '').trim(), href: a.getAttribute('href') });
    if (found.length < 80) throw new Error('district list incomplete');
    links = found;
  }

  function leaders() {
    const leads = {}; let counted = 0;
    for (const d of Object.values(st.districts)) {
      const list = d.tcp.some(c => c.votes > 0) ? d.tcp : d.fp, total = list.reduce((a, c) => a + c.votes, 0);
      if (!(total > 0)) continue;
      counted++; const top = list.slice().sort((a, b) => b.votes - a.votes)[0]; const k = top.party || 'Independent'; leads[k] = (leads[k] || 0) + 1;
    }
    return { counted, leads };
  }

  async function pass() {
    if (running || stopped) return;
    running = true; st.blocked = false;
    try {
      if (!links) await discover();
      let n = 0;
      for (const l of links) {
        if (stopped) break;
        const res = await fetch(l.href, { credentials: 'same-origin' });
        if (res.status === 403 || res.status === 429 || res.status === 999) throw Object.assign(new Error('blocked'), { status: res.status });
        if (res.ok) { st.districts[l.name] = parseDistrict(await res.text()); }
        st.progress = ++n; if (n % 4 === 0) st.version++;
        await new Promise(r => setTimeout(r, GAP_MS));
      }
      if (!stopped) {
        st.updated = new Date().toISOString();
        const { counted, leads } = leaders();
        st.history.push({ t: st.updated, counted, leads }); if (st.history.length > 400) st.history.splice(0, st.history.length - 400);
        ls.set('vd-res-v1', { updated: st.updated, districts: st.districts }); ls.set('vd-hist-v1', st.history);
      }
    } catch (e) {
      if (e.status === 403 || e.status === 429 || e.status === 999 || e.message === 'blocked') st.blocked = true;
    }
    st.progress = 0; st.version++; running = false;
    if (!stopped) timer = setTimeout(pass, st.blocked ? BLOCK_MS : POLL_MS);
  }

  return {
    boundaries: loadBoundaries,
    snapshot: () => st,
    start() { if (!stopped) return; stopped = false; const age = st.updated ? Date.now() - new Date(st.updated).getTime() : Infinity; clearTimeout(timer); timer = setTimeout(pass, age < 60000 ? Math.max(1000, POLL_MS - age) : 300); },
    stop() { stopped = true; clearTimeout(timer); },
    refresh() { if (!running) { clearTimeout(timer); const was = stopped; stopped = false; pass().finally(() => { stopped = was; }); } },
  };
})();
