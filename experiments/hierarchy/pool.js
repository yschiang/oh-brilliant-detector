/* 「請求很少」更嚴的一版：中間層的 p95，直接從孩子自己的那幾筆請求算（同一批請求，不是另外再抽一次）。
 * 每一分鐘、每一個最細的單位有 n 筆請求（平均 240 × 量 × 流量）。只需要最慢的那 5% 左右：由大到小一筆一筆產生，孩子的 p95 和合起來的 p95 用同一批。
 * 亂數用（種子、哪一條、第幾分鐘、第幾筆）直接算出來，所以有沒有事故、別的單位怎樣，都不會改到自己的亂數。
 * require('./pool.js').on() 之後，analyse.js 的 quiet 和 analyse 就換成這一版（只有 Latency）。analyse.js 本身沒有改 */
'use strict';
const A = require('./analyse.js'), G = A.G, { HIST, N } = A, P95 = 1.645, SIG = 0.6;
const mix = h => { h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0; };
const uni = (s, t, j) => (mix(mix(s ^ Math.imul(t + 1, 0x9e3779b1)) ^ Math.imul(j + 1, 0x7f4a7c15)) + 0.5) / 4294967296;
function count(s, t, m) { if (m > 40) return Math.max(0, Math.round(m + Math.sqrt(m) * Math.sqrt(-2 * Math.log(uni(s, t, 900001))) * Math.cos(2 * Math.PI * uni(s, t, 900002)))); const L = Math.exp(-m); let k = 0, p = uni(s, t, 900001); while (p > L) { k++; p *= uni(s, t, 900001 + k); } return k; }
function probit(p) { const f = q => ((((-7.784894002430293e-3 * q - 3.223964580411365e-1) * q - 2.400758277161838) * q - 2.549732539343734) * q + 4.374664141464968) * q + 2.938163982698783, g = q => (((7.784695709041462e-3 * q + 3.224671290700398e-1) * q + 2.445134137142996) * q + 3.754408661907416) * q + 1; if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(Math.max(p, 1e-12))); return f(q) / g(q); } if (p > 0.97575) { const q = Math.sqrt(-2 * Math.log(Math.max(1 - p, 1e-12))); return -f(q) / g(q); }
  const q = p - 0.5, r = q * q; return (((((-39.69683028665376 * r + 220.9460984245205) * r - 275.9285104469687) * r + 138.357751867269) * r - 30.66479806614716) * r + 2.506628277459239) * q / (((((-54.47609879822406 * r + 161.5858368580409) * r - 155.6989798598866) * r + 66.80131188771972) * r - 13.28068155288572) * r + 1); }
/* x0：孩子還沒抽樣的 p95；T：流量；vol：量。回傳孩子抽樣後的線和合起來的線 */
function pooled(x0, T, vol, seeds) { const K = x0.length, x = x0.map(() => new Float64Array(N)), Z = new Float64Array(N), buf = x0.map(() => []), lu = new Float64Array(K), n = new Int32Array(K), at = new Int32Array(K);
  const next = (i, t) => { const j = buf[i].length; lu[i] += Math.log(uni(seeds[i], t, j)) / (n[i] - j); buf[i].push(x0[i][t] * Math.exp(SIG * (probit(Math.exp(lu[i])) - P95))); };
  for (let t = 0; t < N; t++) { let tot = 0; for (let i = 0; i < K; i++) { n[i] = count(seeds[i], t, 240 * vol[i] * T[i][t]); tot += n[i]; buf[i].length = 0; lu[i] = 0; at[i] = 0; const r = n[i] - Math.ceil(0.95 * n[i]); while (n[i] && buf[i].length <= r) next(i, t); x[i][t] = n[i] ? buf[i][r] : NaN; }
    if (!tot) { Z[t] = NaN; continue; } let r = tot - Math.ceil(0.95 * tot), v = NaN; for (; r >= 0; r--) { let b = -1; for (let i = 0; i < K; i++) { if (at[i] >= n[i]) continue; if (at[i] >= buf[i].length) next(i, t); if (b < 0 || buf[i][at[i]] > buf[b][at[b]]) b = i; } v = buf[b][at[b]++]; } Z[t] = v; }
  return { x, Z }; }
const highest = xs => { const o = new Float64Array(N); for (let t = 0; t < N; t++) { let h = -Infinity; for (const x of xs) if (x[t] > h) h = x[t]; o[t] = h === -Infinity ? NaN : h; } return o; };
function build(b, m, x0s, T) { const k = b.S.mids[m].leaves, r = pooled(k.map(i => x0s[i]), k.map(i => T[i]), k.map(i => b.leaves[i].vol), k.map(i => G.u32('h-pool', b.seed, i))); return { kids: k, x: r.x, s: k.length === 1 ? { A: r.x[0], X: r.x[0] } : { A: r.Z, X: highest(r.x) } }; }
const keep = { quiet: A.quiet, analyse: A.analyse }; let memo = null;
function quiet(metric, shape, coup, seed, opt = {}) { if (metric !== 'latency') return keep.quiet(metric, shape, coup, seed, opt); const key = [shape, coup, seed].join(); if (memo && memo.key === key) return memo.q; const b = G.base(metric, shape, coup, seed, { few: true }), T = b.leaves.map(l => l.T), x0 = b.leaves.map((_, i) => A.leafOnly(b, i).x0), xs = [], mid = [];
  b.S.mids.forEach((_, m) => { const r = build(b, m, x0, T); r.kids.forEach((i, c) => { xs[i] = r.x[c]; }); mid[m] = A.midOf(r.s, metric); }); const q = { b, T, xs, x0, leaf: xs.map(x => A.leafOf(x, metric)), mid }; memo = { key, q }; return q; }
function analyse(q, w, opt = {}) { if (!q.x0) return keep.analyse(q, w, opt); const x0 = w.leaves.map((l, i) => l.changed ? l.x.x0 : q.x0[i]), xs = q.xs.slice(), leaf = q.leaf.slice(), mid = q.mid.slice();
  q.b.S.mids.forEach((M, m) => { if (!M.leaves.some(i => w.leaves[i].changed)) return; const r = build(q.b, m, x0, w.T); r.kids.forEach((i, c) => { if (!w.leaves[i].changed) return; xs[i] = r.x[c]; leaf[i] = A.leafOf(r.x[c], 'latency'); }); mid[m] = A.midOf(r.s, 'latency'); }); return { b: q.b, T: w.T, xs, leaf, mid }; }
module.exports = { on() { A.quiet = quiet; A.analyse = analyse; }, pooled, uni };
/* node -r ./pool.js tune.js 9001-9012 …（POOLTUNE=檔名）：用原本的 tune.js，在這種資料上挑 Latency 的參數。挑完 Latency 就停 */
if (process.env.POOLTUNE) { module.exports.on(); const say = console.log; console.log = (...a) => { if (typeof a[0] === 'string' && a[0][0] === '{') { require('fs').writeFileSync(process.env.POOLTUNE, a[0]); process.exit(0); } say(...a); }; }
