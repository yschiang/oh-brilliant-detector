#!/usr/bin/env node
/* 四種業界策略（Strategy 5–8）在這裡有沒有用？
 * 用法：node experiments/strategies/run.js --check    對帳：手法、解除門檻、區間計分、兩組舊規則的總分
 *       node experiments/strategies/run.js --tune     只用調參資料選，不產生另外兩批資料，不寫檔
 *       node experiments/strategies/run.js --all      正式跑：選完才產生驗收和加驗，寫 results-*.json
 *       node experiments/strategies/run.js --promtool <promtool 的路徑>   選用：拿真的 Prometheus 程式驗 PromQL（要先跑 --all）
 *       node experiments/strategies/run.js --tables   從 results-*.json 印出報告的表和 PromQL
 * 種子：調參 1–20 + 401–412，驗收 101–120 + 301–312（專案看過很多次），加驗 201–220 + 501–512（第一次用）。
 */
'use strict';
const fs = require('fs'), path = require('path'), { fork } = require('child_process');
const S = require('./lib.js'), { E, T, METRICS, SCENARIOS } = S, ROOT = path.join(__dirname, '../..'), args = process.argv.slice(2);
const json = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')), merged = json('rules/hand-v1.json'), baseline = json('rules/baseline-static.json');
const inf = (k, v) => v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v;
const save = (name, o) => fs.writeFileSync(path.join(__dirname, name), JSON.stringify(o, inf, 1) + '\n'); // 不寫時間，重跑內容一樣

/* ---------- 格子：跑之前就訂好 ---------- */
const GRID = {
  queue: { win: 5, ratio: [1.5, 2, 3, 4], height: [1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500], forMin: [5, 10, 20, 30, 45, 60], long: [24, 36, 60, 120, 180, 240], forWin: [0, 5, 15] },
  cpu: { win: 10, ratio: [1.1, 1.15, 1.2, 1.25, 1.3, 1.4], height: [60, 65, 70, 75, 80, 85], forMin: [15, 30, 45, 60, 90, 120], long: [60, 120, 240, 360, 720], forWin: [0, 15, 30] },
  memory: { win: 5, ratio: [1.05, 1.1, 1.15, 1.2], height: [60, 65, 70, 75, 80], forMin: [5, 15, 30, 45, 60], long: [24, 60, 120, 180, 240], forWin: [0, 5, 15] },
  latency: { win: 3, ratio: [1.2, 1.35, 1.5, 1.75], height: [14, 16, 18, 20, 22], forMin: [2, 5, 10], long: [12, 24, 36, 60], forWin: [0, 2, 5], gate: [null, { jump: 1.5, look: 30 }] }
};
const BACK = [0.2, 0.4, 0.6, 0.8]; // 解除的線：叫的線超出 1 倍的部分，留幾成。叫 1.5 倍、留 0.4 = 掉到 1.2 倍以下才解除
const FIXED = { share: Array.from({ length: 21 }, (_, i) => 60 + 2 * i), forMin: [0, 1, 2, 3, 5, 10, 15, 20] };
const COMPANION = { winMin: [60, 90], rise: [400, 600, 800], forMin: [10, 20] }; // 補充：Queue 再搭一條現有的「谷底抬高」
const STRATS = { 5: ['ratio', 'height', 'forMin'], 6: ['ratio', 'long', 'forWin'], 7: ['ratio', 'back', 'forMin'], '5+7': ['ratio', 'height', 'back', 'forMin'], '6+7': ['ratio', 'long', 'back', 'forWin'] };
const NAMES = { 5: '偏離加高度', 6: '長短窗', 7: '解除門檻', '5+7': '偏離加高度＋解除門檻', '6+7': '長短窗＋解除門檻', 8: '分級' };

