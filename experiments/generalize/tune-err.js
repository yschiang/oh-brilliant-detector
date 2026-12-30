'use strict'; // node tune-err.js <err|zero> <種子數> <輸出名> [quick]：錯誤數的格子，只用調參種子
const fs = require('fs'), path = require('path'), L = require('./lib.js'), R = require('./rules.js'), G = require('./grid.js');
const [kind, ns, name, quick] = process.argv.slice(2), seeds = L.SETS.tuning.slice(0, +ns), g = G.GRID[kind](), S = Object.values(g.S).flat(), ks = S.map(R.keyOf), at = new Map(ks.map((k, i) => [k, i])), pairs = [];
Object.entries(g.P).forEach(([form, [a, b]]) => a.forEach(p => b.forEach(q => pairs.push([at.get(R.keyOf(p)), at.get(R.keyOf(q)), form])))); const ids = ks.concat(pairs.map(([a, b]) => ks[a] + ' + ' + ks[b])), T = new G.Tally(), t0 = Date.now(); let k = 0, last = null, bg = null;
const all = d => { const o = S.map(r => R.fire(d, r)); pairs.forEach(([a, b]) => o.push(R.union(o[a], o[b]))); return o; };
function go(it) { for (const d of it) { if (d.b !== last) { last = d.b; const t = R.twin(d); bg = all(t); t.memo = null; } all(d).forEach((iv, i) => T.add(ids[i], d, iv, bg[i])); d.memo = null; if (++k % 200 === 0) console.log(k, ((Date.now() - t0) / 1000).toFixed(0) + 's'); } }
go(L.data(kind, seeds, L.RG4)); if (!quick) (kind === 'err' ? ['night', 'wander', 'clumpy', 'fixed', 'halved', 'uneven'] : ['nightly', 'busier', 'clumpy', 'dirty']).forEach(story => go(L.data(kind, kind === 'err' ? seeds.slice(0, seeds.length / 3) : seeds, [L.RG[0]], { story })));
const rules = {}; ks.forEach((q, i) => { rules[q] = { form: S[i].method, rules: [S[i]] }; }); pairs.forEach(([a, b, form], i) => { rules[ids[ks.length + i]] = { form, rules: [S[a], S[b]] }; });
fs.writeFileSync(path.join(__dirname, `results-candidates-${name}.json`), JSON.stringify({ kind, seeds, rules, rows: T.rows() })); console.log('done', k, ((Date.now() - t0) / 1000).toFixed(0) + 's');
