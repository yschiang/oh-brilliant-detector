/* 只用調參資料：試格子、畫兩條取捨線、挑報告要列的點。
 * 線一「整齊版」：誤報和提早都只看整齊版。線二「連難題一起」：誤報取所有說法裡最差的，提早取所有說法的合計（每一種說法一樣重）。
 * 候選都要在整齊版七種（貼地：五種）全部合格。 */
'use strict';
const L = require('./lib.js'), { E, RG, HIST, T, X, F } = L, GAP = E.MERGE_MIN, TAIL = E.TAIL_MIN, NONE = [];
const cross = g => Object.keys(g).reduce((a, k) => a.flatMap(o => g[k].map(v => Object.assign({}, o, { [k]: v }))), [{}]);
const NET = m => T.NET(m), stored = m => JSON.parse(require('fs').readFileSync(L.SNAP + `/experiments/tradeoff/results-frontier-${m}.json`, 'utf8'), (k, v) => v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v);
const singles = m => { const S = stored(m); return S.report.map((k, i) => ({ id: '單' + 'ABCDEFGH'[i], rules: S.line.find(c => c.k === k).rules })).concat({ id: '現在', rules: L.page(L.inUse[T.SCENARIOS[m][0]]) }, { id: '門檻', rules: L.baseline[T.SCENARIOS[m][0]] }); };

const GRID = {
  cpu_effort: { winMin: [10, 20, 30], ratio: [1.05, 1.08, 1.12, 1.15, 1.2], height: [60, 70, 75], forMin: [0, 5, 15, 30, 45], clear: [1.02, 1.04, 1.06, 1.1], lo: [0.2, 1] },
  queue_pair: { h: [0, 1000, 1500, 2000, 3000], W: [5, 10, 20], perHour: [0, 1200, 3000], r: [null, 0.97, 0.9, 0.8], g: [null, 1.1, 1.25], forMin: [0, 5, 10, 20] },
  queue_rise: { h: [0, 1000, 1500, 2000, 2500, 3000, 3500], W: [5, 10, 20], perHour: [0, 600, 1200, 2400, 3600, 6000], forMin: [0, 5, 10, 20] }, // 只看 Queue 的對照
  gate: { W: [5, 10, 20], r: [null, 0.97, 0.9], g: [null, 1.1, 1.25] },
  share: { W: [5, 10, 15, 30, 60], r: [0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9], F: [0, 5, 10, 20, 30], minVol: [10, 30, 60] },
  req: { bucket: ['global', 'hod', 'how', 'mix'], k: [1.25, 2, 3], dMin: [10, 20, 30] }
};
/* 候選 = [家族, 加上去的那條（或整組）, 固定的那幾條] */
function space(m) {
  if (m === 'cpu') return { fixed: { net: [NET('cpu')] }, cands: cross(GRID.cpu_effort).filter(p => p.clear < p.ratio).map(p => ({ fam: 'P', fix: 'net', add: { method: 'cpu_effort', params: p } })) };
  const now = L.page(L.inUse.queue_steady), nn = r => T.key(r) !== T.key(NET('queue')), cands = [];
  const pair = cross(GRID.queue_pair).filter(p => p.r || p.g).map(p => ({ method: 'queue_pair', params: p })), rise = cross(GRID.queue_rise).map(p => ({ method: 'queue_rise', params: p }));
  pair.forEach(a => cands.push({ fam: 'P1', fix: 'net', add: a })); pair.forEach(a => cands.push({ fam: 'P2', fix: 'now', add: a }));
  singles('queue').filter(s => s.id !== '門檻').forEach(s => cross(GRID.gate).filter(g => g.r || g.g).forEach(g => cands.push({ fam: 'P3', fix: 'net', set: s.rules.filter(nn).map(of => ({ method: 'gated', of, params: g })) })));
  rise.forEach(a => cands.push({ fam: 'C1', fix: 'net', add: a, single: true })); rise.forEach(a => cands.push({ fam: 'C2', fix: 'now', add: a, single: true }));
  return { fixed: { net: [NET('queue')], now }, cands };
}
const rulesOf = (sp, c) => sp.fixed[c.fix].concat(c.set || [c.add]);

