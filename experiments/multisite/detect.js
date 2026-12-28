/* 規則、同儕參考、計分。規則一律輸出「每分鐘有沒有在叫」（0/1），所以「只加不減」可以逐分鐘驗。
 * 站內規則的寫法照 site/engine.js 和 site/extra.js；check.js 會拿引擎原本的 evalRules 逐分鐘對帳。 */
'use strict';
const path = require('path'), fs = require('fs'), G = require('./gen.js'), { E, SNAP } = G, U = E.util, HIST = E.HIST, N = E.N, GAP = E.MERGE_MIN, TAIL = E.TAIL_MIN, LEAD = E.TARGET.minLead;
const SPAN = 4320, MINPTS = 360;
const merged = JSON.parse(fs.readFileSync(path.join(SNAP, 'rules/merged.json'), 'utf8')), SC = { latency: 'latency', queue: 'queue_steady', cpu: 'cpu' };
const tier = (m, t) => merged[SC[m]].filter(r => E.tierOf(r) === t).map(r => ({ method: r.method, params: r.params }));
const PAGE = { latency: tier('latency', 'page'), queue: tier('queue', 'page'), cpu: tier('cpu', 'page') }, NOTE = { latency: [], queue: tier('queue', 'notify'), cpu: [] };
const D1 = 1440, W1 = 10080, W2 = 20160;

