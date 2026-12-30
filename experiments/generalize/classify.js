'use strict'; // node classify.js <set> <種子數> <輸出名>：從歷史認形狀，錯幾次
const fs = require('fs'), path = require('path'), L = require('./lib.js'), S = require('./shape.js'), { E, HIST, N } = L;
function run(seeds) {
  const out = {}, add = (kind, how, regime, t) => { const c = S.classify(t), k = [kind, how, regime].join('|'); (out[k] = out[k] || {})[c] = (out[k][c] || 0) + 1; };
  const reset = (x, seed) => { const R = L.U.mk(seed + 99), o = new Float64Array(N); let v = 0; for (let i = 0; i < N; i++) { if (R.r() < 1 / 20000) v = 0; v += x[i]; o[i] = v; } return o; }; // 計數器：累計，大約每兩週重啟一次，歸零
  const look = (kind, x, lim, rg, how) => { add(kind, how + '14 天', rg, S.traits(x.slice(how ? HIST : 0, how ? N : HIST), lim)); add(kind, how + '28 天', rg, S.traits(x, lim)); };
  for (const kind of ['disk', 'conns', 'lag', 'err', 'zero', 'queue_steady', 'queue_zigzag', 'memory', 'cpu', 'latency']) for (const regime of L.RG) for (const seed of seeds) {
    const K = L.KINDS[kind], lim = kind === 'err' || kind === 'zero' ? null : L.LIMIT[kind] || E.SC_BY_ID[kind].limit, rg = regime.id; let plain, bad;
    if (K) { const b = kind === 'err' ? L.errBackground(seed, regime, L.SHARES[seed % 2]) : kind === 'zero' ? L.zeroBackground(seed, regime) : L.background(kind, seed, regime), ts = Object.keys(K.cells), t = ts[seed % ts.length], put = kind === 'err' ? L.placeErr : kind === 'zero' ? L.placeZero : L.place; plain = b.x; bad = put(b, t, (seed >> 1) % 3, 'trouble').sc.series.main; }
    else { const o = Object.assign({ lite: true }, regime.opt); plain = E.simulate(kind, seed, Object.assign({ plan: () => {} }, o)).series.main; bad = E.simulate(kind, seed, o).series.main; }
    add(kind, '乾淨 14 天', rg, S.traits(plain.slice(0, HIST), lim)); add(kind, '乾淨 28 天', rg, S.traits(plain, lim)); add(kind, '裡面有事故 14 天', rg, S.traits(bad.slice(HIST), lim)); add(kind, '裡面有事故 28 天', rg, S.traits(bad, lim));
    if (lim) [0.5, 2, 4].forEach(k => { if (k < 1 && ['disk', 'conns', 'memory', 'cpu', 'latency'].includes(kind)) return; add(kind, `極限 ${k} 倍`, rg, S.traits(plain.slice(0, HIST), lim * k)); });
    if (kind === 'err' || kind === 'zero') { const c = reset(plain, seed); add(kind + ' 累計', '乾淨 14 天', rg, S.traits(c.slice(0, HIST), null)); add(kind + ' 累計', '乾淨 28 天', rg, S.traits(c, null)); }
    if (['disk', 'conns', 'lag'].includes(kind)) add(kind, '每天不一樣 14 天', rg, S.traits(L.background(kind, seed, regime, 'uneven').x.slice(0, HIST), lim));
  } return out;
}
module.exports = { run };
if (require.main === module) { const [set, ns, name] = process.argv.slice(2), o = run(L.SETS[set].slice(0, +ns)); fs.writeFileSync(path.join(__dirname, `results-${name}.json`), JSON.stringify(o)); const g = {}; Object.entries(o).forEach(([k, v]) => { const [a, h, r] = k.split('|'); const q = g[a + ' ' + h] = g[a + ' ' + h] || {}; Object.entries(v).forEach(([c, n]) => { q[c + (c === S.TRUTH[a] ? '' : '✗' + (c === S.TRUTH[a] ? '' : r))] = (q[c + (c === S.TRUTH[a] ? '' : '✗' + r)] || 0) + n; }); }); Object.entries(g).forEach(([k, v]) => console.log(k, JSON.stringify(v))); }