function grid(dims, make) { // dims = { 名字: 候選值 }。回傳每組的格子編號和規則
  const names = Object.keys(dims); let l = [[]]; names.forEach(k => { l = l.flatMap(c => dims[k].map((_, i) => c.concat(i))); });
  return { dims, items: l.map(coord => ({ coord, rule: make(Object.fromEntries(names.map((k, i) => [k, dims[k][coord[i]]]))) })) };
}
function strategyGrid(metric, s) {
  const G = Object.assign({ back: BACK }, GRID[metric]), names = STRATS[s].concat(G.gate ? ['gate'] : []);
  return grid(Object.fromEntries(names.map(k => [k, G[k]])), v => {
    const p = { ratio: v.ratio, forMin: v.forMin === undefined ? v.forWin : v.forMin }; if (v.long) p.long = v.long; else p.win = G.win;
    if (v.height) p.height = v.height; if (v.back) p.clear = +(1 + (v.ratio - 1) * v.back).toFixed(3); if (v.gate) p.gate = v.gate;
    return { method: 'strategy', params: p };
  });
}
const fixedGrid = metric => grid(FIXED, v => ({ method: 'static', params: { thr: +(S.LIMIT(metric) * v.share / 100).toFixed(2), forMin: v.forMin } }));
const companionGrid = grid(COMPANION, v => ({ method: 'floor_rise', params: v }));

/* ---------- 排名：合格的先；提早抓到多；最慢一成早得多；誤報少；規則少；再平手看鄰居。沒有合格的，少沒過幾條線的先，再比超出多少 ---------- */
const byScore = (a, b) => b.m.early - a.m.early || (b.m.lead === a.m.lead ? 0 : b.m.lead - a.m.lead) || a.m.fa - b.m.fa || a.rules.length - b.rules.length;
const order = (a, b) => a.m.fails.length - b.m.fails.length || (a.m.fails.length ? a.m.excess - b.m.excess : 0) || byScore(a, b);
function neighbours(c, G, map) { const o = []; c.coord.forEach((v, d) => [-1, 1].forEach(s => { const k = c.coord.slice(); k[d] += s; const x = map.get(k.join()); if (x) o.push(x); })); return o; }
function pickBest(cands, G) {
  const map = new Map(cands.map(c => [c.coord.join(), c])), rob = c => neighbours(c, G, map).filter(x => !x.m.fails.length).length, l = cands.slice().sort(order), tie = l.filter(c => order(c, l[0]) === 0);
  const best = tie.map(c => [c, rob(c)]).sort((a, b) => b[1] - a[1])[0][0], nb = neighbours(best, G, map);
  return { rules: best.rules, tuning: best.m, tried: cands.length, qualified: cands.filter(c => !c.m.fails.length).length, tied: tie.length,
    neighbours: { total: nb.length, qualified: nb.filter(x => !x.m.fails.length).length, earlyMin: Math.min(...nb.map(x => x.m.early)), earlyMax: Math.max(...nb.map(x => x.m.early)), list: nb.map(x => ({ rule: S.say(x.rules, G.metric), fails: x.m.fails, early: x.m.early, fa: x.m.fa, reset: x.m.reset, lead: x.m.lead })) } };
}

function intervals(ds, rules) { // [規則][資料] = 告警區間。一組資料一組資料算，用完就丟
  const out = rules.map(() => []); ds.forEach(d => { const v = S.view(d.sc); rules.forEach((r, k) => out[k].push(S.toIv(S.fire(v, r)))); }); return out;
}
/* 固定的規則，走 Engine.score 原本的計分，不走區間 */
function readout(ds, L, rules) {
  const scores = ds.map(d => E.score(d.sc, S.fireAll(S.view(d.sc), rules))), m = S.measure(scores, L); m.faLongest = 0; m.faLongestWhere = null; m.litAtOnset = 0; // 參考，不是過關線：安靜資料裡一次誤報最久亮幾分鐘；必抓的事故開始時，告警本來就亮著的有幾件
  L.quiet.forEach(([g, ix]) => ix.forEach(i => scores[i].episodes.forEach(e => { const t = (e.end - Math.max(e.start, ds[i].sc.scoreFrom)) * E.STEP / 60; if (e.kind === 'fa' && t > m.faLongest) { m.faLongest = t; m.faLongestWhere = g; } })));
  L.must.forEach(i => ds[i].sc.incidents.forEach(c => { if (scores[i].episodes.some(e => e.start < c.onset && e.end > c.onset)) m.litAtOnset++; }));
  return m;
}

