/* 「持續偏高」這一族規則，加上三個候選共用的計分。
 * 資料、舊規則、計分都從 _snapshot/（commit 6307ffd 的 experiments/generalize）讀，只包起來，不改。 */
'use strict';
const fs = require('fs'), path = require('path'), GEN = path.join(__dirname, '_snapshot/experiments/generalize');
const L = require(path.join(GEN, 'lib.js')), R = require(path.join(GEN, 'rules.js')), G = require(path.join(GEN, 'grid.js')), { N, HIST, DAY } = L, FROM = HIST - 200;
const range = L.range, SETS = { tuning: range(8001, 8012), check: range(8101, 8112), final: range(8401, 8412), special: range(8501, 8512) };
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')), save = (f, o) => fs.writeFileSync(path.join(__dirname, f), JSON.stringify(o));
const memo = (d, k, f) => { const m = d.memo || (d.memo = {}); return m[k] || (m[k] = f()); };
/* 每一分鐘先平均 A 分鐘，再跟線比。線有三種：
 *  q  = 自己過去 14 天（往前挪 1 小時）每分鐘數字的分位數 z
 *  t  = 這個時段的平常（昨天、上週、兩週前同一時間，取中間；先平均 B 分鐘）× z
 *       q 可以再乘一個倍數 k。b = q 和 t 兩條線都要高過（y = 時段那條的倍數）
 *  f  = 固定的數字。平常就有錯的：調參資料的分位數 z，按 1%、10% 兩種服務各一個（fixed.json）；幾乎是 0 的：z 本身 */
const OFF = 60, QS = { err: [0.5, 0.75, 0.9, 0.95, 0.98, 0.99], zero: [0.5, 0.75, 0.9, 0.95, 0.99] };
let FIX = null; const fixed = () => FIX || (FIX = fs.existsSync(path.join(__dirname, 'fixed.json')) ? load('fixed.json') : {});
const val = (d, src, A) => memo(d, 'v' + src + A, () => { const o = R.avg(d, src, A); if (src === 's') return o; return o.map(v => Math.round(v * A) / A); }); // 數量：抹掉滑動加總的小數誤差
const quants = (d, src, A, D) => memo(d, 'Q' + src + A + (D || ''), () => { const q = QS[d.sc.id === 'zero' ? 'zero' : 'err'], v = val(d, src, A); return rollQs(v, (D || 14) * DAY, q); });
function rollQs(a, span, qs) { // 同 rules.js 的 rollQuants（那支沒有輸出多個分位數的版本）：最近 span 點、跳過缺值、線性內插；一次算好幾個 q
  const out = qs.map(() => new Float64Array(N).fill(NaN)), ids = [], from = HIST, off = OFF, s0 = Math.max(0, from - span - off); for (let i = s0; i < N; i++) if (a[i] === a[i]) ids.push(i); if (!ids.length) return out;
  const srt = Float64Array.from(ids, i => a[i]).sort(); let m = 0; for (let i = 0; i < srt.length; i++) if (!i || srt[i] !== srt[m - 1]) srt[m++] = srt[i]; const v = srt.subarray(0, m), rank = new Int32Array(N), tree = new Int32Array(m + 1); let top = 1; while (top * 2 <= m) top *= 2;
  ids.forEach(i => { let lo = 0, hi = m - 1; const z = a[i]; while (lo < hi) { const h = (lo + hi) >> 1; if (v[h] < z) lo = h + 1; else hi = h; } rank[i] = lo + 1; }); const put = (r, s) => { for (; r <= m; r += r & -r) tree[r] += s; }, kth = k => { let p = 0; for (let b = top; b; b >>= 1) if (p + b <= m && tree[p + b] < k) { p += b; k -= tree[p]; } return v[p]; }; let c = 0;
  for (let i = s0; i + off < N; i++) { if (rank[i]) { put(rank[i], 1); c++; } const j = i - span; if (j >= s0 && rank[j]) { put(rank[j], -1); c--; } const t = i + off; if (t >= from && c >= span / 2) for (let z = 0; z < qs.length; z++) { const h = qs[z] * (c - 1), lo = Math.floor(h + 1e-9), g = h - lo, A = kth(lo + 1); out[z][t] = g > 1e-9 ? A + (kth(lo + 2) - A) * g : A; } }
  return out;
}
const cache = (l, k, f) => l[k] || (l[k] = f());
/* 每一分鐘是不是「高過線」：0/1 */
function bits(d, p) {
  return memo(d, ['b', p.src, p.A, p.line, p.z, p.k || '', p.y || '', p.B || '', p.D || ''].join('|'), () => { const v = val(d, p.src, p.A), o = new Uint8Array(N);
    if (p.line === 'q') { const kind = d.sc.id === 'zero' ? 'zero' : 'err', l = quants(d, p.src, p.A, p.D)[QS[kind].indexOf(p.z)]; for (let i = FROM; i < N; i++) o[i] = v[i] > (p.k || 1) * l[i] * (1 + 1e-9) ? 1 : 0; }
    else if (p.line === 'b') { const a = bits(d, Object.assign({}, p, { line: 'q', B: undefined, y: undefined })), c = bits(d, { src: p.src, A: p.A, line: 't', z: p.y, B: p.B }); for (let i = FROM; i < N; i++) o[i] = a[i] & c[i]; }
    else if (p.line === 't') { const l = R.norm(d, p.src, p.B); for (let i = FROM; i < N; i++) o[i] = v[i] > p.z * l[i] * (1 + 1e-9) ? 1 : 0; }
    else { const t = d.sc.id === 'zero' ? p.z : fixed()[[p.src, p.A, d.share !== undefined && d.share !== null ? d.share : d.b.share, p.z].join('|')]; if (t === undefined) throw new Error('沒有固定的線 ' + JSON.stringify(p)); for (let i = HIST; i < N; i++) o[i] = v[i] > t ? 1 : 0; } return o; });
}
const counts = (d, p) => memo(d, ['c', p.src, p.A, p.line, p.z, p.k || '', p.y || '', p.B || '', p.D || '', p.N].join('|'), () => { const b = bits(d, p), o = new Uint8Array(N); let c = 0; for (let i = FROM; i < N; i++) { c += b[i]; if (i - p.N >= FROM) c -= b[i - p.N]; o[i] = c; } return o; });
const runsGe = (c, m) => { const o = []; let st = -1; for (let i = FROM; i < N; i++) { if (c[i] >= m) { if (st < 0) st = i; } else if (st >= 0) { o.push(st, i); st = -1; } } if (st >= 0) o.push(st, N); return o; };
R.M.mn = (d, p) => runsGe(counts(d, p), p.m); // 最近 N 分鐘裡，有 m 分鐘以上高過線
const early = (first, c, t) => first >= 0 && L.felt(c, 'T' + t) - c.onset - first >= 15 ? 1 : 0;
const chanceAt = (bg, c, t) => R.chance(bg, c, L.felt(c, 'T' + t));
module.exports = { GEN, L, R, G, N, HIST, DAY, FROM, SETS, QS, load, save, memo, val, quants, rollQs, bits, counts, runsGe, early, chanceAt, fixed, setFixed: o => { FIX = o; } };
