/* 多小才算「太小，自己看不準」。形狀 sizes：12 個中間單位，每一個底下三個一樣大的（0.02 到 3 倍）。
 * 每一條線只用自己前 14 天的歷史算幾個指標，再看誤報、提早幾件、沒叫幾件，和同一個中間單位的線比。
 * node size.js <名字> <metric> <種子> [few]   few：Latency 換成「每分鐘真的只有幾筆請求」的雜訊 */
'use strict';
const { save, seedsOf } = require('./env.js'), A = require('./analyse.js'), G = A.G, { D, HIST, N, LEAD } = A;
const med = l => { const a = Float64Array.from(l).sort(); return a.length ? a[a.length >> 1] : NaN; };
function history(x) { // 只看前 14 天
  const v = A.gapView(x), a = v.avg(5), dd = [], lv = [], mm = []; let shut = 0, shut2 = 0, zero = 0, gone = 0, n = 0; const g = v.gate(1.4, 30), h = v.gate(1.5, 15);
  for (let t = 1440 + 30; t < HIST; t += 1) { n++; if (x[t] !== x[t]) gone++; else if (x[t] <= 0) zero++; if (!g[t]) shut++; if (!h[t]) shut2++; if (t % 3 === 0) { if (a[t] === a[t] && a[t - 1440] === a[t - 1440]) { dd.push(Math.abs(a[t] - a[t - 1440])); lv.push(a[t]); } if (x[t - 1] > 0 && x[t] === x[t]) mm.push(Math.abs(x[t] / x[t - 1] - 1)); } }
  return { day: +(1.4826 * med(dd) / Math.SQRT2 / med(lv)).toFixed(4), minute: +med(mm).toFixed(4), shut: +(shut / n).toFixed(4), shut2: +(shut2 / n).toFixed(4), zero: +(zero / n).toFixed(4), gone: +(gone / n).toFixed(4) }; }
function run(metric, seeds, few) { const rows = [], t0 = Date.now(); for (const coup of ['close', 'loose']) for (const seed of seeds) { const q = A.quiet(metric, 'sizes', coup, seed, { few }), S = q.b.S, busy = A.analyse(q, G.world(q.b, { scen: 'busy', str: 1 }));
    const L = S.leaves.map((l, i) => ({ coup, seed, lvl: 'leaf', i, vol: l.vol, h: history(q.xs[i]), fa: A.count(q.leaf[i].P), busy: A.count(busy.leaf[i].P), ev: [] })), M = S.mids.map((m, k) => ({ coup, seed, lvl: 'mid', i: k, vol: S.leaves[m.leaves[0]].vol, h: history(q.mid[k].view.x), fa: A.count(q.mid[k].A), busy: A.count(busy.mid[k].A), faX: A.count(q.mid[k].X), ev: [] }));
    const cl = q.leaf.map(l => A.starts(l.P)), cm = q.mid.map(l => A.starts(l.A));
    const add = (sp, leaves, m) => { const w = G.world(q.b, sp), a = A.analyse(q, w); w.events.forEach(e => { if (e.impact < 0) return; const f = A.firsts(a.mid[m].A, q.mid[m].A, e.onset, e.end), len = e.impact - LEAD - e.onset; const rec = (F, z, c, im) => [sp.scen, sp.str, F[0] === null ? null : im - F[0], F[1] === null ? null : im - F[1], +A.chance([c], im - LEAD - z).toFixed(3)];
        if (sp.scen === 'one') { const i = leaves[0]; L[i].ev.push(rec(A.firsts(a.leaf[i].P, q.leaf[i].P, e.onset, e.end), e.onset, cl[i], e.impact)); M[m].ev.push(rec(f, e.onset, cm[m], e.impact)); }
        else { const F = leaves.map(i => A.firsts(a.leaf[i].P, q.leaf[i].P, e.inc[i].onset, e.inc[i].end)), mn = k => { const v = F.map(z => z[k]).filter(z => z !== null); return v.length ? Math.min(...v) : null; }; const best = [mn(0), mn(1)]; M[m].ev.push(rec(f, e.onset, cm[m], e.impact)); (M[m].kids = M[m].kids || []).push(['mid', sp.str, best[0] === null ? null : e.impact - best[0], best[1] === null ? null : e.impact - best[1], +A.chance(leaves.map(i => cl[i]), len).toFixed(3)]); } }); };
    for (const str of [0, 1, 2]) S.mids.forEach((m, k) => { m.leaves.forEach(leaf => add({ scen: 'one', leaf, str }, [leaf], k)); add({ scen: 'mid', m: k, str }, m.leaves, k); });
    rows.push(...L, ...M); console.log(metric, few ? 'few' : '', coup, seed, Math.round((Date.now() - t0) / 1000) + 's'); } return rows; }
module.exports = { history, run };
if (require.main === module) { const [name, metric, sd, few] = process.argv.slice(2); save(name, { metric, few: few === 'few', rows: run(metric, seedsOf(sd), few === 'few') }); }
