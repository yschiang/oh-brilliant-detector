/* 一個世界 → 每一條線、每一種規則，什麼時候在叫。規則和計算都用 multisite/detect.js 的（沒有另外寫）。
 * 最細的一層：P＝新做法（叫人），N＝新做法（通知，只有 Queue），S＝多加一條慢的，Wsib／Wfleet＝多加一條「跟別人不一樣」
 * 中間層：A＝合起來的線（Queue 相加÷極限相加；Latency 所有請求併在一起的 p95；CPU 用掉的÷全部的），X＝每一分鐘最高的那個孩子；T＝A 自己調過參數，S＝A 多加一條慢的 */
'use strict';
const fs = require('fs'), path = require('path'), { D, MS } = require('./env.js'), G = require('./gen.js'), { HIST, N } = D, LEAD = 15, TAIL = D.TAIL;
const PF = path.join(__dirname, 'params.json'), PARAMS = fs.existsSync(PF) ? JSON.parse(fs.readFileSync(PF, 'utf8')) : {}, AWAY = JSON.parse(fs.readFileSync(path.join(MS, 'params.json'), 'utf8')).away;
const ABOVE = { ratio: 1.1, z: 3 }; // 「比自己平常高」的兩種寫法：高 10%、高 3 個 sigma

/* 有缺資料（NaN）的線：視窗裡有幾點就用幾點，和 PromQL 的 avg_over_time、min_over_time 一樣。給 multisite 的 fire 用的介面 */
function gapView(x, base = 'med3') { const memo = {}, once = (k, f) => memo[k] || (memo[k] = f()), D1 = 1440, W1 = 10080, fil = () => new Float64Array(N).fill(NaN);
  const v = { x, base, avg: w => once('a' + w, () => { const o = fil(); let s = 0, n = 0; for (let i = 0; i < N; i++) { if (x[i] === x[i]) { s += x[i]; n++; } if (i >= w && x[i - w] === x[i - w]) { s -= x[i - w]; n--; } if (n && i >= w - 1) o[i] = s / n; } return o; }),
    low: w => once('m' + w, () => { const o = fil(), q = []; let h = 0; for (let i = 0; i < N; i++) { if (x[i] === x[i]) { while (q.length > h && x[q[q.length - 1]] >= x[i]) q.pop(); q.push(i); } while (h < q.length && q[h] <= i - w) h++; if (h < q.length && i >= w - 1) o[i] = x[q[h]]; } return o; }),
    slope: w => once('s' + w, () => { const o = fil(); for (let i = w - 1; i < N; i++) { let n = 0, sx = 0, sy = 0, xx = 0, xy = 0; for (let j = i - w + 1; j <= i; j++) if (x[j] === x[j]) { const u = j - i; n++; sx += u; sy += x[j]; xx += u * u; xy += u * x[j]; } if (n > 1) o[i] = (n * xy - sx * sy) / (n * xx - sx * sx); } return o; }),
    raw: w => once('r' + w, () => { const a = v.avg(w), o = fil(); for (let i = HIST + w - 1; i < N; i++) { const l = (base === 'w1' ? [a[i - W1]] : base === 'mean2' ? [a[i - D1], a[i - W1]] : [a[i - D1], a[i - W1], a[i - 2 * W1]]).filter(z => z === z).sort((p, q) => p - q), n = l.length; if (n) o[i] = base === 'mean2' ? l.reduce((p, q) => p + q, 0) / n : n % 2 ? l[n >> 1] : (l[n / 2 - 1] + l[n / 2]) / 2; } return o; }),
    normal: w => v.raw(w), ratio: w => once('q' + w, () => { const a = v.avg(w), b = v.raw(w), o = fil(); for (let i = 0; i < N; i++) if (b[i] > 0) o[i] = a[i] / b[i]; return o; }),
    z: w => once('z' + w, () => { const a = v.avg(w), b = v.raw(w), d = new Float64Array(N); for (let i = 0; i < N; i++) d[i] = a[i] - b[i]; return D.zOf(d); }),
    gate: (j, l) => once('g' + j + '|' + l, () => { const o = new Uint8Array(N); let last = -1e9; for (let i = 1; i < N; i++) { if (x[i] / x[i - 1] >= j) last = i; o[i] = i - last >= l ? 1 : 0; } return o; }) }; return v; }
