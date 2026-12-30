#!/usr/bin/env node
/* 自動搜尋：只用現有手法、現有參數，每個指標找一組合格、提早抓到最多的規則。
 * 合格 = 底線 M0（必抓的事故全部叫到，晚叫也算）、誤報預算 M2、過關線 M3 和 M4（有跳高題才看）。排序：合格的先比提早抓到幾次（M1，至少早 TARGET.minLead 分鐘才算），再比最慢一成早多久（M5），再比規則少、鄰居穩。
 * 用法：node optimize.js --metric queue|memory|cpu|latency|all [--quick]
 *       node optimize.js --check      計分對帳：rules/hand-v1.json（人工版：換成 Strategy 之前的那一組）在驗收資料上，和 judge.js、redteam.js 逐格比
 *       node optimize.js --metric queue|cpu --probe    補充試算：格子加寬，再加一條較低的固定門檻
 *       node optimize.js --metric all --frontier      取捨曲線：同一個搜尋空間重算一次，寫 optimizer/frontier-<metric>.json
 *   --frontier：單獨跑。不改 results-*.json，也不改 rules/searched.json；「搜尋選中」從 results-<metric>.json 讀
 *   --probe：只用來確認「做不到」是規則種類的極限，還是格子太窄。寫到 results-<metric>.probe.json，不動 rules/searched.json
 *   --quick：每個參數隔一格取一個。結果寫到 results-<metric>.quick.json，不動 rules/searched.json
 * 調參資料：seeds 1-20（三種狀況）+ 紅隊 401-412。驗收資料：101-120 + 301-312，選完才產生，只讀數字，不參與排序。
 *
 * 算得快：每組資料只產生一次，每個單條設定只判斷一次，存成告警區間（[開始, 結束)，間隔 30 分鐘內先併）。
 * 組合 = 區間聯集，算出來的 episode 和 Engine.score 逐點 OR 完全一樣（--check 會抽樣驗）。所以不用剪枝，全部算完。
 * 為什麼不剪：「單條誤報超標，加規則只會更糟」不保證成立。兩次誤報可能被另一條規則接成一次，次數會變少；
 * 事故前就開始的告警會吃掉事故中的告警，抓到率也可能變差。兩種次數都寫在結果的 nonMonotone。
 */
'use strict';
const fs = require('fs'), path = require('path');
const E = require('./site/engine.js'); require('./site/extra.js'); require('./site/redteam.js');
const say = require('./tools/rule_text.js');
const SEARCH_FA = 1; // 這次搜尋是用誤報預算 1 次跑的，結果都已經存檔，所以固定在這裡，產品現在不判誤報，也不影響這裡。要用新預算重搜，改這個數字再全部重跑
const RT = E.REDTEAM, T = Object.assign({}, E.TARGET, { faPer14d: SEARCH_FA });
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FRONTIER = args.includes('--frontier'), QUICK = args.includes('--quick'), PROBE = args.includes('--probe'), TAG = QUICK ? '.quick' : PROBE ? '.probe' : '', OUT = path.join(__dirname, 'optimizer');
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const SETS = { tuning: { seeds: range(1, 20), rt: range(401, 412) }, acceptance: { seeds: range(101, 120), rt: range(301, 312) } };
const CONDS = [['default', {}], ['level1.15', { level: 1.15 }], ['weekend', { profile: 'weekend' }]];
const merged = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules/hand-v1.json'), 'utf8')), baselineRules = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules/baseline-static.json'), 'utf8'));

