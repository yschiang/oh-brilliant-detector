/* 兩條規則一起用：倍數規則管慢的、sigma 規則管快的，任一條叫就叫。資料、規則、計分、格子。
 *
 * 規則的手法：
 *   引擎原本的 static、ratio_base、ratio_nojump、ratio_height、floor_rise（寫法不變）
 *   sigma_above（這個實驗加的）：（最近 win 分鐘平均 − 平常）/ sigma > h，撐 forMin 分鐘。sigma = 1.4826 × 最近 3 天「差的絕對值」的中位數，至少要 360 點
 *     可以加：jump/look 瞬跳濾網（Latency）；height/hw 高度、clear 解除線（CPU、同 ratio_height）
 * 和 experiments/cusum 的 H 那一組（accum、form hold、unit z）是同一條規則。
 * buildSet、rollMedAbs、view、fire、union、score、rowOf 照抄 experiments/cusum/lib.js，那個資料夾沒有改。
 */
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '../..');
const E = require('../../site/engine.js'); require('../../site/extra.js'); require('../../site/redteam.js');
const U = E.util, RT = E.REDTEAM, T = E.TARGET, HIST = E.HIST, N = E.N, RG = E.REGIMES, GAP = E.MERGE_MIN, TAIL = E.TAIL_MIN;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const SETS = {
  tuning: { name: '調參', seeds: range(1, 20), rt: range(401, 408) },
  acceptance: { name: '驗收', seeds: range(101, 120), rt: range(301, 308) },
  second: { name: '1101 組', seeds: range(1101, 1120), rt: range(1201, 1208) },
  fresh: { name: '全新', seeds: range(1301, 1320), rt: range(1401, 1408) }
};
const SETN = Object.keys(SETS), SCENARIOS = { latency: ['latency'], cpu: ['cpu'], queue: ['queue_steady', 'queue_zigzag'], memory: ['memory'] }, METRICS = ['latency', 'cpu', 'queue'];
const ATTACKS = { latency: ['drift', 'jump'], cpu: ['step'], queue: ['rush', 'zigzag'], memory: [] }; // 盲點表要看的紅隊攻擊
const KINDS = { latency: ['slow', 'step', 'fast'], cpu: ['creep', 'step'], queue: ['一直堆：slow', '一直堆：medium', '一直堆：fast', '忽上忽下：slow', '忽上忽下：quick'] }; // 順序固定：每一批種子第一題的事故順序不一樣，不可以照出現的順序排
const rulesOf = f => JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', f), 'utf8')), merged = rulesOf('merged-2026-12-27.json'), baseline = rulesOf('baseline-static.json');
const page = rules => rules.filter(r => E.tierOf(r) === 'page').map(r => ({ method: r.method, params: r.params }));
const NET = m => ({ method: 'static', params: { thr: E.SC_BY_ID[SCENARIOS[m][0]].limit, forMin: T.limitHoldMin } });
const SPAN = 4320, MINPTS = 360, EPS = 1e-9;

/* ---------- 資料：一個指標、一種型態的所有題目 ---------- */
function buildSet(metric, seeds, rt, regime, withAttacks) {
  const out = [], opt = Object.assign({ lite: true }, regime.opt), short = id => E.SC_BY_ID[id].short, add = (sc, o) => out.push(Object.assign({ sc, over: o.quiet ? E.crossed(sc) : false }, o));
  SCENARIOS[metric].forEach(id => seeds.forEach(s => add(E.simulate(id, s, opt), { must: true, quiet: short(id) + '（事故題的空檔）', metric: short(id).split(' ')[0] })));
  RT.MEMBERS.forEach(m => {
    if (m.type === 'attack' && m.id !== 'jump') return;
    SCENARIOS[metric].filter(id => m.home === 'all' || m.home === id).forEach(id => {
      const n = m.type === 'normal' ? 1 : m.type === 'attack' ? 2 : 3;
      for (let lv = 0; lv < n; lv++) rt.forEach(s => add(RT.build(m, lv, s, id, opt)[0], { jump: m.id === 'jump', quiet: m.type === 'attack' ? null : m.name + (m.type === 'normal' ? '' : '，' + RT.LEVEL_NAMES[lv]), metric: short(id).split(' ')[0] }));
    });
  });
  if (withAttacks) attackSet(metric, rt, regime).forEach(d => out.push(d)); // 只給盲點表和調參的盲點條件用，不進成績
  return out;
}
function attackSet(metric, rt, regime) {
  const out = []; ATTACKS[metric].forEach(mid => { const M = RT.MEMBERS.find(x => x.id === mid); for (let lv = 0; lv < 3; lv++) rt.forEach((s, si) => out.push({ sc: RT.build(M, lv, s, M.home, Object.assign({ lite: true }, regime.opt))[0], attack: M.name + '｜' + M.levels[lv], si })); }); return out;
}
const twinOf = (id, seed, regime) => E.simulate(id, seed, Object.assign({ lite: true, plan: () => {} }, regime.opt)); // 分身：同一個種子，拿掉事故

