'use strict'; // node matrix.js <set> <種子數> <輸出名> [種類,種類] [story]：四組現成的規則 × 每一種序列，參數不動
const fs = require('fs'), path = require('path'), L = require('./lib.js'), R = require('./rules.js'), G = require('./grid.js');
const SRC = ['queue_steady', 'memory', 'cpu', 'latency'], HOME = { disk: 'memory', conns: 'cpu', pool: 'cpu', lag: 'queue_steady' };
const HM = { method: 'hmax', params: { W: 5, k: 1.2, F: 5 } };
function sets(kind) { // 名字 → 規則
  const lim = L.LIMIT[kind] || (R.SIM[kind] || null), o = {}; SRC.forEach(s => { o['asis:' + s.split('_')[0]] = R.fit(L.merged[s], s, lim); });
  o.baseline = lim ? R.fit(L.baseline[HOME[kind] || kind], HOME[kind] || kind, lim) : [HM]; if (lim) o.net = [{ method: 'static', params: { thr: lim, forMin: 10 } }];
  Object.entries(o).forEach(([k, rs]) => { if (k.startsWith('asis') && rs.length > 1) rs.forEach((r, i) => { o[k + '-' + i] = rs.filter((_, j) => j !== i); }); }); return o; // asis:xxx-i = 拿掉第 i 條
}
function run(kinds, seeds, opt, log) {
  const T = {}; for (const kind of kinds) { const S = sets(kind), names = Object.keys(S), t = T[kind] = new G.Tally(); let last = null, bg; const t0 = Date.now();
    for (const d of L.data(kind, seeds, L.KINDS[kind] && !L.LIMIT[kind] ? L.RG4 : L.RG, opt)) { if (d.b !== last) { last = d.b; const w = R.twin(d); bg = names.map(n => R.fireAll(w, S[n])); w.memo = null; } names.forEach((n, i) => t.add(n, d, R.fireAll(d, S[n]), bg[i])); d.memo = null; }
    if (log) console.log(kind, ((Date.now() - t0) / 1000).toFixed(0) + 's'); }
  return Object.fromEntries(Object.entries(T).map(([k, t]) => [k, t.rows()]));
}
module.exports = { run, sets, SRC, HM };
if (require.main === module) { const [set, ns, name, ks, story] = process.argv.slice(2), kinds = ks ? ks.split(',') : ['disk', 'conns', 'lag', 'err', 'zero', 'queue_steady', 'queue_zigzag', 'memory', 'cpu', 'latency'];
  const rows = run(kinds, L.SETS[set].slice(0, +ns), { story }, true); fs.writeFileSync(path.join(__dirname, `results-${name}.json`), JSON.stringify({ set, seeds: L.SETS[set].slice(0, +ns), story: story || null, rows })); }
