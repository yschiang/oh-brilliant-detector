/* 有缺樣本的時候，Prometheus 會怎麼算。miss[i] = 1：第 i 分鐘沒有樣本（當作 scrape 失敗，舊值馬上不能用）。
 * 平均、最小、最大、中位數只用有的樣本；算不出來就沒有值；沒有值，條件就不成立，for 從頭數。
 * sigma 真的用缺了樣本的 3 天重算（experiments/cusum/gaps.js 是用沒缺的代替） */
'use strict';
const L = require('./lib.js'), { HIST } = L;
function gapView(sc, miss) {
  const x = sc.series.main, n = x.length, memo = {}, once = (k, f) => memo[k] || (memo[k] = f());
  const mean = (a, w) => { const o = new Float64Array(n).fill(NaN), P = new Float64Array(n + 1), C = new Int32Array(n + 1); let s = 0, c = 0; for (let i = 0; i < n; i++) { if (a[i] === a[i]) { s += a[i]; c++; } P[i + 1] = s; C[i + 1] = c; const j = Math.max(0, i + 1 - w), k = c - C[j]; if (k) o[i] = (s - P[j]) / k; } return o; };
  const ext = (a, w, sign) => { const o = new Float64Array(n).fill(NaN), dq = new Int32Array(n); let h = 0, t = 0; for (let i = 0; i < n; i++) { if (a[i] === a[i]) { while (t > h && sign * a[dq[t - 1]] <= sign * a[i]) t--; dq[t++] = i; } while (t > h && dq[h] <= i - w) h++; if (t > h) o[i] = a[dq[h]]; } return o; };
  const X = Float64Array.from(x, (q, i) => miss[i] ? NaN : q), G = { X, avg: w => once('a' + w, () => w === 1 ? X : mean(X, w)), low: w => once('m' + w, () => ext(X, w, -1)),
    norm: w => once('b' + w, () => { const a = G.avg(w), o = new Float64Array(n).fill(NaN); for (let i = HIST + w - 1; i < n; i++) { const l = [a[i - 1440], a[i - 10080], a[i - 20160]].filter(q => q === q).sort((p, q) => p - q); if (l.length) o[i] = l.length === 2 ? (l[0] + l[1]) / 2 : l[l.length >> 1]; } return o; }),
    ratio: w => once('r' + w, () => { const a = G.avg(w), b = G.norm(w); return a.map((q, i) => b[i] > 0 ? q / b[i] : NaN); }),
    z: w => once('z' + w, () => { const a = G.avg(w), b = G.norm(w), d = a.map((q, i) => q - b[i]), m = L.rollMedAbs(d); return d.map((q, i) => q / (1.4826 * m[i])); }),
    gate: (jump, look) => once('g' + jump + '|' + look, () => { const m = once('j' + look, () => ext(X.map((q, i) => i ? q / X[i - 1] : NaN), look, 1)); return i => m[i] < jump; }) };
  return G;
}
function gappy(sc, rules, miss, G = gapView(sc, miss)) { // 每分鐘有沒有在叫
  const { X } = G, n = X.length, out = new Uint8Array(n);
  rules.forEach(r => { const p = r.params, f = p.forMin || 0; let cond, clear = null, from = HIST;
    if (r.method === 'static') { cond = i => X[i] > p.thr; from = 0; }
    else if (r.method === 'floor_rise') { const m = G.low(p.winMin); cond = i => m[i] - m[i - p.winMin] > p.rise; from = 2 * p.winMin - 1; }
    else if (r.method === 'sigma_above') { const z = G.z(p.win), g = p.jump ? G.gate(p.jump, p.look) : null, h = p.height ? G.avg(p.hw) : null; if (p.clear) { const q = G.ratio(p.hw); clear = i => q[i] > p.clear; } cond = i => z[i] > p.h + L.EPS && (!g || g(i)) && (!h || h[i] > p.height); }
    else { const q = G.ratio(p.winMin); if (r.method === 'ratio_base') cond = i => q[i] > p.ratio; else if (r.method === 'ratio_nojump') { const g = G.gate(p.jump, p.lookMin); cond = i => q[i] > p.ratio && g(i); } else { const a = G.avg(p.winMin); cond = i => q[i] > p.ratio && a[i] > p.height; clear = i => q[i] > p.clear; } }
    let run = 0; for (let i = from; i < n; i++) { if (cond(i) || (clear && run > f && clear(i))) { if (++run > f) out[i] = 1; } else run = 0; } });
  return out;
}
const episodes = f => { const o = []; for (let i = 0; i < f.length; i++) { if (!f[i]) continue; const s = i; while (i < f.length && f[i]) i++; const k = o.length; if (k && s - o[k - 1] <= L.GAP) o[k - 1] = i; else o.push(s, i); } return o; };
module.exports = { gappy, gapView, episodes };
