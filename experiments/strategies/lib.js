/* 四種業界策略的規則、資料、計分。「平常」用 site/engine.js 的 med3 基準；資料和區間計分照抄 optimize.js，--check 會對帳。
 *
 * 新規則只有一種寫法：{ method: 'strategy', params }。用到哪些欄位，就是哪一種策略：
 *   win      平均幾分鐘（跟現有規則一樣）
 *   ratio    比平常高幾倍才叫
 *   height   Strategy 5：同時要高過這條固定的線
 *   long     Strategy 6：長窗幾分鐘。short = long / 12。兩個窗都要高過 ratio。有 long 就不用 win
 *   clear    Strategy 7：叫了之後，倍數掉到這條線以下才解除
 *   forMin   條件連續成立幾分鐘才叫（套在整個條件上）
 *   gate     只有 Latency 用：最近 look 分鐘沒有一分鐘跳 jump 倍，才可以開始叫
 */
'use strict';
const E = require('../../site/engine.js'); require('../../site/extra.js'); require('../../site/redteam.js');
const U = E.util, RT = E.REDTEAM, T = E.TARGET, HIST = E.HIST;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/* ---------- 資料：分組和 optimize.js 的 buildSet 一樣，多一批加驗 ---------- */
const SETS = { tuning: { seeds: range(1, 20), rt: range(401, 412) }, acceptance: { seeds: range(101, 120), rt: range(301, 312) }, confirmation: { seeds: range(201, 220), rt: range(501, 512) } };
const CONDS = [['default', {}], ['level1.15', { level: 1.15 }], ['weekend', { profile: 'weekend' }]];
const SCENARIOS = { queue: ['queue_steady', 'queue_zigzag'], cpu: ['cpu'], memory: ['memory'], latency: ['latency'] };
const METRICS = Object.keys(SCENARIOS), LIMIT = m => E.SC_BY_ID[SCENARIOS[m][0]].limit;
const netRule = m => ({ method: 'static', params: { thr: LIMIT(m), forMin: T.limitHoldMin } });
function buildSet(metric, set) {
  const out = [], { seeds, rt } = SETS[set];
  SCENARIOS[metric].forEach(id => {
    CONDS.forEach(([c, o]) => seeds.forEach(s => out.push({ sc: E.simulate(id, s, o), group: 'scen|' + id + '|' + c, cond: c, must: true, quiet: true })));
    RT.MEMBERS.forEach(m => {
      if (m.home !== 'all' && m.home !== id) return;
      for (let lv = 0; lv < 3; lv++) rt.forEach(s => out.push({ sc: RT.build(m, lv, s, id)[0], group: 'rt|' + m.id + '|' + lv + (m.home === 'all' ? '|' + id : ''),
        cond: 'redteam', must: m.type === 'attack' && lv < 2, quiet: m.type !== 'attack', hard: m.type === 'attack' && lv === 2, jump: m.id === 'jump' }));
    });
  });
  return out;
}

/* ---------- 規則 ---------- */
const shortOf = long => long / 12;
function view(sc) { // 一組資料的滾動平均和「比平常幾倍」，算過就留著。用完整組丟掉，記憶體才夠
  const x = sc.series.main, avg = {}, rat = {}, gates = {};
  const v = { sc, x, avg: w => avg[w] || (avg[w] = U.rollAvg(x, U.wpts(sc, w))),
    ratio: w => { if (!rat[w]) { const a = v.avg(w), b = U.baseline(sc, a, 'med3'), o = rat[w] = new Float64Array(x.length); for (let i = 0; i < x.length; i++) o[i] = b[i] > 0 ? a[i] / b[i] : NaN; } return rat[w]; }, // 沒有歷史 = NaN，比大小一律不成立
    gate: g => { const k = g.jump + '|' + g.look; if (!gates[k]) { const n = x.length, j = new Float64Array(n), o = new Uint8Array(n); for (let i = 1; i < n; i++) j[i] = x[i - 1] > 0 ? x[i] / x[i - 1] : 0; const m = U.rollMax(j, U.wpts(sc, g.look)); for (let i = 0; i < n; i++) o[i] = m[i] < g.jump ? 1 : 0; gates[k] = o; } return gates[k]; } };
  return v;
}
/* for + 解除門檻，照 Prometheus 的順序：這一分鐘的條件 = 超過叫的線，或（上一分鐘正在叫，而且還高過解除的線）；連續成立滿 forMin 才叫 */
function fireStrategy(v, p) {
  const n = v.x.length, o = new Uint8Array(n), f = Math.round(p.forMin * 60 / v.sc.step), now = v.ratio(p.long ? shortOf(p.long) : p.win), long = p.long ? v.ratio(p.long) : null, h = p.height ? v.avg(p.win) : null, g = p.gate ? v.gate(p.gate) : null;
  let run = 0;
  for (let i = HIST; i < n; i++) { // 前 14 天沒有「平常」可以比，一定不會叫，直接跳過
    let c = now[i] > p.ratio && (!long || long[i] > p.ratio) && (!h || h[i] > p.height) && (!g || g[i] === 1);
    if (!c && p.clear && run > f) c = now[i] > p.clear; // run > f 就是上一分鐘正在叫
    run = c ? run + 1 : 0; if (run > f) o[i] = 1;
  }
  return o;
}
const fire = (v, rule) => rule.method === 'strategy' ? fireStrategy(v, rule.params) : E.evalRule(v.sc, rule);
function fireAll(v, rules) { const o = new Uint8Array(v.sc.n); rules.forEach(r => { const f = fire(v, r); for (let i = 0; i < f.length; i++) if (f[i]) o[i] = 1; }); return o; }

