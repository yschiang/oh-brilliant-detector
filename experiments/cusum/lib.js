/* 累積證據的規則（視窗累積、EWMA、CUSUM）對照現在用的規則家族：資料、規則、快的計分、格子。
 *
 * 偏離 y = 最近 win 分鐘平均 / 平常 − 1（unit 'ratio'），或（平均 − 平常）/ sigma（unit 'z'，sigma = MAD，看 3 天）。平常 = med3。
 * 四種累積和一種不累積（method 'accum'，params.form）：
 *   mean   最近 W 分鐘 y 的平均                                   > h
 *   excess 最近 W 分鐘 clamp(y − k, 0, cap) 的平均                > h   只加超出的部分；cap = 一分鐘最多算多少
 *   ewma   s = a·y + (1−a)·上一分鐘的 s（y 先用 cap 封頂，從 0 開始） > h
 *   hold   不累積：y 自己 > h、撐 forMin 分鐘                            對照組
 *   cusum  s = max(0, 上一分鐘的 s + y − k)，封頂 top·h            > h   只當參考線
 * 可以加的條件：now 最近 5 分鐘 y 的平均也要 > now；jump/look 瞬跳濾網（只有 Latency）；height/hw 高度、clear 解除線（只有 CPU）。
 * y 沒有值的時候（只有開頭會發生）當 0。
 * buildSet、fire、union、score、rowOf 照抄 experiments/tradeoff/lib.js，那個檔沒有改。
 */
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '../..');
const E = require('../../site/engine.js'); require('../../site/extra.js'); require('../../site/redteam.js');
const U = E.util, RT = E.REDTEAM, T = E.TARGET, HIST = E.HIST, N = E.N, RG = E.REGIMES, GAP = E.MERGE_MIN, TAIL = E.TAIL_MIN;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const SETS = { tuning: { seeds: range(1, 20), rt: range(401, 408) }, acceptance: { seeds: range(101, 120), rt: range(301, 308) }, fresh: { seeds: range(1101, 1120), rt: range(1201, 1208) } };
const SCENARIOS = { queue: ['queue_steady', 'queue_zigzag'], cpu: ['cpu'], latency: ['latency'] }, METRICS = ['latency', 'cpu', 'queue'];
const rulesOf = f => JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', f), 'utf8')), merged = rulesOf('merged-2026-12-27.json'), baseline = rulesOf('baseline-static.json');
const page = rules => rules.filter(r => E.tierOf(r) === 'page').map(r => ({ method: r.method, params: r.params }));
const NET = m => ({ method: 'static', params: { thr: E.SC_BY_ID[SCENARIOS[m][0]].limit, forMin: T.limitHoldMin } });
const SPAN = 4320, MINPTS = 360, NOWWIN = 5;

/* ---------- 資料：一個指標、一種型態的所有題目 ---------- */
function buildSet(metric, seeds, rt, regime) {
  const out = [], opt = Object.assign({ lite: true }, regime.opt), short = id => E.SC_BY_ID[id].short, add = (sc, o) => out.push(Object.assign({ sc, over: o.quiet ? E.crossed(sc) : false }, o));
  SCENARIOS[metric].forEach(id => seeds.forEach(s => add(E.simulate(id, s, opt), { must: true, quiet: short(id) + '（事故題的空檔）', metric: short(id).split(' ')[0] })));
  RT.MEMBERS.forEach(m => {
    if (m.type === 'attack' && m.id !== 'jump') return;
    SCENARIOS[metric].filter(id => m.home === 'all' || m.home === id).forEach(id => {
      const n = m.type === 'normal' ? 1 : m.type === 'attack' ? 2 : 3;
      for (let lv = 0; lv < n; lv++) rt.forEach(s => add(RT.build(m, lv, s, id, opt)[0], { jump: m.id === 'jump', quiet: m.type === 'attack' ? null : m.name + (m.type === 'normal' ? '' : '，' + RT.LEVEL_NAMES[lv]), metric: short(id).split(' ')[0] }));
    });
  });
  return out;
}
const twinOf = (id, seed, regime) => E.simulate(id, seed, Object.assign({ lite: true, plan: () => {} }, regime.opt)); // 分身：同一個種子，拿掉事故

