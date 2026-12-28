/* 三層的資料：上層 3 組（只是標籤）× 中間層 12 個 × 最細的一層 36 個。
 *
 * 每一條最細的線都是 site/engine.js 的 simulate 產生的（雜訊、使用者有沒有感都用它算），事故的形狀用 multisite/gen.js 的函式。
 * 和 multisite 不一樣的地方：
 *  1) 流量的起伏分三份：全部共有、同一個中間單位共有、自己的。COUP 決定各佔多少（兩種設定）
 *  2) 平常就有的短暫尖峰先放好，每一種情境都一樣；出事的那幾條線，把事故前後 4 小時內的尖峰拿掉（和 multisite 一樣不重疊）
 *     所以「沒出事的線」在每一種情境裡都和沒事的世界一模一樣，可以直接拿來比「這一聲是不是因為事故才叫的」
 * 存的數字：Queue 是「自己極限的幾成 × 5000」，CPU 是自己的百分比，Latency 是秒。 */
'use strict';
const { G0, E, inner } = require('./env.js'), { DAY, HIST, N } = E, mk = E.util.mk, { addQueue, addLatency, wander, CYC, weekend, pickDays, shuffle } = inner, { UP, LIMIT, KINDS, u32 } = G0;
const SIMID = { latency: 'latency', queue: 'queue_steady', cpu: 'cpu' };
const COUP = { close: { g: 0.35, m: 0.45, o: 0.2 }, loose: { g: 0.2, m: 0.15, o: 0.65 } }; // 同一個中間單位底下的，比別人家的更像（close）／差不多各走各的（loose）

/* ---------- 形狀 ---------- */
const clip = (x, a, b) => Math.min(b, Math.max(a, x));
function makeShape(name) {
  const R = mk(u32('shape', name)), leaves = [], mids = [];
  if (name === 'sizes') { // 給「多小才算太吵」用：每個中間單位底下三個一樣大的，從 0.02 倍到 3 倍
    [0.02, 0.03, 0.05, 0.08, 0.12, 0.2, 0.3, 0.5, 0.8, 1.2, 2, 3].forEach((vol, m) => { const l = [0, 1, 2].map(() => { leaves.push({ top: Math.floor(m / 4), mid: m, vol, k: 1 }); return leaves.length - 1; }); mids.push({ top: Math.floor(m / 4), leaves: l }); });
    return { name, leaves, mids, tops: [0, 1, 2].map(t => mids.map((m, i) => m.top === t ? i : -1).filter(i => i >= 0)) };
  }
  const uneven = name === 'uneven', count = uneven ? [1, 2, 3, 5, 4, 2, 3, 5, 2, 4, 3, 2] : Array(12).fill(3);
  const bases = shuffle(R, Array.from({ length: 12 }, (_, i) => 0.15 * Math.pow(1.9 / 0.15, i / 11)));
  const logv = shuffle(R, Array.from({ length: 36 }, (_, i) => 0.05 * Math.pow(60, i / 35)));
  count.forEach((n, m) => { const top = Math.floor(m / 4), l = []; for (let c = 0; c < n; c++) { const f = m % 2 ? [0.15, 0.9, 2.2][c] : [0.6, 1, 1.6][c]; l.push(leaves.length); leaves.push({ top, mid: m, vol: uneven ? logv[leaves.length] : clip(bases[m] * f, 0.1, 3), k: name === 'oddlimit' ? Math.exp(R.u(-0.7, 0.7)) : 1 }); } mids.push({ top, leaves: l }); });
  return { name, leaves, mids, tops: [0, 1, 2].map(t => mids.map((m, i) => m.top === t ? i : -1).filter(i => i >= 0)) };
}
const shapeMemo = {}, shapeOf = n => shapeMemo[n] || (shapeMemo[n] = makeShape(n));
const SIZE = { small: v => v <= 0.2, typical: v => v >= 0.45 && v <= 1.2, large: v => v >= 1.8 };