const hasGap = x => { for (let i = 0; i < N; i++) if (x[i] !== x[i]) return true; return false; }, viewOf = (x, base) => hasGap(x) ? gapView(x, base) : D.view(x, base);

/* 把孩子併成一條線。xs：孩子的線；vol：量（Queue 的權重是極限＝量×k，CPU 是核心數＝量×k） */
function midSeries(metric, b, m, xs, T) { const kids = b.S.mids[m].leaves, sub = { K: kids.length, x: kids.map(i => xs[i]), vol: kids.map(i => b.leaves[i].vol * (metric === 'latency' ? 1 : b.leaves[i].k)), T: kids.map(i => T[i]) };
  if (kids.length === 1) return { A: sub.x[0], X: sub.x[0] };
  if (b.few) { const vol = sub.vol.reduce((a, z) => a + z, 0), t = Object.assign({}, sub, { x: sub.x.map(x => x.x0) }), X = new Float64Array(N); for (let i = 0; i < N; i++) { let h = -Infinity; sub.x.forEach(x => { if (x[i] > h) h = x[i]; }); X[i] = h === -Infinity ? NaN : h; } return { A: G.sampled(D.comb(t, 'hist'), vol, i => { let s = 0; for (let j = 0; j < kids.length; j++) s += sub.vol[j] * sub.T[j][i]; return s / vol; }, G.u32('h-fewmid', b.seed, m)), X }; }
  return { A: D.comb(sub, metric === 'latency' ? 'hist' : 'avg'), X: D.comb(sub, 'max') }; }

const pageOf = (v, m) => D.fireAll(v, D.PAGE[m]);
function leafOf(x, metric, base) { const v = viewOf(x, base), o = { x, P: pageOf(v, metric) }; if (D.NOTE[metric].length) o.N = D.fireAll(v, D.NOTE[metric]); const S = PARAMS.slowLeaf && PARAMS.slowLeaf[metric]; if (S) o.S = D.fireAll(v, S); o.view = v; return o; }
function midOf(s, metric, base) { const v = viewOf(s.A, base), u = viewOf(s.X, base), o = { A: pageOf(v, metric), X: pageOf(u, metric) }; if (D.NOTE[metric].length) { o.NA = D.fireAll(v, D.NOTE[metric]); } const T = PARAMS.mid && PARAMS.mid[metric], S = PARAMS.slowMid && PARAMS.slowMid[metric]; if (T) o.T = D.fireAll(v, T); if (S) o.S = D.fireAll(v, S); o.view = v; o.viewX = u; return o; }

/* 沒事的世界，留著重用 */
const baseMemo = new Map();
function quiet(metric, shape, coup, seed, opt = {}) { const key = [metric, shape, coup, seed, opt.base || '', opt.sharedBlip ? 1 : 0, opt.few ? 1 : 0].join(); if (baseMemo.has(key)) return baseMemo.get(key);
  const b = G.base(metric, shape, coup, seed, opt), T = b.leaves.map(l => l.T), xs = b.leaves.map((l, i) => { const w = leafOnly(b, i); return w; });
  const leaf = xs.map(x => leafOf(x, metric, opt.base)), mid = b.S.mids.map((_, m) => midOf(midSeries(metric, b, m, xs, T), metric, opt.base)), q = { b, T, xs, leaf, mid };
  baseMemo.clear(); baseMemo.set(key, q); return q; }
const leafOnly = (b, i) => { const T = b.leaves[i].T; return G.leafSeries(b, i, T, []).x; };
/* 一個有事件的世界：沒動到的線直接用沒事的那一份 */
function analyse(q, w, opt = {}) { const metric = q.b.metric, xs = w.leaves.map((l, i) => l.changed ? l.x : q.xs[i]), leaf = w.leaves.map((l, i) => l.changed ? leafOf(l.x, metric, opt.base) : q.leaf[i]);
  const mid = q.b.S.mids.map((M, m) => M.leaves.some(i => w.leaves[i].changed) ? midOf(midSeries(metric, q.b, m, xs, w.T), metric, opt.base) : q.mid[m]); return { b: q.b, T: w.T, xs, leaf, mid }; }

