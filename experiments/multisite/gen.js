/* 多站資料產生器：同一個服務在 K 個站各跑一份。
 *
 * 每一站的底（每分鐘雜訊、日夜起伏、使用者有沒有感）都是 site/engine.js 的 simulate 產生的，這裡只透過它的 plan 把手加三種東西：
 *   1) 流量 T：日夜 × 週末 × 慢慢晃。每一種都是「大家共有的一份」加「自己的一份」，coupling 決定兩份各佔多少
 *   2) 事故、忙的時段、流量永久變一階、上週放假一天
 *   3) 平常就有的短暫尖峰（每一站自己的，和引擎原本的參數一樣）
 * 分身（twin）：同一個世界拿掉事故，其他每一個亂數都一樣。
 *
 * 極限：Queue 每一站自己的極限 = 5000 × 量。Queue 整條跟著量放大縮小，所以這裡存「除以量之後」的數字，極限一律 5000。小站的雜訊比較大（÷√量）。
 *       CPU 是自己那一站的百分比，極限都是 92%，但是每一站的核心數（＝量）和平常水位不一樣。Latency 是規格，每一站都是 30 秒。
 */
'use strict';
const path = require('path'), SNAP = path.join(__dirname, '_snapshot');
const E = require(path.join(SNAP, 'site/engine.js')); require(path.join(SNAP, 'site/extra.js'));
const { DAY, HIST, N } = E, mk = E.util.mk, TAU = 2 * Math.PI;
const VOL = { 3: [0.2, 1, 3], 6: [0.2, 0.4, 0.7, 1, 1.7, 3], 12: [0.2, 0.25, 0.33, 0.42, 0.54, 0.7, 0.88, 1.12, 1.44, 1.85, 2.4, 3] };
const PLACE = { 3: [0, 1, 2], 6: [0, 3, 5], 12: [0, 7, 11] }; // 最小、中間、最大
const SIMID = { latency: 'latency', queue: 'queue_steady', cpu: 'cpu' }, LIMIT = { latency: 30, queue: 5000, cpu: 92 };
const COUPLING = { together: { d: 0.9, w: 1, r: 0.85 }, own: { d: 0.2, w: 0, r: 0.15 } }; // 共有的那一份佔多少：日夜、週末、慢慢晃
const UP = { latency: [1.2, 1.5, 2], queue: [1.2, 1.5, 2], cpu: [1.1, 1.2, 1.3] }; // 忙的時段、永久變一階：流量變幾倍
const STR = ['弱', '中', '強'];
const u32 = (...a) => { let h = 2166136261; for (const v of a) for (const c of String(v) + '|') { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

function wander(R) { // 慢慢晃：每天一個高低（中間連起來）＋記得 2 小時的隨機漫步，各 4%
  const o = new Float64Array(N), day = Array.from({ length: N / DAY + 2 }, () => 0.04 * R.g()), ph = Math.exp(-1 / 120), s = 0.04 * Math.sqrt(1 - ph * ph); let a = 0.04 * R.g();
  for (let i = 0; i < N; i++) { a = ph * a + s * R.g(); const t = i / DAY + 0.5, d = Math.floor(t); o[i] = a + day[d] * (1 - (t - d)) + day[d + 1] * (t - d); } return o;
}
const CYC = Float64Array.from({ length: DAY }, (_, i) => Math.cos(TAU * (i / 60 - 15) / 24));
const weekend = i => { const w = (5 + Math.floor(i / DAY)) % 7; return w === 0 || w === 6; };
const shapeMemo = new Map();
function shapes(metric, K, coupling, seed) { // 每一站的流量（平均約 1），還沒有放事件
  const key = [metric, K, coupling, seed].join(); if (shapeMemo.has(key)) return shapeMemo.get(key);
  const c = COUPLING[coupling], C = wander(mk(u32('common', metric, seed))), v = VOL[K], out = v.map((vol, i) => {
    const R = mk(u32('site', metric, seed, i, K)), shift = R.int(-480, 480), dip = R.u(0, 0.4), level = R.u(0.87, 1.13), O = wander(R), T = new Float64Array(N), a = Math.sqrt(c.r), b = Math.sqrt(1 - c.r), dd = c.w * 0.25 + (1 - c.w) * dip;
    for (let t = 0; t < N; t++) T[t] = (1 + 0.35 * (c.d * CYC[t % DAY] + (1 - c.d) * CYC[(t + shift + DAY) % DAY])) * (weekend(t) ? 1 - dd : 1) * Math.exp(a * C[t] + b * O[t]);
    return { vol, level, T }; });
  if (shapeMemo.size > 3) shapeMemo.delete(shapeMemo.keys().next().value); shapeMemo.set(key, out); return out;
}
function pickDays(R, k, lo, hi, gap) { for (;;) { const d = Array.from({ length: k }, () => R.int(lo, hi)).sort((a, b) => a - b); if (d.every((x, i) => !i || x - d[i - 1] >= gap)) return d; } }
const shuffle = (R, a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = R.int(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const KINDS = { latency: ['slow', 'step', 'fast'], queue: ['slow', 'fast', 'zigzag'], cpu: ['creep', 'step'] };

/* 事件清單：{ kind, str, sites, onset } */
function schedule(sp, R) {
  const { metric, K, scen, str, place } = sp, nk = KINDS[metric].length, all = Array.from({ length: K }, (_, i) => i), days = metric === 'cpu' ? [R.int(2, 3), R.int(8, 9)] : pickDays(R, 3, 2, 12, 3), kinds = shuffle(R, KINDS[metric]);
  const at = d => HIST + d * DAY + R.int(0, DAY - 1);
  if (scen === 'mix') { const sc = shuffle(R, ['all', 'two', 'one']).slice(0, days.length); if (metric === 'cpu') sc[0] = 'all'; return days.map((d, j) => ({ kind: kinds[j % nk], str: R.int(0, 2), scope: sc[j], sites: sc[j] === 'all' ? all : sc[j] === 'two' ? shuffle(R, all).slice(0, 2) : [R.int(0, K - 1)], onset: at(d) })); }
  const pickSites = sc => sc === 'all' ? all : sc === 'two' ? shuffle(R, all).slice(0, 2) : sc === 'three' ? shuffle(R, all).slice(0, 3) : [PLACE[K][place]];
  if (scen === 'busyinc') return days.map((d, j) => ({ kind: kinds[j], str, scope: sp.scope, sites: pickSites(sp.scope), onset: at(d) })); // 大家一起忙的時候出事
  if (scen === 'past' && sp.past === 'quiet1') return []; if (scen === 'past') { const o = []; [R.int(1, 3), R.int(5, 6)].forEach((d, j) => { const e = { kind: sp.past === 'long' ? KINDS[metric][0] : kinds[j], str, scope: sp.scope, sites: pickSites(sp.scope), onset: at(d), long: sp.past === 'long' }; if (sp.past === 'long' && j) return; if (sp.past === 'week' || sp.past === 'day') { const q = Object.assign({}, e, { onset: e.onset - (sp.past === 'week' ? 7 : 1) * DAY, past: true }); q.twinOf = e; o.push(q); } o.push(e); }); return o; } // 歷史裡也有事故
  if (scen === 'overlap') return days.flatMap((d, j) => { const two = shuffle(R, all).slice(0, 2), t = at(d); return [{ kind: kinds[j], str: R.int(0, 2), scope: 'one', sites: [two[0]], onset: t }, { kind: kinds[(j + 1) % nk], str: R.int(0, 2), scope: 'one', sites: [two[1]], onset: t + R.int(30, 240) }]; }); // 兩件不同的事故，時間疊在一起
  if (scen === 'past' || !['one', 'two', 'three', 'all'].includes(scen)) return [];
  return days.map((d, j) => ({ kind: kinds[j], str, scope: scen, sites: pickSites(scen), onset: at(d) }));
}
function addQueue(ev, x, k, R, f) { // f：這一站快慢差一點。回傳結束的時間
  const S = ev.str, target = 5000 * ev.peak - 400, rate = ev.long ? 64 / (ev.u * 400 + 500) * f : [0.6, 1, 1.8][S] * f; // long：約 3 天才滿
   let level = 0; const end = N - 200;
  if (ev.kind === 'zigzag') { const zr = [0.8, 1, 1.8][S] * f; for (;;) { const per = R.int(40, 90), up = Math.round(per * 0.6), dn = per - up, h = R.u(900, 1600) * zr, back = h * R.u(0.55, 0.75); let q; for (q = 0; q < up && k < end; q++) { level += h / up; x[k++] += level; } if (level >= target || k >= end) break; for (q = 0; q < dn && k < end; q++) { level -= back / dn; x[k++] += level; } } }
  else { const rph = (ev.kind === 'slow' ? ev.u * 400 + 500 : ev.u * 4000 + 4000) * rate; while (level < target && k < end) { level += rph / 60; x[k++] += level; } }
  for (let q = 0; q < ev.hold && k < end; q++) x[k++] += level;
  while (level > 0 && k < N - 1) { level -= 100; x[k++] += Math.max(0, level); } return k;
}
function addLatency(ev, f, k, top, lim) { // lim：先跳一階的那一階不可以自己就掉出規格
  let q; const n = ev.long ? 72 * 60 : ev.kind === 'slow' ? Math.round((6 + 4 * ev.u) * 60) : Math.round(30 + 30 * ev.u);
  if (ev.kind !== 'step') for (q = 1; q <= n && k < N; q++) f[k++] *= 1 + (top - 1) * q / n;
  else { const st = Math.min(1 + (top - 1) * (0.25 + 0.1 * ev.u2), lim), m = Math.round((3 + 3 * ev.u) * 60); for (q = 0; q < m && k < N; q++) f[k++] *= st; for (q = 1; q <= 60 && k < N; q++) f[k++] *= st + (top - st) * q / 60; }
  for (q = 0; q < 60 && k < N; q++) f[k++] *= top; return k;
}
function benign(metric, R, busy) { // 平常就有的短暫尖峰，放在整個 28 天，避開這一站的事件前後 4 小時
  const out = [], place = (count, len) => { for (let t = 0; t < 4000 && count > 0; t++) { const s = R.int(DAY, N - len - 120); if (busy.some(b => s + len > b[0] - 240 && s < b[1] + 240) || out.some(o => Math.abs(o.s - s) < len + 240)) continue; out.push({ s, len }); count--; } };
  place(R.int(12, 20), metric === 'queue' ? 40 : 12); if (metric === 'queue') place(R.int(3, 6), 480); return out;
}

/* 一個世界。spec = { metric, K, coupling, scen, str, place, seed, twin }
 * scen：one、two、all（事故）；normal（沒事）；busy（大家一起忙一陣子再回來）；shift（一站流量永久變一階）；holiday（上週有一天大家一起放假）；mix（什麼都有一點，拿來當「真實會看到的歷史」） */
function world(sp) {
  const { metric, K, coupling, scen, seed, twin } = sp, base = shapes(metric, K, coupling, seed), id = SIMID[metric], lim = LIMIT[metric];
  const R = mk(u32('event', metric, K, coupling, scen, sp.str, sp.place, seed)), evs = schedule(sp, R);
  const T = base.map(b => b.T), touch = i => { if (T[i] === base[i].T) T[i] = Float64Array.from(T[i]); return T[i]; };
  evs.forEach(e => { e.u = R.u(0, 1); e.u2 = R.u(0, 1); e.peak = metric === 'latency' ? [R.u(1.08, 1.2), R.u(1.35, 1.6), R.u(1.9, 2.4)][e.str] : [R.u(1.05, 1.12), R.u(1.2, 1.4), R.u(1.6, 2)][e.str]; e.hold = R.int(20, 40); e.hold2 = R.int(60, 120); e.jit = base.map(() => e.scope === 'one' ? 0 : R.int(0, sp.jitter || 10)); e.fac = base.map(() => e.scope === 'one' ? 1 : R.u(0.85, 1.15)); });
  evs.forEach(e => { if (e.twinOf) { const q = e.twinOf; ['u', 'u2', 'peak', 'hold', 'hold2', 'jit', 'fac'].forEach(k => { e[k] = q[k]; }); } }); // 上週或昨天的那一件，和今天這件一模一樣
  const calm = [], ramp = (t, s, len, up) => { for (let q = 0; q < len && s + q < N; q++) t[s + q] *= 1 + (up - 1) * Math.min(1, q / 45, (len - q) / 45); };
  const busyAt = (s, len, up) => base.forEach((_, i) => { ramp(touch(i), s + R.int(0, 10), len, 1 + (up - 1) * R.u(0.9, 1.1)); calm.push([s, s + len + 10]); });
  if (scen === 'busy') pickDays(R, 3, 1, 12, 3).forEach(d => busyAt(HIST + d * DAY + R.int(0, DAY - 1), R.int(180, 600), UP[metric][sp.str]));
  if (scen === 'mix') for (;;) { const s = HIST + R.int(1, 12) * DAY + R.int(0, DAY - 1), len = R.int(180, 600); if (evs.some(e => Math.abs(e.onset + 720 - s) < 2160)) continue; busyAt(s, len, UP[metric][R.int(0, 2)]); break; }
  const need = e => { const S = e.str; if (metric === 'latency') return e.kind === 'fast' ? 160 : e.kind === 'slow' ? 700 : 520; if (metric === 'queue') return e.kind === 'fast' ? 200 : [1500, 800, 400][S]; return 1440; };
  if (scen === 'busyinc') evs.forEach(e => busyAt(e.onset - R.int(60, 180), Math.min(need(e) + 300, 1500), UP[metric][sp.bl])); // 事故前 1 到 3 小時就開始忙，忙到事故結束
  if (sp.shed) evs.forEach(e => { const V = base.reduce((t, b) => t + b.vol, 0), v = e.sites.reduce((t, i) => t + base[i].vol, 0); base.forEach((_, i) => { if (!e.sites.includes(i)) ramp(touch(i), e.onset + 30, need(e), 1 + 0.7 * v / (V - v)); }); }); // 出事的站點把七成流量倒給別的站點
  if (scen === 'past' && sp.past === 'quiet1') { const t = touch(PLACE[K][sp.place]), d = HIST - R.int(2, 6) * DAY; for (let q = d; q < d + DAY; q++) t[q] *= 0.6; } // 只有一個站點上週有一天特別少
  let shift = null; if (scen === 'shift') { const i = PLACE[K][sp.place], t = touch(i), s = HIST + R.int(1, 4) * DAY + R.int(0, DAY - 1); for (let q = s; q < N; q++) t[q] *= UP[metric][sp.str]; shift = { site: i, at: s }; }
  if (scen === 'holiday') { const d = HIST - R.int(2, 6) * DAY; base.forEach((_, i) => { const t = touch(i); for (let q = d; q < d + DAY; q++) t[q] *= 0.6; }); }
  const eng = (i, plan) => E.simulate(id, u32('noise', metric, seed, i, K) % 1000003, { lite: true, noise: 1 / Math.sqrt(base[i].vol), plan });
  let sites;
  if (metric === 'latency') {
    const L0 = (i, t) => 5 * base[i].level * Math.sqrt(T[i][t]) * 2.6829; // 平常的 p95
    evs.forEach(e => { const t = Math.min(N - 1, e.onset + (e.long ? 4320 : 480)), bs = e.sites.map(i => L0(i, t)).sort((a, b) => a - b), mid = bs[(bs.length - 1) >> 1]; e.top = Math.max(e.peak * 30 / mid, 1.12 * 30 / bs[bs.length - 1]); });
    sites = base.map((b, i) => eng(i, c => { const f = c.f, RB = mk(u32('benign', metric, seed, i, scen, sp.str, sp.place, coupling)); for (let t = 0; t < N; t++) f[t] = b.level * Math.sqrt(T[i][t]) / (1 + 0.1 * CYC[t % DAY]);
      const mine = evs.filter(e => e.sites.includes(i)), plan = mine.map(e => { const s = e.onset + e.jit[i], g = twin ? new Float64Array(N) : f, top = e.scope === 'one' ? e.top : 1 + (e.top - 1) * e.fac[i], end = addLatency(e, g, s, top, Math.max(1.02, 0.85 * 30 / (L0(i, s) * 1.15))); return { onset: s, end: Math.min(end, N - 1), kind: e.kind, ev: evs.indexOf(e) }; });
      benign(metric, RB, plan.map(p => [p.onset, p.end])).forEach(o => { const m = RB.u(2, 3.5), h = RB.int(3, 9); for (let q = 0; q < h; q++) f[o.s + q] *= m; });
      if (!twin) plan.forEach(p => c.incs.push(p)); else c.incs.plan = plan; }));
  } else if (metric === 'queue') {
    sites = base.map((b, i) => eng(i, c => { const RB = mk(u32('benign', metric, seed, i, scen, sp.str, sp.place, coupling)); for (let t = 0; t < N; t++) c.mult[t] = 400 * b.level * T[i][t] / (400 + 150 * CYC[t % DAY]);
      const plan = evs.filter(e => e.sites.includes(i)).map(e => { const s = e.onset + e.jit[i], RZ = mk(u32('zig', seed, i, e.onset)), end = addQueue(e, twin ? new Float64Array(N) : c.extra, s, RZ, e.fac[i]); return { onset: s, end: Math.min(end, N - 1), kind: e.kind, ev: evs.indexOf(e) }; });
      benign(metric, RB, plan.map(p => [p.onset, p.end])).forEach(o => { let k = o.s, q; if (o.len === 40) { const a = RB.u(1500, 3200), h = RB.int(2, 8), d = RB.int(10, 15); for (q = 1; q <= 3; q++) c.extra[k++] += a * q / 3; for (q = 0; q < h; q++) c.extra[k++] += a; for (q = d - 1; q >= 0; q--) c.extra[k++] += a * q / d; }
        else for (let y = 0, m = RB.int(3, 5); y < m; y++) { const per = RB.int(40, 90), up = Math.round(per * 0.6), dn = per - up, a = RB.u(1200, 2800); for (q = 1; q <= up; q++) c.extra[k++] += a * q / up; for (q = dn - 1; q >= 0; q--) c.extra[k++] += a * q / dn; } });
      if (!twin) plan.forEach(p => c.incs.push(p)); }));
  } else {
    const B = []; sites = base.map((b, i) => eng(i, c => { for (let t = 0; t < N; t++) c.mult[t] = 45 * b.level * T[i][t] / (45 + 15 * CYC[t % DAY]); B[i] = c.base; }));
    const level = (e, i) => { const S = e.str, r = (e.long ? 0.55 : (e.kind === 'creep' ? 1.2 + 0.8 * e.u : 0.5 + 0.3 * e.u) * [0.6, 1, 1.8][S]) * e.fac[i] / 60, s0 = e.kind === 'step' ? [10, 15, 22][S] + [4, 7, 6][S] * e.u2 : 0; return q => s0 + r * (q + 1); };
    evs.forEach(e => { let first = Infinity; e.sites.forEach(i => { const L = level(e, i), s = e.onset + e.jit[i]; let sum = 0; const w = []; for (let k = s; k < Math.min(N - 200, s + 5 * DAY, first); k++) { const v = Math.min(100, B[i](k) + L(k - s)); w.push(v); sum += v; if (w.length > 5) sum -= w.shift(); if (w.length === 5 && sum / 5 >= 92) { first = k; break; } } }); e.stop = Math.min(N - 1, (first === Infinity ? e.onset + 5 * DAY : first) + e.hold2); });
    sites = sites.map((sc, i) => { const RB = mk(u32('benign', metric, seed, i, scen, sp.str, sp.place, coupling)), x = new Float64Array(N), ex = new Float64Array(N), plan = evs.filter(e => e.sites.includes(i)).map(e => ({ onset: e.onset + e.jit[i], end: e.stop, kind: e.kind, ev: evs.indexOf(e), e }));
      if (!twin) plan.forEach(p => { const L = level(p.e, i); for (let k = p.onset; k < p.end; k++) ex[k] += L(k - p.onset); });
      benign(metric, RB, plan.map(p => [p.onset, p.end])).forEach(o => { const top = RB.u(88, 99), h = RB.int(3, 8); for (let q = 0; q < h; q++) ex[o.s + q] += Math.max(0, top - B[i](o.s + q)); });
      for (let k = 0; k < N; k++) x[k] = Math.min(100, Math.max(0, B[i](k) + ex[k]));
      const incs = twin ? [] : plan.map(p => { let impact = -1; for (let k = p.onset + 4; k < p.end; k++) if ((x[k] + x[k - 1] + x[k - 2] + x[k - 3] + x[k - 4]) / 5 >= 92) { impact = k; break; } return { onset: p.onset, end: p.end, kind: p.kind, ev: p.ev, impact }; });
      return Object.assign({}, sc, { series: { main: x }, incidents: incs }); });
  }
  const events = evs.map((e, k) => { const inc = {}; sites.forEach((s, i) => s.incidents.forEach(c => { if (c.ev === k) inc[i] = c; })); const l = Object.values(inc), hit = l.filter(c => c.impact >= 0); return { kind: e.kind, str: e.str, scope: e.scope, past: !!e.past, sites: e.sites, inc, onset: Math.min(...l.map(c => c.onset)), end: Math.max(...l.map(c => c.end)), impact: hit.length ? Math.min(...hit.map(c => c.impact)) : -1 }; });
  return { sp, T, ext: ['busyinc', 'past', 'overlap', 'three'].includes(scen) || !!sp.jitter || !!sp.shed, metric, K, limit: lim, vol: VOL[K], sites, x: sites.map(s => s.series.main), events, shift, over: sites.map(s => E.crossed(s)) };
}
module.exports = { E, SNAP, VOL, PLACE, UP, STR, LIMIT, COUPLING, KINDS, world, u32 };
