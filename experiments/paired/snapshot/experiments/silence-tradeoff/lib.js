/* 「貼地／沒聲音」取捨實驗的零件。資料、紅隊、規則、定義全部從 ../silence 讀（只讀不改），這裡只多三樣：
 * 1. 快的計分：兩份告警區間邊併邊算，不配置物件。run.js --check 會拿引擎對帳。
 * 2. 取捨線：S3 要過，再畫「誤報」對「及時抓到」，抽稀到最多 8 點。
 * 3. 讀資料：每種攻擊 × 強度 × 流量型態、碰巧、本來就亮著、臨時維修、完全正常。
 */
'use strict';
const S = require('../silence/search.js'), { L } = S, { PROFILES, MEMBERS, DEADLINE } = L, { E } = L;
const ATT = MEMBERS.filter(m => m.type === 'attack').map(m => m.id), QUIET = MEMBERS.filter(m => m.type === 'decoy' || m.type === 'normal').flatMap(m => m.levels.map((_, lv) => m.id + '|' + lv));
const HOL = QUIET.map(q => q.startsWith('holiday')), NONE = new Int32Array(0), NOT = 65535; // NOT = 沒叫
const FAM = { D1: '手訂靜音計時', D2: '靜音計時，全週一個數字', D3: '靜音計時，分時段', D4: '比平常低', D5: '靜音計時加比平常低' };
const RESET_MAX = E.TARGET.resetMin;

/* ---------- 格子 ---------- */
const cross = (g, keys) => keys.reduce((a, k) => a.flatMap(o => g[k].map(v => Object.assign({}, o, { [k]: v }))), [{}]);
const BASE_GRID = Object.assign({ D: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 90, 120, 150] }, JSON.parse(JSON.stringify(S.GRID))); // D：上次 --hand 掃過的手訂分鐘數
const LADDER = { D: [3, 4], k: [0.5, 0.75, 4, 5], dMin: [5, 7, 45, 60], W: [5, 10, 120, 180], r: [0.1, 0.2, 0.8, 0.9], F: [0, 2, 45, 60] }; // 踩到邊才往外放，一次一階
const OF = { D: ['D1'], k: ['D2', 'D3', 'D5'], dMin: ['D2', 'D3', 'D5'], W: ['D4', 'D5'], r: ['D4', 'D5'], F: ['D4', 'D5'] };
function space(g) { return { timers: cross(g, ['bucket', 'k', 'dMin']), lows: cross(g, ['base', 'W', 'r', 'F']), hands: g.D.map(D => ({ D })) }; }
/* 候選編號：前面是 (計時 + 1) × (比平常低 + 1) 的方陣（0 = 沒有），後面接 D1 */
function ruleOf(sp, c) { const nl = sp.lows.length + 1, sq = (sp.timers.length + 1) * nl; if (c >= sq) return { t: sp.hands[c - sq], l: null }; const t = Math.floor(c / nl), l = c % nl; return { t: t ? sp.timers[t - 1] : null, l: l ? sp.lows[l - 1] : null }; }
const famOf = r => r.t && r.t.D ? 'D1' : r.t && r.l ? 'D5' : r.l ? 'D4' : r.t.bucket === 'global' ? 'D2' : 'D3';
const count = sp => (sp.timers.length + 1) * (sp.lows.length + 1) + sp.hands.length;

/* ---------- 快的計分 ---------- */
const OUT = { fa: 0, first: new Int32Array(4), last: new Int32Array(4), lit: new Uint8Array(4) };
function fast(a, b, inc) { // a、b：各自排好、併好的 [開始, 結束)。結果放 OUT
  const na = a.length, nb = b.length, n = inc.length; let i = 0, j = 0, s = -1, e = -1, fa = 0;
  for (let k = 0; k < n; k++) { OUT.first[k] = -1; OUT.last[k] = -1; OUT.lit[k] = 0; }
  for (;;) {
    let ps, pe; const more = i < na || j < nb;
    if (more) { if (j >= nb || (i < na && a[i] <= b[j])) { ps = a[i]; pe = a[i + 1]; i += 2; } else { ps = b[j]; pe = b[j + 1]; j += 2; } if (s >= 0 && ps - e <= E.MERGE_MIN) { if (pe > e) e = pe; continue; } }
    if (s >= 0) { let hit = false; for (let k = 0; k < n; k++) { const c = inc[k]; if (s >= c.onset && s <= c.end + E.TAIL_MIN) { hit = true; if (OUT.first[k] < 0) OUT.first[k] = s; OUT.last[k] = e; } else if (s < c.onset && e > c.onset) OUT.lit[k] = 1; } if (!hit) fa++; }
    if (!more) break; s = ps; e = pe;
  }
  OUT.fa = fa; return OUT;
}
function p90(buf, n) { const s = buf.subarray(0, n).slice().sort(); return s[Math.min(n - 1, Math.round(0.9 * (n - 1)))]; }

