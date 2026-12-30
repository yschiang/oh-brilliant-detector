/* 資料產生器、舊規則、計分：從 _snapshot/（commit 6307ffd 的 experiments/generalize）讀，只包起來，不改檔案。
 * 每一種規則都拆成三塊：平均幾分鐘（W）× 線（line）× 持續（最近 N 分鐘裡有 m 分鐘高過線）。三個家族用同一套程式。 */
'use strict';
const fs = require('fs'), path = require('path'), Module = require('module'), GEN = path.join(__dirname, '_snapshot/experiments/generalize');
/* 雜訊假設：平時錯誤比例的偏離，每分鐘留下多少（phi）。產生器寫死 0.99（記憶約 100 分鐘）。載入時把這一個數字換成變數，檔案不動 */
const NOISE = global.__NOISE = { phi: 0.99 }, file = path.join(GEN, 'lib.js'), src0 = fs.readFileSync(file, 'utf8'), key = "story === 'wander' ? 0.998 : 0.99,"; if (src0.split(key).length !== 2) throw new Error('產生器跟預期的不一樣');
{ const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(GEN); m._compile(src0.replace(key, "story === 'wander' ? 0.998 : global.__NOISE.phi,"), file); m.loaded = true; require.cache[file] = m; }
const L = require(file), R = require(path.join(GEN, 'rules.js')), { N, HIST, DAY } = L, range = L.range, FROM = HIST;
const SETS = { tuning: range(8001, 8012), check: range(8101, 8112), final: range(9501, 9512), special: range(9601, 9612) };
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')), save = (f, o) => fs.writeFileSync(path.join(__dirname, f), JSON.stringify(o));
const memo = (d, k, f) => { const m = d.memo || (d.memo = {}); return m[k] || (m[k] = f()); };
const nan = () => new Float64Array(N).fill(NaN);
/* 最近 W 分鐘的總數（數量），或錯誤 ÷ 請求（比例） */
const val = (d, s, W) => R.sumW(d, s, W), errs = (d, W) => R.sumW(d, 'n', W);
/* 滑動的分位數：過去 14 天（往前挪 1 小時）。同 Prometheus 的線性內插 */
const QS = [0.5, 0.75, 0.9, 0.95, 0.99, 0.999], OFF = 60;
function rollQs(a, span, qs) {
  const out = qs.map(nan), ids = [], s0 = Math.max(0, HIST - span - OFF); for (let i = s0; i < N; i++) if (a[i] === a[i]) ids.push(i); if (!ids.length) return out;
  const srt = Float64Array.from(ids, i => a[i]).sort(); let m = 0; for (let i = 0; i < srt.length; i++) if (!i || srt[i] !== srt[m - 1]) srt[m++] = srt[i]; const v = srt.subarray(0, m), rank = new Int32Array(N), tree = new Int32Array(m + 1); let top = 1; while (top * 2 <= m) top *= 2;
  ids.forEach(i => { let lo = 0, hi = m - 1; const z = a[i]; while (lo < hi) { const h = (lo + hi) >> 1; if (v[h] < z) lo = h + 1; else hi = h; } rank[i] = lo + 1; }); const put = (r, s) => { for (; r <= m; r += r & -r) tree[r] += s; }, kth = k => { let p = 0; for (let b = top; b; b >>= 1) if (p + b <= m && tree[p + b] < k) { p += b; k -= tree[p]; } return v[p]; }; let c = 0;
  for (let i = s0; i + OFF < N; i++) { if (rank[i]) { put(rank[i], 1); c++; } const j = i - span; if (j >= s0 && rank[j]) { put(rank[j], -1); c--; } const t = i + OFF; if (t >= HIST && c >= span / 2) for (let z = 0; z < qs.length; z++) { const h = qs[z] * (c - 1), lo = Math.floor(h + 1e-9), g = h - lo, A = kth(lo + 1); out[z][t] = g > 1e-9 ? A + (kth(lo + 2) - A) * g : A; } }
  return out;
}
/* 14 天裡，每一天（往回數的 24 小時）各取最高，再取第 r 高。r = 1 就是 14 天最高 */
function dayRank(a, days) {
  const M = new Float64Array(N).fill(-Infinity), dq = new Int32Array(N); let h = 0, t = 0; for (let i = 0; i < N; i++) { if (a[i] === a[i]) { while (t > h && a[dq[t - 1]] <= a[i]) t--; dq[t++] = i; } while (t > h && dq[h] <= i - DAY) h++; if (t > h) M[i] = a[dq[h]]; }
  const o = [nan(), nan(), nan()]; for (let i = HIST; i < N; i++) { let x = -Infinity, y = -Infinity, z = -Infinity, c = 0; for (let k = 0; k < days; k++) { const j = i - OFF - k * DAY; if (j < 0) break; const v = M[j]; if (v === -Infinity) continue; c++; if (v > x) { z = y; y = x; x = v; } else if (v > y) { z = y; y = v; } else if (v > z) z = v; } if (c >= days / 2) { o[0][i] = x; if (c > 1) o[1][i] = y; if (c > 2) o[2][i] = z; } } return o;
}
const quants = (d, s, W, D) => memo(d, `Q${s}${W}|${D || ''}`, () => rollQs(val(d, s, W), (D || 14) * DAY, QS)), days = (d, s, W, D) => memo(d, `K${s}${W}|${D || ''}`, () => dayRank(val(d, s, W), D || 14));
/* 線：[種類, 倍數, ...]。條件 = 這一分鐘「高過線」，而且最近 max(W,5) 分鐘至少 min 個錯誤（min 不寫就是 5）
 * k1 k2 k3 = 14 天最高、第二高的一天、第三高的一天；q90 q95 q99 q999 = 分位數；t = 同時段基線（先平均 30 分）；b90 b95 b99 = 分位數和同時段基線兩條都要過；s = 高出幾個 sigma；c = 固定幾個（只給接近 0 的） */
