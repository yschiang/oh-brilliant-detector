/* 替很多組候選計分，以及「先估、再精算」地找取捨線。
 *
 * 每一組候選留下：每件事故有沒有提早（一件一個 bit）、每一題每一種型態的誤報、解除時間、漏了沒。
 * 兩條規則合起來時：
 *   提早的 bit 做 OR 就是上限。理由：合起來的第一次叫，一定是其中一條規則自己的某一次叫的開始，所以不可能「兩條都沒提早、合起來卻提早」
 *   誤報：每一題取兩條的大者，當作下限（合併時兩次可能被另一條接成一次，所以不是絕對；--check 有抽樣看）
 * 所以整個交叉格子都可以先用上限和下限篩一次；只要「最樂觀的樣子」都贏不了已經精算過的，就不用精算。
 */
'use strict';
const L = require('./lib.js'), { RG, HIST, TAIL, T } = L, EV = 1e-9;
const pop = x => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

function Store(nc, nW, nG) { return { bits: new Int32Array(nc * nW), fa: new Float32Array(nc * nG), miss: new Int32Array(nc), reset: new Float32Array(nc * RG.length), jbad: new Uint8Array(nc * RG.length) }; }
const KINDNAME = (d, c) => d.attack ? d.attack : (d.sc.id === 'queue_steady' ? '一直堆：' : d.sc.id === 'queue_zigzag' ? '忽上忽下：' : '') + c.kind;

