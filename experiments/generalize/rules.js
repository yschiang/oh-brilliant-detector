/* 規則：每一種回傳「一直成立的段落」，再套 for、併起來、計分。段落 = [開始, 結束, ...]。
 * 新做法原有的手法，結果要和引擎逐分鐘一樣（check.js 對）。 */
'use strict';
const L = require('./lib.js'), { E, U, N, HIST, DAY, WEEK } = L, FROM = HIST - 200;
const memo = (d, k, f) => { const m = d.memo || (d.memo = {}); return m[k] || (m[k] = f()); };
function nanAvg(a, w) { const o = new Float64Array(N).fill(NaN); let s = 0, c = 0; for (let i = 0; i < N; i++) { if (a[i] === a[i]) { s += a[i]; c++; } if (i >= w && a[i - w] === a[i - w]) { s -= a[i - w]; c--; } if (i >= w - 1 && c) o[i] = s / c; } return o; }
/* 第 14 天剛滿的那幾十分鐘，兩週前的平均還沒湊滿。引擎：不算。這裡：用剩下兩次，和 Prometheus 一樣。STRICT.until 調成 HIST + 60 就和引擎一樣，check.js 用它量差多少 */
const STRICT = { until: 0 };
function usual(a) { const o = new Float64Array(N).fill(NaN); for (let i = 2 * WEEK; i < N; i++) { const u = a[i - DAY], v = a[i - WEEK], w = a[i - 2 * WEEK]; if (u === u && v === v && w === w) o[i] = Math.max(Math.min(u, v), Math.min(Math.max(u, v), w)); else if (i >= STRICT.until) { const l = [u, v, w].filter(z => z === z); if (l.length) o[i] = l.reduce((s, z) => s + z, 0) / l.length; } } return o; } // 缺一次就用剩下兩次的平均，和 Prometheus 的 quantile 一樣
/* 序列：n = 錯誤數（主線）、s = 錯誤 ÷ 請求 */
const x = d => d.sc.series.main;
const avg = (d, src, w) => memo(d, 'a' + src + w, () => src === 'n' ? nanAvg(x(d), w) : (() => { const a = avg(d, 'n', w), q = memo(d, 'q' + w, () => nanAvg(d.q, w)), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = q[i] > 0 ? a[i] / q[i] : NaN; return o; })());
const norm = (d, src, w) => memo(d, 'b' + src + w, () => usual(avg(d, src, w)));
const ratio = (d, src, w) => memo(d, 'r' + src + w, () => { const a = avg(d, src, w), b = norm(d, src, w), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = b[i] > 0 ? a[i] / b[i] : NaN; return o; });
const above = (d, src, w) => memo(d, 'd' + src + w, () => { const a = avg(d, src, w), b = norm(d, src, w), o = new Float64Array(N); for (let i = 0; i < N; i++) { o[i] = a[i] - b[i]; if (Math.abs(o[i]) < 1e-9 * Math.abs(b[i])) o[i] = 0; } return o; });
/* sigma：最近 3 天「和平常的差」絕對值的中位數 × 1.4826。滑動的排序陣列，只在第 14 天以後才有值 */
function rollQuant(a, span, q, off, from, minPts) { return rollQuants(a, span, [q], off, from, minPts)[0]; }
function rollQuants(a, span, qs, off, from, minPts) { // 最近 span 點的分位數，跳過 NaN，線性內插（同 Prometheus）。off：往前挪幾分鐘。用名次樹，每分鐘只動兩個
  const out = qs.map(() => new Float64Array(N).fill(NaN)), ids = []; for (let i = Math.max(0, from - span - off); i < N; i++) if (a[i] === a[i]) ids.push(i); const m = ids.length; if (!m) return out;
  const v = Float64Array.from(ids, i => a[i]).sort(), rank = new Int32Array(N), tree = new Int32Array(m + 1); let top = 1; while (top * 2 <= m) top *= 2; ids.forEach(i => { let lo = 0, hi = m - 1; const z = a[i]; while (lo < hi) { const h = (lo + hi) >> 1; if (v[h] < z) lo = h + 1; else hi = h; } rank[i] = lo + 1; });
  const put = (r, s) => { for (; r <= m; r += r & -r) tree[r] += s; }, kth = k => { let p = 0; for (let b = top; b; b >>= 1) if (p + b <= m && tree[p + b] < k) { p += b; k -= tree[p]; } return v[p]; }; let c = 0;
  for (let i = Math.max(0, from - span - off); i + off < N; i++) { if (rank[i]) { put(rank[i], 1); c++; } const j = i - span; if (j >= 0 && rank[j]) { put(rank[j], -1); c--; } const t = i + off; if (t >= from && c >= minPts) for (let z = 0; z < qs.length; z++) { const h = qs[z] * (c - 1), lo = Math.floor(h), g = h - lo, A = kth(lo + 1); out[z][t] = g > 0 ? A + (kth(lo + 2) - A) * g : A; } }
  return out;
}
const sigma = (d, src, w) => memo(d, 'S' + src + w, () => { const o = rollQuant(above(d, src, w).map(Math.abs), 4320, 0.5, 0, HIST, 360); for (let i = 0; i < N; i++) o[i] *= 1.4826; return o; });
const zs = (d, src, w) => memo(d, 'z' + src + w, () => { const a = above(d, src, w), s = sigma(d, src, w), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = a[i] / s[i]; return o; });
const jumps = (d, look) => memo(d, 'j' + look, () => { const v = x(d), r = new Float64Array(N); for (let i = 1; i < N; i++) r[i] = v[i - 1] > 0 ? v[i] / v[i - 1] : 0; return U.rollMax(r, look); });
/* 新形式的材料 */
const sumW = (d, src, w) => memo(d, 's' + src + w, () => { if (src === 'h') { const h = Float64Array.from(x(d), v => v > 0 ? 1 : 0), a = U.rollAvg(h, w); return a.map(v => Math.round(v * w)); } if (src === 's') return avg(d, 's', w); return U.rollAvg(x(d), w).map(v => Math.round(v * w)); }); // h = 有錯的分鐘數
const OFF = 60, QS = [0.99, 0.999, 1], quantW = (d, src, w, q, days) => memo(d, 'q' + src + w + (days || ''), () => rollQuants(sumW(d, src, w), (days || 14) * DAY, QS, OFF, HIST, (days || 14) * DAY / 2))[QS.indexOf(q)]; // days：只有 promtool 的測試用短一點的歷史。平常 14 天。自己的歷史：最近 14 天，往前挪 1 小時，免得事故自己把線墊高

