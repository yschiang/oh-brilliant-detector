#!/usr/bin/env node
/* 偏離常態，用倍數量好，還是用 sigma 量好？
 * 用法：node experiments/sigma/run.js --check   對帳：自己的迴圈要跟 judge.js --regimes 一樣；區間計分、分位數、規則流程也各對一次
 *       node experiments/sigma/run.js --all     正式跑：每個指標只用調參資料選完，才產生驗收和加驗，寫 results-*.json
 *       node experiments/sigma/run.js --tables  從結果檔印出報告的表和 PromQL
 *       node experiments/sigma/run.js --promtool <promtool 的路徑>   選用：PromQL 語法，和每分鐘叫不叫（要先跑 --all）
 */
'use strict';
const fs = require('fs'), path = require('path'), { fork, execFileSync } = require('child_process');
const S = require('./lib.js'), { E, T, HIST } = S, ROOT = path.join(__dirname, '../..'), args = process.argv.slice(2), RG = E.REGIMES, SETN = Object.keys(S.SETS);
const json = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')), merged = json('rules/merged-2026-12-26.json'), baseline = json('rules/baseline-static.json');
const inf = (k, v) => v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v, unInf = (k, v) => v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v;
const save = (name, o, big) => fs.writeFileSync(path.join(__dirname, name), (big ? '{\n' + Object.entries(o).map(([k, v]) => JSON.stringify(k) + ': ' + (k === 'candidates' ? '[\n' + v.map(x => JSON.stringify(x, inf)).join(',\n') + '\n]' : JSON.stringify(v, inf, 1))).join(',\n') + '\n}' : JSON.stringify(o, inf, 1)) + '\n'); // 不寫時間，重跑內容一樣
const load = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'), unInf);

/* ---------- 格子：跑之前就訂好 ---------- */
const GATE = { jump: 1.7, look: 30 }; // 排除瞬跳：照現在的 Latency 規則，不調
const SIG = { est: ['std', 'iqr', 'mad0'], span: [1440, 4320, 10080], lag: [0, 360, 1440] };
const FIXED = { share: Array.from({ length: 21 }, (_, i) => 60 + 2 * i), forMin: [0, 1, 2, 3, 5, 10, 15, 20] };
const BACK = [0.2, 0.4, 0.6, '1.06倍']; // CPU 解除的線：叫的線的幾成（倍數版是超出 1 倍的幾成），或照現在的 1.06 倍
const page = id => merged[id].filter(r => E.tierOf(r) === 'page'), note = id => merged[id].filter(r => E.tierOf(r) === 'notify'), dev = r => /^ratio_/.test(r.method);
const Q = 'queue_steady', NET = m => ({ method: 'static', params: { thr: E.SC_BY_ID[S.SCENARIOS[m][0]].limit, forMin: T.limitHoldMin } });
const QUICK = [NET('latency'), { method: 'sigma', params: { win: 5, thr: 3, forMin: 10, gate: GATE, est: 'std', span: 1440, lag: 360 } }]; // 這個實驗開始之前，先快速試過的那一組
const [slopeR, floorR] = note(Q).filter(r => !dev(r));
/* with：偏離規則旁邊放什麼。一定有保底；其他的照抄現在的規則 */
const TASKS = {
  latency: { metric: 'latency', win: [3, 5, 10], sigma: [2, 2.5, 3, 4, 5, 6], ratio: [1.2, 1.35, 1.5, 1.75, 2, 2.5], forMin: [2, 5, 10, 15], gate: GATE, with: { 保底: [NET('latency')] } },
  memory: { metric: 'memory', win: [5], sigma: [2, 3, 4, 6, 8, 10], ratio: [1.05, 1.075, 1.1, 1.15, 1.2, 1.3], forMin: [15, 30, 45, 60], with: { 保底: [NET('memory')] } },
  cpu: { metric: 'cpu', win: [10], sigma: [1.5, 2, 3, 4, 5, 6], ratio: [1.1, 1.15, 1.2, 1.25, 1.3, 1.4], height: [70, 75, 80, 85], forMin: [15, 30, 60], clear: BACK, with: { 保底: [NET('cpu')] } },
  queue: { metric: 'queue', win: [5], sigma: [3, 5, 10, 20, 30, 40], ratio: [1.5, 2, 3, 4, 6, 8], forMin: [30, 60, 90, 120, 180], with: { 其他照舊: page(Q).filter(r => !dev(r)), 只有保底: [NET('queue')] } },
  notify: { metric: 'queue', notify: true, win: [5], sigma: [2, 3, 4, 6, 8], ratio: [1.2, 1.35, 1.5, 2, 3], forMin: [5, 10, 20, 45], with: { 其他照舊: [slopeR, floorR], 加看走勢: [slopeR], 加看谷底: [floorR], 自己一條: [] } }
};
const FILE = { latency: 'results-latency.json', memory: 'results-memory.json', cpu: 'results-cpu.json', queue: 'results-queue-page.json', notify: 'results-queue-notify.json' };
function grid(t, method) {
  const D = { with: Object.keys(t.with), win: t.win, thr: t[method] }; if (t.height) D.height = t.height; D.forMin = t.forMin; if (t.clear) D.clear = t.clear; if (method === 'sigma') Object.assign(D, SIG);
  const ks = Object.keys(D); let l = [[]]; ks.forEach(k => { l = l.flatMap(c => D[k].map((_, i) => c.concat(i))); });
  return { dims: D, cands: l.map(coord => { const v = Object.fromEntries(ks.map((k, i) => [k, D[k][coord[i]]])), p = { win: v.win, thr: v.thr, forMin: v.forMin };
    if (v.height) p.height = v.height; if (v.clear === '1.06倍') p.clearRatio = 1.06; else if (v.clear) p.clear = +(method === 'sigma' ? v.thr * v.clear : 1 + (v.thr - 1) * v.clear).toFixed(3); if (t.gate) p.gate = t.gate; if (method === 'sigma') Object.assign(p, { est: v.est, span: v.span, lag: v.lag });
    return { coord, with: v.with, rule: { method, params: p }, rules: t.with[v.with].concat({ method, params: p }) }; }) };
}
const fixedGrid = t => ({ dims: FIXED, cands: FIXED.share.flatMap((s, i) => FIXED.forMin.map((f, j) => { const rule = { method: 'static', params: { thr: +(NET(t.metric).params.thr * s / 100).toFixed(2), forMin: f } }; return { coord: [i, j], with: '', rule, rules: [rule] }; })) });

