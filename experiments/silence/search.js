/* 搜尋和量測。規則 = 一條靜音計時（或沒有）+ 一條比平常低（或沒有）。格子全部算完，不剪枝。 */
'use strict';
const L = require('./lib.js'), { E, PROFILES, MEMBERS } = L;
const PASS = { fa: 1, reset: E.TARGET.resetMin }; // fa：這個實驗是用「誤報預算 1 次」跑的。產品後來改成 2 次，這裡釘住
const GRID = { bucket: ['global', 'hod', 'how', 'mix'], k: [1, 1.25, 1.5, 2, 3], dMin: [10, 15, 20, 30], base: ['d1', 'w1', 'med3'], W: [15, 30, 45, 60, 90], r: [0.3, 0.4, 0.5, 0.55, 0.6, 0.65, 0.7], F: [5, 10, 15, 20, 30] };
const cross = (g, keys) => keys.reduce((a, k) => a.flatMap(o => g[k].map(v => Object.assign({}, o, { [k]: v }))), [{}]);
const TIMERS = g => cross(g, ['bucket', 'k', 'dMin']), LOWS = g => cross(g, ['base', 'W', 'r', 'F']);
const show = r => [r.t && (r.t.D ? `0 筆 ${r.t.D} 分` : `計時 ${r.t.bucket} k${r.t.k} 下限${r.t.dMin}`), r.l && `低 ${r.l.base} W${r.l.W} r${r.l.r} F${r.l.F}`].filter(Boolean).join(' ＋ ') || '（沒有規則）';

/* 每一組資料、每個單條設定的告警區間。stats 是這個系統的乾淨歷史 */
const timerOf = (d, stats, t, runs) => t ? L.timerIv(d.x, t.D ? L.flatD(t.D) : L.suggestD(stats, t), d.from, d.to, runs) : [];
const lowOf = (d, l) => l ? L.lowIv(L.lowPrep(d.x, l.W, l.base, d.from, d.to), l.r, l.F, d.from) : [];
const ivOf = (d, rule) => L.union(timerOf(d, d.stats, rule.t), lowOf(d, rule.l));
function singles(d, timers, lows) {
  const runs = L.zeroRuns(d.x, d.from, d.to), prep = {};
  const T = timers.map(t => Int32Array.from(timerOf(d, d.stats, t, runs)));
  const W = lows.map(l => { const k = l.base + l.W, q = prep[k] || (prep[k] = L.lowPrep(d.x, l.W, l.base, d.from, d.to)); return Int32Array.from(L.lowIv(q, l.r, l.F, d.from)); });
  return { T, W };
}

/* 把每組分數收成 S1–S4。分組只看一次（layout），之後每個候選重用。
 * S1：好抓 + 普通的攻擊，期限內叫到幾次。S2：每一題誘餌和正常 × 每個型態各算每 14 天誤報，看最差。faNH = 不算「放假一天」那題的最差（有給假日表的情況）。
 * S3：每個型態各算「事件結束到告警熄掉」的最慢一成，看最差。S4：從開始到叫，中位和最慢一成（沒叫 = 無限大）。clk：從期限起算點量，只給慢慢掉那題參考 */
