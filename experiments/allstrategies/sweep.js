/* 第一步：每個家族單獨、整個格子、調校資料。node sweep.js
 * 結果 results-grid-<指標>.json，每種設定 × 七種情境：e 提前件數、m 漏報件數、f 誤報（事故案例的空檔）、d 誤報（干擾案例和完全正常，最差的一組）。f、d 都是每 14 天幾次 */
'use strict';
const L = require('./lib.js'), r3 = x => +x.toFixed(3);
/* 事故資料的誤報：每個情境分開平均，取多的（Queue 有兩個）。over 的那幾組不算誤報 */
function Quiet(nc, nS) { const f = new Uint16Array(nc * nS), n = new Array(nS).fill(0); return { f, n, rate(c) { let w = 0; for (let k = 0; k < nS; k++) w = Math.max(w, n[k] ? f[c * nS + k] / n[k] : 0); return r3(w); } }; }
function job({ m, g }) { const G = L.FAM.map(f => L.grid(m, f)), nS = L.SCEN[m].length, tot = G.reduce((a, l) => a + l.length, 0), e = new Uint16Array(tot), ms = new Uint16Array(tot), Q = Quiet(tot, nS), D = L.Decoy(tot); let n = 0, over = 0;
  for (const d of L.incidentsOf(m, 'tuning', L.RG[g])) { const v = L.view(d.sc), inc = d.sc.incidents, ov = L.E.crossed(d.sc); n += inc.length; if (ov) over++; else Q.n[d.k]++; let c = 0;
    for (const l of G) for (const r of l) { const o = L.tally(inc, L.fire(v, r)); e[c] += o[0]; ms[c] += o[1]; if (!ov) Q.f[c * nS + d.k] += o[2]; c++; } }
  for (const d of L.redteamOf(m, 'tuning', L.RG[g])) { if (d.step) continue; const a = D.add(d); if (!a) continue; const v = L.view(d.sc); let c = 0; for (const l of G) for (const r of l) a[c++] += L.tally([], L.fire(v, r))[2]; }
  const ix = Array.from({ length: tot }, (_, i) => i); return { n, over, e: [...e], m: [...ms], f: ix.map(Q.rate), d: ix.map(D.worst) }; }
module.exports = { Quiet };
if (require.main === module && !L.worker(job)) (async () => { const t = Date.now(), tasks = L.METRICS.flatMap(m => L.RG.map((_, g) => ({ m, g }))), R = await L.pool(__filename, tasks, true);
  L.METRICS.forEach((m, i) => { const q = R.slice(i * 7, i * 7 + 7); let at = 0; const fam = {}; L.FAM.forEach(f => { const k = L.grid(m, f).length, o = fam[f] = { count: k }; ['e', 'm', 'f', 'd'].forEach(z => { o[z] = q.map(x => x[z].slice(at, at + k)); }); at += k; });
    L.save(`results-grid-${m}.json`, { metric: m, n: q[0].n, series: 20, over: q.map(x => x.over), fam }); }); console.log('全部', (Date.now() - t) / 1000, '秒'); })();