/* ---------- sigma：最近 3 天「差的絕對值」的中位數 × 1.4826。Fenwick 樹找中位數，和 quantile_over_time(0.5) 一樣內插 ---------- */
function rollMedAbs(d) {
  const n = d.length, idx = [], o = new Float64Array(n).fill(NaN); for (let i = 0; i < n; i++) if (d[i] === d[i]) idx.push(i);
  const m = idx.length; if (!m) return o; const x = d.map(Math.abs), ord = Int32Array.from(idx).sort((a, b) => x[a] - x[b]), rank = new Int32Array(n), val = new Float64Array(m + 1); ord.forEach((i, r) => { rank[i] = r + 1; val[r + 1] = x[i]; });
  const tree = new Int32Array(m + 1); let top = 1; while (top * 2 <= m) top *= 2;
  const put = (i, v) => { for (; i <= m; i += i & -i) tree[i] += v; }, kth = k => { let p = 0; for (let b = top; b; b >>= 1) if (p + b <= m && tree[p + b] < k) { p += b; k -= tree[p]; } return val[p + 1]; };
  let c = 0; for (let i = idx[0]; i < n; i++) { if (x[i] === x[i]) { put(rank[i], 1); c++; } const j = i - SPAN; if (j >= 0 && x[j] === x[j]) { put(rank[j], -1); c--; } if (c >= MINPTS) { const h = 0.5 * (c - 1), lo = Math.floor(h); o[i] = h > lo ? (kth(lo + 1) + kth(lo + 2)) / 2 : kth(lo + 1); } }
  return o;
}

/* ---------- 一組資料的各種線，算過就留著 ---------- */
function view(sc) {
  const x = sc.series.main, n = x.length, memo = {}, once = (k, f) => memo[k] || (memo[k] = f());
  const v = { sc, x, avg: w => once('a' + w, () => U.rollAvg(x, w)), low: w => once('m' + w, () => U.rollMin(x, w)), normal: w => once('b' + w, () => U.baseline(sc, v.avg(w), 'med3')),
    ratio: w => once('r' + w, () => { const a = v.avg(w), b = v.normal(w), o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = b[i] > 0 ? a[i] / b[i] : NaN; return o; }),
    gate: (jump, look) => once('g' + jump + '|' + look, () => { const m = once('j' + look, () => { const j = new Float64Array(n); for (let i = 1; i < n; i++) j[i] = x[i - 1] > 0 ? x[i] / x[i - 1] : 0; return U.rollMax(j, look); }), o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = m[i] < jump ? 1 : 0; return o; }),
    dev: (unit, w) => once('y' + unit + w, () => { // y，沒有值的當 0
      const o = new Float64Array(n); if (unit === 'ratio') { const r = v.ratio(w); for (let i = HIST; i < n; i++) o[i] = r[i] === r[i] ? r[i] - 1 : 0; return o; }
      const a = v.avg(w), b = v.normal(w), d = new Float64Array(n); for (let i = 0; i < n; i++) d[i] = a[i] - b[i]; const m = rollMedAbs(d); for (let i = HIST; i < n; i++) { const z = d[i] / (1.4826 * m[i]); o[i] = z === z ? z : 0; } return o; }),
    now: (unit, w) => once('n' + unit + w, () => U.rollAvg(v.dev(unit, w), NOWWIN)) };
  return v;
}
/* 累積的那條線 s。cusum 的封頂跟 h 有關，所以要給 h */
function lineOf(v, p) {
  const y = v.dev(p.unit, p.win), n = y.length, o = new Float64Array(n), cap = p.cap || Infinity, k = p.k || 0; let s = 0, i;
  if (p.form === 'ewma') { const a = p.a, b = 1 - a; for (i = HIST; i < n; i++) { const c = y[i] < cap ? y[i] : cap; o[i] = s = a * c + b * s; } return o; }
  if (p.form === 'cusum') { const lim = p.top ? p.top * p.h : Infinity; for (i = HIST; i < n; i++) { s += (y[i] < cap ? y[i] : cap) - k; if (s < 0) s = 0; else if (s > lim) s = lim; o[i] = s; } return o; }
  if (p.form === 'hold') return y;
  const W = p.W, c = new Float64Array(n), ex = p.form === 'excess'; // 視窗平均。前綴和
  let P = 0; for (i = HIST; i < n; i++) { let q = y[i]; if (ex) { q -= k; if (q < 0) q = 0; else if (q > cap) q = cap; } P += q; c[i] = P; o[i] = (P - (i - W >= HIST ? c[i - W] : 0)) / W; }
  return o;
}

