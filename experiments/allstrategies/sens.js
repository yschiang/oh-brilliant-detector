/* 敏感度（調校資料）：挑中的每一組，每個參數在格子上各往兩邊走一格。單獨的直接查格子，組合另外算。node sens.js */
'use strict';
const L = require('./lib.js'), K = require('./pick.js');
/* 還算一樣好：誤報還在同一級，而且最差情境的提前件數 ≥ 原本的 95%。miss = 其中變成有漏報的 */
function judge(F, i0, F2, list, lim, mode) { const a = K.statOf(F, i0, mode), o = { n: 0, ok: 0, ok7: 0, miss: 0 }; list.forEach(j => { const b = K.statOf(F2, j, mode), fine = b.f <= lim + 1e-9; o.n++; if (fine && b.w >= 0.95 * a.w) o.ok++; if (fine && b.s >= 0.95 * a.s) o.ok7++; if (b.mm > a.mm) o.miss++; }); return o; }
(async () => { const P = L.load('picks.json'), out = {}, t = Date.now();
  for (const m of L.METRICS) { const R = L.load(`results-grid-${m}.json`), o = out[m] = {}; for (const z of K.MODES) { const Z = P.metrics[m].modes[z], lists = [], meta = [];
      for (const f of L.FAM) { const G = L.grid(m, f); Z.fams[f].picks.forEach((q, i) => { if (q) o[[z, f, P.levels[i]].join('/')] = judge(R.fam[f], q.i, R.fam[f], G.near(q.i), P.levels[i], z); }); }
      const ad = K.statOf(Object.fromEntries(['e', 'm', 'f', 'd'].map(k => [k, P.metrics[m].adopted.tuning[k].map(x => [x])])), 0, z).f;
      for (const c in Z.combos) Z.combos[c].picks.forEach(q => { if (!q) return; const from = lists.length; lists.push(q.rules); q.parts.forEach((p, x) => { const G = L.grid(m, p.fam); G.near(p.i).forEach(j => { const r = q.rules.slice(); r[x + 1] = L.bare(G[j]); lists.push(r); }); }); const own = K.statOf(Object.fromEntries(['e', 'm', 'f', 'd'].map(k => [k, (q.tuning[k] || q.tuning.f).map(x => [x])])), 0, z).f; meta.push({ id: [z, c, q.tag].join('/'), from, to: lists.length, lim: q.tag[0] === 'L' ? +q.tag.slice(1) : Math.max(ad, own) }); });
      const u = K.uniqOf(lists), [F] = await K.evalSets([Object.assign({ m, set: 'tuning', decoy: true }, u)]); meta.forEach(q => { o[q.id] = judge(F, q.from, F, L.range(q.from + 1, q.to - 1), q.lim, z); }); } console.log(m, ((Date.now() - t) / 1000).toFixed(0) + '秒'); }
  L.save('results-sens.json', out); })();