/* 兩層各自計分，一件事故只要有一層提早就算 */
function either(ds, L, a, b) {
  let early = 0, n = 0; L.must.forEach(i => { const v = S.view(ds[i].sc), x = E.score(ds[i].sc, S.fireAll(v, a)), y = E.score(ds[i].sc, S.fireAll(v, b)); x.incidents.forEach((c, k) => { n++; if (c.early || y.incidents[k].early) early++; }); });
  return { early, n };
}

function choose(metric) { // 只碰調參資料
  const ds = S.buildSet(metric, 'tuning'), L = S.layout(ds), net = S.netRule(metric), id = SCENARIOS[metric][0], base = intervals(ds, [net])[0];
  const evalGrid = (G, withNet, extra) => { G.metric = metric; const iv = intervals(ds, G.items.map(i => i.rule));
    G.cands = G.items.map((it, k) => ({ coord: it.coord, rules: (withNet ? [net] : []).concat(it.rule), iv: iv[k], m: S.measure(ds.map((d, i) => S.scoreIv(d.sc, withNet ? S.union(base[i], iv[k][i]) : iv[k][i])), L) })); return G; };
  const out = { metric, limit: S.LIMIT(metric), datasets: ds.length, strategies: {}, references: {}, supplement: {}, grids: {} };
  const Gs = {}; Object.keys(STRATS).forEach(s => { const G = Gs[s] = evalGrid(strategyGrid(metric, s), true); out.strategies[s] = pickBest(G.cands, G); out.grids[s] = { dims: G.dims, cands: G.cands.map(c => ({ p: c.rules[1].params, early: c.m.early, caught: c.m.caught, fa: c.m.fa, reset: c.m.reset, jump: c.m.jump, lead: c.m.lead, fails: c.m.fails })) }; });
  // 對照
  const R = out.references, ref = rules => ({ rules, tuning: readout(ds, L, rules) });
  R.merged = ref(merged[id]); R['baseline-static'] = ref(baseline[id]); R['現在搜尋選中'] = ref(json(`optimizer/results-${metric}.json`).chosen.rules);
  if (fs.existsSync(path.join(ROOT, `optimizer/results-${metric}.probe.json`))) R['補充試算選中'] = ref(json(`optimizer/results-${metric}.probe.json`).chosen.rules);
  const F = evalGrid(fixedGrid(metric), false), inB = F.cands.filter(c => c.m.fa <= 1 /* 實驗當時的誤報預算，釘住 */); R['最好的單一固定門檻'] = pickBest(inB.length ? inB : F.cands, F); R['最好的單一固定門檻'].inBudget = inB.length; R['最好的單一固定門檻'].tried = F.cands.length;
  // 今天最好的合格選項
  const as = o => Object.entries(o).map(([name, x]) => ({ name, rules: x.rules, m: x.tuning })), best = l => l.filter(c => !c.m.fails.length).sort(order)[0] || null;
  const today = best(as(R)); out.today = today && today.name;
  // Strategy 8：叫人層 = 保底 + 較低的固定門檻，或 Strategy 5，挑最好的；通知層 = merged 裡跟平常比的規則
  const P = evalGrid(fixedGrid(metric), true), pf = pickBest(P.cands, P), p5 = out.strategies[5], first = [{ from: '保底＋較低的固定門檻', p: pf }, { from: 'Strategy 5', p: p5 }].sort((a, b) => order({ m: a.p.tuning, rules: a.p.rules }, { m: b.p.tuning, rules: b.p.rules }))[0];
  const adaptive = merged[id].filter(r => JSON.stringify(r) !== JSON.stringify(net)), all = best(as(R).concat(as(out.strategies)));
  out.tiers = { notifyRules: adaptive, notifyTuning: readout(ds, L, adaptive), simple: Object.assign({ from: first.from }, first.p), fixedLine: pf, best: all && { from: all.name, rules: all.rules, tuning: all.m } };
  ['simple', 'best'].forEach(k => { const t = out.tiers[k]; if (t) t.eitherTuning = either(ds, L, t.rules, adaptive); });
  // 補充：Queue 多搭一條谷底抬高
  if (metric === 'queue') { const C = intervals(ds, companionGrid.items.map(i => i.rule)); Object.keys(STRATS).forEach(s => { const G = { metric, cands: [] };
    Gs[s].cands.forEach(c => companionGrid.items.forEach((f, j) => G.cands.push({ coord: c.coord.concat(f.coord), rules: c.rules.concat(f.rule), m: S.measure(ds.map((d, i) => S.scoreIv(d.sc, S.union(S.union(base[i], c.iv[i]), C[j][i]))), L) }))); out.supplement[s] = pickBest(G.cands, G); }); }
  return out;
}