/* ---------- 規則 → 告警區間 [開始, 結束, ...]，中間斷不到 30 分鐘的併起來（和 E.episodes 一樣） ---------- */
const EPS = 1e-9; // 前綴和有一點點誤差；門檻加上它，快的和慢的才會一樣
function fire(v, r) {
  const p = r.params, n = v.x.length, f = p.forMin || 0, o = []; let run = 0, st = 0, i;
  const push = e => { const k = o.length; if (k && st - o[k - 1] <= GAP) o[k - 1] = e; else o.push(st, e); };
  const step = c => { if (c) { if (++run === f + 1) st = i; } else { if (run > f) push(i); run = 0; } };
  if (r.method === 'static') { const x = v.x, t = p.thr; for (i = 0; i < n; i++) step(x[i] > t); }
  else if (r.method === 'floor_rise') { const w = p.winMin, m = v.low(w), t = p.rise; for (i = 2 * w - 1; i < n; i++) step(m[i] - m[i - w] > t); }
  else if (r.method === 'accum') { const s = lineOf(v, p), a = p.now ? v.now(p.unit, p.win) : null, g = p.jump ? v.gate(p.jump, p.look) : null, h = p.height ? v.avg(p.hw) : null, c = p.clear ? v.ratio(p.hw) : null;
    for (i = HIST; i < n; i++) step((s[i] > p.h + EPS && (!a || a[i] > p.now + EPS) && (!g || g[i] === 1) && (!h || h[i] > p.height)) || (c !== null && run > f && c[i] > p.clear)); }
  else { const q = v.ratio(p.winMin), t = p.ratio;
    if (r.method === 'ratio_base') for (i = HIST; i < n; i++) step(q[i] > t);
    else if (r.method === 'ratio_nojump') { const g = v.gate(p.jump, p.lookMin); for (i = HIST; i < n; i++) step(q[i] > t && g[i] === 1); }
    else if (r.method === 'ratio_height') { const a = v.avg(p.winMin), h = p.height, c = p.clear; for (i = HIST; i < n; i++) step((q[i] > t && a[i] > h) || (run > f && q[i] > c)); }
    else throw new Error('沒有這種手法：' + r.method); }
  if (run > f) push(n); return o;
}
function union(a, b) {
  if (!a.length) return b; if (!b.length) return a;
  const o = []; let i = 0, j = 0, last = -1;
  while (i < a.length || j < b.length) { let s, e;
    if (j >= b.length || (i < a.length && a[i] <= b[j])) { s = a[i]; e = a[i + 1]; i += 2; } else { s = b[j]; e = b[j + 1]; j += 2; }
    if (last >= 0 && s - o[last] <= GAP) { if (e > o[last]) o[last] = e; } else { o.push(s, e); last = o.length - 1; } }
  return o;
}
const fireSet = (v, rules) => rules.map(r => fire(v, r)).reduce(union, []);

