/* 試整個格子（給一批種子）。回傳每一組候選在七種型態的成績。也可以只給幾組規則（list），兩條路用同一個計分器。 */
'use strict';
const L = require('./lib.js'), { HIST, GAP, EPS, RG } = L;
const BL = 32;
/* s > t 的區間，寫進 buf，回傳長度。先看每 32 分鐘的最大值，整塊都不到就跳過 */
function blockMax(s) { const n = s.length, m = Math.ceil((n - HIST) / BL), o = new Float64Array(m); for (let b = 0; b < m; b++) { let q = -Infinity; for (let i = HIST + b * BL, e = Math.min(n, i + BL); i < e; i++) if (s[i] > q) q = s[i]; o[b] = q; } return o; }
function above(s, bm, t, buf) { const n = s.length; let k = 0, open = false; for (let b = 0; b < bm.length; b++) { let i = HIST + b * BL; if (!(bm[b] > t)) { if (open) { buf[k++] = i; open = false; } continue; } for (const e = Math.min(n, i + BL); i < e; i++) { if (s[i] > t) { if (!open) { buf[k++] = i; open = true; } } else if (open) { buf[k++] = i; open = false; } } } if (open) buf[k++] = n; return k; }
const below = (q, c) => { const n = q.length, z = new Int32Array(n + 1); z[n] = n; for (let i = n - 1; i >= HIST; i--) z[i] = q[i] > c ? z[i + 1] : i; return z; }; // 從 i 起，第一個掉到解除線的時間
const runsOf = (n, f) => { const o = []; let open = false; for (let i = HIST; i < n; i++) { const q = f(i); if (q !== open) { o.push(i); open = q; } } if (open) o.push(n); return Int32Array.from(o); };