/* ---------- 一列成績之外，多幾個參考數字 ---------- */
const passClean = r => r.fails.every(f => f === 'M2') && r.faClean.v <= S.FA_BUDGET; // 拿掉「其實是事故的誘餌」之後合不合格
function noticeClean(ds, scores) { const g = {}; ds.forEach((d, i) => { if (d.quiet && !d.over) { const k = d.metric + d.quiet, o = g[k] = g[k] || [0, 0]; o[0] += scores[i].notice.fa; o[1] += scores[i].notice.days; } }); return Math.max(...Object.values(g).map(o => o[0] / o[1] * 14)); }
function noticeMean(ds, scores) { let f = 0, d = 0; ds.forEach((x, i) => { if (x.quiet) { f += scores[i].notice.fa; d += scores[i].notice.days; } }); return f / d * 14; }
function sum(rows) { const o = E.overall(rows), s = { nPass: o.nPass, nPassClean: rows.filter(passClean).length, passed: rows.filter(r => r.pass).map(r => r.regime.id), early: Math.min(...rows.map(r => r.early)), n: rows[0].n, caught: Math.min(...rows.map(r => r.caught)), lead: o.lead.v, fa: Math.max(...rows.map(r => r.fa.v)), faClean: Math.max(...rows.map(r => r.faClean.v)), sumEarly: rows.reduce((t, r) => t + r.early, 0) };
  if (o.notice) Object.assign(s, { nEarly: Math.min(...rows.map(r => r.notice.early)), nNotice: rows[0].notice.n, note: o.notice.worst.v, noteMean: rows.reduce((t, r) => t + r.noticeMean, 0) / rows.length }); return s; }

/* ---------- 排名：跑之前就訂好 ----------
 * 叫人：合格的型態多 → 最差型態的提早抓到多 → 最差型態的最慢一成早得多 → 最差型態的誤報少 → 規則少
 * 通知：最差型態的提早通知多 → 最差型態的通知次數少 → 平均通知次數少 → 規則少
 * 還平手，選鄰居站得住的多的；再平手，選格子裡排前面的 */
const cmp = (a, b) => a === b ? 0 : a > b ? 1 : -1; // 可以比 Infinity
const orderPage = (a, b) => cmp(b.s.nPass, a.s.nPass) || cmp(b.s.early, a.s.early) || cmp(b.s.lead, a.s.lead) || cmp(a.s.fa, b.s.fa) || cmp(a.rules.length, b.rules.length);
const orderNote = (a, b) => cmp(b.s.nEarly, a.s.nEarly) || cmp(a.s.note, b.s.note) || cmp(a.s.noteMean, b.s.noteMean) || cmp(a.rules.length, b.rules.length);
function neighbours(c, G, map) { const o = [], ks = Object.keys(G.dims); ks.forEach((k, d) => { if (k === 'with' || k === 'est') return; [-1, 1].forEach(s => { const q = c.coord.slice(); q[d] += s; const v = G.dims[k][q[d]]; if (v === undefined || typeof v !== 'number' || typeof G.dims[k][c.coord[d]] !== 'number') return; o.push([k, v, map.get(q.join())]); }); }); return o; } // 只走有大小順序的參數
const holds = (x, c, notify) => notify ? x.s.nEarly >= c.s.nEarly : c.s.passed.every(p => x.s.passed.includes(p)); // 鄰居站得住：選中的合格的那幾種型態，它也都合格（通知：提早通知不掉）
function pick(pool, G, notify) {
  const order = notify ? orderNote : orderPage, map = new Map(G.cands.map(c => [c.coord.join(), c])), l = pool.slice().sort(order), tie = l.filter(c => order(c, l[0]) === 0);
  const nb = c => neighbours(c, G, map), best = tie.map(c => [c, nb(c).filter(x => holds(x[2], c, notify)).length]).sort((a, b) => b[1] - a[1])[0][0], N = nb(best);
  return { best, info: { tried: G.cands.length, tied: tie.length, nPassCounts: RG.map((_, i) => i).concat(RG.length).map(k => G.cands.filter(c => c.s.nPass === k).length),
    neighbours: { total: N.length, ok: N.filter(x => holds(x[2], best, notify)).length, list: N.map(([k, v, x]) => ({ param: k, value: v, ok: holds(x, best, notify), ...brief(x.s) })) } } };
}
const brief = s => Object.fromEntries(['nPass', 'passed', 'early', 'fa', 'faClean', 'lead', 'nEarly', 'note'].filter(k => s[k] !== undefined).map(k => [k, s[k]]));

