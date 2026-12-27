/* 誤報和提早抓到的取捨：資料、快的規則算法、區間計分、格子。
 *
 * 規則一律用引擎原本的寫法（{ method, params }），所以每一個候選都可以直接貼進 rules/*.json 丟給 judge.js。
 * 快的地方只有兩個：同一條線的平均、平常、谷底只算一次；告警存成區間 [開始, 結束, ...]，多條規則用區間合併。
 * buildSet、union、scoreIv 的做法照抄 experiments/sigma 和 experiments/strategies（那兩個資料夾沒有改）。--check 會跟引擎對帳。
 */
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '../..');
const E = require('../../site/engine.js'); require('../../site/extra.js'); require('../../site/redteam.js');
const U = E.util, RT = E.REDTEAM, T = E.TARGET, HIST = E.HIST, RG = E.REGIMES, GAP = E.MERGE_MIN, TAIL = E.TAIL_MIN; // 一點一分鐘
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const SETS = { tuning: { seeds: range(1, 20), rt: range(401, 408) }, acceptance: { seeds: range(101, 120), rt: range(301, 308) }, fresh: { seeds: range(701, 720), rt: range(901, 908) } };
const SCENARIOS = { queue: ['queue_steady', 'queue_zigzag'], memory: ['memory'], cpu: ['cpu'], latency: ['latency'] };
const rulesOf = f => JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', f), 'utf8')), merged = rulesOf('merged-2026-12-26.json'), baseline = rulesOf('baseline-static.json');
const tier = (rules, t) => rules.filter(r => E.tierOf(r) === t).map(r => ({ method: r.method, params: r.params }));

/* ---------- 資料：一個指標、一種型態的所有題目。分組照 site/redteam.js 的 regimeJob ---------- */
function buildSet(metric, seeds, rt, regime) {
  const out = [], opt = Object.assign({ lite: true }, regime.opt), short = id => E.SC_BY_ID[id].short, add = (sc, o) => out.push(Object.assign({ sc, over: o.quiet ? E.crossed(sc) : false }, o));
  SCENARIOS[metric].forEach(id => seeds.forEach(s => add(E.simulate(id, s, opt), { must: true, quiet: short(id) + '（事故題的空檔）', metric: short(id).split(' ')[0] })));
  RT.MEMBERS.forEach(m => {
    if (m.type === 'attack' && m.id !== 'jump') return;
    SCENARIOS[metric].filter(id => m.home === 'all' || m.home === id).forEach(id => {
      const n = m.type === 'normal' ? 1 : m.type === 'attack' ? 2 : 3;
      for (let lv = 0; lv < n; lv++) rt.forEach(s => add(RT.build(m, lv, s, id, opt)[0], { jump: m.id === 'jump', quiet: m.type === 'attack' ? null : m.name + (m.type === 'normal' ? '' : '，' + RT.LEVEL_NAMES[lv]), qid: id, metric: short(id).split(' ')[0] }));
    });
  });
  return out;
}
/* 分身：同一個種子、同一種型態，但是不放事故。拿來看「就算沒出事，規則也會碰巧在那段時間叫」 */
const twinOf = (id, seed, regime) => E.simulate(id, seed, Object.assign({ lite: true, plan: () => {} }, regime.opt));

/* ---------- 規則：回傳告警區間，中間斷不到 30 分鐘的併起來（和 E.episodes 一樣） ---------- */
function view(sc) { // 一組資料的各種線，算過就留著
  const x = sc.series.main, n = x.length, memo = {}, once = (k, f) => memo[k] || (memo[k] = f());
  const v = { sc, x, avg: w => once('a' + w, () => U.rollAvg(x, w)), low: w => once('m' + w, () => U.rollMin(x, w)), slope: w => once('s' + w, () => U.rollReg(x, w).slope),
    ratio: w => once('r' + w, () => { const a = v.avg(w), b = U.baseline(sc, a, 'med3'), o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = b[i] > 0 ? a[i] / b[i] : NaN; return o; }),
    gate: (jump, look) => once('g' + jump + '|' + look, () => { const m = once('j' + look, () => { const j = new Float64Array(n); for (let i = 1; i < n; i++) j[i] = x[i - 1] > 0 ? x[i] / x[i - 1] : 0; return U.rollMax(j, look); }), o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = m[i] < jump ? 1 : 0; return o; }) };
  return v;
}
function fire(v, r) {
  const p = r.params, n = v.x.length, f = p.forMin || 0, o = []; let run = 0, st = 0, i;
  if (p.keepMin || (p.base && p.base !== 'med3')) throw new Error('快的算法沒有做這種寫法');
  const push = e => { const k = o.length; if (k && st - o[k - 1] <= GAP) o[k - 1] = e; else o.push(st, e); };
  const step = c => { if (c) { if (++run === f + 1) st = i; } else { if (run > f) push(i); run = 0; } };
  if (r.method === 'static') { const x = v.x, t = p.thr; for (i = 0; i < n; i++) step(x[i] > t); }
  else if (r.method === 'slope') { const s = v.slope(p.winMin), t = p.perHour / 60; for (i = 0; i < n; i++) step(s[i] > t); }
  else if (r.method === 'floor_rise') { const w = p.winMin, m = v.low(w), t = p.rise; for (i = 2 * w - 1; i < n; i++) step(m[i] - m[i - w] > t); }
  else { // 跟平常比的三種。前 14 天沒有「平常」，一定不會叫
    const q = v.ratio(p.winMin), t = p.ratio;
    if (r.method === 'ratio_base') for (i = HIST; i < n; i++) step(q[i] > t);
    else if (r.method === 'ratio_nojump') { const g = v.gate(p.jump, p.lookMin); for (i = HIST; i < n; i++) step(q[i] > t && g[i] === 1); }
    else if (r.method === 'ratio_height') { const a = v.avg(p.winMin), h = p.height, c = p.clear; for (i = HIST; i < n; i++) step((q[i] > t && a[i] > h) || (run > f && q[i] > c)); }
    else throw new Error('沒有這種手法：' + r.method);
  }
  if (run > f) push(n); return o;
}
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