function bits(d, s, W, line, min, D) {
  return memo(d, ['B', s, W, line.join(','), min === undefined ? '' : min, D || ''].join('|'), () => { const o = new Uint8Array(N), v = val(d, s, W), [k, f, g] = line, e = min === undefined ? errs(d, Math.max(W, 5)) : errs(d, W), lo = min === undefined ? 5 : min;
    if (k === 's') { const z = R.zs(d, s, W); for (let i = FROM; i < N; i++) o[i] = z[i] > f + 1e-9 && e[i] >= lo ? 1 : 0; return o; }
    if (k === 'c') { for (let i = FROM; i < N; i++) o[i] = v[i] >= f ? 1 : 0; return o; }
    if (k === 't') { const b = R.norm(d, s, 30), u = s === 'n' ? W : 1; for (let i = FROM; i < N; i++) o[i] = v[i] > f * u * b[i] * (1 + 1e-9) && e[i] >= lo ? 1 : 0; return o; }
    if (k[0] === 'b') { const a = bits(d, s, W, ['q' + k.slice(1), g], min, D), c = bits(d, s, W, ['t', f], min); for (let i = FROM; i < N; i++) o[i] = a[i] & c[i]; return o; }
    const l = k[0] === 'k' ? days(d, s, W, D)[+k[1] - 1] : quants(d, s, W, D)[QS.indexOf(+('0.' + k.slice(1)))]; for (let i = FROM; i < N; i++) o[i] = v[i] > f * l[i] * (1 + 1e-9) && e[i] >= lo ? 1 : 0; return o; });
}
const counts = (b, n) => { const o = new Uint8Array(N); let c = 0; for (let i = FROM; i < N; i++) { c += b[i]; if (i - n >= FROM) c -= b[i - n]; o[i] = c; } return o; };
const runsGe = (c, m) => { const o = []; let st = -1; for (let i = FROM; i < N; i++) { if (c[i] >= m) { if (st < 0) st = i; } else if (st >= 0) { o.push(st, i); st = -1; } } if (st >= 0) o.push(st, N); return o; };
/* 規則 = { W, line, m, n, src: 'e'（數量或比例，任一條）| 'n' | 's', min, D }；舊的寫法 = { old: [...] }；或 { any: [規則, 規則] }。回傳沒有合併的段落 */
const raw = (d, r, s) => memo(d, ['F', s, r.W, r.line.join(','), r.m, r.n, r.min === undefined ? '' : r.min, r.D || ''].join('|'), () => runsGe(memo(d, ['C', s, r.W, r.line.join(','), r.n, r.min === undefined ? '' : r.min, r.D || ''].join('|'), () => counts(bits(d, s, r.W, r.line, r.min, r.D), r.n)), r.m));
const glue = l => { const o = []; for (let i = 0; i < l.length; i += 2) { const k = o.length; if (k && l[i] <= o[k - 1]) { if (l[i + 1] > o[k - 1]) o[k - 1] = l[i + 1]; } else o.push(l[i], l[i + 1]); } return o; };
const both = (a, b) => { const p = []; for (const l of [a, b]) for (let i = 0; i < l.length; i += 2) p.push([l[i], l[i + 1]]); return glue(p.sort((x, y) => x[0] - y[0] || x[1] - y[1]).flat()); };
function fire(d, r) { if (r.old) return R.fireAll(d, r.old); const s = r.src || 'e'; return s === 'e' ? both(raw(d, r, 'n'), raw(d, r, 's')) : raw(d, r, s); }
const early = (first, c, t) => first >= 0 && L.felt(c, 'T' + t) - c.onset - first >= 15 ? 1 : 0;
module.exports = { GEN, L, R, N, HIST, DAY, FROM, OFF, QS, SETS, NOISE, load, save, memo, val, errs, rollQs, dayRank, quants, days, bits, counts, runsGe, both, fire, early, src0 };
