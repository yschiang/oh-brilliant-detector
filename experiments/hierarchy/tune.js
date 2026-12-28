/* 只用調參種子（9001–9012）挑兩種參數，寫進 params.json。node tune.js [種子]
 * 1) mid.T：中間層合起來的線，新做法的規則換一組參數（Latency 的瞬跳濾網、倍數、sigma；Queue 的谷底和倍數；CPU 的倍數和高度）
 * 2) slowLeaf／slowMid：多加一條慢的（看 15 到 60 分鐘的平均），給「小小的、一起漂移」用。兩層用同一張格子、同一個誤報預算，才公平
 * 挑法（先定好的）：預算以內，提早最多；一樣多就挑誤報少的。
 *   T 的預算：沒事時誤報不超過最細的一層全部加起來。S 的預算：沒事時全部加起來，每 14 天多叫不超過 3 次
 *   T 看「各最細單位＋T」提早幾件；S 看漂移的事件，在還沒開始往極限走之前，因它而叫的有幾件 */
'use strict';
const fs = require('fs'), path = require('path'), { D, seedsOf } = require('./env.js'), A = require('./analyse.js'), G = A.G, { HIST, N } = D, seeds = seedsOf(process.argv[2] || '9001-9012'), PF = path.join(__dirname, 'params.json');
const R = (method, params) => ({ method, params }), out = { note: '只看調參種子 ' + (process.argv[2] || '9001-9012'), mid: {}, slowLeaf: {}, slowMid: {}, trace: {} };
const cross = (a, b) => a.flatMap(x => b.map(y => [x, y]));
const GRID_T = {
  latency: cross(cross([1.1, 1.2, 1.3, 1.4], [1.1, 1.2, 1.5]).map(([ratio, jump]) => R('ratio_nojump', { base: 'med3', winMin: 1, ratio, jump, lookMin: 15, forMin: 10 })), cross([3, 3.5, 4.5, 6], [1.1, 1.2, 1.4]).map(([sigma, jump]) => R('sigma_nojump', { base: 'med3', winMin: 3, sigma, jump, lookMin: 30, forMin: 0 }))),
  queue: cross([1.5, 2, 3, 4].map(ratio => R('ratio_base', { base: 'med3', winMin: 5, ratio, forMin: 120 })), [100, 200, 300, 500, 800].map(rise => R('floor_rise', { winMin: 60, rise, forMin: 10 }))),
  cpu: cross([1.05, 1.08, 1.12], [45, 55, 65, 75]).map(([ratio, height]) => [R('ratio_height', { base: 'med3', winMin: 30, ratio, height, forMin: 5, clear: ratio - 0.02 })]) };