/* ---------- 沒有事件的底 ---------- */
function base(metric, shape, coup, seed, opt = {}) {
  const S = shapeOf(shape), c = COUP[coup], C = wander(mk(u32('h-common', metric, seed)));
  const mids = S.mids.map((_, m) => { const R = mk(u32('h-mid', metric, seed, m)); return { shift: R.int(-300, 300), dip: R.u(0, 0.4), W: wander(R) }; });
  const leaves = S.leaves.map((l, i) => {
    const R = mk(u32('h-leaf', metric, seed, i)), shift = R.int(-480, 480), dip = R.u(0, 0.4), level = R.u(0.87, 1.13), O = wander(R), M = mids[l.mid], T = new Float64Array(N);
    const a = Math.sqrt(c.g), b = Math.sqrt(c.m), d = Math.sqrt(c.o), dd = c.g * 0.25 + c.m * M.dip + c.o * dip;
    for (let t = 0; t < N; t++) { const h = t % DAY; T[t] = (1 + 0.35 * (c.g * CYC[h] + c.m * CYC[(h + M.shift + DAY) % DAY] + c.o * CYC[(h + shift + DAY) % DAY])) * (weekend(t) ? 1 - dd : 1) * Math.exp(a * C[t] + b * M.W[t] + d * O[t]); }
    return Object.assign({}, l, { level, T, blips: blips(metric, mk(u32('h-blip', metric, seed, opt.sharedBlip ? 'm' + l.mid : i))), noise: u32('h-noise', metric, seed, i) % 1000003 }); });
  return { metric, shape, S, coup, seed, leaves, few: !!opt.few };
}
function blips(metric, R) { // 平常就有的短暫尖峰：先決定時間和大小
  const out = [], place = (count, len) => { for (let t = 0; t < 4000 && count > 0; t++) { const s = R.int(DAY, N - len - 120); if (out.some(o => Math.abs(o.s - s) < len + 240)) continue; out.push({ s, len }); count--; } };
  place(R.int(12, 20), metric === 'queue' ? 40 : 12); if (metric === 'queue') place(R.int(3, 6), 480);
  out.forEach(o => { if (metric === 'latency') Object.assign(o, { m: R.u(2, 3.5), h: R.int(3, 9) }); else if (metric === 'cpu') Object.assign(o, { top: R.u(88, 99), h: R.int(3, 8) }); else if (o.len === 40) Object.assign(o, { a: R.u(1500, 3200), h: R.int(2, 8), d: R.int(10, 15) }); else o.cyc = Array.from({ length: R.int(3, 5) }, () => ({ per: R.int(40, 90), a: R.u(1200, 2800) })); });
  return out;
}