/* ---------- 計分：和 Engine.score 一樣，多一個 lit = 事故開始的那一刻，告警已經亮著 ---------- */
function score(sc, iv) {
  const inc = sc.incidents, m = inc.length, hit = new Array(m).fill(null); let fa = 0, lit = 0;
  for (let q = 0; q < iv.length; q += 2) {
    const s = iv[q], e = iv[q + 1]; if (e <= HIST) continue; let isHit = false;
    for (let k = 0; k < m; k++) { if (s < inc[k].onset && e > inc[k].onset) lit++; if (s >= inc[k].onset && s <= inc[k].end + TAIL) { isHit = true; if (!hit[k]) hit[k] = [s, e]; else hit[k][1] = e; } }
    if (!isHit) fa++;
  }
  let early = 0, miss = 0;
  const incidents = inc.map((c, k) => { const h = hit[k], jump = c.kind === 'jump', lead = h && c.impact >= 0 ? c.impact - h[0] : null, detect = h ? h[0] - c.onset : null, ok = jump ? detect !== null && detect <= T.jumpAlertMin : lead !== null && lead >= T.minLead;
    if (ok) early++; if (!h) miss++; return { kind: c.kind, caught: !!h, lead, detect, early: ok, runway: c.impact >= 0 ? c.impact - c.onset : null, reset: h ? Math.max(0, h[1] - c.end) : null }; });
  return { incidents, n: m, early, miss, late: m - early - miss, fa, days: (sc.n - HIST) / 1440, lit };
}
const withNotice = (page, note) => Object.assign({}, page, { notice: { n: page.n, early: page.incidents.filter((r, i) => r.early || note.incidents[i].early).length, fa: note.fa, days: page.days }, lit: note.lit }); // 和 scoreRules 一樣：有一層提早就算
function groups(ds) { const q = new Map(); ds.forEach((d, i) => { if (!d.quiet) return; const k = d.sc.id + d.quiet; if (!q.has(k)) q.set(k, { metric: d.metric, name: d.quiet, ix: [], over: [] }); const g = q.get(k); g.ix.push(i); g.over.push(d.over); }); return [...q.values()]; }
/* 一種型態一列：直接用引擎的 regimeRow。noteClean：通知次數，照定義已經是事故的那幾組不算（引擎的 notice.worst 連它們也算） */
function rowOf(regime, ds, scores, qs = groups(ds)) {
  const must = [], jump = []; let lit = 0; ds.forEach((d, i) => { if (d.must) { must.push(scores[i]); lit += scores[i].lit; } if (d.jump) jump.push(scores[i]); });
  const r = E.regimeRow(regime, must, jump, qs.map(g => ({ metric: g.metric, name: g.name, over: g.over, scores: g.ix.map(i => scores[i]) }))); r.lit = lit;
  if (r.notice) { let w = 0, at = ''; qs.forEach(g => { let f = 0, d = 0; g.ix.forEach((i, k) => { if (!g.over[k] && scores[i].notice) { f += scores[i].notice.fa; d += scores[i].notice.days; } }); if (d && f / d * 14 > w) { w = f / d * 14; at = g.name; } }); r.noteClean = { v: w, name: at }; }
  return r;
}