/* 一條線的各種算法，算過就留著。base：跟誰比。peer(w)：同儕倍數（沒給就是 1），只有做法 A 和「缺週用同儕補」會用 */
function view(x, base = 'med3', peer = null) {
  const memo = {}, once = (k, f) => memo[k] || (memo[k] = f()), v = { x, base, peer,
    avg: w => once('a' + w, () => U.rollAvg(x, w)), low: w => once('m' + w, () => U.rollMin(x, w)), slope: w => once('s' + w, () => U.rollReg(x, w).slope),
    raw: w => once('r' + w, () => { // 自己的「平常」。前 14 天一律沒有（和引擎一樣，第 15 天才開始打分數）
      const a = v.avg(w), o = new Float64Array(N).fill(NaN), P = base === 'med2p' ? peer(w) : null; for (let i = HIST + w - 1; i < N; i++) { const p = a[i - D1], q = a[i - W1]; o[i] = base === 'd1' ? p : base === 'w1' ? q : base === 'max2' ? Math.max(p, q) : base === 'mean2' ? (p + q) / 2 : Math.max(Math.min(p, q), Math.min(Math.max(p, q), base === 'med2p' ? q * P[i] : a[i - W2])); } return o; }),
    normal: w => once('b' + w, () => { const b = v.raw(w); if (!peer || base === 'med2p') return b; const p = peer(w), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = b[i] * p[i]; return o; }),
    ratio: w => once('q' + w, () => { const a = v.avg(w), b = v.normal(w), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = b[i] > 0 ? a[i] / b[i] : NaN; return o; }),
    z: w => once('z' + w, () => { const a = v.avg(w), b = v.normal(w), d = new Float64Array(N); for (let i = 0; i < N; i++) d[i] = a[i] - b[i]; return zOf(d); }),
    gate: (j, l) => once('g' + j + '|' + l, () => { const r = once('j' + l, () => { const o = new Float64Array(N); for (let i = 1; i < N; i++) o[i] = x[i - 1] > 0 ? x[i] / x[i - 1] : 0; return U.rollMax(o, l); }), o = new Uint8Array(N); for (let i = 0; i < N; i++) o[i] = r[i] < j ? 1 : 0; return o; }) };
  return v;
}
/* 最近 3 天絕對值的中位數（跳過 NaN）。結果和 experiments/both 的 rollMedAbs 一樣，check.js 會比。這裡用一個指針跟著中位數走，比較快 */
function rollMedAbs(d) {
  const o = new Float64Array(N).fill(NaN); let m = 0, i; const v0 = new Float64Array(N); for (i = 0; i < N; i++) if (d[i] === d[i]) v0[m++] = Math.abs(d[i]); if (!m) return o;
  const v = v0.slice(0, m).sort(), rk = new Int32Array(N).fill(-1), used = new Int32Array(m), on = new Uint8Array(m);
  for (i = 0; i < N; i++) if (d[i] === d[i]) { const x = Math.abs(d[i]); let lo = 0, hi = m - 1; while (lo < hi) { const q = (lo + hi) >> 1; if (v[q] < x) lo = q + 1; else hi = q; } rk[i] = lo + used[lo]++; }
  let c = 0, p = 0, below = 0; // below：排在 p 前面、還在視窗裡的有幾個
  for (i = 0; i < N; i++) { let r = rk[i]; if (r >= 0) { on[r] = 1; c++; if (r < p) below++; } if (i >= SPAN && (r = rk[i - SPAN]) >= 0) { on[r] = 0; c--; if (r < p) below--; } if (c < MINPTS) continue;
    const k = (c - 1) >> 1; while (below > k) { p--; if (on[p]) below--; } while (below < k || !on[p]) { if (on[p]) below++; p++; } // p = 第 k 個（從 0 數）
    if (c % 2) o[i] = v[p]; else { let q = p + 1; while (!on[q]) q++; o[i] = (v[p] + v[q]) / 2; } }
  return o;
}
const zOf = d => { const m = rollMedAbs(d), o = new Float64Array(N).fill(NaN); for (let i = HIST; i < N; i++) o[i] = d[i] / (1.4826 * m[i]); return o; };
function fire(v, r) { // 每分鐘有沒有在叫，已經套好 for
  const p = r.params, f = p.forMin || 0, o = new Uint8Array(N); let run = 0, c;
  if (r.method === 'static') { const x = v.x; c = i => x[i] > p.thr; }
  else if (r.method === 'floor_rise') { const w = p.winMin, m = v.low(w); c = i => i >= 2 * w - 1 && m[i] - m[i - w] > p.rise; }
  else if (r.method === 'slope') { const s = v.slope(p.winMin), t = p.perHour / 60; c = i => s[i] > t; }
  else if (r.method === 'ratio_base') { const q = v.ratio(p.winMin); c = i => q[i] > p.ratio; }
  else if (r.method === 'ratio_nojump') { const q = v.ratio(p.winMin), g = v.gate(p.jump, p.lookMin); c = i => q[i] > p.ratio && g[i] === 1; }
  else if (r.method === 'sigma_nojump') { const z = v.z(p.winMin), g = v.gate(p.jump, p.lookMin), h = p.sigma + 1e-9; c = i => z[i] > h && g[i] === 1; }
  else if (r.method === 'ratio_height') { const q = v.ratio(p.winMin), a = v.avg(p.winMin); c = i => (q[i] > p.ratio && a[i] > p.height) || (run > f && q[i] > p.clear); }
  else throw new Error(r.method);
  for (let i = 0; i < N; i++) { if (c(i)) { if (++run > f) o[i] = 1; } else run = 0; } return o;
}
const or = l => { const o = new Uint8Array(N); l.forEach(a => { for (let i = 0; i < N; i++) o[i] |= a[i]; }); return o; };
const fireAll = (v, rules) => or(rules.map(r => fire(v, r)));
function eps(a) { const o = []; let i = HIST; while (i < N) { if (!a[i]) { i++; continue; } let s = i; if (i === HIST) while (s > 0 && a[s - 1]) s--; while (i < N && a[i]) i++; const k = o.length; if (k && s - o[k - 1] <= GAP) o[k - 1] = i; else o.push(s, i); } return o; }
const mergeIv = ls => { const a = []; ls.forEach(l => { for (let i = 0; i < l.length; i += 2) a.push([l[i], l[i + 1]]); }); a.sort((p, q) => p[0] - q[0]); const o = []; a.forEach(([s, e]) => { const k = o.length; if (k && s - o[k - 1] <= GAP) o[k - 1] = Math.max(o[k - 1], e); else o.push(s, e); }); return o; };

