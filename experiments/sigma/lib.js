/* Strategy 2 偏離常態：用 sigma 量，對照用倍數量。這裡放規則、sigma 的估法、資料、計分、PromQL。
 *
 * 「平常」= 引擎的 med3（昨天、上週、上上週同時段，取中間值）。
 *   差     resid = 最近 win 分鐘平均 − 平常
 *   sigma  = 這條線自己平常抖多大：拿最近 span 分鐘的「差」來算，而且只用 lag 分鐘以前的
 *   z      = 差 / sigma，也就是「比平常高幾個 sigma」
 * sigma 的三種算法（都寫得成 PromQL）：
 *   std    標準差（扣掉這段的平均）                         stddev_over_time
 *   iqr    中間一半的寬度 / 1.349（四分位差，不怕少數極端值）  quantile_over_time 0.75 − 0.25
 *   mad0   「差的絕對值」的中位數 × 1.4826（以平常值當中心）    quantile_over_time 0.5
 * 一條規則：{ method:'sigma'|'ratio', params:{ win, thr, forMin, [span, lag, est], [height], [clear | clearRatio], [gate] } }
 *   thr = 幾個 sigma，或幾倍。height：同時要高過的線。clear / clearRatio：叫了之後，掉到幾個 sigma／平常幾倍以下才解除。gate：排除瞬跳
 */
'use strict';
const E = require('../../site/engine.js'); require('../../site/extra.js'); require('../../site/redteam.js');
const { toIv, union, scoreIv } = require('../strategies/lib.js'); // 告警區間和區間計分：上一個實驗的同一份，--check 會再對一次
const U = E.util, RT = E.REDTEAM, T = E.TARGET, HIST = E.HIST, GAP = E.MERGE_MIN;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const SETS = { tuning: { seeds: range(1, 20), rt: range(401, 408) }, acceptance: { seeds: range(101, 120), rt: range(301, 308) }, confirmation: { seeds: range(201, 220), rt: range(501, 508) } };
const SCENARIOS = { queue: ['queue_steady', 'queue_zigzag'], memory: ['memory'], cpu: ['cpu'], latency: ['latency'] };
const MIN_PTS = 360; // sigma 至少要 6 小時的點，不夠就不叫

/* ---------- 資料：一個指標、一種型態的所有題目。分組和順序照 site/redteam.js 的 regimeJob ---------- */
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

/* ---------- sigma ---------- */
/* 滾動分位數，和 Prometheus 的 quantile_over_time 一樣內插。先排名次，再用樹狀累計數（Fenwick）找第 k 小 */
function rollQuantiles(x, w, qs, minPts) {
  const n = x.length, idx = []; for (let i = 0; i < n; i++) if (x[i] === x[i]) idx.push(i);
  const m = idx.length, out = qs.map(() => new Float64Array(n).fill(NaN)); if (!m) return out;
  const ord = Int32Array.from(idx).sort((a, b) => x[a] - x[b]), rank = new Int32Array(n), val = new Float64Array(m + 1); ord.forEach((i, r) => { rank[i] = r + 1; val[r + 1] = x[i]; });
  const tree = new Int32Array(m + 1); let top = 1; while (top * 2 <= m) top *= 2;
  const put = (i, d) => { for (; i <= m; i += i & -i) tree[i] += d; }, kth = k => { let p = 0; for (let b = top; b; b >>= 1) if (p + b <= m && tree[p + b] < k) { p += b; k -= tree[p]; } return val[p + 1]; };
  let c = 0;
  for (let i = idx[0]; i < n; i++) {
    if (x[i] === x[i]) { put(rank[i], 1); c++; }
    const j = i - w; if (j >= 0 && x[j] === x[j]) { put(rank[j], -1); c--; }
    if (c >= minPts) for (let q = 0; q < qs.length; q++) { const h = qs[q] * (c - 1), lo = Math.floor(h), f = h - lo, a = kth(lo + 1); out[q][i] = f ? a * (1 - f) + kth(Math.min(c, lo + 2)) * f : a; }
  }
  return out;
}
function sigmaOf(r, est, span) {
  if (est === 'std') return U.rollStd(r, span, MIN_PTS);
  if (est === 'iqr') { const [a, b] = rollQuantiles(r, span, [0.25, 0.75], MIN_PTS); return a.map((v, i) => (b[i] - v) / 1.349); }
  return rollQuantiles(r.map(Math.abs), span, [0.5], MIN_PTS)[0].map(v => v * 1.4826);
}