const NETS = m => D.PAGE[m].filter(r => r.method === 'static');
const GRID_S = cross([15, 30, 60], [2.5, 3, 4, 5, 6]).flatMap(([winMin, sigma]) => [30, 60, 120].map(forMin => R('sigma_nojump', { base: 'med3', winMin, sigma, jump: 1e9, lookMin: 1, forMin }))).concat(cross([1.08, 1.1, 1.15, 1.2, 1.3, 1.5, 2, 2.5, 3], [60, 120]).map(([ratio, forMin]) => R('ratio_base', { base: 'med3', winMin: 60, ratio, forMin })));
const key = r => JSON.stringify(r);
for (const metric of ['latency', 'queue', 'cpu']) {
  const memo = new WeakMap(), fire = (v, r) => { let m = memo.get(v); if (!m) memo.set(v, m = {}); const k = key(r); return m[k] || (m[k] = D.fire(v, r)); }; // 同一條規則不要重算
  const T = GRID_T[metric], P = [...new Map(T.flat().map(r => [key(r), r])).values()], stT = T.map(() => ({ fa: 0, early: 0 })), stS = { leaf: GRID_S.map(() => ({ fa: 0, hit: 0 })), mid: GRID_S.map(() => ({ fa: 0, hit: 0 })) }; let leafFa = 0, leafEarly = 0, nEv = 0, nDrift = 0, W = 0, driftBase = 0;
  for (const coup of ['close', 'loose']) for (const seed of seeds) { const q = A.quiet(metric, 'main', coup, seed); W++;
    q.leaf.forEach(l => { leafFa += D.eps(l.P).length / 2; }); const nets = q.mid.map(m => D.or(NETS(metric).map(r => D.fire(m.view, r))));
    T.forEach((c, k) => q.mid.forEach((m, j) => { stT[k].fa += D.eps(D.or([nets[j]].concat(c.map(r => fire(m.view, r))))).length / 2; }));
    GRID_S.forEach((r, k) => { q.mid.forEach(m => { stS.mid[k].fa += D.eps(D.fire(m.view, r)).length / 2; }); q.leaf.forEach(l => { stS.leaf[k].fa += D.eps(D.fire(l.view, r)).length / 2; }); });
    [{ scen: 'mid', str: 0 }, { scen: 'mid', str: 1 }, { scen: 'one', size: 'small', str: 0 }, { scen: 'one', size: 'typical', str: 1 }, { scen: 'twomid', str: 1 }].forEach(sp => { const w = G.world(q.b, sp), a = A.analyse(q, w);
      w.events.forEach(e => { if (e.impact < 0) return; nEv++; const dl = e.impact - 15, base = e.leaves.some(i => { const f = A.firsts(a.leaf[i].P, q.leaf[i].P, e.inc[i].onset, e.inc[i].end)[1]; return f !== null && f <= dl; }); if (base) leafEarly++;
        T.forEach((c, k) => { if (base) { stT[k].early++; return; } let ok = false; for (const m of e.mids) { const s = D.or(c.map(r => fire(a.mid[m].view, r))), z = D.or(c.map(r => fire(q.mid[m].view, r))), f = A.firsts(s, z, e.onset, e.end)[1]; if (f !== null && f <= dl) { ok = true; break; } } if (ok) stT[k].early++; }); }); });
    ['mid', 'all'].forEach(scope => [0, 1, 2].forEach(str => { const w = G.world(q.b, { scen: 'drift', scope, str }), a = A.analyse(q, w); w.events.forEach(e => { nDrift++; const cl = Math.min(...Object.values(e.inc).map(c => c.climbAt)), hit = (arr, nor, i) => { for (let t = i === undefined ? e.onset : e.inc[i].onset; t < cl; t++) if (arr[t] && !nor[t]) return true; return false; };
      if (e.leaves.some(i => hit(a.leaf[i].P, q.leaf[i].P, i))) driftBase++;
      GRID_S.forEach((r, k) => { if (e.mids.some(m => hit(D.fire(a.mid[m].view, r), D.fire(q.mid[m].view, r)))) stS.mid[k].hit++; if (e.leaves.some(i => hit(D.fire(a.leaf[i].view, r), D.fire(q.leaf[i].view, r), i))) stS.leaf[k].hit++; }); }); }));
    console.log(metric, coup, seed); }
  const bestT = T.map((c, k) => ({ c, fa: stT[k].fa / W, early: stT[k].early })).filter(z => z.fa <= leafFa / W).sort((a, b) => b.early - a.early || a.fa - b.fa);
  out.trace[metric] = { worlds: W, events: nEv, leafFa: leafFa / W, leafEarly, drift: nDrift, driftByP: driftBase, T: bestT.slice(0, 5) }; if (bestT[0]) out.mid[metric] = NETS(metric).concat(bestT[0].c);
  ['leaf', 'mid'].forEach(l => { const s = GRID_S.map((r, k) => ({ r, fa: stS[l][k].fa / W, hit: stS[l][k].hit })).filter(z => z.fa <= 3).sort((a, b) => b.hit - a.hit || a.fa - b.fa); out.trace[metric]['slow' + l] = s.slice(0, 5); if (s[0]) out[l === 'leaf' ? 'slowLeaf' : 'slowMid'][metric] = [s[0].r]; });
  console.log(JSON.stringify(out.trace[metric]));
}
fs.writeFileSync(process.argv[3] ? path.resolve(process.argv[3]) : PF, JSON.stringify(out, null, 1));