/* 同儕：所有站點「各自比自己平常高幾倍」的中間值，自己也算在內。
 * 自己也算，是因為 PromQL 的 quantile without (site) 就是這樣，寫得出來才算數。站點越多，差別越小 */
function median(l) { const n = l.length; for (let i = 1; i < n; i++) { const x = l[i]; let j = i - 1; while (j >= 0 && l[j] > x) { l[j + 1] = l[j]; j--; } l[j + 1] = x; } return n % 2 ? l[n >> 1] : (l[n / 2 - 1] + l[n / 2]) / 2; }
function peersOf(views) { const memo = {}; return (i, w) => memo[w] || (memo[w] = (() => { const o = new Float64Array(N).fill(1), rs = views.map(v => { const a = v.avg(w), b = v.raw(w), r = new Float64Array(N); for (let t = HIST; t < N; t++) r[t] = b[t] > 0 ? a[t] / b[t] : NaN; return r; }), l = []; for (let t = HIST; t < N; t++) { l.length = 0; for (let j = 0; j < rs.length; j++) if (rs[j][t] === rs[j][t]) l.push(rs[j][t]); if (l.length) o[t] = median(l); } return o; })()); }
/* 「這一站跟別站不一樣」：log（自己的倍數 ÷ 同儕倍數），再除以它自己平常抖多大 */
function awayZ(v, P) { const a = v.avg(P.w), b = v.raw(P.w), d = new Float64Array(N).fill(NaN); for (let i = HIST; i < N; i++) if (b[i] > 0 && a[i] > 0) d[i] = Math.log(a[i] / b[i] / P.p[i]); return zOf(d); }
function awayFire(v, z, p) { const o = new Uint8Array(N), g = p.jump ? v.gate(p.jump, p.look) : null; let run = 0; for (let i = HIST; i < N; i++) { if (z[i] > p.h && (!g || g[i])) { if (++run > (p.forMin || 0)) o[i] = 1; } else run = 0; } return o; }
/* 整個服務的一條線：依量加權（Queue 就是相加）、最大 */
/* 真的把所有請求併在一起算的 p95（等於 histogram_quantile 對 sum by (le)）：每個站點是對數常態，寬度 0.6 和引擎一樣，權重＝那一刻的請求量 */
const PHI = (() => { const n = 12001, t = new Float64Array(n); let s = 0; const g = z => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI); for (let i = 1; i < n; i++) { const a = -6 + (i - 1) / 1000, b = a + 0.001; s += (g(a) + g(b)) / 2000; t[i] = s; } return z => { const u = (z + 6) * 1000; if (u <= 0) return 0; if (u >= n - 1) return 1; const k = u | 0; return t[k] + (u - k) * (t[k + 1] - t[k]); }; })();
function histP95(w) { const o = new Float64Array(N), K = w.K, lm = new Float64Array(K), wt = new Float64Array(K); for (let i = 0; i < N; i++) { let V = 0, hi = -Infinity, lo = Infinity; for (let j = 0; j < K; j++) { const l = Math.log(w.x[j][i]); lm[j] = l - 1.645 * 0.6; wt[j] = w.vol[j] * w.T[j][i]; V += wt[j]; if (l > hi) hi = l; if (l < lo) lo = l; } for (let it = 0; it < 16; it++) { const q = (lo + hi) / 2; let c = 0; for (let j = 0; j < K; j++) c += wt[j] * PHI((q - lm[j]) / 0.6); if (c < 0.95 * V) lo = q; else hi = q; } o[i] = Math.exp((lo + hi) / 2); } return o; }
const comb = (w, how) => { if (how === 'hist') return histP95(w); const o = new Float64Array(N), V = w.vol.reduce((a, b) => a + b, 0); for (let i = 0; i < N; i++) { let s = 0, m = -Infinity; for (let j = 0; j < w.K; j++) { const x = w.x[j][i]; s += w.vol[j] * x; if (x > m) m = x; } o[i] = how === 'max' ? m : s / V; } return o; };