/* ---------- PromQL ---------- */
const NAME = { queue: 'queue_depth', cpu: 'cpu_used_percent', memory: 'memory_used_percent', latency: 'txn:p95_seconds' };
function promql(p, metric, alert) {
  const M = NAME[metric], rec = w => `avg_over_time(${M}[${w}m])\n  / ${U.baseExpr(M, w, 'med3')}`;
  const wins = p.long ? [p.long, shortOf(p.long)] : [p.win], nm = w => `${metric}:ratio_to_normal:${w}m`, head = wins.map(w => ({ record: nm(w), expr: rec(w) }));
  let c = wins.map(w => `${nm(w)} > ${p.ratio}`);
  if (p.height) c.push(`avg_over_time(${M}[${p.win}m]) > ${p.height}`);
  if (p.gate) c.push(`max_over_time((${M} / (${M} offset 1m))[${p.gate.look}m:1m]) < ${p.gate.jump}`);
  let expr = c.join('\n  and\n');
  if (p.clear) expr = `(\n${expr}\n)\nor\n(\n${nm(wins[wins.length - 1])} > ${p.clear}\n  and ignoring (alertname, alertstate, severity)\nALERTS{alertname="${alert}", alertstate="firing"}\n)`;
  return { records: head, alert, expr, for: p.forMin + 'm' };
}

/* ---------- 說法 ---------- */
const old = require('../../tools/rule_text.js');
function sayOne(r) {
  if (r.method !== 'strategy') return old([r])[0];
  const p = r.params; return (p.long ? `長窗 ${p.long} 分和短窗 ${shortOf(p.long)} 分都比平常高 ${p.ratio} 倍` : `比平常 ${p.ratio} 倍`) + (p.height ? `，而且高過 ${p.height}` : '') + `、撐 ${p.forMin} 分` + (p.clear ? `、掉到 ${p.clear} 倍以下才解除` : '') + (p.gate ? `、排除 ${p.gate.look} 分內瞬跳 ${p.gate.jump} 倍` : '');
}
const say = (rules, metric) => { const net = JSON.stringify(netRule(metric)), l = rules.filter(r => JSON.stringify(r) !== net).map(sayOne); return l.length ? l.join('；') : '只有保底'; };

