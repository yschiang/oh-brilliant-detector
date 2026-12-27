#!/usr/bin/env node
/* 對帳：Strategy 5+7 的手法（ratio_height）和新的規則組。約 1 分鐘。用法：node tools/check_strategy_rules.js [--promtool <promtool 的路徑>]
 *  1 同一組參數，每一分鐘叫不叫，都和實驗的 experiments/strategies/lib.js 一樣；PromQL 也一字不差
 *  2 CPU 那一組的成績，和 experiments/strategies/verify-cpu57.js 印出來的一樣
 *  3 規則組在調參、驗收資料上的成績，和訂好的一樣；通知層另外算。上一版（rules/merged-2026-12-26.json）和現在的（rules/merged.json）各對一次
 *  4 site/rules.js 的新做法 = rules/merged.json；Latency、CPU 照取捨實驗的 candidate-package.json，Queue、Memory 照上一版；沒寫 tier 的規則組，通知層是空的
 * 1、2 對的是 Strategy 實驗的參數，所以用上一版
 */
'use strict';
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process'), ROOT = path.join(__dirname, '..');
const S = require('../experiments/strategies/lib.js'), { E } = S, json = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const merged = json('rules/merged.json'), before = json('rules/merged-2026-12-26.json'), args = process.argv.slice(2); let bad = 0;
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
  上一版: { rules: before, notice: [[348, 12], [348, 12]], queue: [[264, 348, '0.58'], [264, 348, '0.67']], cpu: [[144, 144, '1.00'], [144, 144, '1.00']], memory: [[144, 144, '0.00'], [144, 144, '0.00']], latency: [[234, 276, '0.83'], [232, 276, '0.33']] },
  現在的: { rules: merged, notice: [[348, 12], [348, 12]], queue: [[264, 348, '0.58'], [264, 348, '0.67']], cpu: [[144, 144, '1.00'], [144, 144, '1.00']], memory: [[144, 144, '0.00'], [144, 144, '0.00']], latency: [[215, 276, '0.83'], [218, 276, '0.33']] }
};
Object.keys(EXPECT).forEach(who => { const X = EXPECT[who]; Object.keys(KEY).forEach(metric => ['tuning', 'acceptance'].forEach((set, i) => { const m = measure(metric, set, X.rules[KEY[metric]]);
  ok('3 ' + who + ' ' + metric + ' ' + set, eq([m.early, m.n, m.fa.toFixed(2)], X[metric][i]) && !m.fails.length, `提早 ${m.early}/${m.n}，誤報 ${m.fa.toFixed(2)}（${m.faWhere}），解除 ${m.reset}，最慢一成早 ${m.lead}，${m.fails.length ? '沒過 ' + m.fails.join('、') : '合格'}`);
  if (m.notice) ok('3 ' + who + ' ' + metric + ' ' + set + ' 通知層', eq([m.notice.early, Math.round(m.notice.worst)], X.notice[i]), `提早通知 ${m.notice.early}/${m.notice.n}，沒事時最差 ${m.notice.worst.toFixed(2)} 次（${m.notice.where}），平均 ${m.notice.mean.toFixed(2)} 次`); })); });

/* 4 */
global.window = {}; require('../site/rules.js');
ok('4 site/rules.js 和 rules/merged.json 一樣', eq(window.RULESETS.merged.rules, merged));
const pack = json('experiments/tradeoff/candidate-package.json'), same = (ids, from) => ids.every(id => eq(merged[id], from[id]));
ok('4 Latency、CPU 和取捨實驗的 candidate-package.json 一樣', same(['latency', 'cpu'], pack));
ok('4 Queue、Memory 和上一版一樣', same(['queue_steady', 'queue_zigzag', 'memory'], before));
ok('4 沒分層的規則組沒有通知層', Object.keys(window.RULESETS).filter(k => k !== 'merged').every(k => { const sc = E.simulate('queue_zigzag', 101); return E.aggregate([E.scoreRules(sc, window.RULESETS[k].rules.queue_zigzag)]).notice === null; }));

/* 選用：把新規則組寫成的 PromQL 交給 promtool 檢查語法 */
if (args[0] === '--promtool') {
  const os = require('os'), f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rules-')), 'r.yml'), m = E.METHODS.ratio_height, p = merged.cpu[1].params;
  fs.writeFileSync(f, JSON.stringify({ groups: [{ name: 'g', rules: m.records(p, 'cpu_used_percent').concat({ alert: 'CpuCreeping2', expr: m.promql(p, 'cpu_used_percent', { alert: 'CpuCreeping2' }), for: p.forMin + 'm' }) }] }));
  let same = true, out = ''; try { out = execFileSync(args[1], ['check', 'rules', '--lint=none', f], { encoding: 'utf8' }); } catch (e) { same = false; out = String(e.stdout) + e.stderr; } ok('promtool 語法', same, out.trim().split('\n').pop().trim());
}
console.log(bad ? `\n${bad} 項不一致` : '\n全部一致'); process.exitCode = bad ? 1 : 0;