/* 一種流量型態 × 全部候選（只有調參資料會用到）。ok：4 攻擊 × 2 強度；fa：13 題誘餌與正常；det：每次事故幾分鐘叫 */
function sweepType(pf, seeds, g, out) {
  const sp = space(g), nl = sp.lows.length + 1, nt = sp.timers.length + 1, C = count(sp), all = sp.timers.concat(sp.hands), ds = build(seeds, [pf]).filter(d => d.must || d.quiet), nInc = seeds.length * 2 * 8, rst = new Uint16Array(C * nInc), rn = new Uint16Array(C); let base = 0;
  ds.forEach(d => {
    const { T, W } = S.singles(d, all, sp.lows), inc = d.incidents, nI = inc.length, cell = d.must ? ATT.indexOf(d.member) * 2 + d.lv : QUIET.indexOf(d.member + '|' + d.lv);
    const one = (c, a, b) => { const o = fast(a, b, inc); if (!d.must) { out.fa[c * 13 + cell] += o.fa; return; }
      for (let k = 0; k < nI; k++) { const f = o.first[k]; out.det[c * nInc + base + k] = f < 0 ? NOT : f - inc[k].onset; if (f >= 0) { if (f <= inc[k].clock + DEADLINE) out.ok[c * 8 + cell]++; rst[c * nInc + rn[c]++] = Math.max(0, o.last[k] - inc[k].end); } } };
    for (let t = 0; t < nt; t++) { const a = t ? T[t - 1] : NONE; for (let l = 0; l < nl; l++) one(t * nl + l, a, l ? W[l - 1] : NONE); }
    sp.hands.forEach((_, h) => one(nt * nl + h, T[nt - 1 + h], NONE));
    if (d.must) base += nI;
  });
  for (let c = 0; c < C; c++) out.reset[c] = rn[c] ? p90(rst.subarray(c * nInc, (c + 1) * nInc), rn[c]) : NOT;
}

/* ---------- 資料 ---------- */
function build(seeds, pfs) { // 同 search.js 的 buildMain，多兩樣：可以只做幾種型態；攻擊那幾組留一份「拿掉攻擊」的資料（bare），量碰巧用
  const out = [];
  (pfs || PROFILES).forEach(pf => seeds.forEach(seed => {
    const cache = {}, get = m => cache[m] || (cache[m] = (() => { const b = L.baseSeries(pf, seed, { sys: seed, maintMin: m }); return { b, stats: L.quietStats(b.x, 0, L.HIST) }; })());
    MEMBERS.forEach(m => m.levels.forEach((_, lv) => { const g = get(m.maint ? m.maint[lv] : seed % 2 ? 0 : 120), d = L.build(g.b, m, lv, seed); d.stats = g.stats; d.maintBg = g.b.planned.length > 0; if (d.incidents.length) d.bare = { x: g.b.x, from: d.from, to: d.to, stats: g.stats }; out.push(d); }));
  }));
  return out;
}