/* ---------- 試一整個格子 ---------- */
function runGrids(t, Gs) { // 一種型態、一組資料輪流算；同一組資料的平均、平常、sigma 只算一次
  const all = Gs.flatMap(G => G.cands), { seeds, rt } = S.SETS.tuning, pageRules = t.notify ? page(Q) : null; all.forEach(c => { c.rows = []; });
  RG.forEach(regime => { const ds = S.buildSet(t.metric, seeds, rt, regime), sc = all.map(() => []);
    ds.forEach(d => { const v = S.view(d.sc), W = Object.fromEntries(Object.entries(t.with).map(([k, rs]) => [k, S.fireSet(v, rs)])), P = pageRules && S.scoreIv(d.sc, S.fireSet(v, pageRules)); W[''] = [];
      all.forEach((c, k) => { const s = S.scoreIv(d.sc, S.union(W[c.with], S.fireIv(v, c.rule))); sc[k].push(P ? S.withNotice(P, s) : s); }); d.sc = null; });
    all.forEach((c, k) => { const r = S.rowOf(regime, ds, sc[k]); if (t.notify) r.noticeMean = noticeMean(ds, sc[k]); c.rows.push(r); sc[k] = null; }); });
  all.forEach(c => { c.s = sum(c.rows); });
}
/* 固定的規則：走 Engine.score 原本的計分，不走區間 */
function firing(sc, iv) { const o = new Uint8Array(sc.n); for (let q = 0; q < iv.length; q += 2) o.fill(1, iv[q], iv[q + 1]); return o; }
function readout(t, rules, set, cache) {
  const rows = RG.map((regime, i) => { const ds = cache[i] = cache[i] || S.buildSet(t.metric, S.SETS[set].seeds, S.SETS[set].rt, regime); let lit = 0, longest = 0, alone = 0;
    const scores = ds.map(d => { const v = S.view(d.sc), go = rs => E.score(d.sc, rs.some(S.isNew) ? firing(d.sc, S.fireSet(v, rs)) : E.evalRules(d.sc, rs.map(r => ({ method: r.method, params: r.params })))); const s = go(t.notify ? page(Q) : rules);
      if (d.must) d.sc.incidents.forEach(c => { if (s.episodes.some(e => e.start < c.onset && e.end > c.onset)) lit++; }); const q = t.notify ? go(rules) : s; if (d.quiet) q.episodes.forEach(e => { if (e.kind === 'fa') longest = Math.max(longest, e.end - Math.max(e.start, HIST)); }); if (t.notify && d.must) alone += q.early; s.episodes = null; q.episodes = null; return t.notify ? S.withNotice(s, q) : s; });
    const r = S.rowOf(regime, ds, scores); r.passClean = passClean(r); r.medLead = E.aggregate(scores.filter((_, k) => ds[k].must)).medLead; r.litAtOnset = lit; r.missed = ds.flatMap((d, k) => d.must ? scores[k].incidents.filter(c => !c.caught).map(c => ({ seed: d.sc.seed, kind: c.kind, runway: c.runway })) : []); r.faLongest = longest; if (t.notify) { r.notifyAlone = alone; r.noticeMean = noticeMean(ds, scores); r.noticeClean = noticeClean(ds, scores); } return r; });
  return { summary: sum(rows), rows: rows.map(r => Object.assign({}, r, { regime: r.regime.id })) };
}

/* ---------- 判定：跑之前就訂好 ----------
 * 比的是 sigma 版和倍數版在三批資料的合格型態。「其他型態沒有更差」= 倍數版合格的型態，sigma 版也都合格 */
const cleanSum = o => { const l = o.rows.filter(r => r.passClean); return Object.assign({}, o.summary, { nPass: l.length, passed: l.map(r => r.regime) }); };
function verdict(x, ref, notify, clean) { // clean：拿掉「其實是事故的誘餌」再判一次，只供對照
  const g = s => clean ? [cleanSum(x[s]), cleanSum(ref[s])] : [x[s].summary, ref[s].summary], all = f => SETN.every(s => f(...g(s)));
  if (notify) { const same = (a, b) => a.nEarly >= b.nEarly; if (!same(...g('tuning'))) return '更差'; if (!all(same)) return '驗收／加驗沒過'; return all((a, b) => a.note < b.note) ? '有用' : all((a, b) => a.note > b.note) ? '更差' : '沒有比較好'; }
  const [a, b] = g('tuning'); if (a.nPass < b.nPass) return '更差';
  if (!SETN.every(s => a.passed.every(p => g(s)[0].passed.includes(p)))) return '驗收／加驗沒過'; // 調參合格的型態，後面有一種不合格
  if (all((p, q) => p.nPass > q.nPass && q.passed.every(k => p.passed.includes(k)))) return '有用';
  return all((p, q) => p.nPass === q.nPass && p.early < q.early) ? '更差' : '沒有比較好';
}

/* ---------- 事故會把 sigma 撐大多少（只看調參資料、基準型態、Strategy 用的那個平均） ---------- */
function inflation(metric, win) {
  const ds = S.buildSet(metric, S.SETS.tuning.seeds, [], RG[0]), out = []; const acc = {};
  ds.forEach(d => { const v = S.view(d.sc); SIG.est.forEach(est => SIG.span.forEach(span => { const s = v.sigma(win, est, span); SIG.lag.forEach(lag => { const k = [est, span, lag].join('|'), a = acc[k] = acc[k] || { impact: [], after: [] };
    d.sc.incidents.forEach(c => { const b = s[c.onset - lag]; if (!(b > 0)) return; if (c.impact >= 0) a.impact.push(s[c.impact - lag] / b); const q = c.end + 1440; if (q < d.sc.n) a.after.push(s[q - lag] / b); }); }); })); });
  const med = l => l.sort((x, y) => x - y)[Math.floor((l.length - 1) / 2)]; Object.entries(acc).forEach(([k, a]) => { const [est, span, lag] = k.split('|'); out.push({ est, span: +span, lag: +lag, atImpact: med(a.impact), dayAfter: med(a.after), n: a.impact.length }); });
  return out;
}

/* 加考（只有通知層，選完才考，不影響挑選）：Queue 先大起大落一次、有掉回來；隔幾個小時，真的事故才開始。sigma 會不會被前面那一次撐大，結果看不到後面的事故 */
function probe(res, ests) { // ests：27 種估法各自最好的那組，也考
  const out = []; [3, 6, 12, 23, 48].forEach(gapH => [['慢，每小時多 700', 700], ['快，90 分鐘堆滿', 3070]].forEach(([kind, rph]) => { const row = { gapH, kind, n: 0, early: {}, estimators: ests.map(() => 0) };
    S.SETS.tuning.seeds.forEach(seed => { const sc = E.simulate('queue_zigzag', seed, { plan: c => { let k = HIST + 3 * 1440 + c.R.int(0, 1439); for (let q, j = 0; j < 5; j++) { for (q = 1; q <= 36; q++) c.extra[k++] = 3000 * q / 36; for (q = 23; q >= 0; q--) c.extra[k++] = 3000 * q / 24; }
      k += gapH * 60; const onset = k; let lv = 0; while (lv < 5800) { lv += rph / 60; c.extra[k++] = lv; } for (let q = 0; q < 20; q++) c.extra[k++] = lv; while (lv > 0) { lv -= 100; c.extra[k++] = Math.max(0, lv); } c.incs.push({ onset, end: k, kind }); } }); const v = S.view(sc); row.n++;
      ests.forEach((x, i) => { row.estimators[i] += S.scoreIv(sc, S.fireSet(v, TASKS.notify.with[x.best.with].concat({ method: 'sigma', params: x.best.rule }))).early; }); ['sigma', 'merged'].forEach(x => { row.early[x] = (row.early[x] || 0) + S.scoreIv(sc, S.fireSet(v, res[x].rules)).early; }); row.early.page = (row.early.page || 0) + S.scoreIv(sc, S.fireSet(v, page(Q))).early; }); out.push(row); }));
  return out;
}