/* ---------- 搜尋空間 ---------- */
const SPACE = {
  queue: { scenarios: ['queue_steady', 'queue_zigzag'], types: [
    { method: 'ratio_base', fixed: { base: 'med3', winMin: 5 }, grid: { ratio: [1.3, 1.5, 1.75, 2.0, 2.5, 3.0], forMin: [15, 30, 45, 60, 90] } },
    { method: 'slope', fixed: { winMin: 5 }, grid: { perHour: [1200, 1800, 2400, 3600, 4800], forMin: [5, 10, 15, 20] } },
    { method: 'floor_rise', fixed: {}, grid: { winMin: [60, 90, 120], rise: [250, 400, 600, 800], forMin: [10, 20] } }] },
  memory: { scenarios: ['memory'], types: [
    { method: 'ratio_base', fixed: { base: 'med3', winMin: 5 }, grid: { ratio: [1.05, 1.1, 1.15, 1.2], forMin: [15, 30, 45, 60, 90] } }] },
  cpu: { scenarios: ['cpu'], types: [
    { method: 'ratio_base', fixed: { base: 'med3', winMin: 10 }, grid: { ratio: [1.1, 1.15, 1.2, 1.25, 1.3, 1.4], forMin: [15, 30, 45, 60, 90, 120], keepMin: [0, 30, 60, 120, 360, 720, 1440] } }] },
  latency: { scenarios: ['latency'], types: [
    { method: 'ratio_nojump', fixed: { base: 'med3', winMin: 3 }, grid: { ratio: [1.2, 1.35, 1.5, 1.75], jump: [1.5, 1.7, 2.0], lookMin: [15, 30, 60], forMin: [2, 5, 10] } }] }
};
if (PROBE) {
  SPACE.queue.types = [
    { method: 'static', fixed: {}, grid: { thr: [4000, 4500, 4600, 4700, 4800, 4900], forMin: [0, 1, 2, 3, 5, 10] } },
    { method: 'ratio_base', fixed: { base: 'med3', winMin: 5 }, grid: { ratio: [1.5, 2, 3, 4, 6], forMin: [15, 45, 90, 120] } },
    { method: 'slope', fixed: { winMin: 5 }, grid: { perHour: [2400, 4800, 7200, 9600], forMin: [5, 10, 20] } },
    { method: 'floor_rise', fixed: {}, grid: { winMin: [60, 90, 120], rise: [400, 800, 1200], forMin: [10] } }];
  SPACE.cpu.types = [
    { method: 'static', fixed: {}, grid: { thr: [82, 84, 85, 86, 87, 88, 89, 90], forMin: [5, 8, 10, 12, 15, 20] } },
    { method: 'ratio_base', fixed: { base: 'med3', winMin: 10 }, grid: { ratio: [1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.6], forMin: [30, 60, 120, 180, 240, 300, 360, 480], keepMin: [0, 10, 20] } }];
}
function expand(type) { // 一種手法的所有設定。coord 是每個參數的格子編號，找鄰居用
  const names = Object.keys(type.grid), dims = names.map(k => QUICK ? type.grid[k].filter((_, i) => i % 2 === 0) : type.grid[k]);
  let list = [[]];
  dims.forEach(d => { list = list.flatMap(c => d.map((_, i) => c.concat(i))); });
  const stride = dims.map((_, i) => dims.slice(i + 1).reduce((a, d) => a * d.length, 1));
  return { dims, stride, items: list.map(coord => ({ coord, rule: { method: type.method, params: Object.assign({}, type.fixed, ...names.map((k, i) => ({ [k]: dims[i][coord[i]] }))) } })) };
}
const netRule = metric => ({ method: 'static', params: { thr: E.SC_BY_ID[SPACE[metric].scenarios[0]].limit, forMin: T.limitHoldMin } });

/* ---------- 資料：每組標好屬於哪一格 ---------- */
function buildSet(metric, set) {
  const out = [], { seeds, rt } = SETS[set];
  SPACE[metric].scenarios.forEach(id => {
    CONDS.forEach(([c, o]) => seeds.forEach(s => out.push({ sc: E.simulate(id, s, o), group: 'scen|' + id + '|' + c, cond: c, must: true, quiet: true })));
    RT.MEMBERS.forEach(m => {
      if (m.home !== 'all' && m.home !== id) return;
      for (let lv = 0; lv < 3; lv++) rt.forEach(s => out.push({ sc: RT.build(m, lv, s, id)[0], group: 'rt|' + m.id + '|' + lv + (m.home === 'all' ? '|' + id : ''),
        cond: 'redteam', must: m.type === 'attack' && lv < 2, quiet: m.type !== 'attack', hard: m.type === 'attack' && lv === 2, attack: m.type === 'attack', jump: m.id === 'jump' }));
    });
  });
  return out;
}

/* ---------- 告警區間 ---------- */
const GAP = E.MERGE_MIN * 60 / E.STEP, TAIL = E.TAIL_MIN * 60 / E.STEP;
const toIv = f => { const o = []; E.episodes({ step: E.STEP }, f).forEach(e => o.push(e.start, e.end)); return o; };
function union(a, b) { // 兩份排好的區間聯集，間隔 <= GAP 的併成一次
  if (!a.length) return b; if (!b.length) return a;
  const o = []; let i = 0, j = 0, last = -1;
  while (i < a.length || j < b.length) {
    let s, e;
    if (j >= b.length || (i < a.length && a[i] <= b[j])) { s = a[i]; e = a[i + 1]; i += 2; } else { s = b[j]; e = b[j + 1]; j += 2; }
    if (last >= 0 && s - o[last] <= GAP) { if (e > o[last]) o[last] = e; } else { o.push(s, e); last = o.length - 1; }
  }
  return o;
}
function scoreIv(sc, iv) { // 和 Engine.score 同一套規則，只是吃區間。欄位給 Engine.aggregate 用
  const inc = sc.incidents, from = sc.scoreFrom, hit = inc.map(() => null), min = sc.step / 60; let fa = 0, real = 0;
  for (let q = 0; q < iv.length; q += 2) {
    const s = iv[q], e = iv[q + 1]; if (e <= from) continue;
    let isHit = false;
    for (let k = 0; k < inc.length; k++) if (s >= inc[k].onset && s <= inc[k].end + TAIL) { isHit = true; if (!hit[k]) hit[k] = [s, e]; else hit[k][1] = e; }
    if (isHit) real++; else fa++;
  }
  let early = 0, miss = 0;
  const incidents = inc.map((c, k) => {
    const h = hit[k], jump = c.kind === 'jump', lead = h && c.impact >= 0 ? (c.impact - h[0]) * min : null, detect = h ? (h[0] - c.onset) * min : null;
    const ok = jump ? detect !== null && detect <= T.jumpAlertMin : lead !== null && lead >= T.minLead;
    if (ok) early++; if (!h) miss++;
    return { kind: c.kind, caught: !!h, lead, detect, early: ok, runway: c.impact >= 0 ? (c.impact - c.onset) * min : null, reset: h ? Math.max(0, (h[1] - c.end) * min) : null };
  });
  return { incidents, n: inc.length, early, miss, late: inc.length - early - miss, fa, real, days: (sc.n - from) * sc.step / 86400 };
}