/* ---------- 事件 ---------- */
const STEP_DRIFT = { up: 720, stay: 2160, latency: [1.1, 1.2, 1.3], queue: [250, 500, 800], cpu: [4, 8, 12] }; // 小小的共同漂移：半天爬上去、停一天半、最後才往極限走
function makeEvent(b, R, e) { // e = { kind, str, scope, leaves, onset, jitter, drift }
  const n = b.leaves.length, one = e.scope === 'one', p = b.metric === 'latency' ? [[1.08, 1.2], [1.35, 1.6], [1.9, 2.4]] : [[1.05, 1.12], [1.2, 1.4], [1.6, 2]];
  e.u = R.u(0, 1); e.u2 = R.u(0, 1); e.peak = R.u(...p[e.str]); e.hold = R.int(20, 40); e.hold2 = R.int(60, 120);
  e.jit = Array.from({ length: n }, () => one ? 0 : R.int(0, e.jitter || 10)); e.fac = Array.from({ length: n }, () => one ? 1 : R.u(0.85, 1.15)); return e;
}
function schedule(b, sp, R) {
  const { metric, S } = b, days = metric === 'cpu' ? [R.int(2, 3), R.int(8, 9)] : pickDays(R, 3, 2, 12, 3), kinds = shuffle(R, KINDS[metric]), nk = kinds.length, at = d => HIST + d * DAY + R.int(0, DAY - 1);
  const rangeAll = S.leaves.map((_, i) => i), kidsOf = ms => ms.flatMap(m => S.mids[m].leaves);
  const pick = scope => { if (scope === 'all') return rangeAll; if (scope === 'one') { const c = rangeAll.filter(i => sp.leaf !== undefined ? i === sp.leaf : SIZE[sp.size || 'typical'](S.leaves[i].vol)); return [c[R.int(0, c.length - 1)]]; }
    if (scope === 'mid' && sp.m !== undefined) return kidsOf([sp.m]);
    if (scope === 'mid') { const c = S.mids.map((_, m) => m).filter(m => S.mids[m].leaves.length > 1); return kidsOf([c[R.int(0, c.length - 1)]]); }
    const t = R.int(0, 2), ms = S.tops[t]; return kidsOf(scope === 'top' ? ms : shuffle(R, ms.slice()).slice(0, 2)); };
  const E1 = (scope, onset, j, x) => makeEvent(b, R, Object.assign({ kind: kinds[j % nk], str: sp.str || 0, scope, leaves: pick(scope), onset, jitter: sp.jitter }, x));
  if (['one', 'mid', 'twomid', 'top', 'all'].includes(sp.scen)) return days.map((d, j) => E1(sp.scen, at(d), j));
  if (sp.scen === 'busyinc') return days.map((d, j) => E1(sp.scope, at(d), j));
  if (sp.scen === 'drift') return [HIST + R.int(1300, 2000), HIST + R.int(7200, 8000)].map((t, j) => E1(sp.scope, t, j, { kind: 'drift', drift: true }));
  if (sp.scen === 'pair') return days.flatMap((d, j) => { const c = S.mids.map((_, m) => m).filter(m => S.mids[m].leaves.length > 1), two = shuffle(R, S.mids[c[R.int(0, c.length - 1)]].leaves.slice()).slice(0, 2), t = at(d), gap = R.int(30, 240); return [E1('one', t, j, { leaves: [two[0]], str: R.int(0, 2), pair: 'first' }), E1('one', t + gap, j + 1, { leaves: [two[1]], str: R.int(0, 2), pair: 'second' })]; });
  if (sp.scen === 'past') { const o = []; [R.int(1, 3), R.int(5, 6)].forEach((d, j) => { const e = E1(sp.scope, at(d), j); if (sp.past === 'week') o.push(Object.assign({}, e, { onset: e.onset - 7 * DAY, past: true })); o.push(e); }); return o; }
  return [];
}
const need = (metric, e) => e.drift ? 3600 : metric === 'latency' ? (e.kind === 'fast' ? 160 : e.kind === 'slow' ? 700 : 520) : metric === 'queue' ? (e.kind === 'fast' ? 200 : [1500, 800, 400][e.str]) : 1440;

