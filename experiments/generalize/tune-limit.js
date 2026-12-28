'use strict'; // node tune-limit.js <種類> <種子數> <輸出名>：同樣的規則形式，在這一種序列上重新調（上限）。只用調參種子
const fs = require('fs'), path = require('path'), L = require('./lib.js'), R = require('./rules.js'), G = require('./grid.js'), { mk } = G;
const [kind, ns, name] = process.argv.slice(2), seeds = L.SETS.tuning.slice(0, +ns), lim = L.LIMIT[kind], t0 = Date.now(), of = l => l.map(v => +(v * lim).toPrecision(6));
const net = { method: 'static', params: { thr: lim, forMin: 10 } };
const S = {
  line: mk('static', { thr: of([0.6, 0.7, 0.8, 0.85, 0.9, 0.95]), forMin: [0, 5, 10] }),
  ratio: mk('ratio_base', { winMin: [5, 30, 60], ratio: [1.05, 1.1, 1.2, 1.3, 1.5, 2, 3, 4], forMin: [0, 15, 45, 120] }),
  height: mk('ratio_height', { winMin: [10, 30], ratio: [1.05, 1.12, 1.2, 1.3, 1.5], height: of([0.5, 0.65, 0.75, 0.815, 0.88]), forMin: [5, 15] }).map(r => { r.params.clear = +(1 + (r.params.ratio - 1) * 0.85).toFixed(3); return r; }),
  sigma: mk('sigma_nojump', { winMin: [3, 10, 30], sigma: [3, 4.5, 6, 8, 12, 20], jump: [1.4, 99], lookMin: [30], forMin: [0, 15] }),
  valley: mk('floor_rise', { winMin: [30, 60, 360, 1440], rise: of([0.02, 0.04, 0.08, 0.16, 0.3]), forMin: [10] }),
  slope: mk('slope', { winMin: [30, 60, 240], perHour: of([0.005, 0.01, 0.03, 0.1, 0.3]), forMin: [10, 30] })
};
const list = Object.entries(S).flatMap(([f, l]) => l.map(r => ({ form: f, r }))), nl = S.line.length, pairs = []; for (let i = 0; i < nl; i++) for (let j = nl; j < list.length; j++) pairs.push([i, j]);
for (let i = 0; i < list.length; i++) if (list[i].form === 'ratio' && list[i].r.params.forMin > 0) for (let j = 0; j < list.length; j++) if (list[j].form === 'valley') pairs.push([i, j]);
const trip = []; if (kind === 'lag') list.forEach((a, i) => { if (a.form === 'line' && a.r.params.thr >= 0.85 * lim && a.r.params.forMin !== 5) list.forEach((b, j) => { if (b.form === 'ratio' && b.r.params.winMin === 5 && b.r.params.ratio >= 1.5 && b.r.params.forMin >= 45) list.forEach((c, k) => { if (c.form === 'valley' && c.r.params.winMin < 1440) trip.push([i, j, k]); }); }); }); // 現成的 Queue 規則有三種形式，重調也要能三條一起
const ids = list.map((_, i) => String(i)).concat(pairs.map(p => p.join('+')), trip.map(p => p.join('+'))), T = new G.Tally(); let last = null, bg;
const all = d => { const z = R.fire(d, net), o = list.map(q => R.union(z, R.fire(d, q.r))); pairs.forEach(([a, b]) => o.push(R.union(o[a], o[b]))); trip.forEach(([a, b, c]) => o.push(R.union(R.union(o[a], o[b]), o[c]))); return o; };
for (const d of L.data(kind, seeds, L.RG)) { if (d.b !== last) { last = d.b; const t = R.twin(d); bg = all(t); t.memo = null; } all(d).forEach((iv, i) => T.add(ids[i], d, iv, bg[i])); d.memo = null; }
const rules = {}; ids.forEach(id => { const p = id.split('+').map(Number); rules[id] = { form: p.map(i => list[i].form).join('+'), rules: [net].concat(p.map(i => list[i].r)) }; });
fs.writeFileSync(path.join(__dirname, `results-candidates-${name}.json`), JSON.stringify({ kind, seeds, rules, rows: T.rows() })); console.log(kind, ids.length, ((Date.now() - t0) / 1000).toFixed(0) + 's');
