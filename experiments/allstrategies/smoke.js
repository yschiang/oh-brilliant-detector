/* 試跑：每個指標、每個家族的設定數；快的計分和 E.scoreRules 對帳；量速度。用 2 組種子 */
'use strict';
const L = require('./lib.js'), { E } = L; let bad = 0, n = 0;
L.METRICS.forEach(m => { const G = Object.fromEntries(L.FAM.map(f => [f, L.grid(m, f)])); console.log(m, L.FAM.map(f => f + ' ' + G[f].length).join(' '), 'dup', L.FAM.map(f => G[f].length - new Set(G[f].map(L.full)).size).join(','));
  const g = L.RG[+process.argv[2] || 0], T = {}; let gen = 0, c = 0, t = Date.now();
  for (const d of L.incidentsOf(m, 'tuning', g)) { if (d.seed > 11002) break; gen += Date.now() - t; const v = L.view(d.sc);
    L.FAM.forEach(f => { const s = process.hrtime.bigint(); G[f].forEach(r => { L.tally(d.sc.incidents, L.fire(v, r)); c++; }); T[f] = (T[f] || 0) + Number(process.hrtime.bigint() - s) / 1e6;
      for (let q = 0; q < 6; q++) { const r = G[f][Math.floor(Math.random() * G[f].length)], a = [...L.tally(d.sc.incidents, L.fire(v, r))], b = E.scoreRules(d.sc, [L.bare(r)]); n++; if (a[0] !== b.early || a[1] !== b.miss || a[2] !== b.fa) { bad++; console.log('不一樣', L.full(r), a, b.early, b.miss, b.fa); } } });
    t = Date.now(); }
  console.log('產生資料 ms', gen, '計分 ms', Object.entries(T).map(([k, x]) => k + ' ' + x.toFixed(0)).join(' '), 'total', Object.values(T).reduce((a, b) => a + b, 0).toFixed(0), c); });
console.log('對帳', n, '不一樣', bad);