/* 判定，跑之前就訂好。比的是主要分數（提早抓到幾次），對手是今天最好的合格選項 */
function verdict(x, today) {
  const q = s => !x[s].fails.length, sets = Object.keys(S.SETS);
  if (!q('tuning')) return today ? '更差' : '沒有比較好'; // 調參就沒有合格的組
  if (!sets.every(q)) return '驗收／加驗沒過';
  if (!today) return '有用';
  const d = sets.map(s => x[s].early - today[s].early); if (d.every(v => v > 0)) return '有用'; if (d[0] < 0) return '更差'; return '沒有比較好';
}
function runMetric(metric) {
  const r = choose(metric); // 到這裡已經選完。下面兩批資料現在才產生，只讀一次
  const groups = [r.strategies, r.references, r.supplement], tu = S.buildSet(metric, 'tuning'), LT = S.layout(tu), core = m => JSON.stringify(Object.assign({}, m, { faLongest: 0, faLongestWhere: 0, litAtOnset: 0 }), inf);
  groups.concat({ a: r.tiers.simple }).forEach(g => Object.values(g).forEach(x => { const m = readout(tu, LT, x.rules); if (core(m) !== core(x.tuning)) throw new Error('區間計分和 Engine.score 對不起來：' + S.say(x.rules, metric)); x.tuning = m; })); // 選中的再走一次 Engine.score
  ['acceptance', 'confirmation'].forEach(set => { const ds = S.buildSet(metric, set), L = S.layout(ds), cap = set === 'acceptance' ? 'Acceptance' : 'Confirmation';
    groups.forEach(g => Object.values(g).forEach(x => { x[set] = readout(ds, L, x.rules); }));
    r.tiers['notify' + cap] = readout(ds, L, r.tiers.notifyRules); ['simple', 'best'].forEach(k => { const t = r.tiers[k]; if (t) { t[set] = readout(ds, L, t.rules); t['either' + cap] = either(ds, L, t.rules, r.tiers.notifyRules); } }); });
  const today = r.today && r.references[r.today];
  [r.strategies, r.supplement].forEach(g => Object.values(g).forEach(x => { x.verdict = verdict(x, today); }));
  // 分級：叫人層用全部裡最好的那組。三批都合格，而且加上通知層之後，提早知道的比叫人層自己多，才算有用
  const b = r.tiers.best, sets = Object.keys(S.SETS), ei = b && [b.eitherTuning, b.eitherAcceptance, b.eitherConfirmation];
  r.tiers.verdict = !b ? '更差' : !sets.every(s => !b[s].fails.length) ? '驗收／加驗沒過' : sets.every((s, i) => ei[i].early > b[s].early) ? '有用' : '沒有比較好';
  r.tiers.simpleVerdict = verdict(r.tiers.simple, today); // 簡單的叫人層自己，和今天最好的比
  save(`results-${metric}.json`, r); return r;
}