function runTask(name) {
  const t = TASKS[name], G = { sigma: grid(t, 'sigma'), ratio: grid(t, 'ratio') }; if (!t.notify) G.fixed = fixedGrid(t);
  runGrids(t, Object.values(G));
  const out = { task: name, metric: t.metric, picks: {}, references: {} }, P = {};
  P.sigma = pick(G.sigma.cands, G.sigma, t.notify); P.ratioRetuned = pick(G.ratio.cands, G.ratio, t.notify);
  if (G.fixed) { const inB = G.fixed.cands.filter(c => c.rows.every(r => r.passFa)); P.fixed = pick(inB.length ? inB : G.fixed.cands, G.fixed); P.fixed.info.inBudgetEverywhere = inB.length; }
  const id = S.SCENARIOS[t.metric][0], sets = {}; Object.entries(P).forEach(([k, x]) => { sets[k] = x.best.rules; }); sets.merged = (t.notify ? note : page)(id); if (!t.notify) { sets.baseline = baseline[id]; sets.netOnly = [NET(t.metric)]; }
  if (t.notify) sets.noDeviation = note(id).filter(r => !dev(r)); if (name === 'latency') sets.quick = QUICK; // 兩個都不參加挑選
  /* 估 sigma 的方法：每一種估法，自己最好能到哪裡；還有選中的其他參數不動、只換估法 */
  const b = P.sigma.best, ks = Object.keys(G.sigma.dims), ei = ks.indexOf('est'), order = t.notify ? orderNote : orderPage, key = c => c.coord.slice(ei).join(), bestN = Math.max(...G.sigma.cands.map(c => c.s.nPass));
  out.estimators = []; SIG.est.forEach((est, i) => SIG.span.forEach((span, j) => SIG.lag.forEach((lag, l) => { const mine = G.sigma.cands.filter(c => key(c) === [i, j, l].join()), top = mine.slice().sort(order)[0], held = mine.find(c => c.coord.slice(0, ei).join() === b.coord.slice(0, ei).join());
    out.estimators.push({ est, span, lag, best: Object.assign({ rule: top.rule.params, with: top.with }, brief(top.s)), held: brief(held.s), heldEarly: held.rows.map(r => r.early), heldFa: held.rows.map(r => r.fa.v), nTop: mine.filter(c => t.notify ? c.s.nEarly === b.s.nEarly : c.s.nPass === bestN).length, tried: mine.length }); })));
  out.inflation = inflation(t.metric, b.rule.params.win);
  out.candidates = G.sigma.cands.concat(G.ratio.cands).map(c => [c.rule.method, c.with, c.rule.params, c.s.nPass, c.s.nPassClean, c.s.early, c.s.lead, +c.s.fa.toFixed(3)].concat(t.notify ? [c.s.nEarly, +c.s.note.toFixed(3)] : []));
  const expect = Object.fromEntries(Object.entries(P).map(([k, x]) => [k, JSON.stringify(x.best.rows.map(r => [r.early, r.caught, r.fa, r.faClean, r.p90Reset, r.maxDetect, r.p10Lead, r.fails, r.notice]), inf)]));
  Object.values(G).forEach(g => { g.cands = null; });
  /* 到這裡已經選完。驗收和加驗現在才產生，只讀一次 */
  const res = Object.fromEntries(Object.entries(sets).map(([k, rules]) => [k, { rules }]));
  SETN.forEach(set => { const cache = []; Object.entries(sets).forEach(([k, rules]) => { res[k][set] = readout(t, rules, set, cache); }); });
  Object.entries(expect).forEach(([k, e]) => { const got = JSON.stringify(res[k].tuning.rows.map(r => [r.early, r.caught, r.fa, r.faClean, r.p90Reset, r.maxDetect, r.p10Lead, r.fails, r.notice]), inf); if (got !== e) throw new Error(name + ' ' + k + '：區間計分和 Engine.score 對不起來'); });
  Object.entries(P).forEach(([k, x]) => { Object.assign(res[k], x.info, { rule: x.best.rule, with: x.best.with }); });
  ['sigma', 'ratioRetuned', 'fixed', 'merged', 'baseline', 'netOnly', 'noDeviation', 'quick'].forEach(k => { if (res[k]) out[k === 'sigma' ? 'picks' : 'references'][k] = res[k]; });
  out.verdict = verdict(res.sigma, res.merged, t.notify); out.verdictRetuned = verdict(res.sigma, res.ratioRetuned, t.notify); if (t.notify) out.probe = probe(res, out.estimators); else { out.verdictClean = verdict(res.sigma, res.merged, false, true); out.verdictRetunedClean = verdict(res.sigma, res.ratioRetuned, false, true); }
  const cand = out.candidates; delete out.candidates; out.candidates = cand; save(FILE[name], out, true);
}