const buf = { first: new Int32Array(8), last: new Int32Array(8), fa: 0 };
function fast(a, b, inc) { // 兩份區間邊併邊算；和 T.score 一樣（--check 對帳）
  const na = a.length, nb = b.length, n = inc.length; let i = 0, j = 0, s = -1, e = -1, fa = 0; for (let k = 0; k < n; k++) buf.first[k] = -1;
  for (;;) { let ps, pe; const more = i < na || j < nb; if (more) { if (j >= nb || (i < na && a[i] <= b[j])) { ps = a[i]; pe = a[i + 1]; i += 2; } else { ps = b[j]; pe = b[j + 1]; j += 2; } if (s >= 0 && ps - e <= GAP) { if (pe > e) e = pe; continue; } }
    if (s >= 0 && e > HIST) { let hit = false; for (let k = 0; k < n; k++) if (s >= inc[k].onset && s <= inc[k].end + TAIL) { hit = true; if (buf.first[k] < 0) buf.first[k] = s; buf.last[k] = e; } if (!hit) fa++; }
    if (!more) break; s = ps; e = pe; }
  buf.fa = fa; return buf;
}
const p90 = l => { l.sort((a, b) => a - b); return l[Math.min(l.length - 1, Math.round(0.9 * (l.length - 1)))]; };

