#!/usr/bin/env node
/* 兩條規則一起用：倍數規則管慢的、sigma 規則管快的。
 * 用法：node experiments/both/run.js --all       全部：--tune → --read → --extra → --promtool → --tables --write
 *       node experiments/both/run.js --tune      只用調參資料：找取捨線、挑報告要列的點
 *       node experiments/both/run.js --read      讀已經定好的點，考四批資料。不挑任何東西。--set fresh 只讀一批
 *       node experiments/both/run.js --extra     報告列的點：盲點、碰巧、記憶、資料缺口
 *       node experiments/both/run.js --promtool  Latency 的規則：語法和單元測試（找 /tmp/prom，也可以給路徑）
 *       node experiments/both/run.js --check     對帳
 *       node experiments/both/run.js --tables    從結果檔印出報告的表；加 --write 就寫進 REPORT.md
 * 一次只用一個核心。--metric latency 只跑一個指標，兩個核心可以各跑一個。
 */
'use strict';
const fs = require('fs'), path = require('path'), L = require('./lib.js'), S = require('./sweep.js');
const args = process.argv.slice(2), after = a => args.includes(a) ? args[args.indexOf(a) + 1] : null, ONE = after('--metric') ? [after('--metric')] : L.METRICS, t0 = Date.now(), sec = () => ((Date.now() - t0) / 1000).toFixed(0) + ' 秒';
const enc = (k, v) => v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : typeof v === 'number' && !Number.isInteger(v) ? +v.toFixed(4) : v, dec = (k, v) => v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v;
const file = n => path.join(__dirname, n), save = (n, o) => fs.writeFileSync(file(n), JSON.stringify(o, enc, 1).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, x) => '[' + x.replace(/\s*\n\s*/g, ' ') + ']') + '\n'), load = n => JSON.parse(fs.readFileSync(file(n), 'utf8'), dec); // 不寫時間，重跑內容一樣

