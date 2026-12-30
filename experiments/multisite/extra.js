/* 審查之後加的情境。node extra.js <字首> <metric> <種子起-迄>。每一批的世界不一樣，做法也只跑要看的 */
'use strict';
const fs = require('fs'), path = require('path'), G = require('./gen.js'), D = require('./detect.js'), { options } = require('./options.js'), S = require('./sweepworlds.js');
const S3 = [0, 1, 2], SETS = {
  busyinc: { want: ['A', 'T60', 'T70', 'T80', 'B', 'bX', 'bWt', 'bHt'], half: true, twin: true, list: [1, 2].flatMap(bl => S3.flatMap(str => [['one', 0], ['one', 1], ['one', 2], ['two'], ['all']].map(([scope, place]) => ({ scen: 'busyinc', scope, place, str, bl })))) },
  past: { want: ['w1', 'w1P', 'm2P', 'max2', 'mean2'], twin: false, list: ['none', 'week', 'day', 'long'].flatMap(past => [['one', 1], ['all']].map(([scope, place]) => ({ scen: 'past', past, scope, place, str: past === 'long' ? 0 : 1 }))).concat(S3.map(place => ({ scen: 'past', past: 'quiet1', place, str: 1 }))) },
  drift: { want: ['bW', 'bWt', 'bHt', 'bX', 'A', 'B'], twin: true, list: [{ scen: 'past', past: 'long', scope: 'all', str: 0 }] },
  jitter: { want: ['A', 'B', 'Bo', 'T70', 'bW', 'bWt', 'bH', 'bHt', 'bX'], twin: false, list: [120, 240].flatMap(jitter => S3.map(str => ({ scen: 'all', str, jitter }))) },
  three: { want: ['A', 'B', 'Bo', 'T70'], twin: false, list: S3.flatMap(str => [{ scen: 'three', str }, { scen: 'one', place: 2, str, shed: 1 }]) },
  comb: { want: ['bW', 'bWt', 'bH', 'bHt', 'cHt', 'cWt'], only: 'latency', twin: true, list: S.LIST(6).filter(s => s.scen !== 'shift' && s.scen !== 'holiday') }
};
function run(set, metric, seeds, away) { const q = SETS[set], rows = []; ['together', 'own'].forEach(coupling => (q.half ? seeds.slice(0, Math.ceil(seeds.length / 2)) : seeds).forEach(seed => q.list.forEach(s => { const sp = Object.assign({ metric, K: 6, coupling, seed }, s), w = G.world(sp), o = options(w, q.want, away), row = Object.assign({ coupling, seed, place: null }, s, { over: w.over.map(x => x ? 1 : 0), noImpact: w.events.filter(e => e.impact < 0 && !e.past).length, kinds: w.events.filter(e => e.impact >= 0 && !e.past).map(e => e.kind), r: {} });
  Object.entries(o.out).forEach(([k, v]) => { row.r[k] = D.score(w, w, v); }); if (q.twin && w.events.length) { const tw = G.world(Object.assign({ twin: true }, sp)), z = options(tw, q.want, away); row.luck = {}; Object.entries(z.out).forEach(([k, v]) => { row.luck[k] = D.score(tw, w, v).ev.map(e => e[0] !== null && e[0] >= 15 ? 1 : 0); }); } rows.push(row); }))); return { set, metric, seeds, rows }; }
module.exports = { SETS, run };
if (require.main === module) { const [pre, metric, sd, only] = process.argv.slice(2), [a, b] = sd.split('-').map(Number), seeds = []; for (let s = a; s <= b; s++) seeds.push(s); const away = JSON.parse(fs.readFileSync(path.join(__dirname, 'params.json'), 'utf8')).away[metric];
  Object.keys(SETS).filter(k => (!SETS[k].only || SETS[k].only === metric) && (!only || only.split(',').includes(k))).forEach(k => { const t = Date.now(); S.save(`${pre}x_${k}_${metric}`, run(k, metric, seeds, away)); console.log(pre, k, metric, ((Date.now() - t) / 1000).toFixed(0) + 's'); }); }