function sweep(m) {
  const sp = space(m), C = sp.cands.length, names = Object.keys(L.STORIES[m]), res = {}; names.forEach(s => { res[s] = Array.from({ length: C }, () => ({ early: 0, miss: 0, fa: 0, faBase: 0, pass: 0, reset: 0 })); });
  const uniq = new Map(), kid = r => { const k = JSON.stringify(r); if (!uniq.has(k)) uniq.set(k, [uniq.size, r]); return uniq.get(k)[0]; }, ref = sp.cands.map(c => (c.set || [c.add]).map(kid)), list = [...uniq.values()].map(x => x[1]);
  RG.forEach((regime, ri) => {
    const ds = L.buildSet(m, 'tuning', regime), qs = T.groups(ds), gi = new Int32Array(ds.length).fill(-1), clean = qs.map(g => g.over.filter(o => !o).length); qs.forEach((g, k) => g.ix.forEach((i, z) => { if (!g.over[z]) gi[i] = k; }));
    ds.forEach(d => { d.v = T.view(d.sc); d.fix = {}; Object.keys(sp.fixed).forEach(k => { d.fix[k] = sp.fixed[k].map(r => T.fire(d.v, r)).reduce(T.union, []); }); });
    names.forEach(st => { const fa = qs.map(() => new Uint32Array(C)), rs = Array.from({ length: C }, () => []), miss = new Uint16Array(C);
      ds.forEach((d, di) => { const p = L.story(d, st), f = list.map(r => r.method === 'queue_rise' && st !== 'tidy' ? null : L.fire(d.v, p, r)), inc = d.sc.incidents;
        for (let c = 0; c < C; c++) { const q = sp.cands[c]; if (q.single && st !== 'tidy') continue; const ids = ref[c]; let iv = f[ids[0]]; for (let k = 1; k < ids.length; k++) iv = T.union(iv, f[ids[k]]); const o = fast(d.fix[q.fix], iv, inc); if (gi[di] >= 0) fa[gi[di]][c] += o.fa; if (d.must) for (let k = 0; k < inc.length; k++) { if (o.first[k] < 0) { miss[c]++; continue; } if (inc[k].impact >= 0 && inc[k].impact - o.first[k] >= 15) res[st][c].early++; rs[c].push(Math.max(0, o.last[k] - inc[k].end)); } }
        d.pair = null; });
      for (let c = 0; c < C; c++) { if (sp.cands[c].single && st !== 'tidy') continue; const o = res[st][c]; let w = 0; qs.forEach((g, k) => { if (clean[k]) w = Math.max(w, fa[k][c] / clean[k]); }); o.miss += miss[c]; o.fa = Math.max(o.fa, w); if (!ri) o.faBase = w; const z = rs[c].length ? p90(rs[c]) : null; o.reset = Math.max(o.reset, z === null ? Infinity : z); if (!miss[c] && z !== null && z <= 30) o.pass++; } });
  });
  sp.cands.forEach((c, k) => { c.k = k; c.by = Object.fromEntries(names.filter(s => !c.single || s === 'tidy').map(s => [s, res[s][k]])); });
  return { sp, names };
}
/* 線：誤報由少到多，提早要嚴格變多。一樣的：另一條線的誤報少 → 另一條線的提早多 → 編號小 */
function line(cands, x, y, x2, y2) { const s = cands.slice().sort((a, b) => x(a) - x(b) || y(b) - y(a) || x2(a) - x2(b) || y2(b) - y2(a) || a.k - b.k), out = []; s.forEach(c => { if (!out.length || y(c) > y(out[out.length - 1])) out.push(c); }); return out; }
function thin(l, x, y, max) { // 兩端，再一個一個加離已選最遠的
  if (l.length <= max) return l; const xs = l.map(c => Math.log1p(x(c))), ys = l.map(y), sx = Math.max(...xs) - Math.min(...xs) || 1, sy = Math.max(...ys) - Math.min(...ys) || 1, d = (i, j) => Math.hypot((xs[i] - xs[j]) / sx, (ys[i] - ys[j]) / sy), pick = new Set([0, l.length - 1]);
  while (pick.size < max) { let b = -1, bi = 0; l.forEach((_, i) => { if (pick.has(i)) return; const v = Math.min(...[...pick].map(j => d(i, j))); if (v > b) { b = v; bi = i; } }); pick.add(bi); } return l.filter((_, i) => pick.has(i));
}
const got = o => o.early + (o.hard || 0); // 貼地：刁鑽（剩 70% 在這裡）也算進挑點，表裡分開寫
const tidyX = c => c.by.tidy.fa, tidyY = c => got(c.by.tidy), allX = c => Math.max(...Object.values(c.by).map(o => o.fa)), allY = c => Object.values(c.by).reduce((t, o) => t + got(o), 0);
/* 報告只挑誤報不超過 top 的點。top = 只看一條線的那條取捨線，調參時誤報最多的那一點；再多的沒有東西可以比 */
function choose(sp, need, top, cap) {
  const pair = sp.cands.filter(c => !c.single && c.by.tidy.pass === need), ctrl = sp.cands.filter(c => c.single && c.by.tidy.pass === need), out = { passed: pair.length, passedControl: ctrl.length, lines: {}, rows: [] }, slim = c => ({ k: c.k, fam: c.fam, rules: c.rules || rulesOf(sp, c), tidy: c.by.tidy, allFa: allX(c), allEarly: allY(c), by: c.by });
  const A = line(pair, tidyX, tidyY, allX, allY), B = line(pair, allX, allY, tidyX, tidyY); out.lines.tidy = A.map(slim); out.lines.all = B.map(slim); const got = new Set(), add = (l, t) => l.forEach((c, i) => { if (got.has(c.k)) return; got.add(c.k); out.rows.push(Object.assign({ id: l.length === 1 && t.length > 1 ? t : t + (i + 1) }, slim(c))); });
  add(thin(A.filter(c => tidyX(c) <= top), tidyX, tidyY, 5), '齊'); add(thin(B.filter(c => allX(c) <= top), allX, allY, 5), '難'); if (ctrl.length) { const C = line(ctrl, tidyX, tidyY, tidyX, tidyY); out.lines.control = C.map(slim); add(thin(C.filter(c => tidyX(c) <= top), tidyX, tidyY, 6), '對'); }
  // 每一種用法各自最好的一點：誤報不超過 cap 的裡面，抓最多的。「齊」只看整齊版，「難」看全部說法
  if (cap) [...new Set(pair.map(c => c.fam))].forEach(f => { const best = (x, y, x2, y2) => pair.filter(c => c.fam === f && x(c) <= cap + 1e-9).sort((a, b) => y(b) - y(a) || x(a) - x(b) || x2(a) - x2(b) || y2(b) - y2(a) || a.k - b.k)[0]; [['齊', best(tidyX, tidyY, allX, allY)], ['難', best(allX, allY, tidyX, tidyY)]].forEach(([t, c]) => { if (c) add([c], f + t); (out.best = out.best || {})[f + t] = c ? c.k : null; }); });
  return out;
}