/* ---------- 最近 3 天絕對值的中位數。Fenwick 樹，和 quantile_over_time(0.5) 一樣內插。NaN = 沒有樣本 ---------- */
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
    z: w => once('z' + w, () => { const o = new Float64Array(n), a = v.avg(w), b = v.normal(w), d = new Float64Array(n); for (let i = 0; i < n; i++) d[i] = a[i] - b[i]; const m = rollMedAbs(d); for (let i = HIST; i < n; i++) { const z = d[i] / (1.4826 * m[i]); o[i] = z === z ? z : 0; } return o; }) }; // 沒有 sigma 就當 0，不叫
  return v;
}

/* ---------- 規則 → 告警區間 [開始, 結束, ...]，中間斷不到 30 分鐘的併起來（和 E.episodes 一樣） ---------- */
const runsOf = (n, f) => { const o = []; let open = false; for (let i = HIST; i < n; i++) { const q = f(i); if (q !== open) { o.push(i); open = q; } } if (open) o.push(n); return Int32Array.from(o); };
const below = (q, c) => { const n = q.length, z = new Int32Array(n + 1); z[n] = n; for (let i = n - 1; i >= HIST; i--) z[i] = q[i] > c ? z[i + 1] : i; return z; }; // 從 i 起，第一個掉到解除線的時間
function fireAll(v, list) { // 一整串規則一起算；只差「撐幾分鐘」的共用同一組區間
  const n = v.x.length, memo = {}, once = (k, f) => memo[k] || (memo[k] = f());
  return list.map(r => {
    const p = r.params, f = p.forMin || 0, o = []; let c, z = null;
    if (r.method === 'static' || r.method === 'floor_rise') { // 這兩種從第 0 分鐘就開始算
      const x = v.x, w = p.winMin, m = w && v.low(w); let run = 0, st = 0; const push = e => { const k = o.length; if (k && st - o[k - 1] <= GAP) o[k - 1] = e; else o.push(st, e); };
      for (let i = w ? 2 * w - 1 : 0; i < n; i++) { if (w ? m[i] - m[i - w] > p.rise : x[i] > p.thr) { if (++run === f + 1) st = i; } else { if (run > f) push(i); run = 0; } } if (run > f) push(n); return o;
    }
    if (r.method === 'sigma_above') { c = once('s' + [p.win, p.h, p.jump, p.look, p.height, p.height && p.hw], () => { const y = v.z(p.win), g = p.jump ? v.gate(p.jump, p.look) : null, a = p.height ? v.avg(p.hw) : null, h = p.h + EPS; return runsOf(n, i => y[i] > h && (!g || g[i] === 1) && (!a || a[i] > p.height)); }); if (p.clear) z = once('z' + p.hw + '|' + p.clear, () => below(v.ratio(p.hw), p.clear)); }
    else { const q = v.ratio(p.winMin), t = p.ratio;
      if (r.method === 'ratio_base') c = once('b' + [p.winMin, t], () => runsOf(n, i => q[i] > t));
      else if (r.method === 'ratio_nojump') c = once('n' + [p.winMin, t, p.jump, p.lookMin], () => { const g = v.gate(p.jump, p.lookMin); return runsOf(n, i => q[i] > t && g[i] === 1); });
      else if (r.method === 'ratio_height') { c = once('h' + [p.winMin, t, p.height], () => { const a = v.avg(p.winMin); return runsOf(n, i => q[i] > t && a[i] > p.height); }); z = once('z' + p.winMin + '|' + p.clear, () => below(q, p.clear)); }
      else throw new Error('沒有這種手法：' + r.method); }
    let e = -1; for (let i = 0; i < c.length; i += 2) { const a = c[i], b = c[i + 1]; if (a <= e) { if (b > e) o[o.length - 1] = e = z ? z[b] : b; continue; } if (b - a <= f) continue; e = z ? z[b] : b; const k = o.length; if (k && a + f - o[k - 1] <= GAP) o[k - 1] = e; else o.push(a + f, e); }
    return o; });
}
function unionInto(a, na, b, nb, o) { // 併進 o，回傳長度
  let i = 0, j = 0, k = 0;
  while (i < na || j < nb) { let s, e; if (j >= nb || (i < na && a[i] <= b[j])) { s = a[i]; e = a[i + 1]; i += 2; } else { s = b[j]; e = b[j + 1]; j += 2; } if (k && s - o[k - 1] <= GAP) { if (e > o[k - 1]) o[k - 1] = e; } else { o[k++] = s; o[k++] = e; } }
  return k;
}
const union = (a, b) => { const o = []; unionInto(a, a.length, b, b.length, o); return o; };
const fireSet = (v, rules) => fireAll(v, rules).reduce(union, []);

