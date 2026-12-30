/* 跑一批世界，每一個做法一列一列存下來。用法：node sweepworlds.js <名字> <metric> <K> <種子起-迄> <做法,…> [情境,…] */
'use strict';
const fs = require('fs'), path = require('path'), G = require('./gen.js'), { options } = require('./options.js'), D = require('./detect.js');
const LIST = K => { const l = []; [0, 1, 2].forEach(str => { [0, 1, 2].forEach(place => l.push({ scen: 'one', str, place })); l.push({ scen: 'two', str }, { scen: 'all', str }, { scen: 'busy', str }); [0, 1, 2].forEach(place => l.push({ scen: 'shift', str, place })); }); l.push({ scen: 'normal', str: 0 }, { scen: 'holiday', str: 0 }); return l; };
function runSet({ metric, K, seeds, want, scens, away, log }) {
  const rows = [], t0 = Date.now(), list = LIST(K).filter(s => !scens || scens.includes(s.scen));
  let viol = 0;
  ['together', 'own'].forEach(coupling => seeds.forEach(seed => { list.forEach(s => { const sp = Object.assign({ metric, K, coupling, seed }, s), w = G.world(sp), o = options(w, want, away), row = { coupling, seed, scen: s.scen, str: s.str, place: s.place === undefined ? null : s.place, over: w.over.map(x => x ? 1 : 0), kinds: w.events.filter(e => e.impact >= 0 && !e.past).map(e => e.kind), noImpact: w.events.filter(e => e.impact < 0).length, r: {} };
      Object.values(o.viol).forEach(x => { viol += x; });
      Object.entries(o.out).forEach(([k, v]) => { row.r[k] = D.score(w, w, v); });
      row.label = w.events.length ? w.events.filter(e => e.impact >= 0 && !e.past).map(e => { const l = []; e.sites.forEach(i => { const c = e.inc[i]; const f = o.label[i].find(q => q[0] >= c.onset && q[0] <= c.end + D.TAIL); if (f) l.push(f[1]); }); return l; }) : [].concat(...o.label.map(l => l.filter(q => q[0] >= D.HIST).map(q => q[1])));
      if (s.scen === 'shift') { const { site, at } = w.shift; row.shift = {}; Object.entries(o.out).forEach(([k, v]) => { const c = { page: [0, 0], note: [0, 0] }; ['page', 'note'].forEach(t => { const iv = D.mergeIv(v.filter(z => z.tier === t && (z.site === site || z.site === 'all')).map(z => { const l = []; for (let q = 0; q < z.iv.length; q += 2) if (z.iv[q + 1] > at) l.push(Math.max(at, z.iv[q]), z.iv[q + 1]); return l; })); for (let q = 0; q < iv.length; q += 2) { c[t][0]++; c[t][1] += iv[q + 1] - iv[q]; } }); row.shift[k] = c; }); }
      if (w.events.length) { const tw = G.world(Object.assign({ twin: true }, sp)), q = options(tw, want, away); row.luck = {}; Object.entries(q.out).forEach(([k, v]) => { row.luck[k] = D.score(tw, w, v).ev.map(e => e[1] !== null && e[1] >= D.LEAD ? (e[0] !== null && e[0] >= D.LEAD ? 2 : 1) : 0); }); }
      rows.push(row); }); if (log) console.log(metric, K, coupling, seed, ((Date.now() - t0) / 1000).toFixed(0) + 's'); }));
  return { metric, K, seeds, viol, rows };
}
const file = n => path.join(__dirname, 'cache', n + '.json'), save = (n, o) => { fs.mkdirSync(path.join(__dirname, 'cache'), { recursive: true }); fs.writeFileSync(file(n), JSON.stringify(o)); }, load = n => JSON.parse(fs.readFileSync(file(n), 'utf8'));
module.exports = { runSet, save, load, file, LIST };
if (require.main === module) { const [name, metric, K, sd, want, scens] = process.argv.slice(2), [a, b] = sd.split('-').map(Number), seeds = []; for (let s = a; s <= b; s++) seeds.push(s); const p = path.join(__dirname, 'params.json'), away = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')).away[metric] : undefined;
  save(name, Object.assign(runSet({ metric, K: +K, seeds, want: want === 'all' ? null : want.split(','), scens: scens ? scens.split(',') : null, away, log: true }), { away: away || null, want: want === 'all' ? null : want.split(',') })); }