/* ---------- 取捨線 ---------- */
/* 把每種型態的成績合成每個候選一行。fa = 最差的題 × 型態，faH = 同上但不算「放假一天」 */
function joinAll(C, seeds, per) {
  const ok = new Uint16Array(C), fa = new Float64Array(C), faH = new Float64Array(C), pass = new Uint8Array(C), n = seeds.length;
  for (let c = 0; c < C; c++) { let k = 0, a = 0, h = 0, r = 0; for (const p of per) { for (let q = 0; q < 8; q++) k += p.ok[c * 8 + q]; for (let q = 0; q < 13; q++) { const v = p.fa[c * 13 + q]; if (v > a) a = v; if (!HOL[q] && v > h) h = v; } if (p.reset[c] > r) r = p.reset[c]; } ok[c] = k; fa[c] = a / n; faH[c] = h / n; pass[c] = r <= RESET_MAX ? 1 : 0; } // 每組正好 14 天，所以除以種子數就是每 14 天幾次。NOT（從沒叫過）> 30，算沒過
  return { ok, fa, faH, pass };
}
/* 線：誤報由少到多，抓到的要嚴格變多。一樣的（誤報、抓到都一樣）照上次的規矩：最慢一成快 → 中位快 → 規則少 → 編號小 */
function frontier(ids, ok, x, speed, nRules) {
  const s = ids.slice().sort((a, b) => x[a] - x[b] || ok[b] - ok[a]), line = []; let best = -1;
  for (let i = 0; i < s.length;) { let j = i; while (j < s.length && x[s[j]] === x[s[i]] && ok[s[j]] === ok[s[i]]) j++; if (ok[s[i]] > best) { best = ok[s[i]]; const tie = s.slice(i, j).map(c => ({ c, sp: speed(c) })).sort((p, q) => p.sp[1] - q.sp[1] || p.sp[0] - q.sp[0] || nRules(p.c) - nRules(q.c) || p.c - q.c); line.push({ c: tie[0].c, ties: tie.length }); } i = j; }
  return line;
}
/* 抽稀：兩頭一定留，中間挑「階梯圖底下的面積」留下最多的那幾點（動態規劃，精確解）。這樣彎的地方會被留下來。橫軸用 log(1 + 誤報)，免得誤報很多的那頭吃掉全部的點 */
function thinLine(line, x, ok, max) {
  const c = line.map(p => p.c), n = c.length; if (n <= max) return c;
  const u = c.map(i => Math.log1p(x[i])), v = c.map(i => ok[i] - ok[c[0]]), best = Array.from({ length: max }, () => Array(n).fill(-1)), from = best.map(r => r.slice()); best[0][0] = 0;
  for (let k = 1; k < max; k++) for (let j = k; j < n; j++) for (let i = k - 1; i < j; i++) if (best[k - 1][i] >= 0) { const w = best[k - 1][i] + (u[j] - u[i]) * v[i]; if (w > best[k][j] + 1e-12) { best[k][j] = w; from[k][j] = i; } }
  const out = []; for (let k = max - 1, j = n - 1; k >= 0; j = from[k][j], k--) out.unshift(c[j]); return out;
}