/* ---------- 五種模式一起考：照 regimeJob 的題目和順序 ---------- */
function fullRows(rulesets, seeds, rt) { // rulesets = { 名字: { page(metric)->rules, notify } }；回傳 { 名字: 每種型態一列 }
  const names = Object.keys(rulesets), out = Object.fromEntries(names.map(k => [k, []]));
  RG.forEach(regime => { let ds = []; const sc = Object.fromEntries(names.map(k => [k, []]));
    Object.keys(S.SCENARIOS).forEach(m => { const l = S.buildSet(m, seeds, rt, regime); l.forEach(d => { const v = S.view(d.sc); names.forEach(k => { const rs = rulesets[k][d.sc.id], pg = S.scoreIv(d.sc, S.fireSet(v, rs.filter(r => E.tierOf(r) === 'page'))), nt = rs.filter(r => E.tierOf(r) === 'notify'); d[k] = nt.length ? S.withNotice(pg, S.scoreIv(d.sc, S.fireSet(v, nt))) : pg; }); d.sc = null; }); ds = ds.concat(l); });
    const at = d => d.must ? -1 : S.RT.MEMBERS.findIndex(m => d.quiet ? d.quiet.split('，')[0] === m.name || d.quiet.startsWith(m.name) : m.id === 'jump'); ds = ds.map((d, i) => [d, i]).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1]).map(x => x[0]);
    names.forEach(k => out[k].push(S.rowOf(regime, ds, ds.map(d => d[k])))); });
  return out;
}
function combined() { // 只看調參結果決定換誰：sigma 合格的型態比現在的多才換；通知層是提早通知不少、最差通知次數比較少才換
  const R = Object.fromEntries(Object.keys(TASKS).map(k => [k, load(FILE[k])])), better = Object.keys(TASKS).filter(k => { const a = R[k].picks.sigma.tuning.summary, b = R[k].references.merged.tuning.summary; return k === 'notify' ? a.nEarly >= b.nEarly && a.note < b.note : a.nPass > b.nPass; });
  const mix = JSON.parse(JSON.stringify(merged)); better.forEach(k => { const rs = R[k].picks.sigma.rules; if (k === 'notify' || k === 'queue') S.SCENARIOS.queue.forEach(id => { mix[id] = k === 'queue' ? rs.concat(mix[id].filter(r => r.tier === 'notify')) : mix[id].filter(r => r.tier !== 'notify').concat(rs.map(r => Object.assign({}, r, { tier: 'notify' }))); }); else mix[k] = rs; });
  const out = { replaced: better, rules: mix, sets: {} };
  SETN.forEach(s => { const rows = fullRows({ merged, mix }, S.SETS[s].seeds, S.SETS[s].rt); out.sets[s] = Object.fromEntries(Object.entries(rows).map(([k, l]) => [k, { summary: Object.assign(sum0(l), { pass: E.overall(l).pass }), rows: l.map(r => Object.assign({}, r, { regime: r.regime.id, passClean: passClean(r) })) }])); });
  save('results-combined.json', out);
}
const sum0 = l => { const s = sum(l.map(r => Object.assign({ noticeMean: 0 }, r))); delete s.noteMean; return s; };

