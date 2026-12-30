/* 第二步：只用調校資料挑設定、試組合，寫 picks.json。node pick.js
 * 兩種算誤報的方式各挑一次：quiet = 只算事故案例的空檔（主表）；strict = 再加上干擾案例和完全正常的資料，取最差的一組（和網站、現行規則集當初挑選時的算法一樣） */
'use strict';
const L = require('./lib.js'), { Quiet } = require('./sweep.js'), MODES = ['quiet', 'strict'], CAP = 48, PER = CAP / L.LEVELS.length;
/* 一種設定的摘要：最差情境提前、漏報最多、加總、誤報最差、誤報加總 */
const statOf = (F, i, mode) => { let w = 1e9, s = 0, mm = 0, f = 0, fs = 0; for (let g = 0; g < 7; g++) { const e = F.e[g][i], q = mode === 'strict' ? Math.max(F.f[g][i], F.d[g][i]) : F.f[g][i]; if (e < w) w = e; s += e; if (F.m[g][i] > mm) mm = F.m[g][i]; if (q > f) f = q; fs += q; } return { i, w, s, mm, f, fs }; };
const better = (a, b) => b.w - a.w || a.mm - b.mm || b.s - a.s || a.f - b.f || a.fs - b.fs || a.i - b.i, within = (s, lv) => s.f <= lv + 1e-9;
function alone(F, mode) { const all = Array.from({ length: F.count }, (_, i) => statOf(F, i, mode)), ok = all.filter(s => s.mm === 0), pool = ok.length ? ok : all; return { all, anyClean: ok.length > 0, nClean: ok.length, levels: L.LEVELS.map(lv => { const c = pool.filter(s => within(s, lv)).sort(better); return { lv, n: c.length, best: c[0] || null }; }) }; }
/* 放進組合的名單 */
function shortlist(m, fam, A) { const G = L.grid(m, fam), out = [], seen = new Set(), pools = [A.all.filter(s => s.mm === 0), A.all];
  L.LEVELS.forEach((lv, z) => { let k = 0; const put = i => { if (k < PER && !seen.has(i)) { seen.add(i); out.push(i); k++; } }, b = A.levels[z].best; if (b) put(b.i);
    if (b) G.near(b.i).map(i => A.all[i]).sort(better).slice(0, 5).forEach(s => put(s.i));
    const tops = pools.map(p => { const sig = new Set(); return p.filter(s => within(s, lv)).sort(better).filter(s => { const q = [s.w, s.s, s.f, s.fs].join(); if (sig.has(q)) return false; sig.add(q); return true; }); }); // 成績一模一樣的只放一個
    for (let q = 0; k < PER && (q < tops[0].length || q < tops[1].length); q++) tops.forEach(t => t[q] && put(t[q].i)); });
  return out; }
/* 任意幾條規則疊起來。uniq = 用到的規則；sets = 每一組用哪幾條。回傳一種情境的 e、m、f，decoy 為真時再加 d */
function evalJob({ m, g, set, uniq, sets, decoy }) { const nS = L.SCEN[m].length, K = sets.length, e = new Array(K).fill(0), ms = e.slice(), Q = Quiet(K, nS), D = L.Decoy(K); let n = 0;
  const each = (sc, cb) => { const v = L.view(sc), iv = uniq.map(r => L.cut(L.fire(v, r))); let la = -1, lb = -1, pre = null;
    for (let c = 0; c < K; c++) { const q = sets[c]; let u; if (q.length === 3) { if (q[0] !== la || q[1] !== lb) { pre = L.union(iv[q[0]], iv[q[1]]); la = q[0]; lb = q[1]; } u = L.union(pre, iv[q[2]]); } else { u = iv[q[0]]; for (let z = 1; z < q.length; z++) u = L.union(u, iv[q[z]]); } cb(c, u); } };
  for (const d of L.incidentsOf(m, set, L.RG[g])) { const inc = d.sc.incidents, ov = L.E.crossed(d.sc); n += inc.length; if (!ov) Q.n[d.k]++; each(d.sc, (c, u) => { const o = L.tally(inc, u); e[c] += o[0]; ms[c] += o[1]; if (!ov) Q.f[c * nS + d.k] += o[2]; }); }
  if (decoy) for (const d of L.redteamOf(m, set, L.RG[g])) { if (d.step) continue; const a = D.add(d); if (a) each(d.sc, (c, u) => { a[c] += u.length / 2; }); }
  const ix = sets.map((_, i) => i); return { n, e, m: ms, f: ix.map(Q.rate), d: decoy ? ix.map(D.worst) : null }; }
async function evalSets(jobs) { // jobs: [{ m, set, uniq, sets }] → 每個 job 一個 F（和格子同一個樣子）
  const tasks = jobs.flatMap(j => L.RG.map((_, g) => Object.assign({ g }, j))), R = await L.pool(__filename, tasks); return jobs.map((j, i) => { const q = R.slice(i * 7, i * 7 + 7); return { n: q[0].n, count: j.sets.length, e: q.map(x => x.e), m: q.map(x => x.m), f: q.map(x => x.f), d: j.decoy ? q.map(x => x.d) : null }; }); }