/* ---------- 六個指標 ----------
 * M0：場景事故 + 紅隊攻擊前兩個強度，全部有叫到，晚叫也算。M1：同一批事故，提早抓到幾次；max 是最多能到幾次（從開始到有感不到 minLead 分鐘的，不可能提早）。M2：每個 pattern × 狀況、每一題誘餌和正常，各自算，看最差。
 * M3：三種狀況和紅隊攻擊題各算一次「最慢一成」，看最差（pooled 是全部混在一起算）。M4：跳高題最慢幾分鐘叫。M5：全部必抓事故的提早時間，最慢一成。 */
function layout(ds) { // 分組只看一次
  const by = f => { const o = {}; ds.forEach((d, i) => { const k = f(d); if (k) (o[k] = o[k] || []).push(i); }); return Object.entries(o); };
  const idx = f => ds.map((d, i) => f(d) ? i : -1).filter(i => i >= 0);
  return { quiet: by(d => d.quiet && d.group), cond: by(d => d.must && d.cond), must: idx(d => d.must), jump: idx(d => d.jump && d.must), hard: idx(d => d.hard), attack: by(d => d.attack && d.group), all: by(d => d.group) };
}
function measure(scores, L) {
  const pick = ix => ix.map(i => scores[i]);
  const all = E.aggregate(pick(L.must)), m = { M0: { caught: all.caught, n: all.n }, M1: { early: all.early, n: all.n, max: all.maxEarly } };
  let w = -1, where = '', resetW = -1, resetWhere = '';
  L.quiet.forEach(([g, ix]) => { let f = 0, d = 0; ix.forEach(i => { f += scores[i].fa; d += scores[i].days; }); f = f / d * 14; if (f > w) { w = f; where = g; } });
  L.cond.forEach(([g, ix]) => { const v = E.aggregate(pick(ix)).p90Reset, x = v === null ? Infinity : v; if (x > resetW) { resetW = x; resetWhere = g; } });
  m.M2 = { worst: w, where }; m.M3 = { worst: resetW, where: resetWhere, pooled: all.p90Reset };
  m.M4 = L.jump.length ? E.aggregate(pick(L.jump)).maxDetect : null;
  m.M5 = { p10: all.p10Lead, min: all.minLead, med: all.medLead };
  const gate = { M0: all.passCaught, M2: w <= T.faPer14d, M3: resetW <= T.resetMin }; if (L.jump.length) gate.M4 = m.M4 <= T.jumpAlertMin;
  m.fails = Object.keys(gate) /* M1 是分數，沒有及格線，不在這裡 */.filter(k => !gate[k]);
  const over = { M0: all.miss / all.n, M2: (w - T.faPer14d) / T.faPer14d, M3: (resetW - T.resetMin) / T.resetMin, M4: (m.M4 - T.jumpAlertMin) / T.jumpAlertMin };
  m.excess = m.fails.reduce((s, k) => s + over[k], 0);
  return m;
}
function detail(scores, L) { // 逐格明細，對帳和報告用
  const o = {}; L.all.forEach(([g, ix]) => { const a = E.aggregate(ix.map(i => scores[i])); o[g] = { n: a.n, early: a.early, caught: a.caught, miss: a.miss, fa: a.faPer14d, minLead: a.minLead, medLead: a.medLead, p10Lead: a.p10Lead, p90Reset: a.p90Reset, maxDetect: a.maxDetect }; });
  return o;
}
function readout(ds, L, rules, slow, extra) { // 固定一組規則。slow = 走 Engine.evalRules + Engine.score，不走區間
  const scores = ds.map(d => slow ? E.score(d.sc, E.evalRules(d.sc, rules)) : scoreIv(d.sc, rules.map(r => toIv(E.evalRule(d.sc, r))).reduce(union, [])));
  const m = measure(scores, L), hard = E.aggregate(L.hard.map(i => scores[i])), atk = L.attack.map(([g, ix]) => [E.aggregate(ix.map(i => scores[i])).faPer14d, g]).sort((a, b) => b[0] - a[0])[0];
  m.hard = { early: hard.early, n: hard.n }; m.attackFa = atk ? { worst: atk[0], where: atk[1] } : null; // 這兩個只供參考，不是過關線
  return Object.assign({ metrics: m, detail: detail(scores, L) }, extra && { x: extra(scores, m) });
}