/* 一整串規則一起算。只差「撐幾分鐘」的共用同一組區間，比一條一條算快很多；其他手法照 L.fire */
function fireAll(v, list) {
  const n = v.x.length, memo = {}, once = (k, f) => memo[k] || (memo[k] = f());
  return list.map(r => { if (!r) return []; const p = r.params, f = p.forMin, up = r.method === 'ratio_height' || !!p.clear, hd = p.form === 'hold'; if (!up && !hd && r.method !== 'ratio_nojump') return L.fire(v, r);
    const w = hd ? p.hw : p.winMin, q = hd && !up ? null : v.ratio(w), c = hd ? once(['h', p.unit, p.win, p.h, p.jump, p.look, p.height, p.height && p.hw], () => { const y = v.dev(p.unit, p.win), g = p.jump ? v.gate(p.jump, p.look) : null, a = p.height ? v.avg(p.hw) : null; return runsOf(n, i => y[i] > p.h + EPS && (!g || g[i] === 1) && (!a || a[i] > p.height)); }) : up ? once(['c', p.winMin, p.ratio, p.height], () => { const a = v.avg(p.winMin); return runsOf(n, i => q[i] > p.ratio && a[i] > p.height); }) : once(['c', p.winMin, p.ratio, p.jump, p.lookMin], () => { const g = v.gate(p.jump, p.lookMin); return runsOf(n, i => q[i] > p.ratio && g[i] === 1); });
    const z = up ? once(['z', w, p.clear], () => below(q, p.clear)) : null, o = []; let e = -1;
    for (let i = 0; i < c.length; i += 2) { const a = c[i], b = c[i + 1]; if (a <= e) { if (b > e) o[o.length - 1] = e = z ? z[b] : b; continue; } if (b - a <= f) continue; e = z ? z[b] : b; const k = o.length; if (k && a + f - o[k - 1] <= GAP) o[k - 1] = e; else o.push(a + f, e); } return o; });
}
function plan(metric, which) { // 候選的清單，順序固定。desc(c) → 規則（含保底）
  const net = L.NET(metric), F = L.FAMILY[metric];
  if (which === 'family') { let c = [[]]; F.forEach((l, i) => { c = c.flatMap(x => l.map((_, k) => x.concat(k))); }); return { kind: 'parts', lists: F, combos: c, rules: c.map(x => () => [net].concat(x.map((k, i) => F[i][k]))) }; }
  if (which === 'hold' && metric !== 'queue') { const l = L.HOLD[metric]; return { kind: 'parts', lists: [l], combos: l.map((_, k) => [k]), rules: l.map(r => () => [net, r]) }; }
  if (which === 'mix' || which === 'bare' || which === 'hold') { const A = which === 'mix' ? L.QMIX.map(params => ({ method: 'accum', params })) : which === 'hold' ? L.HOLD.queue : [null], ls = [F[0], A, F[2]]; let c = [[]]; ls.forEach(l => { c = c.flatMap(x => l.map((_, k) => x.concat(k))); }); return { kind: 'parts', lists: ls, combos: c, rules: c.map(x => () => [net].concat(x.map((k, i) => ls[i][k]).filter(Boolean))) }; }
  const g = L.lineGrid(metric, which === 'ref'), rules = []; g.forEach(l => l.hs.forEach(h => l.opts.forEach(o => rules.push(() => [net, { method: 'accum', params: Object.assign({}, l.line, { h }, o) }])))); return { kind: 'lines', g, rules };
}
function runPlan(P, ds, T, metric, base) { // base：這一個 plan 在 T 裡的起點
  const net = L.NET(metric), A = new Int32Array(1 << 16), C = new Int32Array(1 << 16);
  ds.forEach((d, di) => { const v = P.views[di], nt = L.fire(v, net), n = v.x.length;
    if (P.kind === 'parts') { const iv = P.lists.map(l => fireAll(v, l)), k = P.lists.length; let last = [], pre = [];
      P.combos.forEach((c, ci) => { if (k === 1) { const u = L.union(nt, iv[0][c[0]]); T.add(di, base + ci, u, u.length); return; } // 前兩條沒變就不用重併
        if (c[0] !== last[0] || c[1] !== last[1]) { pre = L.union(L.union(nt, iv[0][c[0]]), iv[1][c[1]]); last = c; } const u = L.union(pre, iv[2][c[2]]); T.add(di, base + ci, u, u.length); }); return; }
    const memo = {}, once = (key, f) => memo[key] || (memo[key] = f()); let ci = base;
    const mask = (p, o) => o.now || o.jump || o.height ? once([o.now && p.unit + p.win, o.now, o.jump, o.look, o.height, o.height && o.hw].join('|'), () => { const a = o.now ? v.now(p.unit, p.win) : null, g = o.jump ? v.gate(o.jump, o.look) : null, h = o.height ? v.avg(o.hw) : null; return runsOf(n, i => (!a || a[i] > o.now + EPS) && (!g || g[i] === 1) && (!h || h[i] > o.height)); }) : null;
    P.g.forEach(l => { let s = null, bm = null; l.hs.forEach((h, hi) => { if (!s) { s = L.lineOf(v, Object.assign({ h }, l.line)); bm = blockMax(s); } const na = above(s, bm, h + EPS, A);
      l.opts.forEach(o => { let nc = 0; const emit = (a, b) => { if (nc && a - C[nc - 1] <= GAP) { if (b > C[nc - 1]) C[nc - 1] = b; } else { C[nc++] = a; C[nc++] = b; } };
        if (na) { const M = mask(l.line, o), z = o.clear ? once('c' + o.hw + '|' + o.clear, () => below(v.ratio(o.hw), o.clear)) : null; let i = 0, j = 0;
          if (!M && !z) { nc = 0; for (; i < na; i += 2) emit(A[i], A[i + 1]); }
          else { const ml = M ? M.length : 2; while (i < na && j < ml) { const ma = M ? M[j] : HIST, mb = M ? M[j + 1] : n, a = A[i] > ma ? A[i] : ma, b = A[i + 1] < mb ? A[i + 1] : mb; if (a < b) emit(a, z ? z[b] : b); if (A[i + 1] < mb) i += 2; else j += 2; } } }
        if (nt.length) { const u = L.union(nt, Array.from(C.subarray(0, nc))); T.add(di, ci++, u, u.length); } else T.add(di, ci++, C, nc); }); }); });
  });
}
const sum = l => l.reduce((a, b) => a + b, 0);
const total = cs => ({ n: sum(cs.map(c => c.n)), early: sum(cs.map(c => c.early)), worstEarly: Math.min(...cs.map(c => c.early)), nEach: cs[0].n, fa: Math.max(...cs.map(c => c.fa)), faMean: sum(cs.map(c => c.fa)) / cs.length, faBase: cs[0].fa, fa2: Math.max(...cs.map(c => c.fa2)), missed: sum(cs.map(c => c.missed)), lit: sum(cs.map(c => c.lit)), nPass: cs.filter(c => !c.fails.length).length, reset: Math.max(...cs.map(c => c.reset)), jump: cs[0].jump === null ? null : Math.max(...cs.map(c => c.jump)), lead: Math.min(...cs.map(c => c.lead)) });
/* whichs：['accum','ref','family',…]。回傳 { which: [{ k, rules(), cells, t }] } */
function sweep(metric, whichs, set) {
  const P = whichs.map(w => plan(metric, w)), base = []; let nc = 0; P.forEach(p => { base.push(nc); nc += p.rules.length; }); const cells = Array.from({ length: nc }, () => []);
  RG.forEach(regime => { const ds = L.buildSet(metric, set.seeds, set.rt, regime), T = L.Tally(ds, nc);
    ds.forEach((d, di) => { const v = L.view(d.sc); P.forEach((p, i) => { p.views = { 0: v }; const one = { add: (_, c, iv, len) => T.add(di, c, iv, len) }; runPlan(p, [d], one, metric, base[i]); p.views = null; }); d.sc.series = null; });
    for (let c = 0; c < nc; c++) cells[c].push(T.cell(c)); });
  const out = {}; whichs.forEach((w, i) => { out[w] = P[i].rules.map((r, k) => ({ k, which: w, rules: r, cells: cells[base[i] + k], t: total(cells[base[i] + k]) })); }); return out;
}
/* 只考幾組寫好的規則 */
function evalRules(metric, list, set, regimes = RG) {
  const cells = list.map(() => []);
  regimes.forEach(regime => { const ds = L.buildSet(metric, set.seeds, set.rt, regime), T = L.Tally(ds, list.length); ds.forEach((d, di) => { const v = L.view(d.sc), memo = {}; list.forEach((rules, c) => { const iv = rules.map(r => { const k = L.key(r); return memo[k] || (memo[k] = L.fire(v, r)); }).reduce(L.union, []); T.add(di, c, iv, iv.length); }); d.sc.series = null; }); cells.forEach((l, c) => l.push(T.cell(c))); });
  return cells.map(cs => ({ cells: cs, t: total(cs) }));
}
module.exports = { plan, sweep, evalRules, total, sum };
