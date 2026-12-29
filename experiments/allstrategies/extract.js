/* 從大格子（不進版控）留一份小的：每個家族每一級有幾種設定合乎條件、幾種和最好的同分。node extract.js */
'use strict';
const L = require('./lib.js'), K = require('./pick.js');
function extract() { const o = {}; for (const m of L.METRICS) { const R = L.load(`results-grid-${m}.json`); o[m] = {}; for (const f of L.FAM) { const F = R.fam[f]; o[m][f] = { count: F.count }; for (const z of K.MODES) { const a = K.alone(F, z); o[m][f][z] = { clean: a.nClean, levels: a.levels.map(q => ({ n: q.n, tie: q.best ? a.all.filter(s => s.mm === q.best.mm && K.within(s, q.lv) && s.w === q.best.w && s.s === q.best.s).length : 0, best: q.best && q.best.i })) }; } } } return o; }
module.exports = { extract };
if (require.main === module) { L.save('results-extract.json', extract()); console.log('寫好 results-extract.json'); }