/* 跑一批種子。lists：[A 的規則組合清單, B 的…]；pairs：null = 每一個自己算（都加保底），或 [[a,b],...]（A∪B∪保底） */
function run(metric, set, S, pairs, regimes = RG) {
  const lay = { words: [], idx: {} }, wOf = (name, ri, scen) => { const k = name + '|' + ri; if (!(k in lay.idx)) { lay.idx[k] = lay.words.length; lay.words.push({ name, ri, scen, n: 0 }); } return lay.idx[k]; };
  // 先用第一種型態排版面：每一種型態的題目都一樣
  const probe = L.buildSet(metric, set.seeds, set.rt, RG[0], true), kinds = L.KINDS[metric], att = [], quiet = []; let nM = 0;
  probe.forEach(d => { if (d.must) { nM += d.sc.incidents.length; d.sc.incidents.forEach(c => { if (!kinds.includes(KINDNAME(d, c))) throw new Error('沒看過的事故種類'); }); } if (d.attack && !att.includes(d.attack)) att.push(d.attack); if (d.quiet && !quiet.includes(d.sc.id + d.quiet)) quiet.push(d.sc.id + d.quiet); });
  RG.forEach((_, ri) => kinds.forEach(k => wOf(k, ri, true))); RG.forEach((_, ri) => att.forEach(k => wOf(k, ri, false))); // 紅隊一格 8 或 24 件，放得進一個字
  const nW = lay.words.length, nG = RG.length * quiet.length, uses = pairs ? [new Set(pairs.map(p => p[0])), new Set(pairs.map(p => p[1]))] : null;
  const uA = pairs ? [...uses[0]].sort((a, b) => a - b) : S.A.map((_, i) => i), uB = pairs ? [...uses[1]].sort((a, b) => a - b) : S.B.map((_, i) => i), pa = new Map(uA.map((x, i) => [x, i])), pb = new Map(uB.map((x, i) => [x, i]));
  const nc = pairs ? pairs.length : uA.length + uB.length, st = Store(nc, nW, nG), P = pairs ? Int32Array.from(pairs.flatMap(p => [pa.get(p[0]), pb.get(p[1])])) : null, net = L.NET(metric), buf = new Int32Array(1 << 14);
  const rs = new Uint16Array(nc * nM), nr = new Int32Array(nc); // 解除時間，一種型態算完就換成最慢一成
  regimes.forEach(regime => { const ri = RG.indexOf(regime), ds = regime === RG[0] ? probe : L.buildSet(metric, set.seeds, set.rt, regime, true), seen = {}, cnt = {}; nr.fill(0);
    ds.forEach(d => { if (d.quiet && !d.over) cnt[d.quiet + d.sc.id] = (cnt[d.quiet + d.sc.id] || 0) + 1; });
    ds.forEach(d => {
      const v = L.view(d.sc), inc = d.sc.incidents, m = inc.length, g = d.quiet && !d.over ? ri * quiet.length + quiet.indexOf(d.sc.id + d.quiet) : -1, unit = g >= 0 ? 1 / cnt[d.quiet + d.sc.id] : 0, h0 = new Int32Array(m), h1 = new Int32Array(m);
      const iw = inc.map(c => { if (!d.must && !d.attack) return null; const w = wOf(KINDNAME(d, c), ri), k = seen[w] = (seen[w] || 0) + 1; if (k > 31) throw new Error('一個字放不下'); lay.words[w].n = Math.max(lay.words[w].n, k); return [w, k - 1]; });
      const add = (c, iv, len) => { let f = 0; for (let k = 0; k < m; k++) h0[k] = -1;
        for (let q = 0; q < len; q += 2) { const s = iv[q], e = iv[q + 1]; if (e <= HIST) continue; let hit = false; for (let k = 0; k < m; k++) { const I = inc[k]; if (s >= I.onset && s <= I.end + TAIL) { hit = true; if (h0[k] < 0) h0[k] = s; h1[k] = e; } } if (!hit) f++; }
        if (g >= 0 && f) st.fa[c * nG + g] += f * unit;
        if (d.must) for (let k = 0; k < m; k++) { if (h0[k] < 0) { st.miss[c]++; continue; } const r = h1[k] - inc[k].end; rs[c * nM + nr[c]++] = r > 0 ? Math.min(r, 65535) : 0; }
        if (d.must || d.attack) for (let k = 0; k < m; k++) if (h0[k] >= 0) { const I = inc[k]; if (I.kind === 'jump' ? h0[k] - I.onset <= T.jumpAlertMin : I.impact >= 0 && I.impact - h0[k] >= T.minLead) st.bits[c * nW + iw[k][0]] |= 1 << iw[k][1]; }
        if (d.jump) for (let k = 0; k < m; k++) if (h0[k] < 0 || h0[k] - inc[k].onset > T.jumpAlertMin) st.jbad[c * RG.length + ri] = 1; };
      const nt = L.fireAll(v, [net])[0], parts = []; uA.forEach(a => S.A[a].forEach(r => parts.push(r))); const uniq = new Map(); parts.forEach(r => { if (!uniq.has(r)) uniq.set(r, uniq.size); }); const fa = L.fireAll(v, [...uniq.keys()]), fb = L.fireAll(v, uB.map(b => S.B[b]));
      const A = uA.map(a => S.A[a].reduce((u, r) => L.union(u, fa[uniq.get(r)]), nt));
      if (!P) { A.forEach((iv, c) => add(c, iv, iv.length)); fb.forEach((iv, k) => { const u = L.union(nt, iv); add(A.length + k, u, u.length); }); }
      else for (let c = 0; c < nc; c++) { const a = A[P[2 * c]], b = fb[P[2 * c + 1]]; if (!b.length) add(c, a, a.length); else add(c, buf, L.unionInto(a, a.length, b, b.length, buf)); }
      d.sc.series = null;
    });
    for (let c = 0; c < nc; c++) { const l = rs.subarray(c * nM, c * nM + nr[c]).slice().sort(); st.reset[c * RG.length + ri] = l.length ? l[Math.min(l.length - 1, Math.round(0.9 * (l.length - 1)))] : Infinity; } });
  const cells = kinds.concat(att), lists = cells.map(k => lay.words.map((w, i) => w.name === k ? i : -1).filter(i => i >= 0));
  return Object.assign(st, { nc, nW, nG, words: lay.words, quiet, cells, cellWords: lists, nKinds: kinds.length, cellN: lists.map(l => l.reduce((t, i) => t + lay.words[i].n, 0)) });
}
/* 一組候選的成績。和 rowOf 的對帳在 --check */
function stat(R, c) {
  const by = [], o = { cells: R.cells.map((_, k) => R.cellWords[k].map(w => pop(R.bits[c * R.nW + w]))), early: 0 };
  for (let ri = 0; ri < RG.length; ri++) { let e = 0; for (let k = 0; k < R.nKinds; k++) e += o.cells[k][ri]; by.push(e); o.early += e; }
  o.earlyBy = by; o.worst = Math.min(...by); const nq = R.quiet.length; o.faBy = RG.map((_, ri) => Math.max(...R.fa.subarray(c * R.nG + ri * nq, c * R.nG + (ri + 1) * nq))); // 每種型態，誤報最多的那一題
  o.fa = Math.max(...o.faBy); o.faBase = o.faBy[0]; o.faMean = o.faBy.reduce((a, b) => a + b, 0) / RG.length; o.missed = R.miss[c]; o.resetBy = RG.map((_, ri) => R.reset[c * RG.length + ri]); o.reset = Math.max(...o.resetBy);
  o.failsBy = RG.map((_, ri) => [o.resetBy[ri] > T.resetMin && 'M3', R.jbad[c * RG.length + ri] && 'M4'].filter(Boolean).join('+')); o.pass = !o.missed && o.failsBy.every(f => !f); return o;
}