/* ---------- 印 ---------- */
const num = (v, d = 0) => v === null || v === undefined ? '—' : v === Infinity || v === 'Infinity' ? '沒叫' : v === -Infinity || v === '-Infinity' ? '有漏' : v.toFixed(d).replace('-', '−');
const FAIL = { M0: '有漏抓', M2: '誤報', M3: '解除時間', M4: '跳高' }, qual = m => m.fails.length ? '**不合格：' + m.fails.map(f => FAIL[f]).join('、') + '**' : '合格';
const three = (x, f) => ['tuning', 'acceptance', 'confirmation'].filter(s => x[s]).map(s => f(x[s])).join(' → ');
const HEAD = '| | 規則（保底不寫） | 提早抓到 | 誤報 | 解除 | 最慢一成早多久 | 誤報最久亮 | 合格嗎 |\n|---|---|---|---|---|---|---|---|';
const row = (name, x, metric) => `| ${name} | ${S.say(x.rules, metric)} | ${three(x, m => m.early + '/' + m.n)} | ${three(x, m => num(m.fa, 2))} | ${three(x, m => num(m.reset))} | ${three(x, m => num(m.lead))} | ${three(x, m => m.faLongest === undefined ? '' : num(m.faLongest))} | ${three(x, qual)} |`;
function show(r) {
  const o = [`\n## ${r.metric}  今天最好的合格選項：${r.today || '沒有'}\n`, HEAD];
  Object.entries(r.references).forEach(([k, x]) => o.push(row(k, x, r.metric)));
  Object.entries(r.strategies).forEach(([k, x]) => o.push(row(`Strategy ${k} ${NAMES[k]}${x.verdict ? '：' + x.verdict : ''}`, x, r.metric)));
  Object.entries(r.supplement).forEach(([k, x]) => o.push(row(`補充 Strategy ${k}${x.verdict ? '：' + x.verdict : ''}`, x, r.metric)));
  o.push('\n| | 試了幾組 | 合格幾組 | 鄰居還合格 | 鄰居提早抓到 | 同分幾組 |\n|---|---|---|---|---|---|');
  const sens = (k, x) => o.push(`| ${k} | ${x.tried} | ${x.qualified} | ${x.neighbours.qualified}/${x.neighbours.total} | ${x.neighbours.earlyMin}–${x.neighbours.earlyMax} | ${x.tied} |`);
  Object.entries(r.strategies).forEach(([k, x]) => sens('Strategy ' + k, x)); Object.entries(r.supplement).forEach(([k, x]) => sens('補充 ' + k, x)); sens('Strategy 8 叫人層（' + r.tiers.simple.from + '）', r.tiers.simple); sens('最好的單一固定門檻', r.references['最好的單一固定門檻']);
  const t = r.tiers, N = { tuning: t.notifyTuning, acceptance: t.notifyAcceptance, confirmation: t.notifyConfirmation }, ei = x => ({ tuning: x.eitherTuning, acceptance: x.eitherAcceptance, confirmation: x.eitherConfirmation });
  o.push(`\nStrategy 8：${t.verdict || ''}\n`, HEAD, row('叫人層（' + t.simple.from + '）', t.simple, r.metric)); if (t.best) o.push(row('叫人層換成全部裡最好的（' + t.best.from + '）', t.best, r.metric));
  o.push(row('全部都叫人（merged）', r.references.merged, r.metric), '\n| 通知層 | 提早通知 | 沒事時通知，最差一格 | 最差是哪一格 | 沒事時通知，平均 |\n|---|---|---|---|---|', `| ${S.say(t.notifyRules, r.metric)} | ${three(N, m => m.early + '/' + m.n)} | ${three(N, m => num(m.fa, 2))} | ${three(N, m => m.faWhere)} | ${three(N, m => num(m.faMean, 2))} |`, `任一層提早：簡單的叫人層＋通知層 ${three(ei(t.simple), m => m.early + '/' + m.n)}` + (t.best ? `；最好的叫人層＋通知層 ${three(ei(t.best), m => m.early + '/' + m.n)}` : ''), `簡單的叫人層自己和今天比：${t.simpleVerdict}`);
  return o.join('\n');
}
function tables() {
  const rs = METRICS.map(m => JSON.parse(fs.readFileSync(path.join(__dirname, `results-${m}.json`), 'utf8'))); rs.forEach(r => console.log(show(r)));
  console.log('\n## PromQL'); rs.forEach(r => Object.entries(r.strategies).forEach(([k, x]) => { const q = S.promql(x.rules[1].params, r.metric, r.metric + '_strategy_' + k.replace('+', '_')); console.log(`\n### ${r.metric} Strategy ${k}\n` + q.records.map(c => `# recording rule\n${c.record} =\n${c.expr}`).join('\n') + `\n# alert ${q.alert}，for: ${q.for}\n${q.expr}`); }));
}

