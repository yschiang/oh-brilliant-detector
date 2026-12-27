#!/usr/bin/env node
/* 對帳：Strategy 5+7 的手法（ratio_height）、用 sigma 量的 Strategy 2（sigma_nojump）、規則組。約 1 分半。用法：node tools/check_strategy_rules.js [--promtool <promtool 的路徑>]（加了要再多約 3 分鐘）
 *  1 同一組參數，每一分鐘叫不叫，都和實驗的 experiments/strategies/lib.js 一樣；PromQL 也一字不差
 *  2 CPU 那一組的成績，和 experiments/strategies/verify-cpu57.js 印出來的一樣
 *  3 規則組在調參、驗收資料上的成績，和訂好的一樣；通知層另外算。三版各對一次：rules/merged-2026-12-26.json、rules/merged-2026-12-27.json、現在的 rules/merged.json
 *  4 site/rules.js 的新做法 = rules/merged.json、前一版 = rules/merged-2026-12-27.json；前一版的 Latency、CPU 照取捨實驗的 candidate-package.json；現在的 Latency 照 experiments/both 的 G3，其他和前一版一樣；沒寫 tier 的規則組，通知層是空的
 *  5 sigma_nojump 每一分鐘叫不叫，和 experiments/both 的兩份（快的、慢的）都一樣；Latency 七種型態的提早和誤報，和那個實驗存的 G3 一樣
 *  --promtool：語法檢查，再用 promtool test rules 每分鐘比：只有 sigma 叫、只有倍數叫、缺 3 分鐘
 * 1、2 對的是 Strategy 實驗的參數，所以用 12-26 那一版
 */
