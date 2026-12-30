/* 有缺樣本的時候，Prometheus 會怎麼算。miss[i] = 1：第 i 分鐘沒有樣本（當作 scrape 失敗，舊值馬上不能用）。
 * 平均、最小、最大只用有的樣本；算不出來就沒有值；沒有值，條件就不成立，for 從頭數。
 * how.win：'avg' 或 'sum'（視窗累積用平均還是總和）。how.ewma：'keep' = last_over_time(…[15m] offset 1m)，缺口後接著算；'plain' = 直接 offset 1m，斷了就從頭
 * sigma 用沒有缺口的資料算（3 天裡少幾分鐘，差不多） */
'use strict';
const L = require('./lib.js'), { HIST } = L, KEEP = 14;
function gappy(sc, rules, miss, how = {}) {
  const x = sc.series.main, n = x.length, memo = {}, once = (k, f) => memo[k] || (memo[k] = f()), full = once('v', () => L.view(sc));
  const mean = (a, w, sum) => { const o = new Float64Array(n).fill(NaN); let s = 0, c = 0; const P = new Float64Array(n + 1), C = new Int32Array(n + 1); for (let i = 0; i < n; i++) { if (a[i] === a[i]) { s += a[i]; c++; } P[i + 1] = s; C[i + 1] = c; const j = Math.max(0, i + 1 - w), k = c - C[j]; if (k) o[i] = (s - P[j]) / (sum ? w : k); } return o; };
  const ext = (a, w, sign) => { const o = new Float64Array(n).fill(NaN), dq = new Int32Array(n); let h = 0, t = 0; for (let i = 0; i < n; i++) { if (a[i] === a[i]) { while (t > h && sign * a[dq[t - 1]] <= sign * a[i]) t--; dq[t++] = i; } while (t > h && dq[h] <= i - w) h++; if (t > h) o[i] = a[dq[h]]; } return o; };
  const X = Float64Array.from(x, (q, i) => miss[i] ? NaN : q), avg = w => once('a' + w, () => mean(X, w)), norm = w => once('b' + w, () => { const a = avg(w), o = new Float64Array(n).fill(NaN); for (let i = HIST; i < n; i++) { const l = [a[i - 1440], a[i - 10080], a[i - 20160]].filter(q => q === q).sort((p, q) => p - q); if (l.length) o[i] = l.length === 2 ? (l[0] + l[1]) / 2 : l[l.length >> 1]; } return o; });
  const ratio = w => once('r' + w, () => { const a = avg(w), b = norm(w); return a.map((q, i) => b[i] > 0 ? q / b[i] : NaN); });
  const dev = (u, w) => once('y' + u + w, () => { if (u === 'ratio') return ratio(w).map(q => q - 1); const a = avg(w), b = norm(w), z = full.dev('z', w), fa = full.avg(w), fb = full.normal(w); return a.map((q, i) => { const s = z[i] ? (fa[i] - fb[i]) / z[i] : NaN; return (q - b[i]) / s; }); });
  const gate = (jump, look) => once('g' + jump + '|' + look, () => { const m = ext(X.map((q, i) => i ? q / X[i - 1] : NaN), look, 1); return i => m[i] < jump; });
  const out = new Uint8Array(n);
  rules.forEach(r => { const p = r.params, f = p.forMin || 0; let cond, clear = null;
    if (r.method === 'static') cond = i => X[i] > p.thr;
    else if (r.method === 'floor_rise') { const m = ext(X, p.winMin, -1); cond = i => i >= 2 * p.winMin - 1 && m[i] - m[i - p.winMin] > p.rise; }
    else if (r.method === 'accum') { const y = dev(p.unit, p.win), cap = p.cap || Infinity; let s;
      if (p.form === 'hold') s = y; else if (p.form === 'mean') s = mean(y.map((q, i) => i < HIST ? NaN : q), p.W, how.win === 'sum'); else if (p.form === 'excess') s = mean(y.map((q, i) => i < HIST ? NaN : Math.min(cap, Math.max(0, q - p.k))), p.W, how.win === 'sum');
      else { s = new Float64Array(n).fill(NaN); let e = 0, off = 0; const lim = p.top ? p.top * p.h : Infinity; for (let i = HIST; i < n; i++) { if (y[i] !== y[i]) { off++; continue; } if (off && (how.ewma === 'plain' || off > KEEP)) e = 0; off = 0; const c = Math.min(cap, y[i]); e = p.form === 'ewma' ? p.a * c + (1 - p.a) * e : Math.min(lim, Math.max(0, e + c - p.k)); s[i] = e; } }
      const a = p.now ? mean(y.map((q, i) => i < HIST ? NaN : q), L.NOWWIN) : null, g = p.jump ? gate(p.jump, p.look) : null, h = p.height ? avg(p.hw) : null; if (p.clear) { const q = ratio(p.hw); clear = i => q[i] > p.clear; }
      cond = i => s[i] > p.h + L.EPS && (!a || a[i] > p.now + L.EPS) && (!g || g(i)) && (!h || h[i] > p.height); }
    else { const q = ratio(p.winMin); if (r.method === 'ratio_base') cond = i => q[i] > p.ratio; else if (r.method === 'ratio_nojump') { const g = gate(p.jump, p.lookMin); cond = i => q[i] > p.ratio && g(i); } else { const a = avg(p.winMin); cond = i => q[i] > p.ratio && a[i] > p.height; clear = i => q[i] > p.clear; } }
    let run = 0; for (let i = r.method === 'static' || r.method === 'floor_rise' ? 0 : HIST; i < n; i++) { if (cond(i) || (clear && run > f && clear(i))) { if (++run > f) out[i] = 1; } else run = 0; } });
  return out;
}
const episodes = f => { const o = []; for (let i = 0; i < f.length; i++) { if (!f[i]) continue; const s = i; while (i < f.length && f[i]) i++; const k = o.length; if (k && s - o[k - 1] <= L.GAP) o[k - 1] = i; else o.push(s, i); } return o; };
module.exports = { gappy, episodes };