function layout(ds) {
  const pfs = [...new Set(ds.map(d => d.pf))], cells = [], key = new Map(), days = [];
  const cell = ds.map(d => { if (!d.quiet) return -1; const k = d.pf + '|' + d.member + '|' + d.lv; if (!key.has(k)) { key.set(k, cells.length); cells.push({ pf: pfs.indexOf(d.pf), name: d.member + '|' + d.lv, hol: d.member === 'holiday' }); days.push(0); } const c = key.get(k); days[c] += (d.to - d.from) / L.DAY; return c; });
  return { pfs, pf: ds.map(d => pfs.indexOf(d.pf)), cells, cell, days, must: ds.map(d => d.must) };
}
function measure(ds, scores, lay) {
  lay = lay || layout(ds);
  const P = lay.pfs.map(() => ({ ok: 0, n: 0, fa: 0, faWhere: '', faNH: 0, reset: [], det: [] })), fa = new Float64Array(lay.cells.length), all = [];
  for (let i = 0; i < ds.length; i++) {
    const s = scores[i], c = lay.cell[i]; if (c >= 0) fa[c] += s.fa;
    if (lay.must[i]) { const p = P[lay.pf[i]]; for (const x of s.inc) { p.n++; if (x.ok) p.ok++; p.det.push(x.detect); all.push(x.detect); if (x.reset !== null) p.reset.push(x.reset); } }
  }
  lay.cells.forEach((c, i) => { const v = fa[i] / lay.days[i] * 14, p = P[c.pf]; if (v > p.fa + 1e-9) { p.fa = v; p.faWhere = c.name; } if (!c.hol && v > p.faNH) p.faNH = v; });
  const by = {}; P.forEach((p, i) => { const d = Float64Array.from(p.det).sort(); by[lay.pfs[i]] = finish({ ok: p.ok, n: p.n, fa: p.fa, faWhere: p.faWhere, faNH: p.faNH, reset: p.reset.length ? L.pct(p.reset, 0.9) : null, med: at(d, 0.5), p90: at(d, 0.9) }); });
  return { joint: join(by, all), by };
}
const at = (d, p) => d.length ? d[Math.min(d.length - 1, Math.max(0, Math.round(p * (d.length - 1))))] : null;
function finish(m) {
  m.fails = []; if (m.ok < m.n) m.fails.push('S1'); if (m.fa > PASS.fa + 1e-9) m.fails.push('S2'); if (m.reset === null || m.reset > PASS.reset) m.fails.push('S3');
  m.excess = (m.ok < m.n ? (m.n - m.ok) / m.n : 0) + Math.max(0, m.fa - PASS.fa) / PASS.fa + (m.reset === null ? 1 : Math.max(0, m.reset - PASS.reset) / PASS.reset); return m;
}
const noHoliday = m => finish(Object.assign({}, m, { fa: m.faNH, faWhere: '（不算假日）' })); // 有給假日表時的看法：放假一天那題不算
function join(by, det) { const o = { ok: 0, n: 0, fa: -1, faWhere: '', faNH: 0, reset: -1 }; Object.keys(by).forEach(k => { const p = by[k]; o.ok += p.ok; o.n += p.n; if (p.fa > o.fa) { o.fa = p.fa; o.faWhere = k + '|' + p.faWhere; } if (p.faNH > o.faNH) o.faNH = p.faNH; if (p.reset === null) o.reset = null; else if (o.reset !== null && p.reset > o.reset) o.reset = p.reset; }); const d = Float64Array.from(det).sort(); o.med = at(d, 0.5); o.p90 = at(d, 0.9); return finish(o); }

