'use strict'; // node mix.js <set> <種子數> <輸出名>：業務錯誤很多、系統錯誤很少，加在一起看，還是分開看
const fs = require('fs'), path = require('path'), L = require('./lib.js'), R = require('./rules.js'), { N } = L;
const BIZ = [0.001, 0.01, 0.1, 0.4]; // 業務錯誤佔請求的比例；請求每分鐘 600 筆，所以約 0.6、6、60、240 個
function run(seeds, big, small) { // big：給「平常就有」的規則；small：給「幾乎是 0」的規則
  const out = {}; const put = (k, a) => { const c = out[k] = out[k] || [0, 0, 0, 0, 0, 0, 0]; a.forEach((v, i) => c[i] += v); };
  for (const regime of [L.RG4[0], L.RG4[2]]) for (const seed of seeds) { const zb = L.zeroBackground(seed, regime), probes = [['quiet', 0]].concat(['dense', 'sparse', 'pulse'].flatMap(t => [0, 1, 2].map(lv => [t, lv])));
    for (const share of BIZ) { const eb = L.errBackground(seed, regime, share); const bsum = Float64Array.from(eb.x, (v, i) => v + zb.x[i]), bz = R.fireAll(R.twin(L.placeZero(zb, 'quiet', 0, 'quiet')), small);
      const tw = { sc: L.mkSc('err', null, bsum, [], []), q: eb.q, b: eb }, bgS = R.fireAll(tw, big), bgE = R.fireAll({ sc: L.mkSc('err', null, eb.x, [], []), q: eb.q, b: eb }, big);
      for (const [t, lv] of probes) { const z = L.placeZero(zb, t, lv, t === 'quiet' ? 'quiet' : 'trouble'), zq = Float64Array.from(eb.q), y = Float64Array.from(eb.x, (v, i) => v + z.sc.series.main[i]); for (let i = 0; i < N; i++) if (zq[i] < y[i]) zq[i] = y[i];
        const sc = L.mkSc('err', null, y, z.sc.incidents, []), s = R.score(sc, R.fireAll({ sc, q: zq, b: eb }, big)), a = R.score(z.sc, R.fireAll(z, small)), own = R.score(L.mkSc('err', null, eb.x, [], []), bgE), c = z.sc.incidents[0], ok = q => c && q.first[0] >= 0 && c.impact - c.onset - q.first[0] >= 15 ? 1 : 0;
        put([share, t, lv].join('|'), [c ? 1 : 0, ok(s), ok(a), s.fa, a.fa + own.fa, 1, c ? R.chance(bgS, c, c.impact) : 0]); } } } // [件數, 加總提早, 分開提早, 加總誤報, 分開誤報（兩條線加起來）, 組數, 加總碰巧]
  return out;
}
module.exports = { run, BIZ };
if (require.main === module) { const [set, ns, name] = process.argv.slice(2), P = JSON.parse(fs.readFileSync(path.join(__dirname, 'picks.json'))); fs.writeFileSync(path.join(__dirname, `results-${name}.json`), JSON.stringify(run(L.SETS[set].slice(0, +ns), P.mix.big, P.mix.small))); }