/* 每一分鐘，好幾條線的中間值。上一分鐘排好的順序留著用，所以很快 */
function medianOf(rs, from = HIST) { const K = rs.length, o = new Float64Array(N).fill(NaN), ord = Array.from({ length: K }, (_, i) => i), val = new Float64Array(K);
  for (let t = from; t < N; t++) { let n = 0; for (let j = 0; j < K; j++) { const x = rs[ord[j]][t], id = ord[j]; const key = x === x ? x : Infinity; if (x === x) n++; let q = j - 1; while (q >= 0 && val[q] > key) { val[q + 1] = val[q]; ord[q + 1] = ord[q]; q--; } val[q + 1] = key; ord[q + 1] = id; } if (n) o[t] = n % 2 ? val[n >> 1] : (val[n / 2 - 1] + val[n / 2]) / 2; } return o; }
/* 「跟別人不一樣」：log(自己的倍數 ÷ 同儕倍數的中間值) 除以它自己平常抖多大。同儕含自己（PromQL 就是這樣）。which：要算哪幾條 */
function away(views, metric, groups, which) { const a = AWAY[metric], r = views.map(v => v.ratio(a.w)), out = {}, med = groups.map(g => medianOf(g.map(i => r[i]))), gi = {}; groups.forEach((g, k) => g.forEach(i => { gi[i] = k; }));
  (which || views.map((_, i) => i)).forEach(i => { const p = med[gi[i]], d = new Float64Array(N).fill(NaN); for (let t = HIST; t < N; t++) if (r[i][t] > 0 && p[t] > 0) d[t] = Math.log(r[i][t] / p[t]); out[i] = D.awayFire(views[i], D.zOf(d), a); }); return out; }

const above = v => { const r = v.ratio(5), z = v.z(5); return { ratio: t => r[t] > ABOVE.ratio ? 1 : r[t] === r[t] ? 0 : 2, z: t => z[t] > ABOVE.z ? 1 : z[t] === z[t] ? 0 : 2 }; };
/* 標籤：第 i 條在 t 開始叫的時候，兄弟有誰也比平常高（1 有、0 沒有、2 沒資料）、其他中間單位底下有幾條 */
function label(A, i, t) { const S = A.b.S, m = S.leaves[i].mid, o = {}; ['ratio', 'z'].forEach(k => { const f = j => above(A.leaf[j].view)[k](t), sib = S.mids[m].leaves.filter(j => j !== i).map(f), rest = S.leaves.map((_, j) => j).filter(j => S.leaves[j].mid !== m).map(f); o[k] = [sib.join(''), rest.filter(x => x === 1).length, rest.filter(x => x !== 2).length]; }); return o; }

/* 第一次開始叫（中間斷不到 30 分鐘的接成一段，和引擎一樣），以及「沒有這件事故就不會有」的第一分鐘 */
function firsts(arr, norm, onset, end) { const iv = D.eps(arr); let a = null, c = null; for (let k = 0; k < iv.length; k += 2) if (iv[k] >= onset && iv[k] <= end + TAIL) { a = iv[k]; break; } for (let t = onset; t <= Math.min(N - 1, end + TAIL); t++) if (arr[t] && !(norm && norm[t])) { c = t; break; } return [a, c]; }
/* 碰巧：沒事的 14 天裡，隨便放一個一樣長的時段（開始 → 有感前 15 分鐘），剛好有告警開始叫的機會 */
const starts = arr => { const c = new Int32Array(N + 1), f = new Uint8Array(N), iv = D.eps(arr); for (let k = 0; k < iv.length; k += 2) f[iv[k]] = 1; for (let i = 0; i < N; i++) c[i + 1] = c[i] + f[i]; return c; };
function chance(cums, len) { if (len <= 0) return 0; let hit = 0, n = 0; for (let t = HIST; t + len < N; t += 37) { n++; for (const c of cums) if (c[t + len + 1] > c[t]) { hit++; break; } } return n ? hit / n : 0; }
/* 沒事的世界：每一條線誤報幾段（接起來）、幾次（不接，忽亮忽滅） */
const runsOf = a => { const o = []; for (let i = HIST; i < N;) { if (!a[i]) { i++; continue; } const s = i; while (i < N && a[i]) i++; o.push([s, i]); } return o; };
const count = a => [D.eps(a).length / 2, runsOf(a).length];
module.exports = { gapView, viewOf, D, G, HIST, N, LEAD, TAIL, PARAMS, AWAY, ABOVE, midSeries, leafOf, midOf, quiet, analyse, medianOf, away, label, firsts, starts, chance, runsOf, count, leafOnly };