const page = l => l.filter(r => L.E.tierOf(r) === 'page').map(L.bare);
const uniqOf = lists => { const u = [], ix = new Map(), add = r => { const k = L.full(r); if (!ix.has(k)) { ix.set(k, u.length); u.push(L.bare(r)); } return ix.get(k); }; return { uniq: u, sets: lists.map(l => l.map(add)) }; };
const byReg = (F, i) => ({ e: F.e.map(x => x[i]), m: F.m.map(x => x[i]), f: F.f.map(x => x[i]), d: F.d ? F.d.map(x => x[i]) : null });

const CTX = (m, all) => [page(L.adopted[L.SCEN[m][0]]), page(L.control[L.SCEN[m][0]]), [L.NET(m)]].concat(all ? [L.adopted[L.SCEN[m][0]].map(L.bare)] : []); // 現行（page）、對照組、只有保底；Queue 再加「notify 也當 page」
async function main() { const t0 = Date.now(), out = { levels: L.LEVELS, cap: CAP, metrics: {} };
  for (const m of L.METRICS) { const R = L.load(`results-grid-${m}.json`), ctx = uniqOf(CTX(m, m === 'queue')), [X0] = await evalSets([Object.assign({ m, set: 'tuning', decoy: true }, ctx)]), M = out.metrics[m] = { n: X0.n, modes: {} };
    ['adopted', 'control', 'net', 'asPage'].forEach((k, i) => { if (ctx.sets[i]) M[k] = { rules: ctx.sets[i].map(q => ctx.uniq[q]), tuning: byReg(X0, i) }; });
    for (const mode of MODES) { const fams = {}, lists = {}, uniq = [L.NET(m)], pos = {}, s1 = [], s2 = [], d1 = [], d2 = [], A = statOf(X0, 0, mode);
      L.FAM.forEach(f => { const F = R.fam[f], a = alone(F, mode), G = L.grid(m, f); lists[f] = shortlist(m, f, a).map(i => ({ fam: f, i, r: L.bare(G[i]) })); pos[f] = lists[f].map(x => uniq.push(x.r) - 1); fams[f] = { count: F.count, nClean: a.nClean, short: lists[f].length, picks: a.levels.map(q => q.best && { level: q.lv, i: q.best.i, rule: L.bare(G[q.best.i]), tuning: byReg(F, q.best.i), nAt: q.n }) }; });
      L.FAM.forEach((a, x) => { lists[a].forEach((q, i) => { s1.push([0, pos[a][i]]); d1.push([q]); }); L.FAM.slice(x + 1).forEach(b => lists[a].forEach((q, i) => lists[b].forEach((z, j) => { s2.push([0, pos[a][i], pos[b][j]]); d2.push([q, z]); }))); });
      const X = await evalSets([{ m, set: 'tuning', uniq, sets: s1.concat(s2), decoy: mode === 'strict' }]), combos = {}, F = X[0];
      [['plus1', 0, d1], ['plus2', s1.length, d2]].forEach(([nm, off, D]) => { const all = D.map((_, i) => statOf(F, off + i, mode)), ok = all.filter(s => s.mm === 0), pool = ok.length ? ok : all, best = (l, cmp) => { let b = null; for (const s of l) if (!b || cmp(s, b) < 0) b = s; return b; }, cheaper = (a, b) => a.f - b.f || a.fs - b.fs || better(a, b);
        const mk = (tag, s) => s && { tag, parts: D[s.i - off].map(q => ({ fam: q.fam, i: q.i })), rules: [L.NET(m)].concat(D[s.i - off].map(q => q.r)), tuning: byReg(F, s.i) };
        combos[nm] = { tried: D.length, clean: ok.length, picks: L.LEVELS.map(lv => mk('L' + lv, best(pool.filter(s => within(s, lv)), better))).concat([mk('sameFA', best(pool.filter(s => s.f <= A.f + 1e-9), better)), mk('sameEarly', best(pool.filter(s => s.w >= A.w && s.s >= A.s && s.mm <= A.mm), cheaper))]),
          byFam: L.LEVELS.map(lv => { const o = {}; pool.forEach(s => { if (!within(s, lv)) return; const key = D[s.i - off].map(q => q.fam).join('+'); if (!o[key] || better(s, o[key]) < 0) o[key] = s; }); return Object.entries(o).sort((a, b) => better(a[1], b[1])).slice(0, 6).map(([key, s]) => ({ fams: key, w: s.w, s: s.s, f: s.f })); }) }; });
      M.modes[mode] = { fams, combos }; console.log(m, mode, ((Date.now() - t0) / 1000).toFixed(0) + '秒'); } }
  L.save('picks.json', out); console.log('寫好 picks.json', (Date.now() - t0) / 1000, '秒'); }
module.exports = { statOf, better, within, alone, shortlist, evalSets, uniqOf, page, byReg, CTX, MODES };
if (require.main === module && !L.worker(evalJob)) main();