/* ---------- 一組資料的各種線，算過就留著 ---------- */
function view(sc) {
  const x = sc.series.main, n = x.length, memo = {}, once = (k, f) => memo[k] || (memo[k] = f());
  const v = { sc, x,
    avg: w => once('a' + w, () => U.rollAvg(x, w)), normal: w => once('b' + w, () => U.baseline(sc, v.avg(w), 'med3')),
    ratio: w => once('r' + w, () => { const a = v.avg(w), b = v.normal(w); return a.map((y, i) => b[i] > 0 ? y / b[i] : NaN); }),
    resid: w => once('d' + w, () => { const a = v.avg(w), b = v.normal(w); return a.map((y, i) => y - b[i]); }),
    sigma: (w, est, span) => once('s' + w + est + span, () => sigmaOf(v.resid(w), est, span)),
    z: p => once('z' + p.win + p.est + p.span + '|' + p.lag, () => { const d = v.resid(p.win), s = v.sigma(p.win, p.est, p.span), o = new Float64Array(n).fill(NaN); for (let i = Math.max(HIST, p.lag); i < n; i++) o[i] = d[i] / s[i - p.lag]; return o; }),
    gate: g => once('g' + g.jump + '|' + g.look, () => { const j = new Float64Array(n), o = new Uint8Array(n); for (let i = 1; i < n; i++) j[i] = x[i - 1] > 0 ? x[i] / x[i - 1] : 0; const m = U.rollMax(j, g.look); for (let i = 0; i < n; i++) o[i] = m[i] < g.jump ? 1 : 0; return o; }) };
  return v;
}
/* 回傳告警區間 [開始, 結束, ...]，中間斷不到 30 分鐘的併起來。順序照 Prometheus：
 * 這一分鐘的條件 = 該叫的都成立，或（上一分鐘正在叫，而且還高過解除的線）；連續成立滿 forMin 才叫 */
function fireDev(v, method, p) {
  const n = v.x.length, s = method === 'sigma' ? v.z(p) : v.ratio(p.win), thr = p.thr, f = p.forMin, h = p.height ? v.avg(p.win) : null, H = p.height, g = p.gate ? v.gate(p.gate) : null;
  const cs = p.clearRatio ? v.ratio(p.win) : p.clear !== undefined ? s : null, ct = p.clearRatio || p.clear, o = [];
  let run = 0, st = 0; const push = e => { const k = o.length; if (k && st - o[k - 1] <= GAP) o[k - 1] = e; else o.push(st, e); };
  for (let i = HIST; i < n; i++) { // 前 14 天沒有「平常」，一定不會叫
    if ((s[i] > thr && (h === null || h[i] > H) && (g === null || g[i] === 1)) || (cs !== null && run > f && cs[i] > ct)) { if (++run === f + 1) st = i; }
    else { if (run > f) push(i); run = 0; }
  }
  if (run > f) push(n); return o;
}
const isNew = r => r.method === 'sigma' || r.method === 'ratio';
const fireIv = (v, r) => isNew(r) ? fireDev(v, r.method, r.params) : toIv(E.evalRule(v.sc, r));
const fireSet = (v, rules) => rules.map(r => fireIv(v, r)).reduce(union, []);

/* ---------- 計分：每一種型態一列，直接用引擎的 regimeRow，總成績用引擎的 overall ---------- */
function rowOf(regime, ds, scores) {
  const q = new Map(); ds.forEach((d, i) => { if (!d.quiet) return; const k = d.metric + d.quiet; if (!q.has(k)) q.set(k, { metric: d.metric, name: d.quiet, scores: [], over: [] }); const g = q.get(k); g.scores.push(scores[i]); g.over.push(d.over); });
  return gate(E.regimeRow(regime, scores.filter((_, i) => ds[i].must), scores.filter((_, i) => ds[i].jump), [...q.values()]));
}
/* 這個實驗是用「誤報預算 2 次、照定義已經是事故的誘餌也算誤報」跑的。引擎後來不再判誤報，所以那條線釘在這裡，重跑結果才一樣 */
const FA_BUDGET = 2;
function gate(r) {
  const { fails, pass, notice, ...rest } = r, passFa = r.fa.v <= FA_BUDGET, f = ['M0', 'M2', 'M3', 'M4'].filter(m => m === 'M2' ? !passFa : fails.includes(m)); // 欄位順序照當時的
  return { ...rest, passFa, fails: f, pass: !f.length, notice };
}
function withNotice(page, notify) { // 和引擎的 scoreRules 一樣：一件事故只要有一層提早，就算提早通知
  return Object.assign({}, page, { notice: { n: page.n, early: page.incidents.filter((r, i) => r.early || notify.incidents[i].early).length, fa: notify.fa, days: page.days } });
}