/* ---------- 對帳 ---------- */
function check() {
  const out = {}, eq = (k, a, b, fired) => { const c = out[k] = out[k] || { comparisons: 0, mismatched: 0 }; c.comparisons++; if (fired !== undefined) c.fired = (c.fired || 0) + (fired ? 1 : 0); if (a !== b) { c.mismatched++; if (c.mismatched < 4) console.log('  不一樣：', k, String(a).slice(0, 200), String(b).slice(0, 200)); } }, A = S.SETS.acceptance;
  // 1、2：跟 judge.js 印出來的字比，也跟 regimeJob 的整列比
  const mine = fullRows({ 'merged.json': merged, 'baseline-static.json': baseline }, A.seeds, A.rt), J = { 'merged.json': merged, 'baseline-static.json': baseline }, rowsOut = [];
  Object.keys(J).forEach(f => { const txt = execFileSync('node', ['judge.js', 'rules/' + f.replace('merged.json', 'merged-2026-12-26.json'), '--regimes', '--fa-all', '--seeds', '101-120', '--rt-seeds', '301-308'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
    RG.forEach((g, i) => { const line = txt.find(l => l.includes(`'${g.name}'`)).split('│').map(x => x.trim().replace(/'/g, '')), r = mine[f][i], me = [`${r.caught}/${r.n}`, `${r.early}/${r.n}`, r.fa.v.toFixed(2)], jd = [line[3], line[4].split('（')[0], line[5]]; rowsOut.push({ rules: f, regime: g.id, mine: me, judge: jd }); ['有叫到', '提早抓到', '誤報'].forEach((n, k) => eq('1 跟 judge.js --regimes 印的一樣：' + n, me[k], jd[k])); });
    const job = E.REDTEAM.regimeJob({ t: J[f] }, A.seeds, A.rt); while (job.step()); RG.forEach((g, i) => eq('2 跟 regimeJob 的整列一樣（解除、跳高、通知、拿掉誘餌都比）', JSON.stringify(mine[f][i], inf), JSON.stringify(S.gate(job.rows.t[i]), inf))); });
  // 3–6：抽樣
  const R = E.util.mk(20261226), any = a => a[R.int(0, a.length - 1)], slim = z => JSON.stringify([z.n, z.early, z.miss, z.late, z.fa, z.days, z.incidents.map(i => [i.kind, i.caught, i.lead, i.detect, i.early, i.runway, i.reset])]), str = f => Buffer.from(f).toString('latin1');
  Object.keys(TASKS).forEach(name => { const t = TASKS[name], g = grid(t, 'sigma').cands, h = grid(t, 'ratio').cands; RG.forEach(regime => { const ds = S.buildSet(t.metric, [1, 2], [401], regime);
    for (let k = 0; k < 12; k++) { const d = any(ds), v = S.view(d.sc), c = any(k % 3 ? g : h), iv = S.fireSet(v, c.rules), raw = naive(v, c.rule), base = c.rules.slice(0, -1);
      const arr = base.length ? E.evalRules(d.sc, base.map(r => ({ method: r.method, params: r.params }))) : new Uint8Array(d.sc.n); eq('3 規則：快的寫法對照字面流程（activeAt、ALERTS、逐點重算 sigma）', JSON.stringify(S.fireIv(v, c.rule)), JSON.stringify(S.toIv(raw)), raw.includes(1));
      raw.forEach((x, i) => { if (x) arr[i] = 1; }); eq('4 區間計分對 Engine.score', slim(S.scoreIv(d.sc, iv)), slim(E.score(d.sc, arr)), iv.length > 0); }
    const d = any(ds), v = S.view(d.sc), M = { win: any(t.win), thr: any(t.ratio), forMin: any(t.forMin) };
    const [er, mr] = t.gate ? [{ method: 'ratio_nojump', params: { base: 'med3', winMin: M.win, ratio: M.thr, forMin: M.forMin, jump: 1.7, lookMin: 30 } }, Object.assign({ gate: GATE }, M)] : t.height ? [{ method: 'ratio_height', params: { base: 'med3', winMin: M.win, ratio: M.thr, height: 75, forMin: M.forMin, clear: 1.06 } }, Object.assign({ height: 75, clearRatio: 1.06 }, M)] : [{ method: 'ratio_base', params: { base: 'med3', winMin: M.win, ratio: M.thr, forMin: M.forMin } }, M];
    const f = E.evalRule(d.sc, er); eq('5 倍數規則對引擎現有的手法', JSON.stringify(S.fireDev(v, 'ratio', mr)), JSON.stringify(S.toIv(f)), f.includes(1)); }); });
  save('results-check.json', Object.assign({ regimes: rowsOut }, out)); Object.entries(out).forEach(([k, c]) => console.log(`${c.mismatched ? '✗' : '✓'} ${k}：${c.comparisons} 次，不一致 ${c.mismatched}` + (c.fired === undefined ? '' : `（有叫的 ${c.fired} 次）`)));
  if (Object.values(out).some(c => c.mismatched)) process.exitCode = 1;
}
/* 照 Prometheus 的字面流程重寫：記 activeAt、用上一輪的 ALERTS；sigma 只在會用到的那一點，把整段拿出來重算。和 fireDev 沒有共用程式 */
function naive(v, rule) {
  const p = rule.params, x = v.x, n = x.length, o = new Uint8Array(n), D = 1440; let active = null, ALERTS = false;
  const avg = i => { let s = 0; for (let q = i - p.win + 1; q <= i; q++) s += x[q]; return s / p.win; }, A = new Float64Array(n); for (let i = p.win - 1; i < n; i++) A[i] = avg(i);
  const normal = i => [A[i - D], A[i - 7 * D], A[i - 14 * D]].sort((a, b) => a - b)[1], ok = i => i >= 14 * D + p.win - 1, d = new Float64Array(n).fill(NaN); for (let i = HIST; i < n; i++) if (ok(i)) d[i] = A[i] - normal(i);
  const quant = (l, q) => { const h = q * (l.length - 1), a = Math.floor(h), f = h - a; return l[a] * (1 - f) + l[Math.min(l.length - 1, a + 1)] * f; }, memo = new Map();
  const sigma = i => { i -= p.lag; const l = []; for (let q = Math.max(0, i - p.span + 1); q <= i; q++) if (d[q] === d[q]) l.push(p.est === 'mad0' ? Math.abs(d[q]) : d[q]); if (l.length < S.MIN_PTS) return NaN;
    if (p.est === 'std') { const m = l.reduce((a, b) => a + b, 0) / l.length; return Math.sqrt(l.reduce((a, b) => a + (b - m) * (b - m), 0) / l.length); } l.sort((a, b) => a - b); return p.est === 'iqr' ? (quant(l, 0.75) - quant(l, 0.25)) / 1.349 : quant(l, 0.5) * 1.4826; };
  const fast = rule.method === 'sigma' ? v.z(p) : null; // 逐點重算太慢：每 97 分鐘抽一點，和快的寫法差超過百萬分之一就算錯
  if (fast) for (let i = HIST + 5; i < n; i += 97) { const z = d[i] / sigma(i), a = fast[i]; if (!(z !== z && a !== a) && Math.abs(z - a) > 1e-6 * (1 + Math.abs(z))) throw new Error(`sigma 對不起來 ${JSON.stringify(p)} 第 ${i} 分：${z} 和 ${a}`); }
  for (let i = HIST; i < n; i++) { const q = ok(i) ? A[i] / normal(i) : NaN, s = rule.method === 'sigma' ? fast[i] : q; let c = s > p.thr; if (p.height) c = c && A[i] > p.height; if (c && p.gate) for (let k = i - p.gate.look + 1; k <= i; k++) if (x[k] / x[k - 1] >= p.gate.jump) c = false;
    if (ALERTS) c = c || (p.clearRatio ? q > p.clearRatio : p.clear !== undefined ? s > p.clear : false);
    if (!c) active = null; else if (active === null) active = i; ALERTS = active !== null && i - active >= p.forMin; if (ALERTS) o[i] = 1; }
  return o;
}

/* ---------- promtool：語法；再直接餵「差」，看 sigma、z、告警每分鐘是不是跟這裡算的一樣 ---------- */
function promtool(bin) {
  const os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigma-')), out = { version: execFileSync(bin, ['--version'], { encoding: 'utf8' }).split('\n')[0], cases: [] }, y = JSON.stringify, n = 2880, R = E.util.mk(20261228);
  const run = a => { try { execFileSync(bin, a, { encoding: 'utf8', cwd: dir, stdio: 'pipe', maxBuffer: 1 << 28 }); return true; } catch (e) { console.error((String(e.stdout) + String(e.stderr)).slice(0, 1500)); return false; } };
  Object.keys(TASKS).forEach(name => { const t = TASKS[name], rule = load(FILE[name]).picks.sigma.rule, p = rule.params, alert = name + '_sigma', q = S.promql(rule, t.metric, alert), M = S.NAME[t.metric], lab = { severity: 'page' }, first = q.records.findIndex(r => r.record.includes(':above_normal:') && !r.record.endsWith(':abs'));
    fs.writeFileSync(path.join(dir, 'full.yml'), y({ groups: [{ name: 'g', interval: '1m', rules: q.records.concat({ alert, expr: q.expr, for: q.for, labels: lab }) }] })); const syntax = run(['check', 'rules', '--lint=none', 'full.yml']);
    // 差：平常是雜訊，三段往上走；中間那段特別高，不然 sigma 會跟著變大，都不叫
    let e = 0; const d = Array.from({ length: n }, (_, i) => { e = 0.8 * e + 0.6 * R.g(); const u = [900, 1700, 2400].map(s => i >= s && i < s + 300 ? Math.min(1, (i - s) / 8) * (s === 1700 ? 6 : 1) : 0).reduce((a, b) => a + b, 0); return +(e + u * p.thr * 2).toFixed(4); });
    const X = d.map((_, i) => +((p.height || 10) * (i % 700 < 60 ? 0.9 : 1.1) * (p.gate && i % 900 === 100 ? 2 : 1)).toFixed(4)), ratio = d.map(z => +(1 + 0.02 * z).toFixed(4));
    const quant = (l, w) => { const h = w * (l.length - 1), a = Math.floor(h), f = h - a; return l[a] * (1 - f) + l[Math.min(l.length - 1, a + 1)] * f; };
    const sg = i => { i -= p.lag; if (i < 0) return NaN; const l = d.slice(Math.max(0, i - p.span), i + 1); if (l.length < S.MIN_PTS) return NaN; if (p.est === 'std') { const m = l.reduce((a, b) => a + b, 0) / l.length; return Math.sqrt(l.reduce((a, b) => a + (b - m) ** 2, 0) / l.length); } const s = (p.est === 'mad0' ? l.map(Math.abs) : l).sort((a, b) => a - b); return p.est === 'iqr' ? (quant(s, 0.75) - quant(s, 0.25)) / 1.349 : 1.4826 * quant(s, 0.5); }; // 2.x 的 [1d] 兩端都算
    const avg = i => { const l = X.slice(Math.max(0, i - p.win), i + 1); return l.reduce((a, b) => a + b, 0) / l.length; }, gate = i => { let m = 0; for (let k = Math.max(1, i - p.gate.look); k <= i; k++) m = Math.max(m, X[k] / X[k - 1]); return m > 0 && m < p.gate.jump; };
    let act = null, on = false; const want = d.map((v, i) => { const z = v / sg(i); let c = z > p.thr && (!p.height || avg(i) > p.height) && (!p.gate || gate(i)); if (on) c = c || (p.clearRatio ? ratio[i] > p.clearRatio : p.clear !== undefined ? z > p.clear : false); act = c ? act === null ? i : act : null; on = act !== null && i - act >= p.forMin; return on ? 1 : 0; });
    const rules = q.records.slice(first + 1).concat({ alert, expr: q.expr, for: q.for, labels: lab }), input = [{ series: q.records[first].record + '{instance="a"}', values: d.join(' ') }]; if (p.height || p.gate) input.push({ series: M + '{instance="a"}', values: X.join(' ') }); if (p.clearRatio) input.push({ series: q.records[0].record + '{instance="a"}', values: ratio.join(' ') });
    fs.writeFileSync(path.join(dir, 'rule.yml'), y({ groups: [{ name: 'g', interval: '1m', rules }] })); fs.writeFileSync(path.join(dir, 'test.yml'), y({ rule_files: ['rule.yml'], evaluation_interval: '1m', tests: [{ interval: '1m', input_series: input, promql_expr_test: want.map((v, i) => ({ expr: `count(ALERTS{alertname="${alert}", alertstate="firing"}) or vector(0)`, eval_time: i + 'm', exp_samples: [{ labels: '{}', value: v }] })) }] }));
    out.cases.push({ task: name, syntax, minutes: n, firingMinutes: want.reduce((a, b) => a + b, 0), episodes: want.filter((v, i) => v && !want[i - 1]).length, same: run(['test', 'rules', 'test.yml']) }); });
  save('results-promtool.json', out); console.log(out.version); console.table(out.cases); if (out.cases.some(c => !c.syntax || !c.same)) process.exitCode = 1;
}

/* ---------- 印 ---------- */
const num = (v, d = 0) => v === null || v === undefined ? '—' : v === Infinity ? '沒叫' : v === -Infinity ? '有漏' : v.toFixed(d).replace('-', '−'), FAIL = { M0: '漏抓', M2: '誤報', M3: '解除', M4: '跳高' };
const three = (x, f) => SETN.map(s => f(x[s].summary, x[s])).join(' → '), LABEL = { sigma: 'sigma', merged: '倍數（現在的）', ratioRetuned: '倍數（同樣重調）', fixed: '最好的單一固定門檻', baseline: 'baseline-static', netOnly: '只有保底', noDeviation: '不用偏離，只留另外兩條', quick: 'sigma（之前快速試的）' };
function tables() {
  const o = [], R = Object.fromEntries(Object.keys(TASKS).map(k => [k, load(FILE[k])]));
  Object.entries(R).forEach(([name, r]) => { const nt = name === 'notify', all = Object.assign({}, r.picks, r.references), order = Object.keys(LABEL).filter(k => all[k]);
    o.push(`\n## ${name}：對現在的 ${r.verdict}；對重調的倍數 ${r.verdictRetuned}` + (nt ? '' : `；拿掉誘餌再判：${r.verdictClean}、${r.verdictRetunedClean}`) + '\n');
    order.forEach(k => o.push(`- ${LABEL[k]}：${all[k].rules.map(S.say).join('；')}` + (all[k].tried ? `｜試 ${all[k].tried}，合格 0–7 種的組數 ${all[k].nPassCounts}，同分 ${all[k].tied}，鄰居 ${all[k].neighbours.ok}/${all[k].neighbours.total}` + (all[k].inBudgetEverywhere !== undefined ? `，七種都在預算內 ${all[k].inBudgetEverywhere}` : '') : '')));
    if (nt) { o.push('\n| | 最差提早通知 | 最差通知次數 | 平均通知次數 |\n|---|---|---|---|'); order.forEach(k => o.push(`| ${LABEL[k]} | ${three(all[k], s => s.nEarly + '/' + s.nNotice)} | ${three(all[k], s => num(s.note, 2))} | ${three(all[k], s => num(s.noteMean, 2))} |`)); }
    else { o.push('\n| | 合格幾種 | 拿掉誘餌後合格 | 最差提早 | 最差誤報 | 拿掉後 | 最差最慢一成 |\n|---|---|---|---|---|---|---|'); order.forEach(k => o.push(`| ${LABEL[k]} | ${three(all[k], s => s.nPass + '/7')} | ${three(all[k], s => s.nPassClean + '/7')} | ${three(all[k], s => s.early + '/' + s.n)} | ${three(all[k], s => num(s.fa, 2))} | ${three(all[k], s => num(s.faClean, 2))} | ${three(all[k], s => num(s.lead))} |`)); }
    SETN.forEach(set => { o.push(`\n${set}\n`, nt ? '| 型態 | | 提早通知 | 通知最差 | 是哪一種 | 拿掉後 | 平均 | 只看通知層 |\n|---|---|---|---|---|---|---|---|' : '| 型態 | | 有叫到 | 提早抓到 | 誤報 | 最差是哪一種 | 拿掉後 | 解除 | 跳高 | 最慢一成 | 中位 | 一開始就亮著 | 誤報最久亮 | 合格 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
      RG.forEach((g, i) => order.forEach(k => { const w = all[k][set].rows[i]; o.push(nt ? `| ${g.name} | ${LABEL[k]} | ${w.notice.early}/${w.notice.n} | ${num(w.notice.worst.v, 2)} | ${w.notice.worst.name} | ${num(w.noticeClean, 2)} | ${num(w.noticeMean, 2)} | ${w.notifyAlone} |` : `| ${g.name} | ${LABEL[k]} | ${w.caught}/${w.n} | ${w.early} | ${num(w.fa.v, 2)} | ${w.fa.v ? w.fa.name : '—'} | ${num(w.faClean.v, 2)}（${w.over} 組） | ${num(w.p90Reset)} | ${num(w.maxDetect)} | ${num(w.p10Lead)} | ${num(w.medLead)} | ${w.litAtOnset} | ${num(w.faLongest)} | ${w.pass ? '合格' : '沒過：' + w.fails.map(f => FAIL[f]).join('、') + (w.passClean ? '（拿掉後合格）' : '')} |`); })); });
    o.push('\n鄰居（調參）\n', '| 動哪個 | 變成 | 站得住 | 合格幾種 | 最差提早 | 最差誤報 |\n|---|---|---|---|---|---|'); r.picks.sigma.neighbours.list.forEach(x => o.push(`| ${x.param} | ${x.value} | ${x.ok ? '是' : '否'} | ${x.nPass} | ${nt ? x.nEarly : x.early} | ${num(nt ? x.note : x.fa, 2)} |`));
    o.push('\n估 sigma（調參）\n', '| 估法 | 自己最好：合格 | 最差提早 | 最差誤報 | 最高合格的組數 | 其他不動：合格 | 最差提早 | 最差誤報 | 有感時變幾倍 | 隔天幾倍 |\n|---|---|---|---|---|---|---|---|---|---|'); r.estimators.forEach((x, i) => o.push(`| ${S.sayEst(x)} | ${x.best.nPass} | ${nt ? x.best.nEarly : x.best.early} | ${num(nt ? x.best.note : x.best.fa, 2)} | ${x.nTop}/${x.tried} | ${x.held.nPass} | ${nt ? x.held.nEarly : x.held.early} | ${num(nt ? x.held.note : x.held.fa, 2)} | ${num(r.inflation[i].atImpact, 2)} | ${num(r.inflation[i].dayAfter, 2)} |`));
    if (nt) { o.push('\n加考：大起大落之後隔幾小時才出事（提早幾件）\n', '| 隔幾小時 | 事故 | sigma 通知 | 現在的通知 | 叫人層 |\n|---|---|---|---|---|'); r.probe.forEach(x => o.push(`| ${x.gapH} | ${x.kind} | ${x.early.sigma}/${x.n} | ${x.early.merged}/${x.n} | ${x.early.page}/${x.n} |`)); o.push('\n每種估法自己最好的那組，一樣的加考（十格，每格 20 件）\n', '| 估法 | 規則 | 調參最差通知次數 | 隔 3、6、12、23、48 小時：慢 | 快 |\n|---|---|---|---|---|'); r.estimators.forEach((e, i) => o.push(`| ${S.sayEst(e)} | ${e.best.with}；${e.best.rule.thr} 個 sigma、撐 ${e.best.rule.forMin} 分 | ${num(e.best.note, 2)} | ${[0, 1].map(k => r.probe.filter((_, j) => j % 2 === k).map(x => x.estimators[i]).join('、')).join(' | ')} |`)); }
    const q = S.promql(r.picks.sigma.rule, r.metric, name + '_sigma'), ind = s => s.split('\n').map(l => '    ' + l).join('\n'); o.push('\n```yaml', ...q.records.map(c => `- record: ${c.record}\n  expr: |\n${ind(c.expr)}`), `- alert: ${q.alert}\n  for: ${q.for}\n  expr: |\n${ind(q.expr)}`, '```'); });
  const C = load('results-combined.json'); o.push(`\n## 整組換上（換了：${C.replaced.join('、') || '沒有'}）\n`, '| 資料 | 型態 | 現在 | 換上之後 |\n|---|---|---|---|'); const c1 = w => `${w.caught}/${w.n}、提早 ${w.early}、誤報 ${num(w.fa.v, 2)}（${w.fa.metric}；拿掉後 ${num(w.faClean.v, 2)}）、${w.pass ? '合格' : '沒過' + (w.passClean ? '（拿掉後合格）' : '')}`; SETN.forEach(s => RG.forEach((g, i) => o.push(`| ${s} | ${g.name} | ${c1(C.sets[s].merged.rows[i])} | ${c1(C.sets[s].mix.rows[i])} |`)));
  console.log(o.join('\n'));
}

/* ---------- 入口：兩個核心，一個指標一個行程 ---------- */
const t0 = Date.now(), done = () => console.log(`總時間 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
if (args[0] === '--one') { runTask(args[1]); console.log(args[1], ((Date.now() - t0) / 1000).toFixed(1), '秒'); }
else if (args.includes('--check')) { check(); done(); }
else if (args.includes('--tables')) tables();
else if (args.includes('--promtool')) promtool(path.resolve(args[args.indexOf('--promtool') + 1]));
else if (args.includes('--all')) { const jobs = ['cpu', 'latency', 'notify', 'queue', 'memory']; let idle = 0; const next = () => { const m = jobs.shift(); if (m) fork(__filename, ['--one', m]).on('exit', c => { if (c) process.exitCode = 1; next(); }); else if (++idle === 2 && !process.exitCode) { combined(); done(); } }; next(); next(); }
else { console.error('用法：node experiments/sigma/run.js --check | --all | --tables | --promtool <路徑>'); process.exit(2); }
