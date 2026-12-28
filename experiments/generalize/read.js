'use strict'; // node read.js <set> <種子數> <輸出名>：定好的點，考一批資料，不挑。錯誤數、幾乎是 0、有極限的三種重調後的點、中間的量、混在一起
const fs = require('fs'), path = require('path'), L = require('./lib.js'), R = require('./rules.js'), G = require('./grid.js'), Mx = require('./mix.js'), S = require('./shape.js');
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
const MID = [0.02, 0.1, 0.3, 1, 3]; // 平常每分鐘幾個錯誤，夾在「幾乎是 0」和「平常就有」中間
function tally(it, points, det) { const T = new G.Tally(); let last = null, bg; for (const d of it) { if (d.b !== last) { last = d.b; const t = R.twin(d); bg = points.map(p => R.fireAll(t, p.rules)); t.memo = null; } points.forEach((p, i) => { const iv = R.fireAll(d, p.rules); T.add(p.id, d, iv, bg[i]); if (det) d.sc.incidents.forEach((c, j) => { (det.first[p.id] = det.first[p.id] || []).push(R.score(d.sc, iv).first[j]); if (!i) det.inc.push([d.share, d.type, d.lv, d.regime.id, d.seed, c.end - c.onset, c.f, c.ref, c.ramp || 0]); }); }); d.memo = null; } return T.rows(); }
function run(seeds, log) {
  const P = load('picks.json'), out = {}, t0 = Date.now(), say = s => log && console.log(s, ((Date.now() - t0) / 1000).toFixed(0) + 's');
  out.errDetail = { inc: [], first: {} }; out.err = tally(L.data('err', seeds, L.RG4), P.err, out.errDetail); say('err');
  out.errHard = {}; Object.keys(L.STORIES).slice(1).forEach(story => { out.errHard[story] = tally(L.data('err', seeds, [L.RG[0]], { story }), P.err); }); say('errHard');
  out.zeroDetail = { inc: [], first: {} }; out.zero = tally(L.data('zero', seeds, L.RG4), P.zero, out.zeroDetail); out.zeroHard = {}; Object.keys(L.ZSTORIES).slice(1).forEach(story => { out.zeroHard[story] = tally(L.data('zero', seeds, [L.RG[0]], { story }), P.zero); }); say('zero');
  out.limit = {}; Object.keys(P.limit).forEach(k => { out.limit[k] = tally(L.data(k, seeds, L.RG), P.limit[k]); }); out.uneven = {}; Object.keys(P.limit).forEach(k => { out.uneven[k] = tally(L.data(k, seeds, L.RG, { story: 'uneven' }), P.limit[k].slice(0, 5)); }); say('limit');
  const both = P.err.filter(p => p.mid).concat(P.zero.filter(p => p.mid)); out.mid = {}; MID.forEach(r => { const it = function* () { for (const seed of seeds) { const b = L.errBackground(seed, L.RG[0], r / 600); yield L.placeErr(b, 'quiet', 0, 'quiet'); for (const lv of [0, 1]) yield L.placeErr(b, 'rise', lv, 'trouble'); for (const lv of [0, 1]) yield L.placeErr(b, 'step', lv, 'trouble'); } }; const z = L.errBackground(seeds[0], L.RG[0], r / 600); out.mid[r] = { shape: seeds.map(s => S.classify(S.traits(L.errBackground(s, L.RG[0], r / 600).x.slice(0, L.HIST), null))), rows: tally(it(), both) }; }); say('mid');
  out.mix = Mx.run(seeds, P.mix.big, P.mix.small); say('mix'); return out;
}
module.exports = { run, MID };
if (require.main === module) { const [set, ns, name] = process.argv.slice(2), seeds = L.SETS[set].slice(0, +ns); fs.writeFileSync(path.join(__dirname, `results-${name}.json`), JSON.stringify(Object.assign({ set, seeds }, run(seeds, true)))); }