/* ---------- 對帳 ---------- */
function promSim(v, p) { // 照 Prometheus 的字面流程重寫一次解除門檻：記 activeAt，用上一輪寫下的 ALERTS。和 fireStrategy 沒有共用程式
  const n = v.x.length, o = new Uint8Array(n); let active = null, ALERTS = false;
  for (let t = 0; t < n; t++) {
    const rs = p.long ? [v.ratio(p.long)[t], v.ratio(p.long / 12)[t]] : [v.ratio(p.win)[t]];
    const start = rs.every(r => r > p.ratio) && (!p.height || v.avg(p.win)[t] > p.height) && (!p.gate || !!v.gate(p.gate)[t]), keep = p.clear ? ALERTS && rs[rs.length - 1] > p.clear : false;
    if (!(start || keep)) active = null; else if (active === null) active = t;
    ALERTS = active !== null && (t - active) * v.sc.step >= p.forMin * 60; if (ALERTS) o[t] = 1;
  }
  return o;
}
function check() {
  const R = E.util.mk(20261226), any = a => a[R.int(0, a.length - 1)], out = {}, cnt = k => out[k] = out[k] || { comparisons: 0, mismatched: 0, fired: 0 }, eq = (k, a, b, fired) => { const c = cnt(k); c.comparisons++; if (fired) c.fired++; if (a !== b) c.mismatched++; };
  const str = f => Buffer.from(f).toString('latin1');
  METRICS.forEach(metric => { const ds = S.buildSet(metric, 'tuning'), G = GRID[metric];
    for (let k = 0; k < 40; k++) { const d = any(ds), v = S.view(d.sc);
      const p = { win: any([3, 5, 10, 30]), ratio: any(G.ratio), forMin: any(G.forMin) }, a = S.fire(v, { method: 'strategy', params: p }), b = E.evalRules(d.sc, [{ method: 'ratio_base', params: { base: 'med3', winMin: p.win, ratio: p.ratio, forMin: p.forMin } }]);
      eq('1 倍數規則對 Engine.evalRules（ratio_base）', str(a), str(b), a.includes(1));
      const g = { jump: any([1.5, 1.7]), look: any([15, 30]) }, a2 = S.fire(v, { method: 'strategy', params: Object.assign({ gate: g }, p) }), b2 = E.evalRules(d.sc, [{ method: 'ratio_nojump', params: { base: 'med3', winMin: p.win, ratio: p.ratio, forMin: p.forMin, jump: g.jump, lookMin: g.look } }]);
      eq('2 加排除瞬跳對 Engine.evalRules（ratio_nojump）', str(a2), str(b2), a2.includes(1));
      Object.keys(STRATS).forEach(s => { const r = any(strategyGrid(metric, s).items).rule, f = S.fire(v, r), rules = [S.netRule(metric), r]; eq('3 新規則對照字面流程（activeAt + ALERTS）', str(f), str(promSim(v, r.params)), f.includes(1));
        const iv = rules.map(x => S.toIv(S.fire(v, x))).reduce(S.union, []), x = S.scoreIv(d.sc, iv), y = E.score(d.sc, S.fireAll(v, rules)), slim = z => JSON.stringify([z.n, z.early, z.miss, z.late, z.fa, z.days, z.incidents.map(i => [i.kind, i.caught, i.lead, i.detect, i.early, i.runway, i.reset])]);
        eq('4 區間計分對 Engine.score', slim(x), slim(y), f.includes(1)); });
    } });
  const want = { merged: { queue: [348, 348, 11.92], memory: [144, 144, 0], cpu: [143, 144, 1], latency: [232, 276, 0.33] }, 'baseline-static': { queue: [247, 348, 1.42], latency: [72, 276, 5.17] } }, totals = [];
  METRICS.forEach(metric => { const ds = S.buildSet(metric, 'acceptance'), L = S.layout(ds), id = SCENARIOS[metric][0];
    Object.keys(want).forEach(k => { const w = want[k][metric]; if (!w) return; const m = readout(ds, L, (k === 'merged' ? merged : baseline)[id]), got = [m.early, m.n, +m.fa.toFixed(2)]; totals.push({ rules: k, metric, want: w, got, same: String(w) === String(got) }); });
    // 多對一層：現在搜尋選中的，兩批資料的完整數字和 optimizer/results-*.json 一樣
    const ref = json(`optimizer/results-${metric}.json`).chosen, sm = m => JSON.stringify([m.early, m.caught, m.fa, m.reset, m.jump, m.lead], inf), old = x => JSON.stringify([x.M1.early, x.M0.caught, x.M2.worst, x.M3.worst, x.M4, x.M5.p10], inf), tu = S.buildSet(metric, 'tuning');
    [['tuning', tu, S.layout(tu)], ['acceptance', ds, L]].forEach(([s, d, l]) => { const a = sm(readout(d, l, ref.rules)), b = old(ref[s].metrics); totals.push({ rules: '現在搜尋選中 ' + s, metric, want: JSON.parse(b), got: JSON.parse(a), same: a === b }); }); });
  out['5 總分'] = { comparisons: totals.length, mismatched: totals.filter(t => !t.same).length, rows: totals };
  save('results-check.json', out); Object.entries(out).forEach(([k, c]) => console.log(`${c.mismatched ? '✗' : '✓'} ${k}：${c.comparisons} 次，不一致 ${c.mismatched}` + (c.fired === undefined ? '' : `（有叫的 ${c.fired} 次）`))); totals.forEach(t => console.log('  ', t.rules, t.metric, JSON.stringify(t.got), t.same ? '一樣' : '不一樣，應該是 ' + JSON.stringify(t.want)));
  if (Object.values(out).some(c => c.mismatched)) process.exitCode = 1;
}