/* ---------- 取捨線：合格的候選裡，沒有別人「誤報不比它多、提早不比它少，而且至少一樣更好」 ---------- */
const cmp = (a, b) => a === b ? 0 : a > b ? 1 : -1;
function frontier(list, y = 'early') { // list：[{ id, s }]。都一樣的只留一個：另一種提早多 → 基準誤報少 → 解除快 → 格子裡排前面
  const y2 = y === 'early' ? 'worst' : 'early', r = x => Math.round(x * 1e4), l = list.filter(c => c.s.pass).sort((a, b) => cmp(r(a.s.fa), r(b.s.fa)) || cmp(b.s[y], a.s[y]) || cmp(b.s[y2], a.s[y2]) || cmp(r(a.s.faBase), r(b.s.faBase)) || cmp(a.s.reset, b.s.reset) || cmp(a.ord, b.ord)), out = [];
  l.forEach(c => { if (!out.length || c.s[y] > out[out.length - 1].s[y]) out.push(c); }); return out;
}
/* 「每一項都不比現在差」：合格、沒漏、提早比較多、最差型態和基準型態的誤報都不比它多、解除不比它慢、盲點表每一格最多少 2 件（誤差） */
const NOISE = { cell: 2, fa: 0.13 };
const asGood = (s, cur) => s.pass && s.early > cur.early && s.fa <= cur.fa + EV && s.faBase <= cur.faBase + EV && s.reset <= cur.reset && s.cells.every((c, k) => c.reduce((a, b) => a + b, 0) >= cur.cells[k].reduce((a, b) => a + b, 0) - NOISE.cell);