/* 同一件事，慢慢算、另外寫一次：每一分鐘重新加整個視窗。掛進引擎（只在記憶體裡），--check 用 E.evalRules + E.score 對帳 */
E.METHODS.accum = { name: '累積證據', params: [], fn(sc, p, x) {
  const n = x.length, c = new Uint8Array(n), avg = (i, w) => { let t = 0; for (let j = i - w + 1; j <= i; j++) { if (j < 0) return NaN; t += x[j]; } return t / w; }, med = (a, b, d) => [a, b, d].sort((q, r) => q - r)[1];
  const norm = (i, w) => i - 20160 - w + 1 < 0 ? NaN : med(avg(i - 1440, w), avg(i - 10080, w), avg(i - 20160, w)), diff = new Float64Array(n).fill(NaN), y = new Float64Array(n); // y[i] = 0：沒有值
  for (let i = HIST; i < n; i++) { const a = avg(i, p.win), b = norm(i, p.win); diff[i] = a - b; if (p.unit === 'ratio' && b > 0) y[i] = a / b - 1; }
  if (p.unit === 'z') { const buf = []; const at = t => { let lo = 0, hi = buf.length; while (lo < hi) { const m = (lo + hi) >> 1; if (buf[m] < t) lo = m + 1; else hi = m; } return lo; }; // 排好的陣列，插入、刪除
    for (let i = HIST; i < n; i++) { const q = Math.abs(diff[i]); if (q === q) buf.splice(at(q), 0, q); const old = i - 4320 >= HIST ? Math.abs(diff[i - 4320]) : NaN; if (old === old) buf.splice(at(old), 1); const m = buf.length; if (m >= 360) { const s = 1.4826 * (m % 2 ? buf[(m - 1) / 2] : (buf[m / 2 - 1] + buf[m / 2]) / 2), z = diff[i] / s; if (z === z) y[i] = z; } } }
  const top = p.cap || Infinity, back = (i, w, f) => { let t = 0; for (let j = Math.max(HIST, i - w + 1); j <= i; j++) t += f(y[j]); return t / w; }; let s = 0, on = false, run = 0;
  for (let i = HIST; i < n; i++) {
    if (p.form === 'hold') s = y[i]; else if (p.form === 'mean') s = back(i, p.W, q => q); else if (p.form === 'excess') s = back(i, p.W, q => Math.min(top, Math.max(0, q - p.k)));
    else if (p.form === 'ewma') s = p.a * Math.min(top, y[i]) + (1 - p.a) * s; else s = Math.min(p.top ? p.top * p.h : Infinity, Math.max(0, s + Math.min(top, y[i]) - p.k));
    let ok = s > p.h + 1e-9; if (ok && p.now) ok = back(i, 5, q => q) > p.now + 1e-9; if (ok && p.height) ok = avg(i, p.hw) > p.height;
    if (ok && p.jump) for (let j = i; j > i - p.look; j--) if (x[j - 1] > 0 && x[j] / x[j - 1] >= p.jump) { ok = false; break; }
    if (!ok && on && p.clear) ok = avg(i, p.hw) / norm(i, p.hw) > p.clear;
    run = ok ? run + 1 : 0; on = run > (p.forMin || 0); c[i] = ok ? 1 : 0; // for 由引擎套
  }
  return c;
} };