'use strict';
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process'), ROOT = path.join(__dirname, '..');
const S = require('../experiments/strategies/lib.js'), { E } = S, json = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const merged = json('rules/merged.json'), before = json('rules/merged-2026-12-26.json'), prev = json('rules/merged-2026-12-27.json'), args = process.argv.slice(2); let bad = 0;
const ok = (name, same, more) => { if (!same) bad++; console.log((same ? '✓ ' : '✗ ') + name + (more ? '：' + more : '')); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* 1 */
const KEY = { queue: 'queue_steady', cpu: 'cpu', memory: 'memory', latency: 'latency' }, NAME = { queue: 'queue_depth', cpu: 'cpu_used_percent', memory: 'memory_used_percent' };
const mine = p => ({ method: 'ratio_height', params: { base: 'med3', winMin: p.win, ratio: p.ratio, height: p.height, forMin: p.forMin, clear: p.clear } });
const lib = p => ({ method: 'strategy', params: p }), P = { win: 10, ratio: 1.15, height: 75, forMin: 15, clear: 1.06 };
const TRY = { cpu: [P, { win: 10, ratio: 1.3, height: 60, forMin: 30, clear: 1.06 }, { win: 30, ratio: 1.1, height: 65, forMin: 0, clear: 1.08 }], queue: [{ win: 5, ratio: 2, height: 2000, forMin: 60, clear: 1.4 }, { win: 5, ratio: 1.5, height: 1000, forMin: 5, clear: 1.1 }], memory: [{ win: 5, ratio: 1.05, height: 60, forMin: 30, clear: 1.02 }] };
Object.keys(TRY).forEach(metric => { let n = 0, diff = 0, lit = 0;
  ['tuning', 'acceptance'].forEach(set => S.buildSet(metric, set).forEach(d => { const v = S.view(d.sc); TRY[metric].forEach(p => { const a = S.fire(v, lib(p)), b = E.evalRule(d.sc, mine(p)); n++; if (a.includes(1)) lit++; if (Buffer.compare(Buffer.from(a), Buffer.from(b))) diff++; }); }));
  ok('1 和實驗的規則逐分鐘比，' + metric, !diff && lit > 0, `${n} 次比較，不一致 ${diff}（有叫的 ${lit} 次）`); });
Object.keys(TRY).forEach(metric => { const p = TRY[metric][0], q = S.promql(p, metric, 'A'), m = E.METHODS.ratio_height, r = mine(p).params; ok('1 PromQL 和實驗的一樣，' + metric, eq([m.records(r, NAME[metric]), m.promql(r, NAME[metric], { alert: 'A' })], [q.records, q.expr])); });

/* 2 */
const measure = (metric, set, rules) => { const ds = S.buildSet(metric, set), L = S.layout(ds), scores = ds.map(d => E.scoreRules(d.sc, rules)), m = S.measure(scores, L), pick = ix => ix.map(i => scores[i]);
  const all = E.aggregate(pick(L.must)); if (all.notice) { let w = -1, where = '', f = 0, d = 0; L.quiet.forEach(([g, ix]) => { const q = E.aggregate(pick(ix)).notice; f += q.fa; d += q.days; if (q.per14d > w) { w = q.per14d; where = g; } }); m.notice = { early: all.notice.early, n: all.notice.n, worst: w, where, mean: f / d * 14 }; }
  return m; };
const want = execFileSync(process.execPath, [path.join(ROOT, 'experiments/strategies/verify-cpu57.js')], { encoding: 'utf8' }).trim().split('\n');
want.forEach(line => { const set = line.split(' ')[0], m = measure('cpu', set, before.cpu), g = (re) => line.match(re)[1];
  const got = [m.caught + '/' + m.n, m.early + '/' + m.n, m.fa.toFixed(2)], exp = [g(/有叫到 (\S+)/), g(/提早 (\S+)/), g(/誤報 (\S+)/)];
  ok('2 CPU ' + set, eq(got, exp) && Math.round(m.lead) === +g(/最慢一成早 (-?\d+)/), `有叫到 ${got[0]}，提早 ${got[1]}，誤報 ${got[2]}，解除 ${m.reset}（最差的一種狀況；verify-cpu57 混在一起算是 ${g(/解除最慢一成 (\d+)/)}），最慢一成早 ${m.lead}`); });

/* 3 */
const EXPECT = {
  '12-26 版': { rules: before, notice: [[348, 12], [348, 12]], queue: [[264, 348, '0.58'], [264, 348, '0.67']], cpu: [[144, 144, '1.00'], [144, 144, '1.00']], memory: [[144, 144, '0.00'], [144, 144, '0.00']], latency: [[234, 276, '0.83'], [232, 276, '0.33']] },
  '12-27 版': { rules: prev, notice: [[348, 12], [348, 12]], queue: [[264, 348, '0.58'], [264, 348, '0.67']], cpu: [[144, 144, '1.00'], [144, 144, '1.00']], memory: [[144, 144, '0.00'], [144, 144, '0.00']], latency: [[215, 276, '0.83'], [218, 276, '0.33']] },
  現在的: { rules: merged, notice: [[348, 12], [348, 12]], queue: [[264, 348, '0.58'], [264, 348, '0.67']], cpu: [[144, 144, '1.00'], [144, 144, '1.00']], memory: [[144, 144, '0.00'], [144, 144, '0.00']], latency: [[243, 276, '0.50'], [248, 276, '0.33']] }
};
Object.keys(EXPECT).forEach(who => { const X = EXPECT[who]; Object.keys(KEY).forEach(metric => ['tuning', 'acceptance'].forEach((set, i) => { const m = measure(metric, set, X.rules[KEY[metric]]);
  ok('3 ' + who + ' ' + metric + ' ' + set, eq([m.early, m.n, m.fa.toFixed(2)], X[metric][i]) && !m.fails.length, `提早 ${m.early}/${m.n}，誤報 ${m.fa.toFixed(2)}（${m.faWhere}），解除 ${m.reset}，最慢一成早 ${m.lead}，${m.fails.length ? '沒過 ' + m.fails.join('、') : '合格'}`);
  if (m.notice) ok('3 ' + who + ' ' + metric + ' ' + set + ' 通知層', eq([m.notice.early, Math.round(m.notice.worst)], X.notice[i]), `提早通知 ${m.notice.early}/${m.notice.n}，沒事時最差 ${m.notice.worst.toFixed(2)} 次（${m.notice.where}），平均 ${m.notice.mean.toFixed(2)} 次`); })); });

/* 4 */
global.window = {}; require('../site/rules.js');
ok('4 site/rules.js 和 rules/merged.json 一樣', eq(window.RULESETS.merged.rules, merged));
const pack = json('experiments/tradeoff/candidate-package.json'), same = (ids, from) => ids.every(id => eq(merged[id], from[id]));
ok('4 site/rules.js 的前一版 Latency 和 rules/merged-2026-12-27.json 一樣', eq(window.PREV_RULES.latency, prev.latency));
ok('4 12-27 版：Latency、CPU 和取捨實驗的 candidate-package.json 一樣，Queue、Memory 和 12-26 版一樣', ['latency', 'cpu'].every(id => eq(prev[id], pack[id])) && ['queue_steady', 'queue_zigzag', 'memory'].every(id => eq(prev[id], before[id])));
ok('4 現在的：只有 Latency 和 12-27 版不一樣', same(['queue_steady', 'queue_zigzag', 'memory', 'cpu'], prev) && !eq(merged.latency, prev.latency));
ok('4 沒分層的規則組沒有通知層', Object.keys(window.RULESETS).filter(k => k !== 'merged').every(k => { const sc = E.simulate('queue_zigzag', 101); return E.aggregate([E.scoreRules(sc, window.RULESETS[k].rules.queue_zigzag)]).notice === null; }));

/* 5：sigma_nojump 對 experiments/both 的兩份，再對那個實驗存的 G3 */
const L = require('../experiments/both/lib.js'), BR = require('../experiments/both/run.js'), toBoth = require('../backtest/build-sim-table.js').toBoth, G3 = BR.reportRows(BR.load('results-frontier-latency.json')).find(r => r.tag === 'G3');
ok('5 現在的 Latency = 保底 + experiments/both 的 G3', eq(merged.latency.slice(1).map(toBoth).map(L.key), G3.rules.map(L.key)) && eq(merged.latency[0], L.NET('latency')));
{ const sig = merged.latency[2], others = [{ winMin: 1, sigma: 5, jump: 1.7, lookMin: 30, forMin: 0 }, { winMin: 5, sigma: 2, jump: 1.2, lookMin: 60, forMin: 5 }, { winMin: 10, sigma: 3.25, jump: 2, lookMin: 15, forMin: 20 }].map(p => ({ method: 'sigma_nojump', params: Object.assign({ base: 'med3' }, p) })), net = L.NET('latency'); let n = 0, diff = 0, lit = 0, slow = 0, slowBad = 0, whole = 0, more = 0, moreBad = 0, ds = 0;
  L.RG.forEach((g, gi) => L.buildSet('latency', [101, 102, 103, 104, 105, 106], [301, 302, 303], g, true).forEach((d, di) => { const v = L.view(d.sc), asIv = f => [].concat(...E.episodes(d.sc, f).map(e => [e.start, e.end])).filter((x, i, a) => a[i | 1] > E.HIST), mine = E.evalRule(d.sc, sig), iv = asIv(mine); ds++;
    n++; if (iv.length) lit++; if (!eq(iv, L.fireAll(v, [toBoth(sig)])[0])) diff++;
    if (!eq(asIv(E.evalRules(d.sc, merged.latency)), L.fireSet(v, [net].concat(G3.rules)).filter((x, i, a) => a[i | 1] > E.HIST))) whole++;
    others.forEach(r => { more++; if (!eq(asIv(E.evalRule(d.sc, r)), L.fireAll(v, [toBoth(r)])[0])) moreBad++; });
    if (di % 12 === gi) { slow++; const w = E.applyFor(E.METHODS.sigma_above.fn(d.sc, toBoth(sig).params, d.sc.series.main), 0); if (Buffer.compare(Buffer.from(w), Buffer.from(mine))) slowBad++; } }));
  ok('5 sigma_nojump 的告警 = experiments/both 快的那一份', !diff && lit > 0, `${n} 組資料（七種型態），不一致 ${diff}（有叫的 ${lit} 組）；另外 3 組參數 ${more} 次，不一致 ${moreBad}`); if (moreBad) bad++;
  ok('5 逐分鐘 = experiments/both 慢的那一份（每分鐘重新排序）', !slowBad && slow > 5, `${slow} 組資料，不一致 ${slowBad}`); ok('5 三條一起的告警 = 實驗的 G3', !whole, `${ds} 組資料，不一致 ${whole}`); }
{ const st = BR.load('results-readout-latency.json').sets.acceptance[G3.id], A = L.SETS.acceptance, got = { early: [], fa: [], missed: 0 };
  L.RG.forEach(g => { const ds = L.buildSet('latency', A.seeds, A.rt, g), r = L.rowOf(g, ds, ds.map(d => Object.assign(E.score(d.sc, E.evalRules(d.sc, merged.latency)), { lit: 0 }))); got.early.push(r.early); got.fa.push(+r.faClean.v.toFixed(3)); got.missed += r.n - r.caught; });
  ok('5 驗收資料，Latency 七種型態的提早、誤報 = 實驗存的', eq(got.early, st.earlyBy) && got.fa.every((v, i) => Math.abs(v - st.faBy[i]) < 1e-3) && !got.missed, `提早 ${got.early.join('、')}（各 60 件）；誤報 ${got.fa.map(v => v.toFixed(2)).join('、')}；漏 ${got.missed}`); }

/* 選用：把規則寫成的 PromQL 交給 promtool：查語法，再每分鐘比一次叫不叫 */
if (args[0] === '--promtool') {
  const os = require('os'), RT = require('./rule_text.js'), { gappy } = require('../experiments/both/gaps.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-')), run = a => { try { return [true, execFileSync(args[1], a, { encoding: 'utf8', cwd: dir, stdio: 'pipe', maxBuffer: 1 << 28 })]; } catch (e) { return [false, String(e.stdout) + e.stderr]; } }, M = 'txn:p95_seconds', NAME = 'LatencyDrifting';
  [['cpu', 'cpu_used_percent', 'CpuCreeping'], ['latency', M, NAME]].forEach(([id, m, a]) => { const f = path.join(dir, id + '.yml'), q = RT.promRules(E, merged[id], m, a); fs.writeFileSync(f, RT.yamlOf(q, id)); const [same, out] = run(['check', 'rules', '--lint=none', f]); ok('promtool 語法，' + id, same, out.trim().split('\n').pop().trim() + `（先存 ${q.records.length} 條、告警 ${q.alerts.length} 條）`); });
  /* 事故都在第 17 天半開始，比第 17 到第 18 天。從第 17 天才比：Prometheus 第 1 天就有「平常」（只看得到昨天），引擎要滿 14 天才有，前 3 天兩邊的 sigma 會不一樣 */
  const ramp = (c, k, n, a, b) => { for (let q = 1; q <= n; q++) c.f[k++] = a + (b - a) * q / n; return k; }, HIST = E.HIST, from = HIST + 4320, n = from + 1440;
  const CASES = { sigma: ['10 分鐘爬到 1.5 倍又回來：只有 sigma 那條叫', (c, k) => ramp(c, ramp(c, ramp(c, k, 10, 1, 1.5), 4, 1.5, 1.5), 8, 1.5, 1), l => !l[0] && !l[1] && l[2]], ratio: ['一分鐘跳 1.45 倍、再爬到 1.8 倍、停 15 分鐘：只有倍數那條叫', (c, k) => ramp(c, ramp(c, ramp(c, k, 1, 1, 1.45), 5, 1.45, 1.8), 15, 1.8, 1.8), l => !l[0] && l[1] && !l[2]], gap: ['2 小時爬到 1.8 倍，第一次叫之前缺 3 分鐘', (c, k) => ramp(c, ramp(c, k, 120, 1, 1.8), 60, 1.8, 1.8), l => l[1] && l[2]] };
  Object.entries(CASES).forEach(([id, [what, plan, want]]) => { let sc, lit, fire; for (let seed = 1; seed < 60; seed++) { sc = E.simulate('latency', seed, { lite: true, plan: c => { const k = from + 720; c.incs.push({ onset: k, end: plan(c, k), kind: 'x' }); } }); const x = sc.series.main; for (let i = 0; i < x.length; i++) x[i] = +x[i].toFixed(6); fire = merged.latency.map(r => E.evalRule(sc, r)); lit = fire.map(f => f.subarray(from, n - 1).reduce((a, b) => a + b, 0)); if (want(lit)) break; sc = null; }
    if (!sc) { ok('promtool ' + what, false, '60 個種子都做不出這種考題'); return; }
    const x = sc.series.main, miss = new Uint8Array(sc.n); let expect = fire, note = ''; if (id === 'gap') { const first = Math.min(...fire.map(f => { const i = f.indexOf(1, from); return i < 0 ? 1e9 : i; })); miss.fill(1, first - 5, first - 2); expect = merged.latency.map(r => gappy(sc, [toBoth(r)], miss)); const y = x.slice(); for (let i = 0; i < y.length; i++) if (miss[i]) y[i] = y[i - 1]; const eng = merged.latency.map(r => E.evalRule(Object.assign({}, sc, { series: { main: y } }), r)); lit = expect.map(f => f.subarray(from, n - 1).reduce((a, b) => a + b, 0)); note = `；期望值用 experiments/both/gaps.js（缺了就沒有值）。引擎沿用上一個值來算，三條各差 ${eng.map((f, k) => { let d = 0; for (let i = from; i < n - 1; i++) if (f[i] !== expect[k][i]) d++; return d; }).join('、')} 分鐘`; }
    // 樣本放在每分鐘的第 30 秒，規則在整分鐘算。第 i 個樣本 ↔ 第 i+1 分鐘。缺口 = 補一個 stale，和抓取失敗一樣
    const vals = [], exps = []; for (let i = 0; i < n; i++) vals.push('_', miss[i] ? 'stale' : x[i]); for (let i = from; i < n - 1; i++) expect.forEach((f, k) => exps.push({ expr: `count(ALERTS{alertname="${NAME}${k + 1}", alertstate="firing"}) or vector(0)`, eval_time: (i + 1) + 'm', exp_samples: [{ labels: '{}', value: f[i] }] }));
    fs.writeFileSync(path.join(dir, id + '.test.yml'), JSON.stringify({ rule_files: ['latency.yml'], evaluation_interval: '1m', tests: [{ interval: '30s', input_series: [{ series: M + '{instance="a"}', values: vals.join(' ') }], promql_expr_test: exps }] })); const t = Date.now(), [same, out] = run(['test', 'rules', id + '.test.yml']);
    ok('promtool 每分鐘比，' + what, same, `種子 ${sc.seed}，比 ${exps.length} 次，不一致 ${same ? 0 : (out.match(/expr: /g) || ['?']).length}；亮的分鐘（保底、倍數、sigma）${lit.join('、')}${note}；${((Date.now() - t) / 1000).toFixed(0)} 秒`); if (!same) console.log(out.slice(0, 600)); });
  fs.rmSync(dir, { recursive: true });
}
console.log(bad ? `\n${bad} 項不一致` : '\n全部一致'); process.exitCode = bad ? 1 : 0;