/* 同一條 sigma 規則，慢慢算、另外寫一次：每分鐘把 3 天的差全部重新排序。掛進引擎（只在記憶體裡），--check 用 E.evalRules + E.score 對帳 */
const slowMemo = new WeakMap();
E.METHODS.sigma_above = { name: '偏離常態，用 sigma 量', params: [], fn(sc, p, x) {
  const n = x.length, c = new Uint8Array(n), mean = (i, w) => { let t = 0; for (let j = i - w + 1; j <= i; j++) t += x[j]; return t / w; };
  const usual = (i, w) => [1440, 10080, 20160].map(b => mean(i - b, w)).sort((q, r) => q - r)[1]; // i − 20160 − w + 1 < 0 時會是 NaN，不叫
  let box = slowMemo.get(x); if (!box) slowMemo.set(x, box = {}); const z = box[p.win] || (box[p.win] = (() => { // 每一分鐘是幾個 sigma
    const first = HIST + p.win - 1, diff = new Float64Array(n - first), o = new Float64Array(n).fill(NaN); for (let i = first; i < n; i++) diff[i - first] = mean(i, p.win) - usual(i, p.win); const size = diff.map(Math.abs);
    for (let i = first; i < n; i++) { const k = i - first, w = size.slice(Math.max(0, k - 4319), k + 1).sort(), m = w.length; if (m < 360) continue; const md = m % 2 ? w[(m - 1) / 2] : (w[m / 2 - 1] + w[m / 2]) / 2; o[i] = diff[k] / (1.4826 * md); } return o; })());
  let run = 0; for (let i = HIST; i < n; i++) {
    let ok = z[i] > p.h + 1e-9; if (ok && p.height) ok = mean(i, p.hw) > p.height;
    if (ok && p.jump) for (let j = i; j > i - p.look; j--) if (x[j - 1] > 0 && x[j] / x[j - 1] >= p.jump) { ok = false; break; }
    if (!ok && p.clear && run > (p.forMin || 0)) ok = mean(i, p.hw) / usual(i, p.hw) > p.clear; // 正在叫的，掉到解除線以下才停
    run = ok ? run + 1 : 0; c[i] = ok ? 1 : 0; }
  return c; } };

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
const cellOf = r => ({ n: r.n, missed: r.n - r.caught, early: r.early, fa: r.faClean.v, reset: r.p90Reset, jump: r.maxDetect, lit: r.lit, fails: r.fails });