/* ---------- 貼地 ---------- */
const QUIET = X.QUIET, floorOnes = () => { const S = JSON.parse(require('fs').readFileSync(L.SNAP + '/experiments/silence-tradeoff/results-frontier.json', 'utf8')).lines, f = k => S[k].report.map(c => S[k].line.find(q => q.c === c).rule), a = f('all|fa'), b = f('all|faH'); return a.map((one, i) => ({ id: '合' + (i + 1), rules: { one } })).concat(b.slice(0, -1).map((one, i) => ({ id: '合' + (i + 9), rules: { one }, cal: true }))); };
function sweepFloor() {
  const names = Object.keys(L.STORIES.floor), sh = cross(GRID.share), rq = [null].concat(cross(GRID.req)), ones = floorOnes().filter(o => !o.cal), cands = [];
  sh.forEach((share, a) => rq.forEach((req, b) => cands.push({ fam: b ? 'P2' : 'P1', a, b, rules: req ? { share, req } : { share } }))); sh.forEach((share, a) => ones.forEach((o, z) => cands.push({ fam: 'P3', a, b: rq.length + z, rules: { share, one: o.rules.one } })));
  const C = cands.length, P = L.F.PROFILES, n = L.SETS.tuning.floor.length, B = rq.length + ones.length, mk = () => ({ ok: new Uint16Array(C), hard: new Uint16Array(C), fa: P.map(() => new Uint16Array(C * 13)), rs: P.map(() => Array.from({ length: C }, () => [])) }), R = {}; names.forEach(s => { R[s] = mk(); });
  P.forEach((pf, pi) => { const ds = L.buildFloor('tuning', [pf]).filter(d => d.type !== 'extra');
    ds.forEach(d => { const one = ones.map(o => L.floorIv(d, null, o.rules)), inc = d.incidents, cell = d.must || d.type === 'attack' ? -1 : QUIET.indexOf(d.member + '|' + d.lv);
      names.forEach(st => { if (st === 'lumps' && pf !== 'batch') return; const p = L.floorStory(d, st), S = sh.map(r => L.shareIv(p, r, d.from, d.to)), Q = rq.map(t => t ? L.reqTimer(p, t, d.from, d.to) : NONE).concat(one), W = R[st];
        for (let c = 0; c < C; c++) { const o = X.fast(S[cands[c].a], Q[cands[c].b], inc); if (cell >= 0) { W.fa[pi][c * 13 + cell] += o.fa; continue; } for (let k = 0; k < inc.length; k++) { if (o.first[k] < 0) continue; const ok = o.first[k] <= inc[k].clock + L.X.DEADLINE; if (d.must) { if (ok) W.ok[c]++; if (st === 'tidy') W.rs[pi][c].push(Math.max(0, o.last[k] - inc[k].end)); } else if (ok) W.hard[c]++; } } });
      d.pair = null; }); });
  const bi = P.indexOf('batch');
  cands.forEach((c, k) => { c.k = k; c.by = {}; names.filter(s => s !== 'lumps').forEach(st => { const W = R[st]; let fa = 0; P.forEach((_, p) => { for (let q = 0; q < 13; q++) fa = Math.max(fa, W.fa[p][k * 13 + q] / n); }); c.by[st] = { early: W.ok[k], hard: W.hard[k], fa }; }); let fb = 0; for (let q = 0; q < 13; q++) fb = Math.max(fb, R.lumps.fa[bi][k * 13 + q] / n); let other = 0; P.forEach((_, p) => { if (p !== bi) for (let q = 0; q < 13; q++) other = Math.max(other, R.tidy.fa[p][k * 13 + q] / n); });
    c.by.lumps = { early: R.lumps.ok[k], fa: Math.max(fb, other), batchOnly: true }; c.by.tidy.pass = P.filter((_, p) => { const z = R.tidy.rs[p][k]; return z.length && p90(z) <= 30; }).length; c.by.tidy.reset = Math.max(...P.map((_, p) => R.tidy.rs[p][k].length ? p90(R.tidy.rs[p][k]) : 999)); });
  return { sp: { cands }, names };
}
module.exports = { GRID, NET, singles, floorOnes, space, rulesOf, sweep, sweepFloor, choose, fast, line, thin, QUIET };