/* ---------- 一條最細的線 ---------- */
function leafSeries(b, i, T, evs, B) { // evs：波及到這一條的事件。回傳 { x, incs }
  const { metric } = b, l = b.leaves[i], nz = b.few ? 1 : 1 / Math.sqrt(l.vol) / (metric === 'latency' ? 1 : l.k), id = SIMID[metric], incs = [], K = l.k;
  const free = ps => l.blips.filter(o => !ps.some(p => o.s + o.len > p.onset - 240 && o.s < p.end + 240));
  const sim = plan => E.simulate(id, l.noise, { lite: true, noise: nz, plan });
  const climb = 'climbAt', S = STEP_DRIFT;
  if (metric === 'latency') {
    const L0 = t => 5 * l.level * Math.sqrt(T[Math.min(N - 1, t)]) * 2.6829; let marks = [];
    const sc = sim(c => { const f = c.f; for (let t = 0; t < N; t++) f[t] = l.level * Math.sqrt(T[t]) / (1 + 0.1 * CYC[t % DAY]);
      evs.forEach(e => { const s = e.onset + e.jit[i], top = e.scope === 'one' ? e.top : 1 + (e.top - 1) * e.fac[i]; let k = s, q;
        if (e.drift) { const p = 1 + (S.latency[e.str] - 1) * e.fac[i]; for (q = 1; q <= S.up && k < N; q++) f[k++] *= 1 + (p - 1) * q / S.up; for (q = 0; q < S.stay && k < N; q++) f[k++] *= p; marks.push({ onset: s, end: k - 1, touch: true, e }); const c0 = k; for (q = 1; q <= 360 && k < N; q++) f[k++] *= p + (Math.max(top, p) - p) * q / 360; for (q = 0; q < 60 && k < N; q++) f[k++] *= Math.max(top, p); marks.push({ onset: c0, start: s, [climb]: c0, end: Math.min(k, N - 1), e }); }
        else marks.push({ onset: s, end: Math.min(addLatency(e, f, s, top, Math.max(1.02, 0.85 * 30 / (L0(s) * 1.15))), N - 1), e }); });
      free(marks).forEach(o => { for (let q = 0; q < o.h; q++) f[o.s + q] *= o.m; }); marks.forEach(p => c.incs.push(p)); });
    marks.forEach(p => { if (p.touch) return; const t = marks.find(q => q.touch && q.e === p.e); incs.push({ e: p.e, onset: p.start || p.onset, climbAt: p.climbAt, end: p.end, impact: p.impact, touch: t ? t.impact : undefined }); });
    return { x: b.few ? sampled(sc.series.main, l.vol, T, u32('h-few', b.seed, i)) : sc.series.main, incs };
  }
  if (metric === 'queue') {
    const marks = [], sc = sim(c => { const X = c.extra; for (let t = 0; t < N; t++) c.mult[t] = 400 * l.level * T[t] / (400 + 150 * CYC[t % DAY]) / K;
      evs.forEach(e => { const s = e.onset + e.jit[i], RZ = mk(u32('h-zig', b.seed, i, e.onset)); let k = s, q;
        if (e.drift) { const p = S.queue[e.str] * e.fac[i], top = 5600 * Math.max(1, e.fac[i]); for (q = 1; q <= S.up && k < N; q++) X[k++] += p * q / S.up; for (q = 0; q < S.stay && k < N; q++) X[k++] += p; marks.push({ onset: s, end: k - 1, touch: true, e }); const c0 = k; let lv = p; for (q = 1; q <= 720 && k < N; q++) { lv = p + (top - p) * q / 720; X[k++] += lv; } while (lv > 0 && k < N - 1) { lv -= 100; X[k++] += Math.max(0, lv); } marks.push({ onset: c0, start: s, climbAt: c0, end: Math.min(k, N - 1), e }); }
        else marks.push({ onset: s, end: Math.min(addQueue(e, X, s, RZ, e.fac[i] / K), N - 1), e }); });
      free(marks).forEach(o => { let k = o.s, q; const z = a => Math.min(4000, a / K); if (o.len === 40) { const a = z(o.a); for (q = 1; q <= 3; q++) X[k++] += a * q / 3; for (q = 0; q < o.h; q++) X[k++] += a; for (q = o.d - 1; q >= 0; q--) X[k++] += a * q / o.d; } else o.cyc.forEach(y => { const up = Math.round(y.per * 0.6), dn = y.per - up, a = z(y.a); for (q = 1; q <= up; q++) X[k++] += a * q / up; for (q = dn - 1; q >= 0; q--) X[k++] += a * q / dn; }); });
      marks.forEach(p => c.incs.push(p)); });
    marks.forEach(p => { if (p.touch) return; const t = marks.find(q => q.touch && q.e === p.e); incs.push({ e: p.e, onset: p.start || p.onset, climbAt: p.climbAt, end: p.end, impact: p.impact, touch: t ? t.impact : undefined }); });
    return { x: sc.series.main, incs };
  }
  const f = B || cpuBase(b, i, T), x = new Float64Array(N), ex = new Float64Array(N), marks = evs.map(e => ({ e, onset: e.onset + e.jit[i], end: e.stop }));
  marks.forEach(p => { const L = cpuLevel(p.e, i, K); for (let k = p.onset; k < p.end; k++) ex[k] += L(k - p.onset); });
  free(marks).forEach(o => { for (let q = 0; q < o.h; q++) ex[o.s + q] += Math.max(0, o.top - f(o.s + q)); });
  for (let k = 0; k < N; k++) x[k] = Math.min(100, Math.max(0, f(k) + ex[k]));
  const hit = (a, z) => { for (let k = a + 4; k < z; k++) if ((x[k] + x[k - 1] + x[k - 2] + x[k - 3] + x[k - 4]) / 5 >= 92) return k; return -1; };
  marks.forEach(p => { const c0 = p.onset + S.up + S.stay; incs.push(p.e.drift ? { e: p.e, onset: p.onset, climbAt: c0, end: p.end, impact: hit(c0, p.end), touch: hit(p.onset, Math.min(c0, p.end)) } : { e: p.e, onset: p.onset, end: p.end, impact: hit(p.onset, p.end) }); });
  return { x, incs };
}
/* 另一種雜訊（考「請求很少」）：每一分鐘真的只有 n 筆請求（平均 240 × 量 × 流量），p95 是這 n 筆裡排第 95% 的那一筆。一筆都沒有，就沒有數字（NaN）。
 * 不用真的抽 n 筆：第 k 小的均勻亂數是 Beta(k, n+1−k)，兩個 Gamma 相除就有。x0（還沒抽樣的 p95）留著，給中間層併在一起再抽一次 */