/* ---------- 候選的格子 ---------- */
const cross = (...ls) => ls.reduce((a, l) => a.flatMap(x => l.map(y => Object.assign({}, x, y))), [{}]), dim = (k, l) => l.map(v => v === null ? {} : { [k]: v });
const grid = (method, dims, fixed) => cross([fixed || {}], ...Object.entries(dims).map(([k, l]) => dim(k, l))).filter(p => !(p.clear >= p.ratio)).map(params => ({ method, params }));
/* 現在用的家族。OLD = experiments/tradeoff 的格子；MORE = 這次多放的：撐更久、更低的倍數，因為「管慢的」那一條可能要撐比 30 分鐘久 */
const OLD = {
  latency: [grid('ratio_nojump', { winMin: [1, 3, 5, 10], ratio: [1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.6, 1.75, 2, 2.5, 3], jump: [1.2, 1.3, 1.4, 1.5, 1.7, 2, 2.5], lookMin: [15, 30, 60], forMin: [0, 2, 5, 10, 15, 20, 30] }, { base: 'med3' })],
  cpu: [grid('ratio_height', { winMin: [5, 10, 20, 30], ratio: [1.05, 1.08, 1.1, 1.12, 1.15, 1.2, 1.25, 1.3], height: [60, 65, 70, 75, 80, 85], forMin: [0, 5, 10, 15, 20, 30, 45, 60], clear: [1.01, 1.02, 1.04, 1.06, 1.1] }, { base: 'med3' })],
  queue: [grid('static', { thr: [3000, 3500, 4000, 4300, 4600, 4800], forMin: [0, 5] }), grid('ratio_base', { ratio: [1.5, 2, 3, 4, 6], forMin: [45, 90, 120, 180] }, { base: 'med3', winMin: 5 }), grid('floor_rise', { winMin: [45, 60, 90, 120], rise: [250, 400, 600, 800, 1200], forMin: [0, 10, 20] })]
};
const J = { jump: [1.2, 1.3, 1.4, 1.5, 1.7, 2, 2.5], lookMin: [15, 30, 60] }, MORE = {
  latency: grid('ratio_nojump', Object.assign({ winMin: [1, 3, 5, 10], ratio: [1.1], forMin: [10, 15, 20, 30, 45, 60, 90] }, J), { base: 'med3' }).concat(grid('ratio_nojump', Object.assign({ winMin: [1, 3, 5, 10], ratio: [1.15, 1.2, 1.25, 1.3], forMin: [45, 60, 90] }, J), { base: 'med3' })),
  cpu: grid('ratio_height', { winMin: [5, 10, 20, 30], ratio: [1.05, 1.08, 1.1, 1.12, 1.15], height: [60, 65, 70, 75], forMin: [90, 120], clear: [1.01, 1.02, 1.04, 1.06, 1.1] }, { base: 'med3' })
};
/* sigma 規則。前面一段和 experiments/cusum 的 H 一樣，H 之外多放更高的門檻：慢的有別人管，這一條可以更嚴 */
const jumpOpts = [{}].concat(cross(dim('jump', [1.2, 1.4, 1.7]), dim('look', [30, 60])));
const cpuOpts = cross(dim('height', [null, 65, 70, 75]), dim('clear', [null, 1.04, 1.1]), dim('hw', [10, 30])).filter(o => o.height || o.clear || o.hw === 10).map(o => o.height || o.clear ? o : {});
const sig = (...d) => cross(...d).map(params => ({ method: 'sigma_above', params }));
const SIGMA = {
  latency: sig(dim('win', [1, 3, 5]), dim('h', [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 7, 8]), dim('forMin', [0, 2, 5, 10, 15, 20, 30]), jumpOpts),
  cpu: sig(dim('win', [1, 5, 10, 20, 30]), dim('h', [0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6]), dim('forMin', [0, 5, 10, 15, 20, 30, 45, 60]), cpuOpts),
  queue: sig(dim('win', [1, 5]), dim('h', [2, 3, 4, 6, 10, 15, 25, 40]), dim('forMin', [0, 5, 10, 20, 30, 45, 60, 90, 120]))
};
/* 兩邊的清單。A 邊是規則的組合（Queue 三條或兩條），B 邊是一條 sigma。都不含保底 */
function sides(m) {
  const O = OLD[m]; if (m !== 'queue') { const A = O[0].concat(MORE[m]).map(r => [r]); return { A, B: SIGMA[m], nOld: O[0].length, nFamily: A.length }; }
  const A = []; O[0].forEach(s => O[1].forEach(r => O[2].forEach(f => A.push([s, r, f])))); const nFamily = A.length; O[0].forEach(s => O[2].forEach(f => A.push([s, f]))); return { A, B: SIGMA[m], nOld: nFamily, nFamily }; // 後面那一段：拿掉「偏離常態」，讓 sigma 取代它
}
const key = r => r.method + JSON.stringify(Object.keys(r.params).sort().map(k => [k, r.params[k]]));
const fromCusum = r => r.method === 'accum' && r.params.form === 'hold' && r.params.unit === 'z' ? { method: 'sigma_above', params: (({ unit, form, ...p }) => p)(r.params) } : r; // cusum 存的寫法 → 這裡的寫法
const QUICK = [{ method: 'ratio_nojump', params: { base: 'med3', winMin: 1, ratio: 1.15, jump: 1.7, lookMin: 30, forMin: 30 } }, { method: 'sigma_above', params: { win: 1, h: 5, forMin: 0, jump: 1.7, look: 30 } }]; // 交辦人先試過的那一組
module.exports = { ROOT, E, U, RT, T, RG, HIST, N, GAP, TAIL, SETS, SETN, SCENARIOS, METRICS, ATTACKS, KINDS, merged, baseline, page, NET, EPS, SPAN, MINPTS, OLD, MORE, SIGMA, QUICK, buildSet, attackSet, twinOf, rollMedAbs, view, fireAll, fireSet, union, unionInto, score, rowOf, cellOf, sides, key, fromCusum, cross, dim };