/* 全部組合算一次。回傳 [{ t, l, m }]，t、l 是編號，-1 = 沒有 */
function searchAll(ds, timers, lows) {
  const S = ds.map(d => singles(d, timers, lows)), use = ds.map((d, i) => i).filter(i => ds[i].must || ds[i].quiet), sub = use.map(i => ds[i]), lay = layout(sub), out = [], none = [];
  for (let t = -1; t < timers.length; t++) for (let l = -1; l < lows.length; l++) {
    if (t < 0 && l < 0) continue;
    out.push({ t, l, m: measure(sub, use.map(i => L.scoreIv(ds[i], L.union(t < 0 ? none : S[i].T[t], l < 0 ? none : S[i].W[l]))), lay) });
  }
  return out;
}
/* 排名：過關線都過的在前 → 最慢一成快的在前，差 2%（至少 1 分鐘）內算平手 → 規則少 → 鄰居可行比例 */
function rank(cands, timers, lows, pick) {
  const g = c => pick(c.m), map = new Map(cands.map(c => [c.t + ',' + c.l, c])), n = c => (c.t >= 0) + (c.l >= 0);
  const ok = cands.filter(c => !g(c).fails.length).sort((a, b) => cmpInf(g(a).p90, g(b).p90) || cmpInf(g(a).med, g(b).med)), feasible = ok.length;
  const nb = c => neighbours(c, timers, lows).map(k => map.get(k)).filter(Boolean), share = c => { const a = nb(c); return a.length ? a.filter(x => !g(x).fails.length).length / a.length : 0; };
  if (!feasible) return { feasible, nb, share, order: cands.slice().sort((a, b) => g(a).fails.length - g(b).fails.length || g(a).excess - g(b).excess || cmpInf(g(a).p90, g(b).p90)) };
  ok.forEach(c => { c.sh = share(c); }); const order = [];
  while (ok.length) { const best = g(ok[0]).p90, tol = Math.max(1, best * 0.02); let k = 1; while (k < ok.length && g(ok[k]).p90 - best <= tol) k++; order.push(...ok.splice(0, k).sort((a, b) => n(a) - n(b) || b.sh - a.sh || g(a).p90 - g(b).p90 || g(a).med - g(b).med)); }
  return { feasible, nb, share, order };
}
/* 沒有一組全過時的實用挑法：誤報和解除先過（S2、S3），再抓最多（S1），再比快。nh = 假日不算誤報 */
function budget(cands, pick, nh) {
  const ok = cands.filter(c => { const m = pick(c.m); return (nh ? m.faNH : m.fa) <= PASS.fa + 1e-9 && m.reset !== null && m.reset <= PASS.reset; });
  return ok.sort((a, b) => { const x = pick(a.m), y = pick(b.m); return y.ok - x.ok || cmpInf(x.p90, y.p90) || cmpInf(x.med, y.med) || ((a.t >= 0) + (a.l >= 0)) - ((b.t >= 0) + (b.l >= 0)); });
}
const cmpInf = (a, b) => a === b ? 0 : a < b ? -1 : 1;
function neighbours(c, timers, lows) { // 數字參數動一格。分格方式和基準沒有大小順序，不算鄰居
  const o = [], step = (list, i, keys, f) => keys.forEach(k => { const vals = [...new Set(list.map(x => x[k]))].sort((a, b) => a - b), at = vals.indexOf(list[i][k]); [-1, 1].forEach(s => { const v = vals[at + s]; if (v === undefined) return; f(list.findIndex(x => Object.keys(x).every(q => x[q] === (q === k ? v : list[i][q])))); }); });
  if (c.t >= 0) step(timers, c.t, ['k', 'dMin'], j => o.push(j + ',' + c.l)); if (c.l >= 0) step(lows, c.l, ['W', 'r', 'F'], j => o.push(c.t + ',' + j)); return o;
}
/* 一組固定的規則，逐格明細 */
function detail(ds, scores) {
  const o = {}; ds.forEach((d, i) => { [d.member + '|' + d.lv + '|' + d.pf, d.member + '|' + d.lv + '|all'].forEach(k => { const c = o[k] = o[k] || { ok: 0, n: 0, fa: 0, days: 0, det: [], clk: [], reset: [], called: 0 }; c.fa += scores[i].fa; c.days += (d.to - d.from) / L.DAY; scores[i].inc.forEach(s => { c.n++; if (s.ok) c.ok++; if (s.detect < Infinity) c.called++; c.det.push(s.detect); c.clk.push(s.clock); if (s.reset !== null) c.reset.push(s.reset); }); }); });
  Object.keys(o).forEach(k => { const c = o[k]; o[k] = { ok: c.ok, n: c.n, called: c.called, fa: +(c.fa / c.days * 14).toFixed(3), med: L.pct(c.det, 0.5), p90: L.pct(c.det, 0.9), clockP90: L.pct(c.clk, 0.9), reset: L.pct(c.reset, 0.9) }; }); return o;
}
const evalOn = (ds, rule) => ds.map(d => L.scoreIv(d, ivOf(d, rule)));
function readout(ds, rule) { const s = evalOn(ds, rule), ix = ds.map((d, i) => i).filter(i => ds[i].must || ds[i].quiet); return Object.assign(measure(ix.map(i => ds[i]), ix.map(i => s[i])), { cells: detail(ds, s) }); }

/* 主實驗的資料：型態 × seeds × 隊員 × 強度。單數 seed 沒有固定維修，雙數有（每週 2 小時）；「固定維修」那一題一定有 */
function buildMain(seeds) {
  const out = [];
  PROFILES.forEach(pf => seeds.forEach(seed => {
    const cache = {}, get = m => cache[m] || (cache[m] = (() => { const b = L.baseSeries(pf, seed, { sys: seed, maintMin: m }); return { b, stats: L.quietStats(b.x, 0, L.HIST) }; })());
    MEMBERS.forEach(m => m.levels.forEach((_, lv) => { const g = get(m.maint ? m.maint[lv] : seed % 2 ? 0 : 120), d = L.build(g.b, m, lv, seed); d.stats = g.stats; d.maintBg = g.b.planned.length > 0; out.push(d); }));
  }));
  return out;
}
module.exports = { L, PASS, GRID, TIMERS, LOWS, show, ivOf, measure, searchAll, rank, budget, noHoliday, neighbours, layout, singles, detail, evalOn, readout, buildMain, finish };