/* ---------- PromQL ---------- */
const NAME = { queue: 'queue_depth', cpu: 'cpu_used_percent', memory: 'memory_used_percent', latency: 'txn:p95_seconds' };
const dur = m => m % 1440 === 0 ? m / 1440 + 'd' : m % 60 === 0 ? m / 60 + 'h' : m + 'm';
function promql(rule, metric, alert) {
  const p = rule.params, M = NAME[metric], a = `avg_over_time(${M}[${p.win}m])`, b = U.baseExpr(M, p.win, 'med3'), pre = metric + ':', w = p.win + 'm', records = [], rat = pre + 'ratio_to_normal:' + w; let sig = rat;
  if (rule.method === 'ratio' || p.clearRatio) records.push({ record: rat, expr: `${a}\n  / ${b}` });
  if (rule.method === 'sigma') {
    const d = pre + 'above_normal:' + w, s = `${pre}sigma_${p.est}:${w}`, R = (m, x) => `${x || d}[${dur(p.span)}]${p.lag ? ' offset ' + dur(p.lag) : ''}`; sig = `${pre}sigmas_above_normal:${w}`;
    records.push({ record: d, expr: `${a}\n  - ${b}` }); if (p.est === 'mad0') records.push({ record: d + ':abs', expr: `abs(${d})` });
    records.push({ record: s, expr: ({ std: `stddev_over_time(${R()})`, iqr: `(quantile_over_time(0.75, ${R()})\n  - quantile_over_time(0.25, ${R()})) / 1.349`, mad0: `1.4826 * quantile_over_time(0.5, ${R(0, d + ':abs')})` })[p.est] + `\n  and count_over_time(${R()}) >= ${MIN_PTS}` });
    records.push({ record: sig, expr: `${d} / ${s}` });
  }
  const c = [`${sig} > ${p.thr}`]; if (p.height) c.push(`${a} > ${p.height}`); if (p.gate) c.push(`max_over_time((${M} / (${M} offset 1m))[${p.gate.look}m:1m]) < ${p.gate.jump}`);
  let expr = c.join('\n  and\n');
  if (p.clearRatio || p.clear !== undefined) expr = `(\n${expr}\n)\nor\n(\n${p.clearRatio ? rat : sig} > ${p.clearRatio || p.clear}\n  and ignoring (alertname, alertstate, severity)\nALERTS{alertname="${alert}", alertstate="firing"}\n)`;
  return { records, alert, expr, for: p.forMin + 'm' };
}

/* ---------- 說法 ---------- */
const EST = { std: '標準差', iqr: '四分位差', mad0: 'MAD' }, old = require('../../tools/rule_text.js');
const sayEst = p => `${EST[p.est]}、看 ${dur(p.span).replace('d', ' 天')}、${p.lag ? '避開最近 ' + p.lag / 60 + ' 小時' : '不避開'}`;
function say(r) {
  if (r.method === 'ratio_height') return `比平常 ${r.params.ratio} 倍，而且高過 ${r.params.height}、撐 ${r.params.forMin} 分、掉到 ${r.params.clear} 倍以下才解除`;
  if (!isNew(r)) return old([r])[0];
  const p = r.params, u = r.method === 'sigma';
  return `${p.win} 分平均比平常高 ${p.thr} ${u ? '個 sigma' : '倍'}` + (p.height ? `，而且高過 ${p.height}` : '') + `、撐 ${p.forMin} 分` + (p.clearRatio ? `、掉到平常 ${p.clearRatio} 倍以下才解除` : p.clear !== undefined ? `、掉到 ${p.clear} ${u ? '個 sigma ' : '倍'}以下才解除` : '') + (p.gate ? `、排除 ${p.gate.look} 分內瞬跳 ${p.gate.jump} 倍` : '') + (u ? `（sigma：${sayEst(p)}）` : '');
}
module.exports = { FA_BUDGET, gate, E, U, RT, T, HIST, SETS, SCENARIOS, NAME, MIN_PTS, buildSet, rollQuantiles, sigmaOf, view, fireDev, fireIv, fireSet, isNew, toIv, union, scoreIv, rowOf, withNotice, promql, say, sayEst, EST, dur };
