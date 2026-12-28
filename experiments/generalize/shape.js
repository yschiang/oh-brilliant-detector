/* 從歷史認形狀。只看一段沒有標記的歷史和極限（有的話）。門檻只看調參種子訂。 */
'use strict';
const L = require('./lib.js'), { E, U, N, HIST, DAY, RG } = L;
const med = a => { const s = Float64Array.from(a).sort(); return s.length ? s[s.length >> 1] : NaN; };
function traits(x, limit) {
  const n = x.length, days = n / DAY; let zero = 0, down = 0, int = true, big = 0, vd = 0, mean = 0; const dif = [];
  for (let i = 0; i < n; i++) { mean += x[i] / n; if (x[i] === 0) zero++; if (x[i] !== Math.round(x[i])) int = false; if (i) { const d = x[i] - x[i - 1]; vd += d * d / 2 / (n - 1); if (d < 0) { down++; if (x[i] < 0.05 * x[i - 1]) big++; } dif.push(Math.abs(d)); } }
  const m = med(x), h = []; for (let i = 0; i + 60 <= n; i += 60) { let s = 0; for (let k = 0; k < 60; k++) s += x[i + k]; h.push(s / 60); } let up = 0; for (let i = 1; i < h.length; i++) if (h[i] > h[i - 1]) up++;
  const by = Array.from({ length: 24 }, (_, k) => med(h.filter((_, i) => i % 24 === k))), mh = med(h);
  return { zeroShare: zero / n, counter: down === big && down < 2 * days + 2 && x[n - 1] > x[0], level: limit ? m / limit : null, noise: m > 0 ? 1.4826 * med(dif) / Math.SQRT2 / m : null, fano: int && mean > 0 ? vd / mean : null, swing: mh > 0 ? (Math.max(...by) - Math.min(...by)) / mh : null, upShare: up / (h.length - 1) };
}
const SHAPES = { counter: '只會變大的計數器', zero: '幾乎都是零', count: '計數，平常就有', saw: '慢慢長、一下子清掉（鋸齒）', pile: '離極限很遠，會堆會消', cycle: '有日夜起伏', smooth: '平平的，而且很順', flat: '平平的，會抖' };
function classify(t) { if (t.counter) return 'counter'; if (t.zeroShare > 0.5) return 'zero'; if (t.level === null && t.fano !== null && t.fano > 0.6) return 'count'; if (t.upShare > 0.75) return 'saw'; if (t.level !== null && t.level < 0.25) return 'pile'; return t.swing > 0.25 ? 'cycle' : t.noise < 0.015 ? 'smooth' : 'flat'; }
const TRUTH = { disk: 'saw', conns: 'cycle', lag: 'pile', err: 'count', zero: 'zero', cpu: 'cycle', queue_steady: 'pile', queue_zigzag: 'pile', memory: 'smooth', latency: 'flat', 'err 累計': 'counter', 'zero 累計': 'counter' };
const RULESET = { saw: 'memory', pile: 'queue_steady', cycle: 'cpu', smooth: 'memory', flat: 'latency', count: 'latency', zero: 'latency' };
module.exports = { traits, classify, SHAPES, TRUTH, RULESET };
