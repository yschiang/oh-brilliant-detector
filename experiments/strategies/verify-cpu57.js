// 獨立複核：CPU 的 Strategy 5+7 另外寫一次，不用 lib.js。用法：node experiments/strategies/verify-cpu57.js（約 20 秒）
const R = require('path').join(__dirname, '..', '..') + '/';
const E = require(R + 'site/engine.js'); require(R + 'site/extra.js'); require(R + 'site/redteam.js'); const RT = E.REDTEAM;
const rng = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const CONDS = [['default', {}], ['level1.15', { level: 1.15 }], ['weekend', { profile: 'weekend' }]];
const SETS = { tuning: [rng(1, 20), rng(401, 412)], acceptance: [rng(101, 120), rng(301, 312)], confirmation: [rng(201, 220), rng(501, 512)] };
const P = { ratio: 1.15, clear: 1.06, height: 75, win: 10, forMin: 15 };
function rule(sc) {
  const x = sc.series.main, n = x.length, hi = E.METHODS.ratio_base.fn(sc, { base: 'med3', winMin: P.win, ratio: P.ratio }, x), lo = E.METHODS.ratio_base.fn(sc, { base: 'med3', winMin: P.win, ratio: P.clear }, x);
  const out = new Uint8Array(n); let sum = 0, run = 0, lit = false;
  for (let i = 0; i < n; i++) { sum += x[i]; if (i >= P.win) sum -= x[i - P.win]; const avg = sum / Math.min(i + 1, P.win);
    const want = hi[i] && avg > P.height; run = want ? run + 1 : 0;
    if (!lit && run > P.forMin) lit = true;            // 兩個條件一起撐滿 15 分鐘才叫
    else if (lit && !want && !lo[i]) lit = false;      // 叫了之後，倍數掉到 1.06 以下才解除
    out[i] = lit ? 1 : 0; }
  const net = E.evalRules(sc, [{ method: 'static', params: { thr: 92, forMin: 10 } }]); for (let i = 0; i < n; i++) out[i] |= net[i]; return out;
}
for (const [name, [seeds, rts]] of Object.entries(SETS)) {
  const ds = []; for (const [c, o] of CONDS) for (const s of seeds) ds.push({ sc: E.simulate('cpu', s, o), g: 'scen|' + c, must: true, quiet: true });
  for (const m of RT.MEMBERS) if (m.home === 'all' || m.home === 'cpu') for (let lv = 0; lv < 3; lv++) for (const s of rts) ds.push({ sc: RT.build(m, lv, s, 'cpu')[0], g: 'rt|' + m.id + '|' + lv, must: m.type === 'attack' && lv < 2, quiet: m.type !== 'attack' });
  const must = [], q = {}; let longest = 0, litAtOnset = 0;
  for (const d of ds) { const f = rule(d.sc), s = E.score(d.sc, f);
    if (d.must) { must.push(s); d.sc.incidents.forEach(i => { if (i.onset >= d.sc.scoreFrom && f[i.onset - 1]) litAtOnset++; }); }
    if (d.quiet) { const o = q[d.g] = q[d.g] || { f: 0, d: 0 }; o.f += s.fa; o.d += s.days; s.episodes.filter(e => e.kind !== 'hit').forEach(e => { longest = Math.max(longest, e.end - e.start); }); } }
  const a = E.aggregate(must); let w = 0, where = ''; for (const g in q) { const v = q[g].f / q[g].d * 14; if (v > w) { w = v; where = g; } }
  console.log(name.padEnd(13), 'datasets', ds.length, '| 有叫到', a.hits + '/' + a.n, '| 提早', a.early + '/' + a.n, '| 誤報', w.toFixed(2), where, '| 解除最慢一成', Math.round(a.p90Reset), '分 | 最慢一成早', Math.round(a.p10Lead), '分 | 最長的誤報', longest, '分 | 事故開始時已經在叫', litAtOnset);
}