/* ---------- 找兩條合起來的線 ---------- */
function search(metric, set, S, one, cur, opt) {
  const { log = () => {}, maxPairs = 250000, maxFa, slack = 1 } = opt, nA = S.A.length, nB = S.B.length, nW = one.nW, nG = one.nG, nq = one.quiet.length, nR = RG.length, nK = one.nKinds;
  const okPart = c => { for (let r = 0; r < nR; r++) if (one.reset[c * nR + r] > T.resetMin) return false; return true; }, A = [], B = []; for (let i = 0; i < nA; i++) if (okPart(i)) A.push(i); for (let i = 0; i < nB; i++) if (okPart(nA + i)) B.push(nA + i); // 自己就解除太慢的，合起來也不會變快
  const cellN = one.cells.length, W = one.words.length, wCell = Int32Array.from(one.words, w => one.cells.indexOf(w.name)), wR = Int32Array.from(one.words, w => w.ri), wS = Uint8Array.from(one.words, w => w.scen ? 1 : 0), curCell = cur.cells.map(c => c.reduce((a, b) => a + b, 0)), need = curCell.map(c => c - NOISE.cell);
  const F = 40, nBin = Math.ceil(maxFa * F) + 2, OB = ['early', 'worst', 'good'], done = new Map(), all = []; // done：精算過的
  const yOf = (o, s) => o === 'worst' ? s.worst : s.early;
  const bestLine = o => { const b = new Int32Array(nBin).fill(-1); all.forEach(c => { if (!c.s.pass || c.s.fa > maxFa + EV || (o === 'good' && !asGood(c.s, cur))) return; const k = Math.round(c.s.fa * F); if (yOf(o, c.s) > b[k]) b[k] = yOf(o, c.s); }); for (let k = 1; k < nBin; k++) if (b[k - 1] > b[k]) b[k] = b[k - 1]; return b; };
  /* 掃整個交叉格子。cb(a, b, 下限, 上限和, 提早, 最差型態提早, 可不可能每一項都不差) */
  const cell = new Int32Array(cellN), reg = new Int32Array(nR);
  function scan(lim, cb) { const bits = one.bits, fa = one.fa;
    for (const a of A) { const ab = a * nW, af = a * nG; for (const b of B) { const bb = b * nW, bf = b * nG; let lo = 0, hi = 0, bad = false; for (let g = 0; g < nG; g++) { const p = fa[af + g], q = fa[bf + g], m = p > q ? p : q; if (m > lo) { lo = m; if (lo * slack > maxFa + EV) { bad = true; break; } } if (p + q > hi) hi = p + q; } if (bad) continue; lo *= slack;
      reg.fill(0); cell.fill(0); let e = 0; for (let w = 0; w < W; w++) { const c = pop(bits[ab + w] | bits[bb + w]); cell[wCell[w]] += c; if (wS[w]) { e += c; reg[wR[w]] += c; } } let wr = 1e9; for (let r = 0; r < nR; r++) if (reg[r] < wr) wr = reg[r];
      const k = Math.round(lo * F); if (lim && e <= lim[0][k] && wr <= lim[1][k] && e <= lim[2][k]) continue;
      let good = e > cur.early && lo <= cur.fa + EV; if (good) { for (let g = 0; g < nq; g++) if (slack * Math.max(fa[af + g], fa[bf + g]) > cur.faBase + EV) { good = false; break; } if (good) for (let c = 0; c < cellN; c++) if (cell[c] < need[c]) { good = false; break; } }
      cb(a, b - nA, lo, hi, e, wr, good); } } }
  const evaluate = pairs => { if (!pairs.length) return; const R = run(metric, set, S, pairs); pairs.forEach((p, c) => { const s = stat(R, c), k = p[0] * nB + p[1]; done.set(k, all.length); all.push({ ord: k, a: p[0], b: p[1], s, lo: p[2], e: p[4] }); }); };
  const stats = { pairs: A.length * B.length, cutA: nA - A.length, cutB: nB - B.length, rounds: [] };
  /* 第一輪：用「誤報相加」估，每 1/40 次一格、三種看法各留提早最多的幾十組 */
  const KEEP = 60, top = OB.map(() => Array.from({ length: nBin }, () => []));
  scan(null, (a, b, lo, hi, e, wr, good) => { const k = Math.min(nBin - 1, Math.round(Math.min(hi, maxFa) * F)); OB.forEach((o, i) => { if (o === 'good' && !good) return; const y = o === 'worst' ? wr * 1000 + e : e * 1000 + wr, l = top[i][k]; if (l.length < KEEP) { l.push([y, a, b, lo, hi, e]); if (l.length === KEEP) l.sort((p, q) => q[0] - p[0]); } else if (y > l[KEEP - 1][0]) { l.pop(); let at = l.length; while (at > 0 && l[at - 1][0] < y) at--; l.splice(at, 0, [y, a, b, lo, hi, e]); } }); });
  const first = new Map(); top.forEach(t => t.forEach(l => l.forEach(q => first.set(q[1] * nB + q[2], [q[1], q[2], q[3], q[4], q[5]])))); (opt.always || []).forEach(p => first.set(p[0] * nB + p[1], [p[0], p[1], 0, 0, 1e9]));
  evaluate([...first.values()]); stats.rounds.push({ exact: first.size }); log(`第 1 輪精算 ${first.size} 組`);
  /* 之後每一輪：最樂觀的樣子還贏得過目前的線的，就精算。太多就先挑離線最遠的 */
  for (let r = 2; r <= (opt.rounds || 4); r++) {
    const lim = OB.map(bestLine), cand = []; let left = 0; const hist = new Int32Array(1000);
    const gain = (lo, hi, e, wr, good) => { const k = Math.round(lo * F), m = Math.min(nBin - 1, Math.round((lo + Math.min(hi, maxFa)) / 2 * F)); if (!(e > lim[0][k] || wr > lim[1][k] || (good && e > lim[2][k]))) return -1; return Math.max(0, 500 + Math.max(e - lim[0][m], 7 * (wr - lim[1][m]), good ? e - lim[2][m] : -500)) | 0; };
    scan(lim, (a, b, lo, hi, e, wr, good) => { const g = gain(lo, hi, e, wr, good); if (g < 0 || done.has(a * nB + b)) return; left++; hist[Math.min(999, g)]++; });
    let cut = 999, t = 0; while (cut > 0 && t + hist[cut] <= maxPairs) t += hist[cut--]; cut++;
    if (left) scan(lim, (a, b, lo, hi, e, wr, good) => { const g = gain(lo, hi, e, wr, good); if (g >= cut && !done.has(a * nB + b)) cand.push([a, b, lo, hi, e]); });
    evaluate(cand); stats.rounds.push({ couldMatter: left, exact: cand.length }); log(`第 ${r} 輪：還有可能的 ${left} 組，精算 ${cand.length} 組`); if (cand.length === left) { if (!left) break; }
  }
  { const lim = OB.map(bestLine); let left = 0, far = 0; scan(lim, (a, b, lo, hi, e, wr, good) => { const k = Math.round(lo * F); if (done.has(a * nB + b) || !(e > lim[0][k] || wr > lim[1][k] || (good && e > lim[2][k]))) return; left++; const m = Math.min(nBin - 1, Math.round((lo + Math.min(hi, maxFa)) / 2 * F)); if (e > lim[0][m] || wr > lim[1][m] || (good && e > lim[2][m])) far++; }); stats.notChecked = left; stats.notCheckedMiddle = far; }
  stats.exact = all.length; stats.earlyAboveBound = all.filter(c => c.s.early > c.e).length; stats.faBelowBound = all.filter(c => c.s.fa < c.lo - 1e-4).length;
  return { all, stats };
}
module.exports = { run, stat, frontier, asGood, search, NOISE, pop, cmp };