/* ---------- 五組規則和格子。每一格前後都放得比現在鬆、也比現在嚴。parts 的每一部分是一條規則 ---------- */
const S = (method, dims, fixed) => ({ method, dims, fixed: fixed || {} }), NET = m => ({ method: 'static', params: { thr: E.SC_BY_ID[SCENARIOS[m][0]].limit, forMin: T.limitHoldMin } });
const M3 = { base: 'med3' };
const GROUPS = {
  latency: { title: 'Latency（叫人）', metric: 'latency', parts: [S('ratio_nojump', { winMin: [1, 3, 5, 10], ratio: [1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.6, 1.75, 2, 2.5, 3], jump: [1.2, 1.3, 1.4, 1.5, 1.7, 2, 2.5], lookMin: [15, 30, 60], forMin: [0, 2, 5, 10, 15, 20, 30] }, M3)] },
  cpu: { title: 'CPU（叫人）', metric: 'cpu', parts: [S('ratio_height', { winMin: [5, 10, 20, 30], ratio: [1.05, 1.08, 1.1, 1.12, 1.15, 1.2, 1.25, 1.3], height: [60, 65, 70, 75, 80, 85], forMin: [0, 5, 10, 15, 20, 30, 45, 60], clear: [1.01, 1.02, 1.04, 1.06, 1.1] }, M3)] },
  memory: { title: 'Memory（叫人）', metric: 'memory', parts: [S('ratio_base', { winMin: [1, 5, 15, 30], ratio: [1.03, 1.05, 1.075, 1.1, 1.125, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.7], forMin: [0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180] }, M3)] },
  queue: { title: 'Queue（叫人層）', metric: 'queue', parts: [S('static', { thr: [3000, 3500, 4000, 4300, 4600, 4800], forMin: [0, 5] }), S('ratio_base', { ratio: [1.5, 2, 3, 4, 6], forMin: [45, 90, 120, 180] }, { base: 'med3', winMin: 5 }), S('floor_rise', { winMin: [45, 60, 90, 120], rise: [250, 400, 600, 800, 1200], forMin: [0, 10, 20] })] },
  notify: { title: 'Queue（通知層）', metric: 'queue', notify: true, parts: [S('ratio_base', { ratio: [1.1, 1.25, 1.5, 2.5, 5], forMin: [20, 45, 120, 240] }, { base: 'med3', winMin: 5 }), S('slope', { winMin: [3, 5, 10, 20], perHour: [1500, 2400, 3600, 6000, 10000], forMin: [5, 10, 20] }), S('floor_rise', { winMin: [60, 90, 120], rise: [250, 400, 700, 1200] }, { forMin: 10 })] }
};
const key = r => r.method + JSON.stringify(Object.keys(r.params).sort().map(k => [k, r.params[k]]));
function options(part) { // 一條規則的所有寫法
  const ks = Object.keys(part.dims); let l = [[]]; ks.forEach(k => { l = l.flatMap(c => part.dims[k].map((_, i) => c.concat(i))); });
  return l.map(at => ({ at, rule: { method: part.method, params: Object.assign({}, part.fixed, Object.fromEntries(ks.map((k, i) => [k, part.dims[k][at[i]]]))) } })).filter(o => !(o.rule.params.clear >= o.rule.params.ratio)); // 解除的線要比叫的線低
}
const currentRules = name => tier(merged[SCENARIOS[GROUPS[name].metric][0]], name === 'notify' ? 'notify' : 'page').filter(r => name === 'notify' || key(r) !== key(NET(GROUPS[name].metric))); // 不含保底
function space(name) {
  const g = GROUPS[name], opts = g.parts.map(options), now = currentRules(name), at = opts.map((l, i) => l.findIndex(o => key(o.rule) === key(now[i]))); if (now.length !== opts.length || at.includes(-1)) throw new Error(name + '：現在的設定不在格子裡');
  let combos = [[]]; opts.forEach(l => { combos = combos.flatMap(c => l.map((_, i) => c.concat(i))); });
  const steps = c => c.reduce((t, k, i) => t + opts[i][k].at.reduce((s, a, d) => s + Math.abs(a - opts[i][at[i]].at[d]), 0), 0); // 離現在的設定幾格
  return { g, opts, combos, current: combos.findIndex(c => c.every((k, i) => k === at[i])), steps, fixed: name === 'notify' ? [] : [NET(g.metric)], pageRules: name === 'notify' ? tier(merged.queue_steady, 'page') : null,
    rules: c => (name === 'notify' ? [] : [NET(g.metric)]).concat(c.map((k, i) => opts[i][k].rule)) };
}
module.exports = { ROOT, E, T, RG, HIST, SETS, SCENARIOS, GROUPS, merged, baseline, tier, NET, buildSet, twinOf, view, fire, union, score, withNotice, groups, rowOf, space, key };
