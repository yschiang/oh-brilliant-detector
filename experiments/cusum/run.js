#!/usr/bin/env node
/* 累積證據（視窗累積、EWMA、CUSUM）對照現在的規則家族。
 * 用法：node experiments/cusum/run.js --all       全部：--tune → --read → --extra → --promtool → --tables --write
 *       node experiments/cusum/run.js --tune      只用調參資料：試整個格子、畫取捨線、挑報告要列的點
 *       node experiments/cusum/run.js --read      讀已經定好的點，考三批資料。不挑任何東西
 *       node experiments/cusum/run.js --extra     報告列的點：盲點、碰巧、記憶、資料缺口
 *       node experiments/cusum/run.js --promtool  規則的語法和單元測試（找得到 promtool 才跑；也可以給路徑）
 *       node experiments/cusum/run.js --check     對帳
 *       node experiments/cusum/run.js --tables    從結果檔印出報告的表；加 --write 就寫進 REPORT.md
 * 一次只用一個核心。--metric latency 只跑一個指標。
 */
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'), L = require('./lib.js'), S = require('./sweep.js'), { RG } = L;
const args = process.argv.slice(2), ONE = args.includes('--metric') ? [args[args.indexOf('--metric') + 1]] : L.METRICS, SETN = Object.keys(L.SETS), t0 = Date.now(), sec = () => ((Date.now() - t0) / 1000).toFixed(0) + ' 秒';
const enc = (k, v) => v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v, dec = (k, v) => v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v;
const file = n => path.join(__dirname, n), save = (n, o) => fs.writeFileSync(file(n), JSON.stringify(o, enc, 1).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, x) => '[' + x.replace(/\s*\n\s*/g, ' ') + ']') + '\n'), load = n => JSON.parse(fs.readFileSync(file(n), 'utf8'), dec); // 不寫時間，重跑內容一樣
const cmp = (a, b) => a === b ? 0 : a > b ? 1 : -1, r3 = v => typeof v === 'number' && isFinite(v) ? +v.toFixed(3) : v;

/* ---------- 取捨線 ----------
 * 候選 = 調參資料七種型態都合格的。在線上 = 沒有別的候選「誤報不比它多、提早不比它少，而且至少一樣更好」。x 誤報（最差／平均／基準型態），y 提早（七種加起來／最差型態）
 * 都一樣的只留一個：另一種提早多 → 最慢一成早得多 → 參數少 → 格子裡排前面 */