/* ---------- 計分：和 Engine.score 一樣，多一個 lit = 事故開始的那一刻，告警已經亮著 ---------- */
function score(sc, iv) {
  const inc = sc.incidents, m = inc.length, hit = new Array(m).fill(null); let fa = 0, lit = 0;
  for (let q = 0; q < iv.length; q += 2) { const s = iv[q], e = iv[q + 1]; if (e <= HIST) continue; let isHit = false;
    for (let k = 0; k < m; k++) { if (s < inc[k].onset && e > inc[k].onset) lit++; if (s >= inc[k].onset && s <= inc[k].end + TAIL) { isHit = true; if (!hit[k]) hit[k] = [s, e]; else hit[k][1] = e; } }
    if (!isHit) fa++; }
  let early = 0, miss = 0;
  const incidents = inc.map((c, k) => { const h = hit[k], jump = c.kind === 'jump', lead = h && c.impact >= 0 ? c.impact - h[0] : null, detect = h ? h[0] - c.onset : null, ok = jump ? detect !== null && detect <= T.jumpAlertMin : lead !== null && lead >= T.minLead;
    if (ok) early++; if (!h) miss++; return { kind: c.kind, caught: !!h, lead, detect, early: ok, runway: c.impact >= 0 ? c.impact - c.onset : null, reset: h ? Math.max(0, h[1] - c.end) : null }; });
  return { incidents, n: m, early, miss, late: m - early - miss, fa, days: (sc.n - HIST) / 1440, lit };
}
function rowOf(regime, ds, scores) { // 直接用引擎的 regimeRow
  const q = new Map(), must = [], jump = []; let lit = 0;
  ds.forEach((d, i) => { if (d.must) { must.push(scores[i]); lit += scores[i].lit; } if (d.jump) jump.push(scores[i]); if (d.quiet) { const k = d.sc.id + d.quiet; if (!q.has(k)) q.set(k, { metric: d.metric, name: d.quiet, scores: [], over: [] }); q.get(k).scores.push(scores[i]); q.get(k).over.push(d.over); } });
  const r = E.regimeRow(regime, must, jump, [...q.values()]); r.lit = lit; return r;
}
const inf = v => v === null ? null : v;
const cellOf = r => ({ n: r.n, missed: r.n - r.caught, early: r.early, fa: r.faClean.v, reset: inf(r.p90Reset), jump: r.maxDetect, lead: r.p10Lead, lit: r.lit, fails: r.fails });

/* ---------- 一次替幾萬個候選計分：不建物件，只累計次數。--check 和 rowOf 對帳 ---------- */
const AGAIN = 120; // fa2：上一次誤報結束後兩小時內又叫，算同一次。只是換一種數法，不是裁判的規定
function Tally(ds, nc) {
  const G = new Map(), info = ds.map(d => { let g = -1; if (d.quiet && !d.over) { const k = d.sc.id + d.quiet; if (!G.has(k)) G.set(k, { i: G.size, n: 0 }); const q = G.get(k); q.n++; g = q.i; } return { g, must: !!d.must, jump: !!d.jump, inc: d.sc.incidents.map(c => [c.onset, c.end + TAIL, c.impact, c.end, c.kind === 'jump']) }; });
  const nM = ds.filter(d => d.must).reduce((t, d) => t + d.sc.incidents.length, 0), nJ = ds.filter(d => d.jump).reduce((t, d) => t + d.sc.incidents.length, 0), gs = [...G.values()], nG = gs.length;
  const fa = new Int32Array(nc * nG), fa2 = new Int32Array(nc * nG), early = new Int32Array(nc), miss = new Int32Array(nc), lit = new Int32Array(nc), reset = new Int32Array(nc * nM), lead = new Int32Array(nc * nM), nr = new Int32Array(nc), nl = new Int32Array(nc), jmax = new Int32Array(nc).fill(-1), jbad = new Int32Array(nc), h0 = new Int32Array(8), h1 = new Int32Array(8);
  return { add(di, c, iv, len) { // iv 要先併好
      const D = info[di], I = D.inc, m = I.length; for (let k = 0; k < m; k++) h0[k] = -1; let f = 0, l = 0, f2 = 0, last = -1e9;
      for (let q = 0; q < len; q += 2) { const s = iv[q], e = iv[q + 1]; if (e <= HIST) continue; let hit = false; for (let k = 0; k < m; k++) { const C = I[k]; if (s < C[0] && e > C[0]) l++; if (s >= C[0] && s <= C[1]) { hit = true; if (h0[k] < 0) h0[k] = s; h1[k] = e; } } if (!hit) { f++; if (s - last > AGAIN) f2++; last = e; } }
      if (D.g >= 0) { fa[c * nG + D.g] += f; fa2[c * nG + D.g] += f2; }
      if (D.must) { lit[c] += l; for (let k = 0; k < m; k++) { if (h0[k] < 0) { miss[c]++; continue; } const C = I[k], r = h1[k] - C[3]; reset[c * nM + nr[c]++] = r > 0 ? r : 0; if (C[2] >= 0) { const L = C[2] - h0[k]; lead[c * nM + nl[c]++] = L; if (L >= T.minLead) early[c]++; } else lead[c * nM + nl[c]++] = -1e9; } }
      if (D.jump) for (let k = 0; k < m; k++) { const d = h0[k] < 0 ? 1e9 : h0[k] - I[k][0]; if (d > jmax[c]) jmax[c] = d; if (d > T.jumpAlertMin) jbad[c]++; } },
    cell(c) { const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))] : null; let w = 0, w2 = 0; for (let g = 0; g < nG; g++) { const v = fa[c * nG + g] / gs[g].n, v2 = fa2[c * nG + g] / gs[g].n; if (v > w) w = v; if (v2 > w2) w2 = v2; }
      const rs = reset.subarray(c * nM, c * nM + nr[c]).slice().sort(), ls = lead.subarray(c * nM, c * nM + nl[c]).slice().sort(), p90 = pct(rs, 0.9), fails = [miss[c] > 0 && 'M0', !(p90 !== null && p90 <= T.resetMin) && 'M3', nJ > 0 && jbad[c] > 0 && 'M4'].filter(Boolean);
      return { n: nM, missed: miss[c], early: early[c], fa: w, fa2: w2, reset: p90, jump: nJ ? (jmax[c] >= 1e9 ? Infinity : jmax[c]) : null, lead: miss[c] ? -Infinity : pct(ls, 0.1), lit: lit[c], fails }; } };
}