/* ---------- 搜尋 ---------- */
function search(metric, ds, L, extra) { // extra：多算的東西，只有取捨曲線用
  const S = SPACE[metric].types.map(expand), net = netRule(metric);
  const base = ds.map(d => toIv(E.evalRule(d.sc, net)));
  const single = S.map(t => t.items.map(it => ds.map(d => toIv(E.evalRule(d.sc, it.rule)))));
  const cands = [], table = new Map();
  (function rec(k, lists, key) {
    if (k === S.length) {
      if (key.every(i => i < 0)) return; // 只有保底的不算候選
      const scores = ds.map((d, i) => scoreIv(d.sc, lists[i])), c = { key, id: key.join(','), nRules: 1 + key.filter(i => i >= 0).length, m: measure(scores, L) };
      if (extra) c.x = extra(scores, c.m);
      cands.push(c); table.set(c.id, c); return;
    }
    rec(k + 1, lists, key.concat(-1));
    S[k].items.forEach((_, i) => rec(k + 1, lists.map((a, d) => union(a, single[k][i][d])), key.concat(i)));
  })(0, base, []);
  const rulesOf = c => [net].concat(c.key.flatMap((i, k) => i < 0 ? [] : [clean(S[k].items[i].rule)]));
  const neighbours = c => { // 一個參數動一格
    const o = [];
    c.key.forEach((i, k) => { if (i < 0) return; S[k].items[i].coord.forEach((v, d) => [-1, 1].forEach(s => { if (v + s < 0 || v + s >= S[k].dims[d].length) return; const key = c.key.slice(); key[k] = i + s * S[k].stride[d]; o.push(table.get(key.join(','))); })); });
    return o;
  };
  const robust = c => { const nb = neighbours(c); return { feasible: nb.filter(x => !x.m.fails.length).length, total: nb.length }; };
  let faDrop = 0, recallDrop = 0; // 拿掉一條反而更糟的候選有幾個：剪枝不安全的證據
  cands.forEach(c => { if (c.nRules < 3) return; const subs = c.key.flatMap((i, k) => i < 0 ? [] : [table.get(c.key.map((v, q) => q === k ? -1 : v).join(','))]);
    if (!c.m.fails.includes('M2') && subs.some(s => s.m.fails.includes('M2'))) faDrop++; if (subs.some(s => s.m.M1.early > c.m.M1.early)) recallDrop++; });
  return { cands, rulesOf, neighbours, robust, nonMonotone: { subsetFailsM2ButSupersetPasses: faDrop, supersetCatchesFewer: recallDrop } };
}
function clean(r) { const p = Object.assign({}, r.params); if (p.keepMin === 0) delete p.keepMin; return { method: r.method, params: p }; }
const byScore = (a, b) => b.m.M1.early - a.m.M1.early || b.m.M5.p10 - a.m.M5.p10; // 先比提早抓到幾次，再比最慢一成早多久
const tol = v => Math.max(1, Math.abs(v) * 0.02); // 提早時間差 2%（至少 1 分鐘）以內算平手
function rank(S) {
  const ok = S.cands.filter(c => !c.m.fails.length).sort(byScore);
  if (!ok.length) return { feasible: 0, order: S.cands.slice().sort((a, b) => a.m.fails.length - b.m.fails.length || a.m.excess - b.m.excess || byScore(a, b)) }; // 沒有合格的：少沒過幾條線的在前，再比超出多少
  ok.forEach(c => { c.rob = S.robust(c); });
  const share = c => c.rob.total ? c.rob.feasible / c.rob.total : 0, order = [];
  while (ok.length) { // 一階一階分：提早抓到一樣多，最慢一成和這一階最好的差在容許範圍內的，比規則條數，再比鄰居
    const best = ok[0].m.M5.p10, early = ok[0].m.M1.early; let n = 1; while (n < ok.length && ok[n].m.M1.early === early && best - ok[n].m.M5.p10 <= tol(best)) n++;
    order.push(...ok.splice(0, n).sort((a, b) => a.nRules - b.nRules || share(b) - share(a) || b.m.M5.p10 - a.m.M5.p10));
  }
  return { feasible: order.length, order };
}
function conflicts(S) { // 哪幾條線擋住：每條單獨過幾個、兩兩同時過幾個；其他線都過的時候，這條最好能到多少
  const lines = Object.keys(S.cands[0].m.M4 === null ? { M0: 1, M2: 1, M3: 1 } : { M0: 1, M2: 1, M3: 1, M4: 1 }), o = { pass: {}, pairPass: {}, bestIfOthersPass: {} };
  const val = { M0: c => -c.m.M0.caught, M2: c => c.m.M2.worst, M3: c => c.m.M3.worst, M4: c => c.m.M4 };
  lines.forEach((a, i) => {
    o.pass[a] = S.cands.filter(c => !c.m.fails.includes(a)).length;
    lines.slice(i + 1).forEach(b => { o.pairPass[a + '+' + b] = S.cands.filter(c => !c.m.fails.includes(a) && !c.m.fails.includes(b)).length; });
    const others = S.cands.filter(c => c.m.fails.every(f => f === a)).sort((x, y) => val[a](x) - val[a](y) || byScore(x, y));
    o.bestIfOthersPass[a] = { count: others.length, best: others[0] ? { rules: S.rulesOf(others[0]).slice(1), tuning: others[0].m } : null };
  });
  return o;
}

