/* 看 picks.json（調校）。node show.js */
const L = require('./lib.js'), p = L.load('picks.json'), mx = a => a ? Math.max(...a) : '-', s = t => `最差${Math.min(...t.e)} 加總${t.e.reduce((a, b) => a + b)} 漏${mx(t.m)} 誤${mx(t.f)} 干擾${mx(t.d)} [${t.e}]`, r = x => x.method + (x.series || '') + JSON.stringify(x.params).replace(/"/g, '');
for (const m in p.metrics) { const M = p.metrics[m]; console.log('\n##', m, 'n', M.n); ['adopted', 'control', 'net', 'asPage'].forEach(k => M[k] && console.log(k, s(M[k].tuning)));
  for (const mode in M.modes) { const q = M.modes[mode]; console.log('#', mode);
  for (const f in q.fams) { const F = q.fams[f]; console.log(f, 'clean', F.nClean, '/', F.count); F.picks.forEach((z, i) => console.log('   ', p.levels[i], z ? s(z.tuning) + ' ' + r(z.rule) + ' at ' + L.grid(m, f)[z.i].at : 'none')); }
  for (const c in q.combos) { console.log(c, q.combos[c].tried, q.combos[c].clean); q.combos[c].picks.forEach(z => z && console.log('   ', z.tag, s(z.tuning), z.rules.slice(1).map(r).join(' + '))); q.combos[c].byFam.forEach(l => console.log('      ', l.map(x => `${x.fams} ${x.w}/${x.s}/${x.f}`).join(' | '))); } } }