const AXES = [['fa', 'early'], ['fa', 'worstEarly'], ['faMean', 'early'], ['faBase', 'early'], ['fa2', 'early']];
function frontier(cands, x = 'fa', y = 'early') {
  const y2 = y === 'early' ? 'worstEarly' : 'early', np = c => Object.keys((c.rules()[1] || { params: {} }).params).length, pool = cands.filter(c => c.t.nPass === 7).sort((a, b) => cmp(a.t[x], b.t[x]) || cmp(b.t[y], a.t[y]) || cmp(b.t[y2], a.t[y2]) || cmp(b.t.lead, a.t.lead) || np(a) - np(b) || cmp(a.which, b.which) || a.k - b.k);
  const line = []; pool.forEach(c => { if (!line.length || c.t[y] > line[line.length - 1].t[y]) line.push(c); }); return { pool: pool.length, line };
}
/* 最多 8 個點：兩端、離現在最近的，再一個一個加「離已選的點最遠」的（同 experiments/tradeoff） */
function thin(line, cur, y = 'early', most = 8) {
  if (!line.length) return []; const X = c => Math.log1p(c.t.fa), xs = line.map(X), ys = line.map(c => c.t[y]), sx = Math.max(...xs) - Math.min(...xs) || 1, sy = Math.max(...ys) - Math.min(...ys) || 1, d = (a, b) => Math.hypot((X(a) - X(b)) / sx, (a.t[y] - b.t[y]) / sy);
  const pick = new Set([line[0], line[line.length - 1], line.slice().sort((a, b) => d(a, cur) - d(b, cur))[0]]);
  while (pick.size < Math.min(most, line.length)) pick.add(line.filter(c => !pick.has(c)).map(c => [Math.min(...[...pick].map(p => d(p, c))), c]).sort((a, b) => b[0] - a[0])[0][1]);
  return line.filter(c => pick.has(c));
}
function tune(m) {
  const W = m === 'queue' ? ['accum', 'mix', 'ref', 'bare', 'hold', 'family'] : ['accum', 'ref', 'hold', 'family'], r = S.sweep(m, W, L.SETS.tuning), id = c => c.which + '#' + c.k, pts = new Map(), lines = {};
  const inUse = L.page(L.merged[L.SCENARIOS[m][0]]), want = inUse.map(L.key).sort().join(), cur = r.family.find(c => c.rules().map(L.key).sort().join() === want); if (!cur) throw new Error('現在的設定不在格子裡');
  const form = c => { const p = c.rules().find(q => q.method === 'accum').params; return p.form + '-' + p.unit; }, pool = r.accum.concat(r.mix || []), groups = { family: r.family, cand: pool, hold: r.hold, ref: r.ref };
  if (r.mix) Object.assign(groups, { pure: r.accum, mix: r.mix, bare: r.bare }); r.accum.forEach(c => { const f = form(c); (groups[f] = groups[f] || []).push(c); });
  Object.entries(groups).forEach(([g, cs]) => { lines[g] = { tried: cs.length, axes: {} }; AXES.forEach(([x, y]) => { const f = frontier(cs, x, y); lines[g].pool = f.pool; lines[g].axes[x + '|' + y] = f.line.map(id); f.line.forEach(c => pts.set(id(c), c)); if (x === 'fa' && (g === 'family' || g === 'cand' || g === 'ref' || g === 'hold')) lines[g][y === 'early' ? 'report' : 'reportWorst'] = thin(f.line, cur, y, y === 'early' ? 8 : 6).map(id); }); });
  pts.set(id(cur), cur);
  // 補充，只有調參資料：拿掉「雜訊 3 倍」，六種都合格的候選再畫一次線。看贏的部分是不是都來自那一種型態
  const six = RG.map((_, i) => i).filter(i => RG[i].id !== 'noisy'), calm = {}; ['family', 'cand', 'hold'].forEach(g => { const l = groups[g].map(c => { const t = S.total(six.map(i => c.cells[i])); t.nPass = t.nPass === 6 ? 7 : 0; return Object.assign({}, c, { t }); }), f = frontier(l); calm[g] = { pool: f.pool, line: f.line.map(c => ({ id: id(c), fa: c.t.fa, early: c.t.early, n: c.t.n, rules: c.rules() })) }; });
  save(`results-frontier-${m}.json`, { metric: m, seeds: '1-20 / 401-408', current: id(cur), calm, lines, points: Object.fromEntries([...pts].map(([k, c]) => [k, { rules: c.rules(), t: c.t, cells: c.cells }])) });
  const row = c => JSON.stringify([id(c), c.rules().slice(1).map(x => x.params), c.t.nPass, c.cells.map(x => x.early), c.cells.map(x => x.missed), c.cells.map(x => r3(x.fa)), c.cells.map(x => x.reset), c.cells.map(x => x.jump), c.cells.map(x => x.lead)], enc);
  const fd = fs.openSync(file(`results-candidates-${m}.json`), 'w'); fs.writeSync(fd, '{"columns":["id","rules without the net","regimes passed","early","missed","false alarms","p90 reset","slowest jump","p10 lead"],\n"candidates":[\n'); let first = true; W.forEach(w => { for (let i = 0; i < r[w].length; i += 2000) { fs.writeSync(fd, (first ? '' : ',\n') + r[w].slice(i, i + 2000).map(row).join(',\n')); first = false; } }); fs.writeSync(fd, '\n]}\n'); fs.closeSync(fd);
  console.log('tune', m, W.map(w => w + ' ' + r[w].length).join('、'), sec());
}
/* ---------- 讀三批資料：線上的每一點 ---------- */
function read(m) {
  const F = load(`results-frontier-${m}.json`), ids = Object.keys(F.points), list = ids.map(i => F.points[i].rules).concat([[L.NET(m)]]), out = { metric: m, points: Object.fromEntries(ids.map(i => [i, {}])), netOnly: {} };
  SETN.forEach(s => { S.evalRules(m, list, L.SETS[s]).forEach((e, i) => { if (i === ids.length) out.netOnly[s] = e; else { out.points[ids[i]][s] = e; if (s === 'tuning' && JSON.stringify(e.cells, enc) !== JSON.stringify(F.points[ids[i]].cells, enc)) throw new Error(m + '：調參資料重算和取捨線不一樣 ' + ids[i]); } }); console.log('read', m, s, sec()); });
  slim(out, F); save(`results-readout-${m}.json`, out);
}
function slim(out, F) { const keep = new Set(require('./extra.js').reportIds(F).concat(F.lines.ref.report)); Object.entries(out.points).forEach(([i, p]) => { if (!keep.has(i)) Object.values(p).forEach(e => { delete e.cells; }); }); } // 每種型態的細節只留報告列的點，檔案才不會太大
module.exports = { slim, save, load, enc, dec, file, frontier, thin, cmp, SETN };
if (require.main === module) {
  const has = a => args.includes(a), all = has('--all'); let did = false; const go = (a, f) => { if (all || has(a)) { did = true; f(); } };
  go('--tune', () => ONE.forEach(tune)); go('--read', () => ONE.forEach(read));
  go('--extra', () => { const X = require('./extra.js'); ONE.forEach(m => { X.extra(m); console.log('extra', m, sec()); }); });
  go('--promtool', () => require('./promtool.js')(args[args.indexOf('--promtool') + 1]));
  if (has('--check')) { did = true; require('./check.js')(); console.log('對帳時間', sec()); }
  if (all || has('--tables')) { did = true; require('./tables.js')(all || has('--write')); }
  if (!did) { console.error('用法：node experiments/cusum/run.js --all | --tune | --read | --extra | --promtool [路徑] | --check | --tables [--write]'); process.exit(2); }
  if (all) console.log('全部', sec());
}