function byTypes(S) { // 可行解用了哪幾種規則（保底不列）
  const o = {}; S.cands.forEach(c => { const k = S.rulesOf(c).slice(1).map(r => r.method).join('+'), e = o[k] = o[k] || { evaluated: 0, feasible: 0 }; e.evaluated++; if (!c.m.fails.length) e.feasible++; }); return o;
}

function run(metric) {
  const t0 = Date.now(), tune = buildSet(metric, 'tuning'), L = layout(tune), S = search(metric, tune, L), R = rank(S), tSearch = (Date.now() - t0) / 1000;
  const nTop = R.feasible ? 10 : 5, top = R.order.slice(0, nTop), chosen = top[0];
  // 到這裡已經選完。驗收資料現在才產生
  const acc = buildSet(metric, 'acceptance'), LA = layout(acc), hand = merged[SPACE[metric].scenarios[0]];
  const view = c => { const rob = c.rob || S.robust(c), rules = S.rulesOf(c); return { rules, nRules: c.nRules, neighbours: rob, neighbourFails: S.neighbours(c).filter(x => x.m.fails.length).map(x => ({ rules: S.rulesOf(x).slice(1), fails: x.m.fails, M0: x.m.M0, M1: x.m.M1, M2: x.m.M2, M3: x.m.M3.worst })), tuning: c.m, acceptance: readout(acc, LA, rules).metrics }; };
  const both = rules => ({ rules, tuning: readout(tune, L, rules, true), acceptance: readout(acc, LA, rules, true) }); // 選中的和人工的，走 Engine 原本的計分再算一次
  const res = { metric, quick: QUICK, datasets: { tuning: tune.length, acceptance: acc.length }, grid: SPACE[metric].types, spaceSize: S.cands.length, evaluated: S.cands.length, pruned: 0,
    feasibleOnTuning: R.feasible, sameScoreAsChosen: S.cands.filter(c => c.m.fails.length === chosen.m.fails.length && c.m.M1.early === chosen.m.M1.early).length, feasibleByTypes: byTypes(S), nonMonotone: S.nonMonotone, conflicts: conflicts(S), top: top.map(view), chosen: both(S.rulesOf(chosen)), handTuned: both(hand), baseline: both(baselineRules[SPACE[metric].scenarios[0]]) };
  const a = JSON.stringify(Object.assign({}, res.chosen.tuning.metrics, { hard: 0, attackFa: 0 }), inf), b = JSON.stringify(Object.assign({}, chosen.m, { hard: 0, attackFa: 0 }), inf);
  if (a !== b) throw new Error(metric + '：區間計分和 Engine.score 對不起來\n' + a + '\n' + b);
  res.runtimeSec = { search: +tSearch.toFixed(1), total: +((Date.now() - t0) / 1000).toFixed(1) };
  fs.writeFileSync(path.join(OUT, 'results-' + metric + TAG + '.json'), JSON.stringify(res, inf, 1) + '\n');
  return res;
}

/* ---------- 取捨曲線：每一組參數是一點，線上的點是沒有別組兩邊都不輸、又有一邊更好 ----------
 * 主曲線：提早抓到越多越好、誤報（M2）越少越好。CPU 卡在 M2 對 M3，另外一條：先看誤報預算內提早抓到最多是幾次（resetEarly），只留不比它少的組，裡面誤報和解除時間都越少越好。
 * 只用調參資料決定誰在線上。同一個位置有好幾組時留一組：沒過的線少的、提早久的、規則少的、先算到的。
 * 準確率 = 對到真事故的告警次數 / 全部告警次數，整份資料（含紅隊刁鑽題）混在一起算。F1、F2 用它和「提早抓到率」算。 */