function sampled(x0, vol, T, seed) { const R = mk(seed), x = new Float64Array(N); for (let t = 0; t < N; t++) { const mean = 240 * vol * (typeof T === 'function' ? T(t) : T[t]), n = poisson(R, mean); if (!n) { x[t] = NaN; continue; } const k = Math.ceil(0.95 * n), a = gamma(R, k), c = gamma(R, n + 1 - k); x[t] = x0[t] * Math.exp(0.6 * (probit(a / (a + c)) - 1.645)); } x.x0 = x0; return x; }
function poisson(R, m) { if (m > 40) return Math.max(0, Math.round(m + Math.sqrt(m) * R.g())); const L = Math.exp(-m); let k = 0, p = R.r(); while (p > L) { k++; p *= R.r(); } return k; }
function gamma(R, a) { const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d); for (;;) { const z = R.g(), v = Math.pow(1 + c * z, 3); if (v > 0 && Math.log(1 - R.r()) < 0.5 * z * z + d - d * v + d * Math.log(v)) return d * v; } }
function probit(p) { const f = q => ((((-7.784894002430293e-3 * q - 3.223964580411365e-1) * q - 2.400758277161838) * q - 2.549732539343734) * q + 4.374664141464968) * q + 2.938163982698783, g = q => (((7.784695709041462e-3 * q + 3.224671290700398e-1) * q + 2.445134137142996) * q + 3.754408661907416) * q + 1; if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(Math.max(p, 1e-12))); return f(q) / g(q); } if (p > 0.97575) { const q = Math.sqrt(-2 * Math.log(Math.max(1 - p, 1e-12))); return -f(q) / g(q); }
  const q = p - 0.5, r = q * q; return (((((-39.69683028665376 * r + 220.9460984245205) * r - 275.9285104469687) * r + 138.357751867269) * r - 30.66479806614716) * r + 2.506628277459239) * q / (((((-54.47609879822406 * r + 161.5858368580409) * r - 155.6989798598866) * r + 66.80131188771972) * r - 13.28068155288572) * r + 1); }
function cpuBase(b, i, T) { const l = b.leaves[i]; let f; E.simulate('cpu', l.noise, { lite: true, noise: 1 / Math.sqrt(l.vol) / l.k, plan: c => { for (let t = 0; t < N; t++) c.mult[t] = 45 * l.level * T[t] / (45 + 15 * CYC[t % DAY]) / l.k; f = c.base; } }); return f; }
function cpuLevel(e, i, K) { const S = e.str, D = STEP_DRIFT; if (e.drift) { const p = D.cpu[S] * e.fac[i]; return q => q < D.up ? p * (q + 1) / D.up : q < D.up + D.stay ? p : p + (q - D.up - D.stay) * 3 / 60; }
  const r = (e.kind === 'creep' ? 1.2 + 0.8 * e.u : 0.5 + 0.3 * e.u) * [0.6, 1, 1.8][S] * e.fac[i] / 60 / K, s0 = (e.kind === 'step' ? [10, 15, 22][S] + [4, 7, 6][S] * e.u2 : 0) / K; return q => s0 + r * (q + 1); }

/* ---------- 一個世界 ----------
 * sp.scen：normal、busy、holiday、shift（沒事）；one、mid、twomid、top、all、drift、busyinc、pair、past（有事）
 * 回傳每一條線（沒被動到的，changed 是 false）、事件、動過的流量。sp.noEvent：同一個世界拿掉事故（只有流量有變的那幾種才需要） */
