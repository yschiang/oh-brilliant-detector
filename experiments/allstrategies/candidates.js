/* 第三步：給回測工具用的候選清單 candidates.json（調校資料的成績）。node candidates.js
 * 每個家族每個指標最多 200 組：先放挑中的和它的鄰居，再放取捨線上的點，再放那些點的鄰居 */
'use strict';
const L = require('./lib.js'), K = require('./pick.js'), CAP = 200;
/* 取捨線：最差情境提前、加總、誤報，沒有別的設定三樣都不輸而且有一樣更好 */
function front(l) { const s = l.slice().sort((a, b) => a.f - b.f || K.better(a, b)), o = []; for (const x of s) if (!o.some(q => q.w >= x.w && q.s >= x.s && q.f <= x.f)) o.push(x); return o; }
(async () => { const t0 = Date.now(), P = L.load('picks.json'), out = { note: '全部是模擬。調校種子 ' + L.SETS.tuning.seeds[0] + '–' + L.SETS.tuning.seeds[19] + '。每列 = [參數值…, e, m, f, d, be, bm, bf, bd]，後面八個各有七個數字，順序照 regimes。e 提前件數、m 漏報件數、f 事故案例空檔的誤報、d 干擾案例和完全正常的誤報（最差一組），都是單獨用這條規則；b 開頭是加上保底以後。誤報是每 14 天幾次。sim-table.js 的 early = be，missed = bm，fa = max(bf, bd)。', regimes: L.RG.map(g => g.id), capPerFamily: CAP, metrics: {} }; let total = 0;
  for (const m of L.METRICS) { const R = L.load(`results-grid-${m}.json`), o = out.metrics[m] = { n: R.n, backstop: L.NET(m), families: {} }, uniq = [L.NET(m)], sets = [], where = [];
    for (const f of L.FAM) { const F = R.fam[f], G = L.grid(m, f), seen = new Set(), list = [], put = i => { if (list.length < CAP && !seen.has(i)) { seen.add(i); list.push(i); } }, S = {}; K.MODES.forEach(z => { S[z] = Array.from({ length: F.count }, (_, i) => K.statOf(F, i, z)); });
      const ps = K.MODES.flatMap(z => P.metrics[m].modes[z].fams[f].picks.filter(Boolean).map(q => q.i)); ps.forEach(put); ps.forEach(i => G.near(i).forEach(put));
      const fr = K.MODES.flatMap(z => [front(S[z].filter(s => s.mm === 0)), front(S[z])]).map(l => l.filter(s => s.f <= 10)); for (let q = 0; fr.some(l => q < l.length); q++) fr.forEach(l => l[q] && put(l[q].i));
      const nearAll = new Set(fr.flat().flatMap(s => G.near(s.i))); [...nearAll].map(i => S.strict[i]).sort((a, b) => a.mm - b.mm || K.better(a, b)).forEach(s => put(s.i));
      const sig = new Set(fr.flat().map(s => [s.w, s.s, s.f, s.mm].join())), tie = [...new Set(K.MODES.flatMap(z => S[z].filter(s => sig.has([s.w, s.s, s.f, s.mm].join())).map(s => s.i)))].filter(i => !seen.has(i)), room = CAP - list.length, step = Math.max(1, tie.length / Math.max(1, room)); for (let q = 0; q < tie.length; q += step) put(tie[Math.floor(q)]); // 和取捨線同分的：太多就平均抽，不要只拿格子最前面的
      const keys = [...new Set(list.flatMap(i => Object.keys(G[i].params)))].sort(); o.families[f] = { params: keys, seriesOf: list.some(i => G[i].series) ? list.map(i => G[i].series) : undefined, picked: ps.length ? new Set(ps).size : 0, rows: list.map(i => { const q = K.byReg(F, i); return keys.map(k => G[i].params[k] === undefined ? null : G[i].params[k]).concat([q.e, q.m, q.f, q.d]); }) };
      list.forEach((i, r) => { uniq.push(L.bare(G[i])); sets.push([0, uniq.length - 1]); where.push(o.families[f].rows[r]); }); total += list.length; }
    const [X] = await K.evalSets([{ m, set: 'tuning', uniq, sets, decoy: true }]); where.forEach((row, i) => { const q = K.byReg(X, i); row.push(q.e, q.m, q.f, q.d); }); console.log(m, sets.length, ((Date.now() - t0) / 1000).toFixed(0) + '秒'); }
  out.total = total; L.save('candidates.json', out); console.log('共', total); })();