/* ---------- 候選的格子 ---------- */
const cross = (...ls) => ls.reduce((a, l) => a.flatMap(x => l.map(y => Object.assign({}, x, y))), [{}]), dim = (k, l) => l.map(v => v === null ? {} : { [k]: v });
const GR = {
  latency: { ratio: { win: [1, 5], k: [0.05, 0.1, 0.15, 0.2, 0.3], cap: [0.1, 0.3, null], W: [5, 10, 15, 20, 30, 45, 60, 90], h: [0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.2], hm: [0.05, 0.08, 0.1, 0.13, 0.16, 0.2, 0.25, 0.3, 0.4], a: [0.5, 0.3, 0.2, 0.1, 0.07, 0.05, 0.03, 0.02], ecap: [0.5, null], ck: [0.05, 0.1, 0.15, 0.2], ch: [0.2, 0.4, 0.7, 1, 1.5, 2.5, 4], now: [null, 0.1, 0.2] },
    z: { win: [1, 5], k: [0.5, 1, 2, 3], cap: [3, null], W: [5, 10, 15, 20, 30, 45, 60, 90], h: [0.1, 0.25, 0.5, 1, 1.5, 2.5], hm: [0.75, 1, 1.5, 2, 2.5, 3, 4, 5], a: [0.5, 0.3, 0.2, 0.1, 0.05, 0.03, 0.02], ecap: [6, null], ck: [0.5, 1, 1.5, 2, 3], ch: [3, 6, 10, 15, 25, 40], now: [null, 1, 2] },
    opts: [{}].concat(cross(dim('jump', [1.2, 1.4, 1.7]), dim('look', [30, 60]))) },
  cpu: { ratio: { win: [1, 5], k: [0.03, 0.05, 0.08, 0.12], cap: [0.15, null], W: [15, 30, 60, 90, 120], h: [0.005, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12], hm: [0.05, 0.08, 0.1, 0.12, 0.15, 0.2, 0.25], a: [0.1, 0.05, 0.03, 0.02, 0.01], ecap: [null], ck: [0.03, 0.05, 0.08, 0.12], ch: [0.5, 1, 2, 3, 5, 8, 12], now: [null, 0.05] },
    z: { win: [1, 5], k: [0.5, 1, 2], cap: [3, null], W: [15, 30, 60, 120], h: [0.1, 0.25, 0.5, 1, 1.5, 2.5], hm: [0.75, 1, 1.5, 2, 2.5, 3], a: [0.1, 0.05, 0.03, 0.02, 0.01], ecap: [null], ck: [0.5, 1, 1.5, 2], ch: [10, 20, 40, 60, 100, 160], now: [null, 1] },
    opts: cross(dim('height', [null, 65, 70, 75]), dim('clear', [null, 1.04, 1.1]), dim('hw', [10, 30])).filter(o => o.height || o.clear || o.hw === 10).map(o => o.height || o.clear ? o : {}) },
  queue: { ratio: { win: [1, 5], k: [0.25, 0.5, 1, 2], cap: [2, null], W: [10, 20, 30, 60, 90, 120], h: [0.1, 0.25, 0.5, 1, 1.5, 2, 3, 4], hm: [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6], a: [0.2, 0.1, 0.05, 0.03, 0.02, 0.01], ecap: [2, 5, null], ck: [0.25, 0.5, 1, 2], ch: [5, 10, 20, 40, 80, 150, 300], now: [null, 0.5, 2] },
    z: { win: [1, 5], k: [1, 2, 4], cap: [10, null], W: [10, 20, 30, 60, 120], h: [0.5, 1, 2, 4, 8, 16, 30], hm: [2, 4, 6, 10, 15, 25, 40], a: [0.2, 0.1, 0.05, 0.03, 0.01], ecap: [10, null], ck: [1, 2, 4], ch: [30, 100, 300, 1000, 3000], now: [null, 4] }, opts: [{}] }
};
/* 回傳 [{ line, hs, opts }]：同一條累積線，配很多個門檻和條件 */
function lineGrid(metric, ref) {
  const out = [], g = GR[metric]; ['ratio', 'z'].forEach(unit => { const q = g[unit], u = [{ unit }], now = cross(dim('now', q.now), g.opts);
    if (ref) { cross(u, [{ form: 'cusum' }], dim('win', q.win), dim('k', q.ck), dim('top', [null, 1.2]), dim('h', q.ch)).forEach(l => out.push({ line: l, hs: [l.h], opts: now })); return; }
    cross(u, [{ form: 'mean' }], dim('win', q.win), dim('W', q.W)).forEach(l => out.push({ line: l, hs: q.hm, opts: now }));
    cross(u, [{ form: 'excess' }], dim('win', q.win), dim('k', q.k), dim('cap', q.cap), dim('W', q.W)).forEach(l => out.push({ line: l, hs: q.h.filter(h => !l.cap || h < 0.9 * l.cap), opts: now }));
    cross(u, [{ form: 'ewma' }], dim('win', q.win), dim('a', q.a), dim('cap', q.ecap)).forEach(l => out.push({ line: l, hs: q.hm, opts: now })); });
  return out;
}
/* Queue 的第二種候選：現在的三條規則，只把「偏離常態」換成累積；較低的固定線、看谷底照舊。累積的寫法少試一些 */
const QMIX = cross([{ unit: 'ratio', form: 'excess', win: 5, now: 0.25 }], dim('k', [0.25, 0.5, 1, 3]), dim('W', [30, 60, 120]), dim('h', [0.25, 0.5, 1, 2]))
  .concat(cross([{ unit: 'ratio', form: 'ewma', win: 5, now: 0.25 }], dim('a', [0.1, 0.03, 0.015]), dim('h', [0.5, 1, 2, 3])), cross([{ unit: 'z', form: 'excess', win: 5, now: 2, k: 1 }], dim('W', [30, 60, 120]), dim('h', [2, 5, 10])))
  .concat(cross([{ unit: 'ratio', form: 'excess', win: 5, now: 0.25 }], dim('k', [1, 3]), dim('W', [60, 120]), dim('h', [3, 4, 6])), cross([{ unit: 'ratio', form: 'ewma', win: 5, now: 0.25 }], dim('a', [0.03, 0.015]), dim('h', [4, 6])), cross([{ unit: 'z', form: 'excess', win: 5, now: 2, k: 1 }], dim('W', [60, 120]), dim('h', [20, 40]))); // 嚴的那一頭