/* ---------- 一條規則在一批資料的完整成績 ---------- */
const ivs = (d, stats, r) => [r.t ? L.timerIv(d.x, r.t.D ? L.flatD(r.t.D) : L.suggestD(stats, r.t), d.from, d.to) : NONE, r.l ? L.lowIv(L.lowPrep(d.x, r.l.W, r.l.base, d.from, d.to), r.l.r, r.l.F, d.from) : NONE];
const zero = n => Array(n).fill(0), at = (a, p) => { if (!a.length) return null; const v = L.pct(a, p); return v === undefined ? null : v; };
function readout(ds, rule) {
  const P = PROFILES.length, must = [], hard = [], rst = PROFILES.map(() => []), detA = ATT.map(() => [[], [], []]), detP = PROFILES.map(() => []);
  const o = { cell: ATT.map(() => [zero(P), zero(P), zero(P)]), nCell: ATT.map(() => [zero(P), zero(P), zero(P)]), called: ATT.map(() => zero(3)), chance: ATT.map(() => zero(3)), luckyHit: ATT.map(() => zero(3)), lit: ATT.map(() => zero(3)), faCell: PROFILES.map(() => zero(QUIET.length)), alarmMin: PROFILES.map(() => zero(QUIET.length)), faOnAttack: zero(P), surprise: { n: zero(P), in60: zero(P), called: zero(P), det: [], fa: zero(P) } }, days = PROFILES.map(() => zero(QUIET.length)), attDays = zero(P);
  ds.forEach(d => {
    const p = PROFILES.indexOf(d.pf), [a, b] = ivs(d, d.stats, rule), f = fast(a, b, d.incidents), D = (d.to - d.from) / L.DAY;
    if (d.quiet) { const q = QUIET.indexOf(d.member + '|' + d.lv); o.faCell[p][q] += f.fa; days[p][q] += D; const u = L.union(Array.from(a), Array.from(b)); for (let i = 0; i < u.length; i += 2) o.alarmMin[p][q] += u[i + 1] - u[i]; return; }
    const res = d.incidents.map((c, k) => ({ det: f.first[k] < 0 ? Infinity : f.first[k] - c.onset, ok: f.first[k] >= 0 && f.first[k] <= c.clock + DEADLINE, reset: f.first[k] < 0 ? null : Math.max(0, f.last[k] - c.end), lit: f.lit[k] })), fa = f.fa;
    if (d.type === 'extra') { res.forEach(r => { o.surprise.n[p]++; if (r.ok) o.surprise.in60[p]++; if (r.det < Infinity) o.surprise.called[p]++; o.surprise.det.push(r.det); }); return; }
    const A = ATT.indexOf(d.member), v = d.lv, [a0, b0] = ivs(d.bare, d.stats, rule), g = fast(a0, b0, d.incidents), luck = d.incidents.map((c, k) => g.first[k] >= 0 && g.first[k] <= c.clock + DEADLINE);
    o.faOnAttack[p] += fa; attDays[p] += D;
    res.forEach((r, k) => { o.nCell[A][v][p]++; if (r.ok) o.cell[A][v][p]++; if (r.det < Infinity) o.called[A][v]++; if (luck[k]) o.chance[A][v]++; if (luck[k] && r.ok) o.luckyHit[A][v]++; if (r.lit) o.lit[A][v]++; detA[A][v].push(r.det); if (d.must) { must.push(r.det); detP[p].push(r.det); if (r.reset !== null) rst[p].push(r.reset); } else hard.push(r.det); });
  });
  const sum = a => a.reduce((s, v) => s + v, 0), F = o.faCell.map((r, p) => r.map((v, q) => v / days[p][q] * 14)), worst = nh => { let b = [-1, 0, 0]; F.forEach((r, p) => r.forEach((v, q) => { if (!(nh && HOL[q]) && v > b[0] + 1e-9) b = [v, p, q]; })); return { v: b[0], where: PROFILES[b[1]] + '|' + QUIET[b[2]] }; }, list = nh => F.map(r => r.filter((_, q) => !(nh && HOL[q]))), mean = a => sum(a) / a.length;
  const okOf = (vs, p) => sum(ATT.map((_, A) => sum(vs.map(v => p === undefined ? sum(o.cell[A][v]) : o.cell[A][v][p])))), nOf = vs => sum(ATT.map((_, A) => sum(vs.map(v => sum(o.nCell[A][v]))))), tot = (M, vs) => sum(M.map(r => sum(vs.map(v => r[v])))), resetBy = rst.map(a => at(a, 0.9));
  return { ok: okOf([0, 1]), n: nOf([0, 1]), okHard: okOf([2]), nHard: nOf([2]), fa: worst(false).v, faWhere: worst(false).where, faH: worst(true).v, faHWhere: worst(true).where, faMean: mean(F.flat()), faHMean: mean(list(true).flat()),
    faType: F.map(r => Math.max(...r)), faHType: list(true).map(r => Math.max(...r)), faTypeMean: F.map(mean), faHTypeMean: list(true).map(mean), faNormal: F.map(r => r[QUIET.indexOf('normal|0')]), faMaint: F.map(r => Math.max(...r.filter((_, q) => QUIET[q].startsWith('maint')))), faHoliday: F.map(r => Math.max(...r.filter((_, q) => HOL[q]))), faOnAttack: o.faOnAttack.map((v, p) => v / attDays[p] * 14),
    alarmMin: o.alarmMin.map((r, p) => r.map((v, q) => +(v / days[p][q] * 14).toFixed(1))),
    reset: resetBy.includes(null) ? null : Math.max(...resetBy), resetBy, med: at(must, 0.5), p90: at(must, 0.9), medHard: at(hard, 0.5), p90Hard: at(hard, 0.9), detAttack: detA.map(r => r.map(a => [at(a, 0.5), at(a, 0.9)])), detType: detP.map(a => [at(a, 0.5), at(a, 0.9)]),
    byAttack: o.cell.map(r => r.map(sum)), byType: PROFILES.map((_, p) => okOf([0, 1], p)), byTypeHard: PROFILES.map((_, p) => okOf([2], p)), cell: o.cell, nCell: o.nCell, called: o.called,
    chance: { must: tot(o.chance, [0, 1]), mustInCaught: tot(o.luckyHit, [0, 1]), hard: tot(o.chance, [2]), hardInCaught: tot(o.luckyHit, [2]), by: o.chance }, lit: { must: tot(o.lit, [0, 1]), hard: tot(o.lit, [2]) },
    surprise: { n: sum(o.surprise.n), in60: sum(o.surprise.in60), called: sum(o.surprise.called), by: o.surprise.in60, med: at(o.surprise.det, 0.5) } };
}

module.exports = { S, L, E, ATT, QUIET, HOL, FAM, NOT, NONE, RESET_MAX, BASE_GRID, LADDER, OF, space, ruleOf, famOf, count, fast, ivs, sweepType, build, joinAll, frontier, thinLine, readout, PROFILES, MEMBERS, DEADLINE };