/* ---------- 告警區間和計分：照抄 optimize.js ---------- */
const GAP = E.MERGE_MIN * 60 / E.STEP, TAIL = E.TAIL_MIN * 60 / E.STEP;
const toIv = f => { // 和 E.episodes 一樣：連續的算一次，中間斷不到 30 分鐘的併起來。用 indexOf 跳，比較快
  const o = []; let i = f.indexOf(1);
  while (i >= 0) { let e = f.indexOf(0, i); if (e < 0) e = f.length; if (o.length && i - o[o.length - 1] <= GAP) o[o.length - 1] = e; else o.push(i, e); i = f.indexOf(1, e); }
  return o;
};
function union(a, b) {
  if (!a.length) return b; if (!b.length) return a;
  const o = []; let i = 0, j = 0, last = -1;
  while (i < a.length || j < b.length) {
    let s, e;
    if (j >= b.length || (i < a.length && a[i] <= b[j])) { s = a[i]; e = a[i + 1]; i += 2; } else { s = b[j]; e = b[j + 1]; j += 2; }
    if (last >= 0 && s - o[last] <= GAP) { if (e > o[last]) o[last] = e; } else { o.push(s, e); last = o.length - 1; }
  }
  return o;
}
function scoreIv(sc, iv) {
  const inc = sc.incidents, from = sc.scoreFrom, hit = inc.map(() => null), min = sc.step / 60; let fa = 0;
  for (let q = 0; q < iv.length; q += 2) {
    const s = iv[q], e = iv[q + 1]; if (e <= from) continue;
    let isHit = false;
    for (let k = 0; k < inc.length; k++) if (s >= inc[k].onset && s <= inc[k].end + TAIL) { isHit = true; if (!hit[k]) hit[k] = [s, e]; else hit[k][1] = e; }
    if (!isHit) fa++;
  }
  let early = 0, miss = 0;
  const incidents = inc.map((c, k) => {
    const h = hit[k], jump = c.kind === 'jump', lead = h && c.impact >= 0 ? (c.impact - h[0]) * min : null, detect = h ? (h[0] - c.onset) * min : null;
    const ok = jump ? detect !== null && detect <= T.jumpAlertMin : lead !== null && lead >= T.minLead;
    if (ok) early++; if (!h) miss++;
    return { kind: c.kind, caught: !!h, lead, detect, early: ok, runway: c.impact >= 0 ? (c.impact - c.onset) * min : null, reset: h ? Math.max(0, (h[1] - c.end) * min) : null };
  });
  return { incidents, n: inc.length, early, miss, late: inc.length - early - miss, fa, days: (sc.n - from) * sc.step / 86400 };
}
function layout(ds) {
  const by = f => { const o = {}; ds.forEach((d, i) => { const k = f(d); if (k) (o[k] = o[k] || []).push(i); }); return Object.entries(o); };
  const idx = f => ds.map((d, i) => f(d) ? i : -1).filter(i => i >= 0);
  return { quiet: by(d => d.quiet && d.group), cond: by(d => d.must && d.cond), must: idx(d => d.must), jump: idx(d => d.jump && d.must) };
}
function measure(scores, L) { // M0–M5，和 optimize.js 的 measure 同一套；多一個安靜資料的平均次數
  const pick = ix => ix.map(i => scores[i]), all = E.aggregate(pick(L.must));
  let w = -1, where = '', resetW = -1, F = 0, D = 0;
  L.quiet.forEach(([g, ix]) => { let f = 0, d = 0; ix.forEach(i => { f += scores[i].fa; d += scores[i].days; }); F += f; D += d; f = f / d * 14; if (f > w) { w = f; where = g; } });
  L.cond.forEach(([, ix]) => { const v = E.aggregate(pick(ix)).p90Reset, x = v === null ? Infinity : v; if (x > resetW) resetW = x; });
  const m = { caught: all.caught, n: all.n, early: all.early, max: all.maxEarly, fa: w, faWhere: where, faMean: F / D * 14, reset: resetW, jump: L.jump.length ? E.aggregate(pick(L.jump)).maxDetect : null, lead: all.p10Lead, medLead: all.medLead };
  const FA_BUDGET = 1; // 這個實驗是用「誤報預算 1 次」跑的。產品後來改成 2 次（Engine.TARGEFA_BUDGET），這裡釘住不跟著變，重跑才會得到同樣的結果
  const gate = { M0: all.passCaught, M2: w <= FA_BUDGET, M3: resetW <= T.resetMin }; if (m.jump !== null) gate.M4 = m.jump <= T.jumpAlertMin;
  m.fails = Object.keys(gate).filter(k => !gate[k]);
  const over = { M0: all.miss / all.n, M2: (w - FA_BUDGET) / FA_BUDGET, M3: (resetW - T.resetMin) / T.resetMin, M4: (m.jump - T.jumpAlertMin) / T.jumpAlertMin };
  m.excess = m.fails.reduce((s, k) => s + over[k], 0);
  return m;
}
module.exports = { E, T, SETS, SCENARIOS, METRICS, LIMIT, netRule, buildSet, view, fire, fireAll, shortOf, promql, sayOne, say, toIv, union, scoreIv, layout, measure };