/* ---------- 計分 ----------
 * src：告警來源的清單 [{ site: 0..K-1 或 'all', iv, tier }]。每一個來源各自成段，所以多加一條規則不會讓原本的告警「併掉」。
 * 事件：第一次叫 = 被波及的站（或整個服務那條線）最早的一次。有感 = 最早有感的那一站。提早 = 早 15 分鐘以上。
 * 誤報：不屬於任何事件的段。同一站不同來源重疊的算一次。grouped：六個站差不多同時叫的，併成一次（Alertmanager 依告警名稱分組） */
function score(w, ref, src) { // ref：有事故的那個世界（分身要借它的時間）
  const ev = ref.events, out = { ev: [], fa: { page: 0, note: 0 }, faSite: new Array(w.K).fill(0), grouped: { page: 0, note: 0 } };
  const first = ev.map(() => ({ page: null, note: null })), siteFirst = ev.map(e => ({})), lit = ev.map(() => false), fas = { page: {}, note: {} };
  src.forEach(s => { for (let q = 0; q < s.iv.length; q += 2) { const a = s.iv[q], b = s.iv[q + 1]; let hit = false;
    ev.forEach((e, k) => { const c = s.site === 'all' ? e : e.inc[s.site]; if (!c) return; if (a < c.onset && b > c.onset) lit[k] = true; if (a >= c.onset && a <= c.end + TAIL) { hit = true; const f = first[k]; if (f[s.tier] === null || a < f[s.tier]) f[s.tier] = a; if (s.site !== 'all' && !(siteFirst[k][s.site] <= a)) siteFirst[k][s.site] = a; } });
    if (!hit) (fas[s.tier][s.site] = fas[s.tier][s.site] || []).push([a, b]); } });
  ['page', 'note'].forEach(t => { const per = Object.entries(fas[t]).map(([site, l]) => { const m = mergeIv(l.map(x => x)); if (t === 'page' && site !== 'all') out.faSite[site] = m.length / 2; out.fa[t] += m.length / 2; return m; }); out.grouped[t] = mergeIv(per).length / 2; });
  /* 事故開始之後，第一個「正在叫」的分鐘（事故前就亮著的也算）：[叫人, 任一層] 比有感早幾分鐘 */
  const on = e => ['page', 'any'].map(t => { let f = Infinity; src.forEach(s => { if (t === 'page' && s.tier !== 'page') return; const c = s.site === 'all' ? e : e.inc[s.site]; if (!c) return; for (let q = 0; q < s.iv.length; q += 2) if (s.iv[q + 1] > c.onset && s.iv[q] <= c.end + TAIL) { f = Math.min(f, Math.max(c.onset, s.iv[q])); break; } }); return f === Infinity ? null : e.impact - f; });
  ev.forEach((e, k) => { if (e.impact < 0 || e.past) return; const f = first[k], any = f.page === null ? f.note : f.note === null ? f.page : Math.min(f.page, f.note), L = t => t === null ? null : e.impact - t; let sn = 0, sc = 0, se = 0; Object.entries(e.inc).forEach(([i, c]) => { if (c.impact < 0) return; sn++; const a = siteFirst[k][i]; if (a !== undefined) { sc++; if (c.impact - a >= LEAD) se++; } });
    out.ev.push([L(f.page), L(any), lit[k] ? 1 : 0, sn, sc, se, e.impact - e.onset >= LEAD ? 1 : 0, e.onset - HIST].concat(ref.ext ? on(e) : [])); });
  return out;
}
module.exports = { rollMedAbs, G, E, HIST, N, LEAD, TAIL, PAGE, NOTE, view, zOf, fire, fireAll, or, eps, mergeIv, peersOf, awayZ, awayFire, comb, score, median };
