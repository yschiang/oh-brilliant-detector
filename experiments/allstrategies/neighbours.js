/* 敏感度（覆核後重做，取代 sens.js 的數法）：所有挑選用同一條規則。只用調校資料，挑選不變。node neighbours.js → results-neighbours.json（存每個鄰居的原始成績，check.js 會重算）
 * 誤報一律用網站的算法（事故資料的空檔和干擾案例，取最差）。上限 = 現行規則集和這一組自己，取大的。
 * 站得住 = 最差情境提前 ≥ 自己的 95%，誤報 ≤ 上限。不輸現行 = 最差情境、加總都 ≥ 現行，漏報 ≤ 現行，誤報 ≤ 現行 */
'use strict';
const L = require('./lib.js'), K = require('./pick.js');
const raw = (F, i) => { const s = K.statOf(F, i, 'strict'), q = K.statOf(F, i, 'quiet'); return [s.w, s.s, s.mm, +s.f.toFixed(3), +q.f.toFixed(3)]; };
const one = t => Object.fromEntries(['e', 'm', 'f', 'd'].map(k => [k, t[k].map(x => [x])]));
function singles(P, m) { const R = L.load(`results-grid-${m}.json`), o = {}; for (const z of K.MODES) for (const f of L.FAM) { const G = L.grid(m, f); P.metrics[m].modes[z].fams[f].picks.forEach((q, i) => { if (q) o[[z, f, P.levels[i]].join('/')] = { own: raw(R.fam[f], q.i), near: G.near(q.i).map(j => raw(R.fam[f], j)) }; }); } return o; }
async function combos(P, m, only) { const lists = [], meta = []; for (const z of K.MODES) { const C = P.metrics[m].modes[z].combos; for (const c in C) C[c].picks.forEach(q => { if (!q || (only && !only.includes([z, c, q.tag].join('/')))) return; const from = lists.length; lists.push(q.rules); q.parts.forEach((p, x) => { const G = L.grid(m, p.fam); G.near(p.i).forEach(j => { const r = q.rules.slice(); r[x + 1] = L.bare(G[j]); lists.push(r); }); }); meta.push([[z, c, q.tag].join('/'), from, lists.length]); }); }
  const [F] = await K.evalSets([Object.assign({ m, set: 'tuning', decoy: true }, K.uniqOf(lists))]); return Object.fromEntries(meta.map(([id, a, b]) => [id, { own: raw(F, a), near: L.range(a + 1, b - 1).map(i => raw(F, i)) }])); }
const adopted = (P, m) => raw(one(P.metrics[m].adopted.tuning), 0);
module.exports = { singles, combos, adopted };
if (require.main === module) (async () => { const P = L.load('picks.json'), out = {}, t = Date.now(); for (const m of L.METRICS) { out[m] = { adopted: adopted(P, m), picks: Object.assign(singles(P, m), await combos(P, m)) }; console.log(m, ((Date.now() - t) / 1000).toFixed(0) + '秒'); } L.save('results-neighbours.json', out); })();