function world(b, sp) {
  const { metric, S } = b, R = mk(u32('h-event', metric, b.shape, b.coup, sp.scen, sp.scope, sp.size, sp.str, sp.past, sp.jitter, b.seed, ...(sp.leaf === undefined ? [] : ['leaf', sp.leaf]), ...(sp.m === undefined ? [] : ['mid', sp.m]))), evs = schedule(b, sp, R), T = b.leaves.map(l => l.T), touched = new Set();
  const touch = i => { if (!touched.has(i)) { T[i] = Float64Array.from(T[i]); touched.add(i); } return T[i]; };
  const ramp = (t, s, len, up) => { for (let q = 0; q < len && s + q < N; q++) t[s + q] *= 1 + (up - 1) * Math.min(1, q / 45, (len - q) / 45); };
  const busy = []; const busyAt = (s, len, up) => { busy.push([s, s + len + 10]); b.leaves.forEach((_, i) => ramp(touch(i), s + R.int(0, 10), len, 1 + (up - 1) * R.u(0.9, 1.1))); };
  if (sp.scen === 'busy') pickDays(R, 3, 1, 12, 3).forEach(d => busyAt(HIST + d * DAY + R.int(0, DAY - 1), R.int(180, 600), UP[metric][sp.str]));
  if (sp.scen === 'busyinc') evs.forEach(e => busyAt(e.onset - R.int(60, 180), Math.min(need(metric, e) + 300, 1500), UP[metric][sp.bl || 0]));
  if (sp.scen === 'holiday') { const d = HIST - R.int(2, 6) * DAY; b.leaves.forEach((_, i) => { const t = touch(i); for (let q = d; q < d + DAY; q++) t[q] *= 0.6; }); }
  let shift = null; if (sp.scen === 'shift') { const c = S.leaves.map((_, i) => i).filter(i => SIZE[sp.size](S.leaves[i].vol)), i = c[R.int(0, c.length - 1)], t = touch(i), s = HIST + R.int(1, 4) * DAY + R.int(0, DAY - 1); for (let q = s; q < N; q++) t[q] *= UP[metric][sp.str]; shift = { leaf: i, at: s }; }
  if (metric === 'latency') evs.forEach(e => { const t = Math.min(N - 1, e.onset + (e.drift ? 3000 : 480)), bs = e.leaves.map(i => 5 * b.leaves[i].level * Math.sqrt(T[i][t]) * 2.6829).sort((p, q) => p - q), mid = bs[(bs.length - 1) >> 1]; e.top = Math.max((e.drift ? 1.2 : e.peak) * 30 / mid, 1.12 * 30 / bs[bs.length - 1]); });
  const list = sp.noEvent ? [] : evs, B = {};
  if (metric === 'cpu') list.forEach(e => { let first = Infinity; const lim = e.drift ? 3 : 5; e.leaves.forEach(i => { B[i] = B[i] || cpuBase(b, i, T[i]); const L = cpuLevel(e, i, b.leaves[i].k), s = e.onset + e.jit[i], w = []; let sum = 0; for (let k = s; k < Math.min(N - 200, s + lim * DAY, first); k++) { const v = Math.min(100, B[i](k) + L(k - s)); w.push(v); sum += v; if (w.length > 5) sum -= w.shift(); if (w.length === 5 && sum / 5 >= 92 && !(e.drift && k < s + STEP_DRIFT.up + STEP_DRIFT.stay)) { first = k; break; } } }); e.stop = Math.min(N - 1, (first === Infinity ? e.onset + lim * DAY : first) + e.hold2); });
  const leaves = b.leaves.map((l, i) => { const mine = list.filter(e => e.leaves.includes(i)); if (!mine.length && !touched.has(i)) return { changed: false }; return Object.assign({ changed: true }, leafSeries(b, i, T[i], mine, B[i])); });
  const events = list.map(e => { const inc = {}; leaves.forEach((s, i) => (s.incs || []).forEach(c => { if (c.e === e) inc[i] = c; })); const L = Object.values(inc), hit = L.filter(c => c.impact >= 0); return { scope: e.scope, kind: e.kind, str: e.str, pair: e.pair, past: !!e.past, drift: !!e.drift, leaves: e.leaves, inc, mids: [...new Set(e.leaves.map(i => S.leaves[i].mid))], onset: Math.min(...L.map(c => c.onset)), end: Math.max(...L.map(c => c.end)), impact: hit.length ? Math.min(...hit.map(c => c.impact)) : -1 }; });
  return { b, sp, T, leaves, events, shift, busy };
}
module.exports = { sampled, base, world, leafSeries, blips, shapeOf, SIZE, COUP, LIMIT, UP, STEP_DRIFT, N, HIST, DAY, mk, u32 };