const RESET_FRONT = ['cpu'], CLOUD_MAX = 400;
const fbeta = (p, r, b) => p + r ? (1 + b * b) * p * r / (b * b * p + r) : 0;
function tradeoff(scores, L, m) {
  let real = 0, fa = 0; scores.forEach(s => { real += s.real; fa += s.fa; });
  const caught = m.M0.caught, recall = m.M1.early / m.M1.n, precision = real + fa ? real / (real + fa) : 0;
  return { early: m.M1.early, n: m.M1.n, max: m.M1.max, recall, caught, caughtShare: caught / m.M1.n, fa: m.M2.worst, faWhere: m.M2.where, reset: m.M3.worst, jump: m.M4, lead: m.M5.p10,
    precision, alerts: real + fa, f1: fbeta(precision, recall, 1), f2: fbeta(precision, recall, 2), fails: m.fails };
}
const beats = (a, b, axes) => axes.every(f => f(a) <= f(b)) && axes.some(f => f(a) < f(b)); // axes 都是越小越好
const same = (a, b, axes) => axes.every(f => f(a) === f(b));
function pareto(cands, axes) {
  const pick = (a, b) => a.x.fails.length - b.x.fails.length || b.x.lead - a.x.lead || a.nRules - b.nRules || a.order - b.order;
  const sorted = cands.slice().sort((a, b) => axes[0](a.x) - axes[0](b.x) || axes[1](a.x) - axes[1](b.x) || pick(a, b)), front = [];
  let best = Infinity; sorted.forEach(c => { if (axes[1](c.x) < best) { best = axes[1](c.x); front.push(c); } });
  // 自己驗一次：線上的沒有被任何一組贏過；線下的都被線上某一點贏過或打平
  cands.forEach(c => { if (front.some(f => beats(c.x, f.x, axes)) || !front.some(f => beats(f.x, c.x, axes) || same(f.x, c.x, axes))) throw new Error('取捨曲線算錯：' + c.id); });
  front.forEach(f => { f.tied = cands.filter(c => same(c.x, f.x, axes)).length; });
  return front;
}
function frontier(metric) {
  const t0 = Date.now(), tune = buildSet(metric, 'tuning'), L = layout(tune), S = search(metric, tune, L, (scores, m) => tradeoff(scores, L, m)), id = SPACE[metric].scenarios[0];
  S.cands.forEach((c, i) => { c.order = i; });
  const FA = x => x.fa, MISS = x => x.n - x.early, main = pareto(S.cands, [FA, MISS]);
  const resetEarly = RESET_FRONT.includes(metric) ? Math.max(...S.cands.filter(c => c.x.fa <= T.faPer14d).map(c => c.x.early)) : null, reset = resetEarly === null ? null : pareto(S.cands.filter(c => c.x.early >= resetEarly), [FA, x => x.reset]);
  const used = new Set(main.concat(reset || [])), rest = S.cands.filter(c => !used.has(c)), stride = Math.ceil(rest.length / CLOUD_MAX), cloud = rest.filter((_, i) => i % stride === 0); // 每隔幾組取一組，結果固定
  // 線已經定了。驗收資料現在才產生，只讀數字
  const acc = buildSet(metric, 'acceptance'), LA = layout(acc), read = (ds, l, rules) => readout(ds, l, rules, false, (scores, m) => tradeoff(scores, l, m)).x;
  const net = JSON.stringify(netRule(metric)), params = rules => say(rules.filter(r => JSON.stringify(r) !== net)); // 保底每組都有，不寫；固定門檻那組沒有保底
  const point = c => { const rules = S.rulesOf(c); return { params: params(rules), rules, nRules: c.nRules, tied: c.tied, tuning: c.x, acceptance: read(acc, LA, rules) }; };
  const picked = JSON.parse(fs.readFileSync(path.join(OUT, 'results-' + metric + '.json'), 'utf8')).chosen.rules;
  const ref = rules => { const x = read(tune, L, rules); return { params: params(rules), rules, nRules: rules.length, onFrontier: main.some(f => same(f.x, x, [FA, MISS])), tuning: x, acceptance: read(acc, LA, rules) }; };
  const out = { metric, evaluated: S.cands.length, datasets: { tuning: tune.length, acceptance: acc.length }, points: main.map(point), resetEarly, resetPoints: reset && reset.map(point),
    references: { hand: ref(merged[id]), baseline: ref(baselineRules[id]), search: ref(picked) }, cloudStride: stride, cloud: cloud.map(c => c.x) };
  fs.writeFileSync(path.join(OUT, 'frontier-' + metric + '.json'), JSON.stringify(out, inf, 1) + '\n'); // 不寫時間，重跑內容一樣
  console.log(`\n${metric}：${out.evaluated} 組，取捨線上 ${main.length} 點${reset ? '，誤報對解除 ' + reset.length + ' 點' : ''}，雲 ${cloud.length} 點，${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
  const row = (name, p) => ({ '': name, 誤報: p.tuning.fa.toFixed(2), 及時偵測: p.tuning.early + '/' + p.tuning.n, 有偵測到: p.tuning.caught, 解除: p.tuning.reset, '前置時間(最慢 10%)': p.tuning.lead, F1: p.tuning.f1.toFixed(3), F2: p.tuning.f2.toFixed(3), 規則: p.nRules, 驗收誤報: p.acceptance.fa.toFixed(2), 驗收及時偵測: p.acceptance.early + '/' + p.acceptance.n, 參數: p.params.join(' | ') });
  console.table(out.points.map((p, i) => row('線 ' + (i + 1), p)).concat((out.resetPoints || []).map((p, i) => row('解除線 ' + (i + 1), p)), Object.entries(out.references).map(([k, p]) => row(k + (p.onFrontier ? '（取捨線上）' : ''), p))));
}
const inf = (k, v) => v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v;
const short = rs => rs.slice(1).map(r => r.method + ' ' + Object.entries(r.params).filter(([k]) => k !== 'base').map(([k, v]) => k + '=' + v).join(' ')).join(' | ');
const LINES = { M0: '必要條件（偵測率）', M2: '誤報預算', M3: '告警解除時間', M4: '突升反應時間' };
const line = (name, m) => ({ '': name, 'M0 有偵測到': m.M0.caught + '/' + m.M0.n, 'M1 及時偵測': m.M1.early + '/' + m.M1.n + (m.M1.max < m.M1.n ? '（理論最高 ' + m.M1.max + '）' : ''), 'M2 最差': m.M2.worst.toFixed(2) + ' ' + m.M2.where, 'M3 最差': m.M3.worst, 'M4': m.M4 === null ? '—' : m.M4, 'M5 前置時間(最慢 10%)': m.M5.p10, 最短前置時間: m.M5.min, 未通過: m.fails.map(f => LINES[f]).join('、') || '合格' });

/* ---------- 對帳 ---------- */
function check() {
  const { execFileSync } = require('child_process'), strip = s => s.trim().replace(/^'|'$/g, '');
  const table = (script, a) => execFileSync(process.execPath, [path.join(__dirname, script)].concat(a), { encoding: 'utf8', cwd: __dirname }).split('\n').filter(l => l.startsWith('│')).map(l => l.split('│').slice(1, -1).map(strip));
  const fmt = v => v === null ? '—' : v === -Infinity ? '漏報' : Math.round(v) + '分', rows = [], cells = {};
  Object.keys(SPACE).forEach(metric => { const ds = buildSet(metric, 'acceptance'); Object.assign(cells, readout(ds, layout(ds), merged[SPACE[metric].scenarios[0]]).detail); });
  const cmp = (what, mine, judge) => rows.push({ what, mine, judge, same: mine === judge });
  const flags = { default: [], 'level1.15': ['--level', '1.15'], weekend: ['--profile', 'weekend'] };
  CONDS.forEach(([c]) => table('judge.js', ['rules/hand-v1.json', '--seeds', '101-120'].concat(flags[c])).slice(1).forEach(r => {
    const d = cells['scen|' + r[1] + '|' + c]; cmp(c + ' ' + r[1], [d.n, d.early, d.n - d.early - d.miss, d.miss, fmt(d.minLead), fmt(d.medLead), d.fa.toFixed(2), fmt(d.p90Reset), d.caught + '/' + d.n].join(' '), r.slice(2, 11).join(' ')); }));
  const rt = table('redteam.js', ['--seeds', '301-312', '--teams', 'hand-v1', '--budget', String(SEARCH_FA)]).filter(r => r.length === 5 && r[0] !== '(index)'); let q = 0, quietOk = 0, quiet = 0;
  RT.MEMBERS.forEach(m => { for (let lv = 0; lv < 3; lv++) {
    const ks = Object.keys(cells).filter(k => k.startsWith('rt|' + m.id + '|' + lv)), n = ks.reduce((s, k) => s + cells[k].n, 0), early = ks.reduce((s, k) => s + cells[k].early, 0), caught = ks.reduce((s, k) => s + cells[k].caught, 0), fa = ks.reduce((s, k) => s + cells[k].fa, 0), txt = rt[q++][4];
    const ok = m.type === 'attack' ? caught === n && (m.id !== 'jump' || early === n) : fa <= T.faPer14d * ks.length; if (m.type !== 'attack') { quiet++; if (ok) quietOk++; }
    cmp('redteam ' + m.id + ' ' + lv, (ok ? '✓' : '✗') + ' ' + (m.type === 'attack' ? caught + '/' + n + ' ' + early + '/' + n : '') + ' 誤 ' + fa.toFixed(1), txt[0] + ' ' + (m.type === 'attack' ? txt.match(/\d+\/\d+/g).join(' ') : '') + ' 誤 ' + (/誤/.test(txt) ? txt.match(/誤報? ?([\d.]+)/)[1] : '0.0'));
  } });
  const def = Object.keys(cells).filter(k => /^scen\|.*\|default$/.test(k)).map(k => cells[k]), sum = f => def.reduce((s, d) => s + d[f], 0);
  // 抽樣：調參資料上隨機 20 組，區間計分對 Engine.evalRules + Engine.score
  const R = E.util.mk(20261226), sample = {};
  Object.keys(SPACE).forEach(metric => {
    const ds = buildSet(metric, 'tuning'), L = layout(ds), S = SPACE[metric].types.map(expand); let bad = 0;
    for (let k = 0; k < 20; k++) { let rs = []; while (!rs.length) rs = S.flatMap(t => R.r() < 0.7 ? [t.items[R.int(0, t.items.length - 1)].rule] : []); rs = [netRule(metric)].concat(rs);
      if (JSON.stringify(readout(ds, L, rs), inf) !== JSON.stringify(readout(ds, L, rs, true), inf)) bad++; }
    sample[metric] = { candidates: 20, datasets: ds.length, mismatched: bad };
  });
  const out = { cells: rows.length, mismatched: rows.filter(r => !r.same).length, caught: sum('caught') + '/' + sum('n'), early: sum('early') + '/' + sum('n'), zigzagFaDefault: cells['scen|queue_zigzag|default'].fa, quietOk: quietOk + '/' + quiet, intervalVsEngine: sample, rows };
  fs.writeFileSync(path.join(OUT, 'check-judges.json'), JSON.stringify(out, inf, 1) + '\n');
  rows.filter(r => !r.same).forEach(r => console.log('不一致', r)); delete out.rows; console.log(JSON.stringify(out, null, 1));
  if (out.mismatched || Object.values(sample).some(s => s.mismatched)) process.exitCode = 1;
}

if (args.includes('--check')) check();
else {
  const which = opt('--metric', ''), list = which === 'all' ? Object.keys(SPACE) : [which];
  if (!list.every(m => SPACE[m])) { console.error('用法：node optimize.js --metric queue|memory|cpu|latency|all [--quick | --frontier]  或  --check'); process.exit(2); }
  if (FRONTIER) {
    if (TAG) { console.error('--frontier 不能和 --quick、--probe 一起用'); process.exit(2); }
    const s0 = Date.now(); list.forEach(frontier); console.log(`\n總時間 ${((Date.now() - s0) / 1000).toFixed(1)} 秒`); process.exit(0);
  }
  const file = path.join(__dirname, 'rules/searched.json'), searched = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}, t0 = Date.now();
  list.forEach(metric => {
    const r = run(metric); SPACE[metric].scenarios.forEach(id => { searched[id] = r.chosen.rules; });
    console.log(`\n${metric}：空間 ${r.spaceSize}，算了 ${r.evaluated}，調校資料上合格 ${r.feasibleOnTuning}，${r.runtimeSec.total} 秒（搜尋 ${r.runtimeSec.search}）`);
    console.log((r.feasibleOnTuning ? '選中：' : '沒有合格的，最接近：') + short(r.chosen.rules) + (r.feasibleOnTuning ? '' : '；未通過：' + r.chosen.tuning.metrics.fails.map(f => LINES[f]).join('、')) + '；鄰居合格 ' + r.top[0].neighbours.feasible + '/' + r.top[0].neighbours.total);
    console.table([line('選中 調校', r.chosen.tuning.metrics), line('選中 驗收', r.chosen.acceptance.metrics), line('人工 調校', r.handTuned.tuning.metrics), line('人工 驗收', r.handTuned.acceptance.metrics), line('靜態門檻 調校', r.baseline.tuning.metrics), line('靜態門檻 驗收', r.baseline.acceptance.metrics)]);
    console.log('通過個數', JSON.stringify(r.conflicts.pass), JSON.stringify(r.conflicts.pairPass));
  });
  if (!TAG) { const o = {}; E.SCENARIOS.forEach(m => { if (searched[m.id]) o[m.id] = searched[m.id]; }); fs.writeFileSync(file, JSON.stringify(o, null, 2) + '\n'); }
  console.log(`\n總時間 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
}