/* ---------- 真的 Prometheus：把新規則的寫法交給 promtool 跑，每分鐘的 ALERTS 要和這裡算的一樣 ---------- */
function promtool(bin) {
  const { execFileSync } = require('child_process'), os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strategies-')), R = E.util.mk(20261227), n = 1440, out = { version: execFileSync(bin, ['--version'], { encoding: 'utf8' }).split('\n')[0], cases: [] };
  const run = a => { try { execFileSync(bin, a, { encoding: 'utf8', cwd: dir, stdio: 'pipe' }); return true; } catch (e) { console.error(String(e.stdout) + String(e.stderr)); return false; } };
  const cases = METRICS.flatMap(metric => Object.keys(STRATS).map(k => [metric, k, json(`experiments/strategies/results-${metric}.json`).strategies[k].rules[1].params]));
  cases.forEach(([metric, k, p]) => {
    const alert = metric + '_strategy_' + k.replace('+', '_'), q = S.promql(p, metric, alert), M = q.expr.match(/avg_over_time\((\S+?)\[/), y = JSON.stringify;
    fs.writeFileSync(path.join(dir, 'full.yml'), y({ groups: [{ name: 'g', interval: '1m', rules: q.records.concat({ alert, expr: q.expr, for: q.for, labels: { severity: 'page' } }) }] })); const syntax = run(['check', 'rules', '--lint=none', 'full.yml']);
    // 倍數直接餵假資料（省掉 14 天歷史），只驗叫、撐、解除的邏輯。倍數在兩條線附近來回走
    const walk = (lo, hi) => { let v = lo; return Array.from({ length: n }, (_, i) => { const up = Math.floor(i / Math.max(90, 3 * p.forMin)) % 2 === 1; v += ((up ? hi : lo) - v) * 0.15 + (hi - lo) * 0.12 * R.g(); return +v.toFixed(4); }); }, lo = p.clear || 1, base = walk(lo - (p.ratio - lo) * 0.3, p.ratio + (p.ratio - lo) * 0.3), rs = q.records.map((_, j) => j ? base.map(v => +(v + (p.ratio - lo) * 0.05 * R.g()).toFixed(4)) : base);
    const X = Array.from({ length: n }, (_, i) => +((p.height || 10) * (i % 500 < 40 ? 0.9 : 1.1) + R.g() * 0.01).toFixed(4)); const jumpy = p.gate ? X.map((v, i) => i % 200 === 100 ? v * 2 : v) : X;
    const w = p.win, avg = i => { let s = 0, c = 0; for (let z = Math.max(0, i - w); z <= i; z++) { s += jumpy[z]; c++; } return s / c; }; // Prometheus 2.x 的 [10m] 兩端都算，所以是 11 點；引擎是 10 點
    const gate = i => { let m = 0; for (let z = Math.max(1, i - p.gate.look); z <= i; z++) m = Math.max(m, jumpy[z] / jumpy[z - 1]); return m > 0 && m < p.gate.jump; };
    let act = null, on = false; const want = []; for (let i = 0; i < n; i++) { const c = (rs.every(r => r[i] > p.ratio) && (!p.height || avg(i) > p.height) && (!p.gate || gate(i))) || (p.clear && on && rs[rs.length - 1][i] > p.clear); act = c ? (act === null ? i : act) : null; on = act !== null && i - act >= p.forMin; want.push(on ? 1 : 0); }
    const input = q.records.map((c, j) => ({ series: c.record + '{instance="a"}', values: rs[j].join(' ') })); if (M || p.gate) input.push({ series: { queue: 'queue_depth', cpu: 'cpu_used_percent', memory: 'memory_used_percent', latency: 'txn:p95_seconds' }[metric] + '{instance="a"}', values: jumpy.join(' ') });
    fs.writeFileSync(path.join(dir, 'rule.yml'), y({ groups: [{ name: 'g', interval: '1m', rules: [{ alert, expr: q.expr, for: q.for, labels: { severity: 'page' } }] }] }));
    fs.writeFileSync(path.join(dir, 'test.yml'), y({ rule_files: ['rule.yml'], evaluation_interval: '1m', tests: [{ interval: '1m', input_series: input, promql_expr_test: want.map((v, i) => ({ expr: `count(ALERTS{alertname="${alert}", alertstate="firing"}) or vector(0)`, eval_time: i + 'm', exp_samples: [{ labels: '{}', value: v }] })) }] }));
    const same = run(['test', 'rules', 'test.yml']); out.cases.push({ metric, strategy: k, syntax, minutes: n, firingMinutes: want.reduce((a, b) => a + b, 0), episodes: want.filter((v, i) => v && !want[i - 1]).length, same });
  });
  save('results-promtool.json', out); console.log(out.version); console.table(out.cases); if (out.cases.some(c => !c.syntax || !c.same)) process.exitCode = 1;
}

/* ---------- 入口：兩個核心，一個指標一個行程 ---------- */
const t0 = Date.now(), done = () => console.log(`\n總時間 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
if (args[0] === '--one') console.log(show(args[2] === 'tune' ? choose(args[1]) : runMetric(args[1])));
else if (args.includes('--check')) { check(); done(); }
else if (args.includes('--tables')) tables();
else if (args.includes('--promtool')) promtool(path.resolve(args[args.indexOf('--promtool') + 1]));
else if (args.includes('--all') || args.includes('--tune')) {
  const mode = args.includes('--tune') ? 'tune' : 'all', jobs = METRICS.slice(), next = () => { const m = jobs.shift(); if (m) fork(__filename, ['--one', m, mode]).on('exit', c => { if (c) process.exitCode = 1; next(); }); else if (++idle === 2) done(); }; let idle = 0; next(); next();
} else { console.error('用法：node experiments/strategies/run.js --check | --tune | --all | --tables'); process.exit(2); }