const sameHour = (d, src, w, rank) => memo(d, 'hh' + src + w + '|' + rank, () => { const s = sumW(d, src, w), m = U.rollMax(Float64Array.from(s, v => v === v ? v : -1), 61), o = new Float64Array(N).fill(NaN), l = new Float64Array(14); for (let i = FROM; i < N; i++) { let c = 0; for (let k = 1; k <= 14; k++) { const v = m[i - DAY * k + 30]; if (v >= 0) l[c++] = v; } if (c >= rank + 5) { let a = -1, b = -1; for (let k = 0; k < c; k++) if (l[k] > a) { b = a; a = l[k]; } else if (l[k] > b) b = l[k]; o[i] = rank === 1 ? a : b; } } return o; });
function runs(on) { const o = []; let st = -1; for (let i = FROM; i < N; i++) { if (on(i)) { if (st < 0) st = i; } else if (st >= 0) { o.push(st, i); st = -1; } } if (st >= 0) o.push(st, N); return o; }
const over = (v, t) => { const o = []; let st = -1; for (let i = FROM; i < N; i++) { if (v[i] > t) { if (st < 0) st = i; } else if (st >= 0) { o.push(st, i); st = -1; } } if (st >= 0) o.push(st, N); return o; };
const M = { // 每一種回傳條件成立的段落（還沒套 for）
  static: (d, p) => over(x(d), p.thr),
  ratio_base: (d, p) => over(ratio(d, 'n', p.winMin), p.ratio),
  ratio_nojump: (d, p) => { const r = ratio(d, 'n', p.winMin), j = jumps(d, p.lookMin); return runs(i => r[i] > p.ratio && j[i] < p.jump); },
  sigma_nojump: (d, p) => { const z = zs(d, 'n', p.winMin), j = jumps(d, p.lookMin), h = p.sigma + 1e-9; return runs(i => z[i] > h && j[i] < p.jump); },
  floor_rise: (d, p) => { const m = memo(d, 'm' + p.winMin, () => U.rollMin(x(d), p.winMin)); return runs(i => m[i] - m[i - p.winMin] > p.rise); },
  slope: (d, p) => over(memo(d, 'l' + p.winMin, () => U.rollReg(x(d), p.winMin).slope), p.perHour / 60),
  // 以下是這次加的
  hmax: (d, p) => { const a = avg(d, 'n', p.W), t = p.k * memo(d, 'hm' + p.W, () => { let m = 0; for (let i = p.W - 1; i < HIST; i++) m = Math.max(m, a[i]); return m; }); return over(a, t); }, // 固定門檻的對照：前 14 天最高的那一次，再乘 k，之後不變
  cr: (d, p) => over(ratio(d, 'n', p.W), p.r), cs: (d, p) => over(zs(d, 'n', p.W), p.h + 1e-9),           // 錯誤數：幾倍、幾個 sigma
  rr: (d, p) => over(ratio(d, 's', p.W), p.r), rs: (d, p) => over(zs(d, 's', p.W), p.h + 1e-9),           // 錯誤 ÷ 請求：幾倍、幾個 sigma
  fs: (d, p) => over(avg(d, 's', p.W), p.thr),                                                         // 錯誤 ÷ 請求：固定的線
  wq: (d, p) => { const s = sumW(d, 'n', p.W), q = quantW(d, 'n', p.W, p.Q, p.D); return runs(i => s[i] > p.k * q[i] && s[i] >= p.m); }, // 一段時間的總數，比自己歷史的高點
  hh: (d, p) => { const s = sumW(d, p.src, p.W), t = sameHour(d, p.src, p.W, p.rank), c = sumW(d, 'n', p.W); return runs(i => s[i] > p.k * t[i] && c[i] >= p.m); }, // 比「同一個時段」的歷史高點：過去 14 天，每天同一時間前後 30 分鐘的最高，取第 rank 高
  me: (d, p) => { const s = sumW(d, 'h', p.W), q = p.Q ? quantW(d, 'h', p.W, p.Q, p.D) : null; return runs(i => s[i] >= p.n && !(q && !(s[i] > q[i]))); },            // 一段時間裡，有錯的分鐘數
  sq: (d, p) => { const s = sumW(d, 's', p.W), q = quantW(d, 's', p.W, p.Q, p.D), c = sumW(d, 'n', p.W); return runs(i => s[i] > p.k * q[i] && c[i] >= p.m); }  // 錯誤 ÷ 請求，比自己歷史的高點
};
const keyOf = r => r.method + JSON.stringify(r.params);
function hold(rs, f) { const o = []; for (let q = 0; q < rs.length; q += 2) if (rs[q + 1] - rs[q] > f) o.push(rs[q] + f, rs[q + 1]); return o; }
function merge(l) { const o = []; for (let q = 0; q < l.length; q += 2) { const k = o.length; if (k && l[q] - o[k - 1] <= E.MERGE_MIN) { if (l[q + 1] > o[k - 1]) o[k - 1] = l[q + 1]; } else o.push(l[q], l[q + 1]); } return o; }
function height(d, p) { const r = ratio(d, 'n', p.winMin), a = avg(d, 'n', p.winMin), f = p.forMin || 0, o = []; let run = 0, st = 0; for (let i = FROM; i < N; i++) { if ((r[i] > p.ratio && a[i] > p.height) || (run > f && r[i] > p.clear)) { if (++run === f + 1) st = i; } else { if (run > f) o.push(st, i); run = 0; } } if (run > f) o.push(st, N); return o; }
function fire(d, r) { const p = r.params, f = p.forMin || p.F || 0; if (r.method === 'ratio_height') return memo(d, 'F' + keyOf(r), () => merge(height(d, p))); const q = Object.assign({}, p); delete q.forMin; delete q.F; return merge(hold(memo(d, 'C' + r.method + JSON.stringify(q), () => M[r.method](d, p)), f)); }
function union(a, b) { if (!a.length) return b; if (!b.length) return a; const l = []; let i = 0, j = 0; while (i < a.length || j < b.length) if (j >= b.length || (i < a.length && a[i] <= b[j])) { l.push(a[i], a[i + 1]); i += 2; } else { l.push(b[j], b[j + 1]); j += 2; } return merge(l); }
const fireAll = (d, rules) => rules.reduce((o, r) => union(o, fire(d, r)), []);
/* 計分，同 Engine.score：每件事故第一次叫在開始後幾分鐘（-1 = 沒叫）；其他算誤報 */
function score(sc, iv) { const first = sc.incidents.map(() => -1), last = sc.incidents.map(() => -1); let fa = 0; const at = []; for (let q = 0; q < iv.length; q += 2) { if (iv[q + 1] <= HIST) continue; let hit = -1; sc.incidents.forEach((c, k) => { if (iv[q] >= c.onset && iv[q] <= c.end + E.TAIL_MIN) { hit = k; if (first[k] < 0) first[k] = iv[q] - c.onset; last[k] = iv[q + 1] - c.end; } }); if (hit < 0) { fa++; at.push(iv[q]); } } return { first, last, fa, at }; }
/* 碰巧：拿掉事故的同一組資料，隨便挑一段一樣長的時間，剛好有告警在裡面「提早」開始的機會 */
function chance(bgIv, c, impact) { const D = impact - 15 - c.onset; if (D < 0) return 0; const lo = HIST + 720, hi = N - 1 - D, st = []; for (let q = 0; q < bgIv.length; q += 2) if (bgIv[q] >= lo) st.push(bgIv[q]); if (!st.length || hi <= lo) return 0; let cov = 0, reach = lo; st.forEach(s => { const a = Math.max(reach, s - D), b = Math.min(hi, s + 1); if (b > a) { cov += b - a; reach = b; } }); return cov / (hi - lo); }
/* 照極限換算：引擎標了 rel: 'limit' 的參數（門檻、高度、谷底高多少、每小時漲多少）乘上 新極限 ÷ 原本的極限。沒有極限的序列：靠極限的規則拿掉，高度當 0 */
const SIM = { queue_steady: 5000, queue_zigzag: 5000, memory: 98, cpu: 92, latency: 30 };
function fit(rules, from, limit) { const k = limit ? limit / SIM[from] : null; return E.ofTier(rules, 'page').map(r => { const p = Object.assign({}, r.params), rel = (E.METHODS[r.method].params || []).filter(z => z.rel === 'limit').map(z => z.k).filter(z => typeof p[z] === 'number'); if (!limit) { if (r.method === 'ratio_height') p.height = 0; else if (rel.length) return null; } else rel.forEach(z => { p[z] = +(p[z] * k).toPrecision(6); }); delete p.base; return { method: r.method, params: p }; }).filter(Boolean); }
const twin = d => d.b.twin && d.b.twin.x === d.b.x ? d.b.twin.d : (d.b.twin = { x: d.b.x, d: { sc: L.mkSc(d.kind, d.sc.limit, d.b.x, [], []), q: d.b.q, b: d.b } }).d;
module.exports = { STRICT, fire, fireAll, union, merge, score, chance, fit, twin, keyOf, avg, ratio, zs, sigma, sumW, quantW, norm, rollQuant, M, SIM, x };