/* 對照：不累積，照舊「超過一條線、撐幾分鐘」，但是偏離也用 sigma 量（Queue 再多試倍數的細格子）。拿來分開「換成 sigma」和「累積」各值多少 */
const hold = (unit, ...d) => cross([{ unit, form: 'hold' }], ...d).map(params => ({ method: 'accum', params }));
const HOLD = {
  latency: hold('z', dim('win', [1, 3, 5]), dim('h', [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6]), dim('forMin', [0, 2, 5, 10, 15, 20, 30]), GR.latency.opts),
  cpu: hold('z', dim('win', [1, 5, 10, 20, 30]), dim('h', [0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4]), dim('forMin', [0, 5, 10, 15, 20, 30, 45, 60]), GR.cpu.opts),
  queue: hold('ratio', dim('win', [5]), dim('h', [0.5, 1, 1.5, 2, 3, 5]), dim('forMin', [20, 30, 45, 60, 90, 120, 180])).concat(hold('z', dim('win', [5]), dim('h', [2, 3, 4, 6, 10, 15, 25]), dim('forMin', [20, 30, 45, 60, 90, 120])))
};
/* 現在用的家族：格子照抄 experiments/tradeoff */
const S = (method, dims, fixed) => cross([fixed || {}], ...Object.entries(dims).map(([k, l]) => dim(k, l))).filter(p => !(p.clear >= p.ratio)).map(params => ({ method, params }));
const FAMILY = {
  latency: [S('ratio_nojump', { winMin: [1, 3, 5, 10], ratio: [1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.6, 1.75, 2, 2.5, 3], jump: [1.2, 1.3, 1.4, 1.5, 1.7, 2, 2.5], lookMin: [15, 30, 60], forMin: [0, 2, 5, 10, 15, 20, 30] }, { base: 'med3' })],
  cpu: [S('ratio_height', { winMin: [5, 10, 20, 30], ratio: [1.05, 1.08, 1.1, 1.12, 1.15, 1.2, 1.25, 1.3], height: [60, 65, 70, 75, 80, 85], forMin: [0, 5, 10, 15, 20, 30, 45, 60], clear: [1.01, 1.02, 1.04, 1.06, 1.1] }, { base: 'med3' })],
  queue: [S('static', { thr: [3000, 3500, 4000, 4300, 4600, 4800], forMin: [0, 5] }), S('ratio_base', { ratio: [1.5, 2, 3, 4, 6], forMin: [45, 90, 120, 180] }, { base: 'med3', winMin: 5 }), S('floor_rise', { winMin: [45, 60, 90, 120], rise: [250, 400, 600, 800, 1200], forMin: [0, 10, 20] })]
};
const key = r => r.method + JSON.stringify(Object.keys(r.params).sort().map(k => [k, r.params[k]]));
module.exports = { ROOT, E, U, RT, T, RG, HIST, N, GAP, TAIL, SETS, SCENARIOS, METRICS, merged, baseline, page, NET, EPS, NOWWIN, AGAIN, GR, QMIX, HOLD, FAMILY, buildSet, twinOf, view, lineOf, fire, fireSet, union, score, rowOf, cellOf, Tally, lineGrid, cross, dim, key };