/* 最多 n 個點：兩端、離現在最近的，再一個一個加「離已選的點最遠」的（同 experiments/tradeoff 和 cusum） */
function thin(line, cur, y = 'early', most = 8) {
  if (!line.length) return []; const X = c => Math.log1p(c.s.fa), xs = line.map(X), ys = line.map(c => c.s[y]), sx = Math.max(...xs) - Math.min(...xs) || 1, sy = Math.max(...ys) - Math.min(...ys) || 1, d = (a, b) => Math.hypot((X(a) - X(b)) / sx, (a.s[y] - b.s[y]) / sy);
  const pick = new Set([line[0], line[line.length - 1], line.slice().sort((a, b) => d(a, cur) - d(b, cur))[0]]);
  while (pick.size < Math.min(most, line.length)) pick.add(line.filter(c => !pick.has(c)).map(c => [Math.min(...[...pick].map(p => d(p, c))), c]).sort((a, b) => b[0] - a[0])[0][1]);
  return line.filter(c => pick.has(c));
}
const SLACK = { latency: 1, cpu: 0.6, queue: 0 }; // 誤報的下限打幾折。Latency 精算過的 4 萬組沒有一組比下限低；CPU 有，所以打折；Queue 很多，所以不用下限，提早有可能比較多的全部精算
function tune(m) {
  const sd = L.sides(m), set = L.SETS.tuning, one = S.run(m, set, sd, null), nA = sd.A.length, log = x => console.log('  ', m, x, sec()); log(`單邊 ${nA} 組倍數、${sd.B.length} 組 sigma`);
  const want = L.page(L.merged[L.SCENARIOS[m][0]]).slice(1).map(L.key).join(), ci = sd.A.findIndex(a => a.map(L.key).join() === want); if (ci < 0) throw new Error('現在的設定不在格子裡');
  const single = Array.from({ length: one.nc }, (_, i) => ({ ord: i, id: i < nA ? 'a' + i : 'b' + (i - nA), rules: () => i < nA ? sd.A[i] : [sd.B[i - nA]], s: S.stat(one, i) })), cur = single[ci];
  const fam = single.slice(0, sd.nFamily), sig = single.slice(nA), famLine = S.frontier(fam), maxFa = Math.max(cur.s.fa, famLine[famLine.length - 1].s.fa); // 誤報比家族那條線最右邊還多的，不看
  const q = m === 'latency' ? L.QUICK : null, always = q ? [[sd.A.findIndex(a => L.key(a[0]) === L.key(q[0])), sd.B.findIndex(b => L.key(b) === L.key(q[1]))]] : [];
  const r = S.search(m, set, sd, one, cur.s, { log, maxFa, always, slack: SLACK[m], maxPairs: m === 'latency' ? 150000 : 3e6, rounds: 5 });
  const both = r.all.map(c => ({ ord: c.ord, id: `ab${c.a}+${c.b}`, rules: () => sd.A[c.a].concat(sd.B[c.b]), s: c.s })), good = both.filter(c => S.asGood(c.s, cur.s));
  const lines = {}, points = {}, put = c => { points[c.id] = { rules: c.rules(), s: c.s }; return c.id; };
  const G = { both, family: fam, familyOld: single.slice(0, sd.nOld), sigma: sig, good, sigmaGood: sig.filter(c => S.asGood(c.s, cur.s)), familyGood: fam.filter(c => S.asGood(c.s, cur.s)) };
  Object.entries(G).forEach(([g, cs]) => { const o = lines[g] = { tried: g === 'both' ? r.stats.pairs : cs.length, qualified: cs.filter(c => c.s.pass).length }; ['early', 'worst'].forEach(y => { const f = S.frontier(cs.filter(c => c.s.fa <= maxFa + 1e-6), y); o[y] = f.map(put); if (g !== 'familyOld') o[y + 'Report'] = thin(f, cur, y, y === 'early' ? 8 : 6).map(c => c.id); }); });
  put(cur); if (always.length) put(both.find(c => c.ord === always[0][0] * sd.B.length + always[0][1]));
  save(`results-frontier-${m}.json`, { metric: m, seeds: '1-20 / 401-408', current: cur.id, quick: always.length ? `ab${always[0].join('+')}` : null, maxFa, cells: one.cells, cellN: one.cellN, nKinds: one.nKinds, search: r.stats, lines, points });
  // 每一個單邊候選、每一組精算過的合併候選。大檔，不進版控
  const row = c => JSON.stringify([c.id, c.s.pass, c.s.early, c.s.worst, c.s.fa, c.s.faBase, c.s.reset, c.s.cells.map(x => x.reduce((a, b) => a + b, 0)), c.s.earlyBy, c.s.faBy], enc), fd = fs.openSync(file(`results-candidates-${m}.json`), 'w');
  fs.writeSync(fd, '{"columns":["id","passes all seven","early","early in worst regime","false alarms","false alarms in base","p90 reset","early by cell","early by regime","false alarms by regime"],\n"candidates":[\n'); let first = true; const keep = both.length > 200000 ? both.filter((_, i) => i % 10 === 0) : both; [single, keep].forEach(l => { for (let i = 0; i < l.length; i += 2000) { fs.writeSync(fd, (first ? '' : ',\n') + l.slice(i, i + 2000).map(row).join(',\n')); first = false; } }); fs.writeSync(fd, '\n]}\n'); fs.closeSync(fd);
  const show = l => l.map(i => `${points[i].s.early}@${points[i].s.fa.toFixed(2)}`).join(' '); console.log(m, '現在', `${cur.s.early}@${cur.s.fa}`, '\n 一起', show(lines.both.early), '\n 家族', show(lines.family.early), '\n sigma', show(lines.sigma.early), '\n 每一項都不差', good.length, show(lines.good.early), '\n', JSON.stringify(r.stats)); console.log('tune', m, sec());
}
/* 報告要列的點，和每一組「拿掉其中一部分」。編號：B 一起用、G 一起用而且調參時每一項都不比現在差、W 一起用看最差型態、F 倍數家族、S 只有 sigma */
function reportRows(F) {
  const L1 = F.lines, seen = new Map(), out = [], add = (tag, ids) => ids.forEach((id, k) => { const t = tag + (k + 1); if (seen.has(id)) { seen.get(id).also.push(t); return; } const r = { tag: t, id, rules: F.points[id].rules, also: [] }; seen.set(id, r); out.push(r); });
  add('B', L1.both.earlyReport); add('G', L1.good.earlyReport); add('W', L1.both.worstReport); if (F.quick) { const q = { tag: 'Q', id: F.quick, rules: F.points[F.quick].rules, also: [] }; if (seen.has(F.quick)) seen.get(F.quick).also.push('Q'); else { seen.set(F.quick, q); out.push(q); } }
  add('F', L1.family.earlyReport); add('S', L1.sigma.earlyReport); if (seen.has(F.current)) seen.get(F.current).also.push('現在'); else { out.push({ tag: '現在', id: F.current, rules: F.points[F.current].rules, also: [] }); } return out;
}
const isBoth = id => id.startsWith('ab');
/* 讀：線上的每一點 + 報告列的合併點各拿掉一部分。只算，不挑 */
function read(m, names) {
  const F = load(`results-frontier-${m}.json`), n = `results-readout-${m}.json`, out = fs.existsSync(file(n)) ? load(n) : { metric: m, sets: {} }, rep = reportRows(F), ids = Object.keys(F.points), list = ids.map(i => [i, F.points[i].rules]);
  const full = new Set(rep.map(r => r.id)); rep.filter(r => isBoth(r.id)).forEach(r => r.rules.forEach((_, k) => { full.add(`${r.id}-${k}`); list.push([`${r.id}-${k}`, r.rules.filter((_, j) => j !== k)]); }));
  names.forEach(s => { const R = S.run(m, L.SETS[s], { A: list.map(l => l[1]), B: [] }, null), o = {}; list.forEach(([id], c) => { const x = S.stat(R, c); if (s === 'tuning' && F.points[id] && JSON.stringify(x, enc) !== JSON.stringify(F.points[id].s, enc)) throw new Error('調參資料重算和取捨線不一樣 ' + id); o[id] = full.has(id) ? x : { early: x.early, worst: x.worst, fa: x.fa, faBase: x.faBase, reset: x.reset, pass: x.pass, missed: x.missed }; }); out.sets[s] = o; console.log('read', m, s, sec()); });
  save(n, out);
}
module.exports = { save, load, enc, dec, file, thin, reportRows, isBoth };
if (require.main === module) {
  const has = a => args.includes(a), all = has('--all'); let did = false; const go = (a, f) => { if (all || has(a)) { did = true; f(); } };
  go('--tune', () => ONE.forEach(tune)); go('--read', () => ONE.forEach(m => read(m, after('--set') ? after('--set').split(',') : L.SETN)));
  go('--extra', () => { const X = require('./extra.js'); ONE.forEach(m => { X.extra(m, after('--set') ? after('--set').split(',') : L.SETN); console.log('extra', m, sec()); }); });
  go('--promtool', () => require('./promtool.js').main(after('--promtool')));
  if (has('--check')) { did = true; require('./check.js')(); console.log('對帳時間', sec()); }
  if (all || has('--tables')) { did = true; require('./tables.js')(all || has('--write')); }
  if (!did) { console.error('用法：node experiments/both/run.js --all | --tune | --read | --extra | --promtool [路徑] | --check | --tables [--write]'); process.exit(2); }
  if (all) console.log('全部', sec());
}
