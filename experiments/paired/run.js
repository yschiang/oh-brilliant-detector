#!/usr/bin/env node
/* 加上請求量：同時看兩條線，會不會比只看一條好？
 * 用法：node --max-old-space-size=5000 experiments/paired/run.js --all    全部：--tune、--read tuning,seen,fresh、--promtool、--tables --write
 *       --tune [cpu|queue|floor]     只用調參資料畫線、挑點，寫 results-frontier-*.json
 *       --read tuning,seen,fresh     讀定好的點，考各批資料，不挑，寫 results-readout-*.json
 *       --promtool、--check、--tables [--write] */
'use strict';
const fs = require('fs'), path = require('path'), S = require('./sweep.js'), args = process.argv.slice(2), file = n => path.join(__dirname, n);
const inf = (k, v) => v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : typeof v === 'number' && !Number.isInteger(v) ? +v.toFixed(4) : v, unInf = (k, v) => v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v;
const save = (n, o) => fs.writeFileSync(file(n), JSON.stringify(o, inf) .replace(/\},\{"id"/g, '},\n{"id"') + '\n'), load = n => JSON.parse(fs.readFileSync(file(n), 'utf8'), unInf);
const M = ['floor', 'cpu', 'queue'], TOP = { cpu: 29.38, queue: 14.5, floor: 24.84 }, CAP = { queue: 2, floor: 1 }; // TOP：只看一條線的取捨線，調參時誤報最多的那一點
// 做法 A 的「稀釋」對照：參數一個都不動，只把「平常」乘上請求量的倍數（變少時不調低）。看到後兩批之前就定好
const same = (id, from) => { const r = S.singles('cpu').find(x => x.id === from).rules; return { id, fam: 'same', rules: r.map(q => q.method === 'ratio_height' ? { method: 'cpu_effort', params: { winMin: q.params.winMin, ratio: q.params.ratio, height: q.params.height, forMin: q.params.forMin, clear: q.params.clear, lo: 1 } } : q) }; }, SAME = [same('現在÷量', '現在'), same('單A÷量', '單A')];
const singleRows = m => m === 'floor' ? S.floorOnes() : S.singles(m), rowsOf = m => load(`results-frontier-${m}.json`).rows.map(r => ({ id: r.id, rules: r.rules, k: r.k, fam: r.fam })).concat(m === 'cpu' ? SAME : [], singleRows(m));
const t0 = Date.now(), lap = (n, f) => { const t = Date.now(); const r = f(); const s = (Date.now() - t) / 1000; console.log(`${n} ${s.toFixed(0)} 秒`); const T = fs.existsSync(file('results-times.json')) ? load('results-times.json') : {}; T[n] = Math.round(s); save('results-times.json', T); return r; };
function tune(m) { const r = m === 'floor' ? S.sweepFloor() : S.sweep(m), c = S.choose(r.sp, m === 'floor' ? 5 : 7, TOP[m], CAP[m]); save(`results-frontier-${m}.json`, Object.assign({ metric: m, tried: r.sp.cands.length, grid: S.GRID, stories: r.names }, c));
  fs.writeFileSync(file(`results-candidates-${m}.json`), JSON.stringify({ columns: ['編號', '用法', '參數', '每種說法：[提早, 誤報, 漏]'], stories: r.names }) + '\n' + r.sp.cands.map(x => JSON.stringify([x.k, x.fam, x.set ? x.set[0].params : x.add ? x.add.params : x.rules, r.names.map(s => x.by[s] ? [x.by[s].early, +x.by[s].fa.toFixed(3), x.by[s].miss === undefined ? x.by[s].hard : x.by[s].miss] : null)])).join('\n') + '\n'); }
function read(set, only) { const R = require('./read.js'); M.filter(m => !only || only === m).forEach(m => lap(`讀 ${m} ${set}`, () => { const rows = rowsOf(m), o = m === 'floor' ? R.readFloor(set, rows) : R.readout(m, set, rows), f = `results-readout-${m}.json`, all = fs.existsSync(file(f)) ? load(f) : {}; all[set] = o; save(f, all); })); ['cpu', 'latency'].forEach(m => { if (!only || only === m) lap(`做法 B ${m} ${set}`, () => { const f = `results-framing-b-${m}.json`, all = fs.existsSync(file(f)) ? load(f) : {}; all[set] = require('./framingb.js').run(set, m); save(f, all); }); }); }
module.exports = { load, save, rowsOf, singleRows, M };
if (require.main === module) {
  const at = f => args.indexOf(f), next = f => { const v = args[at(f) + 1]; return v && !v.startsWith('--') ? v : null; }, all = args.includes('--all'), only = args.includes('--metric') ? next('--metric') : null;
  if (all || at('--tune') >= 0) M.filter(m => !next('--tune') || next('--tune') === m).forEach(m => lap(`調參 ${m}`, () => tune(m)));
  if (all || at('--read') >= 0) (all ? 'tuning,seen,fresh' : next('--read') || 'tuning,seen,fresh').split(',').forEach(s => read(s, only));
  if (all || at('--promtool') >= 0) lap('promtool', () => require('./promtool.js').main(Object.fromEntries(M.map(m => [m, require('./tables.js').promRows(m)])), save)); if (all || at('--promtool-b') >= 0) lap('promtool 做法 B', () => require('./promb.js').main(save, args.includes('--syntax') ? [] : [['cpu', 'mixed'], ['cpu', 'gaps'], ['latency', 'mixed']]));
  if (at('--check') >= 0) lap(args.includes('--light') ? '對帳，只有 (e)' : '對帳', () => require('./check.js')({ load, save, rowsOf, light: args.includes('--light') }));
  if (all || at('--tables') >= 0) require('./tables.js').main(all || args.includes('--write'));
  if (!args.length) { console.error('用法：run.js --all | --tune | --read | --promtool | --check | --tables [--write]'); process.exitCode = 2; } else console.log(`總時間 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
}
