'use strict'; // node fix.js：固定的線（對照）。調參種子的前 14 天，每一種服務合起來取分位數 → fixed.json，之後不改
const X = require('./lib.js'), { L, HIST } = X, out = {}; const P = [0.9, 0.95, 0.99, 0.999];
for (const share of L.SHARES) for (const src of ['n', 's']) for (const A of [1, 3, 5]) { const all = []; for (const rg of L.RG4) for (const seed of X.SETS.tuning) { const b = L.errBackground(seed, rg, share), d = { sc: L.mkSc('err', null, b.x, [], []), q: b.q, b }; const v = X.val(d, src, A); for (let i = A; i < HIST; i += 3) if (v[i] === v[i]) all.push(v[i]); } const s = Float64Array.from(all).sort(); P.forEach(q => { out[[src, A, share, q].join('|')] = +s[Math.floor(q * (s.length - 1))].toPrecision(4); }); }
X.save('fixed.json', out); console.log(out);
