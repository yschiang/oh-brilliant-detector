/* 另外寫的慢版：每分鐘直接照定義算，不用前綴和、不用快取。只給 --check 對帳用。輸出每分鐘叫不叫（0/1） */
'use strict';
const N = 40320, HIST = 20160;
function mean(a, i, w) { if (i < w - 1) return NaN; let s = 0, c = 0; for (let k = i - w + 1; k <= i; k++) if (!Number.isNaN(a[k])) { s += a[k]; c++; } return c ? s / c : NaN; }
function norm(a, i, w) { const l = [1440, 10080, 20160].map(o => i - o < 0 ? NaN : mean(a, i - o, w)).filter(v => !Number.isNaN(v)).sort((p, q) => p - q); return !l.length ? NaN : l.length === 2 ? (l[0] + l[1]) / 2 : l[Math.floor(l.length / 2)]; }
function slope(x, i, w) { let mt = 0, mx = 0; for (let k = 0; k < w; k++) { mt += k; mx += x[i - w + 1 + k]; } mt /= w; mx /= w; let a = 0, b = 0; for (let k = 0; k < w; k++) { a += (k - mt) * (x[i - w + 1 + k] - mx); b += (k - mt) * (k - mt); } return a / b; } // 每分鐘
const low = (x, i, w) => { let m = Infinity; for (let k = i - w + 1; k <= i; k++) m = Math.min(m, x[k]); return m; };
function firing(x, p, r) {
  const a = r.params, out = new Uint8Array(N), forMin = (r.method === 'gated' ? r.of.params.forMin : a.forMin) || 0; let run = 0;
  const grow = (i, w) => { const n = norm(p.q, i, w); return n > 0 ? mean(p.q, i, w) / n : NaN; }, done = (i, w) => { const q = mean(p.q, i, w); return q > 0 ? mean(p.s, i, w) / q : NaN; };
  for (let i = HIST; i < N; i++) {
    let on, stay = false;
    if (r.method === 'cpu_effort') { const g = grow(i, a.winMin), n = norm(x, i, a.winMin), c = mean(x, i, a.winMin), e = n > 0 ? c / n / (Number.isNaN(g) ? 1 : Math.max(a.lo, g)) : NaN; on = e > a.ratio && c > a.height; stay = e > a.clear; }
    else if (r.method === 'queue_pair' || r.method === 'queue_rise') { on = x[i] > a.h && slope(x, i, a.W) * 60 > a.perHour; if (on && a.r) on = done(i, a.W) < a.r; if (on && a.g) { const g = grow(i, a.W); if (g > a.g) on = false; } }
    else { const b = r.of.params; on = r.of.method === 'static' ? x[i] > b.thr : r.of.method === 'ratio_base' ? mean(x, i, b.winMin) / norm(x, i, b.winMin) > b.ratio : low(x, i, b.winMin) - low(x, i - b.winMin, b.winMin) > b.rise; if (on && a.g && grow(i, a.W) > a.g) on = false; if (on && a.r && done(i, a.W) >= a.r) on = false; }
    if (on || (run > forMin && stay)) run++; else run = 0; if (run > forMin) out[i] = 1;
  }
  return out;
}
function floorFiring(d, p, r, D) { // D：請求量計時的分鐘表
  const out = new Uint8Array(N); let run = 0;
  for (let i = d.from; i < d.to; i++) {
    if (r.share) { const a = r.share, q = mean(p.q, i, a.W); let s = 0; for (let k = i - a.W + 1; k <= i; k++) s += p.s[k]; const on = q > 0 && Math.round(q * a.W * 1e6) / 1e6 >= a.minVol && s / a.W / q < a.r; run = on ? run + 1 : 0; if (run > a.F) out[i] = 1; }
    if (D) { const w = D[Math.floor(i / 60) % 168]; let zero = true, seen = false; for (let k = i; k >= d.from && k >= i - w; k--) { if (Number.isNaN(p.q[k])) continue; seen = true; if (p.q[k] > 0) { zero = false; break; } } if (zero && seen && i - w >= d.from) out[i] = 1; }
  }
  return out;
}
module.exports = { firing, floorFiring };
