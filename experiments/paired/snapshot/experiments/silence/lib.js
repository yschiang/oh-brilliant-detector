/* 「沒聲音」實驗的零件：模擬交易量、紅隊、規則、計分。只讀 site/engine.js，不改它。
 *
 * 從引擎直接用：E.util.mk（亂數）、E.util.baseline / rollAvg / rollMin（對帳用的慢路徑）、E.applyFor、E.episodes、E.score、E.aggregate、
 *              E.HIST / N / DAY / MERGE_MIN / TAIL_MIN / TARGET。
 * 引擎沒有匯出、只好在這裡重寫的：wk()、cy()、cyc()（流量型態）、ar()（有慣性的噪音）。run.js --check 會拿引擎的資料反推，確認型態一樣。
 * optimize.js 是指令、不能 require，所以 union() 和 scoreIv() 也是照它重寫。--check 會和 E.score 對帳。
 */
'use strict';
const path = require('path');
const E = require(path.join(__dirname, '../../site/engine.js'));
const { DAY, HIST, N } = E, WEEK = 7 * DAY, mk = E.util.mk;

/* ---------- 流量型態 ---------- */
const cyc = i => Math.cos(2 * Math.PI * (((i % DAY) / 60) - 15) / 24); // 下午 3 點最高（同引擎）
const wk = (pf, i) => { if (pf !== 'weekend') return 1; const wd = (5 + Math.floor(i / DAY)) % 7; return wd === 0 || wd === 6 ? 0.7 : 1; }; // 第 0 天是週五（同引擎）
const cy = (pf, i) => pf === 'flat' ? 0.25 * cyc(i) : cyc(i);
const PROFILES = ['daily', 'flat', 'weekend', 'night', 'batch'];
const PNAME = { daily: '每天差不多', flat: '24 小時都在跑', weekend: '週末七成', night: '半夜幾乎沒量', batch: '一批一批來' };
const PEAK = 10;          // 平均每分鐘 10 筆。白天最高 16、半夜最低 4
const NIGHT_RATE = 0.2;   // night 型態：23 點到 5 點平均 5 分鐘才 1 筆
function rate(pf, i) { // 每分鐘平均幾筆（batch 是「有批次在跑」時的量）
  const v = PEAK * (1 + 0.6 * cy(pf, i)) * wk(pf, i);
  if (pf !== 'night') return v;
  const h = (i % DAY) / 60, w = h >= 7 && h < 21 ? 1 : h >= 23 || h < 5 ? 0 : h >= 21 ? (23 - h) / 2 : (h - 5) / 2; // 兩小時漸變
  return NIGHT_RATE + (v - NIGHT_RATE) * w;
}
const BATCH_ON = [10, 40], BATCH_GAP = { min: 3, mean: 4 }; // 跑 10–40 分鐘，停 3 分鐘 + 指數分布（平均再 4 分鐘，偶爾很長）
const BATCH_DUTY = 25 / 32;
const TROUGH = [0, 360]; // 每天最安靜的 6 小時：0 點到 6 點
const usual = (pf, i) => rate(pf, i) * (pf === 'batch' ? BATCH_DUTY : 1);
const USUAL60 = {}; // 接下來 60 分鐘平常有幾筆。用來定義「這時候沒聲音，有沒有人會在意」
PROFILES.forEach(pf => { const c = new Float64Array(WEEK), P = new Float64Array(2 * WEEK + 1); for (let i = 0; i < 2 * WEEK; i++) P[i + 1] = P[i] + usual(pf, i % WEEK); for (let i = 0; i < WEEK; i++) c[i] = P[i + 60] - P[i]; USUAL60[pf] = c; });
const MIN60 = 120; // 接下來一小時平常不到 120 筆（每分鐘 2 筆），就不在這時候放「好抓」「普通」的攻擊

function poisson(R, m) { const L = Math.exp(-m); let k = 0, p = R.r(); while (p > L) { k++; p *= R.r(); } return k; }

/* 一個「系統」的正常資料。sys 決定固定維修時段，seed 決定這一次的亂數。maintMin：每週固定維修幾分鐘，0 = 沒有 */
function maintSlot(sys) { return mk(sys * 104729 + 7).int(60, WEEK - 360); }
function baseSeries(pf, seed, opt) {
  opt = opt || {};
  const R = mk(seed * 7919 + 97 + PROFILES.indexOf(pf) * 1009), x = new Uint8Array(N), planned = [];
  const phi = 0.95, s = Math.sqrt(1 - phi * phi) * 0.1; let e = 0.1 * R.g(), dayLv = 1, on = true, left = R.int(...BATCH_ON);
  for (let i = 0; i < N; i++) {
    if (i % DAY === 0) dayLv = Math.exp(0.05 * R.g()); // 每天的量差個幾 %
    e = phi * e + s * R.g();
    if (pf === 'batch' && left-- <= 0) { on = !on; left = on ? R.int(...BATCH_ON) : BATCH_GAP.min + Math.floor(-BATCH_GAP.mean * Math.log(1 - R.r())); }
    x[i] = pf === 'batch' && !on ? 0 : poisson(R, rate(pf, i) * dayLv * Math.exp(e));
  }
  if (opt.maintMin) {
    const slot = maintSlot(opt.sys);
    for (let w = 0; w < 4; w++) { const a = slot + w * WEEK + R.int(-5, 5), b = a + opt.maintMin + R.int(-5, 5); for (let i = a; i < b && i < N; i++) x[i] = 0; planned.push([a, Math.min(b, N)]); }
  }
  return { x, pf, seed, planned };
}
/* 把事件疊上去：每一筆交易以機率 f[i] 留下來（篩選）。背景不變，等於「在真的資料裡挖洞」 */
function thin(base, f, seed) {
  const R = mk(seed * 6151 + 3), x = base.x.slice();
  for (let i = 0; i < N; i++) if (f[i] < 1) { if (f[i] <= 0) { x[i] = 0; continue; } let k = 0; for (let q = 0; q < x[i]; q++) if (R.r() < f[i]) k++; x[i] = k; }
  return x;
}

/* ---------- 紅隊 ---------- */
const LEVEL_NAMES = ['好抓', '普通', '刁鑽'], H = 60;
const SPAN = { from: HIST, to: N };
/* place：在計分期均勻抽時間，不合條件重抽。len 是整件事多長 */
function place(c, len, ok, gap) {
  for (let t = 0; t < 5000; t++) {
    const s = c.R.int(c.from, c.to - len - 60); // 只留 60 分鐘給「解除」，不刻意避開或靠近尾端
    if (!ok(s)) continue;
    if (c.used.some(u => s < u[1] + gap && s + len > u[0] - gap)) continue;
    if (c.planned.some(p => s < p[1] + 120 && s + len > p[0] - 120)) continue; // 不和固定維修疊在一起：維修中的沒聲音沒有對錯可言。這段時間的代價另外用「盲區」量
    c.used.push([s, s + len]); return s;
  }
  return -1;
}
const busy = (c, at, from) => { for (let i = from; i <= at; i++) if (USUAL60[c.pf][i % WEEK] < MIN60) return false; return true; };
const inTrough = s => s % DAY >= TROUGH[0] && s % DAY < TROUGH[1];
const DEADLINE = 60;
/* attack：回傳 { onset, end, clock }。onset = 第一分鐘開始少；end = 回到正常的第一分鐘；clock = 期限從哪一分鐘起算 */
function attack(c, len, shape, clockAt, ok) {
  for (let j = 0; j < c.count; j++) {
    const s = place(c, len, ok || (q => busy(c, q + clockAt, q)), 6 * H); if (s < 0) continue;
    for (let q = 0; q < len; q++) c.f[s + q] = shape(q);
    c.incs.push({ onset: s, end: s + len, clock: s + clockAt, kind: 'silence', impact: s + clockAt + DEADLINE + E.TARGET.minLead }); // impact 這樣填，E.score 的 early（至少早 minLead 分鐘）就等於「期限內有叫」
  }
}
const MEMBERS = [
  { id: 'zero', type: 'attack', name: '突然歸零', levels: ['忙的時候（10–20 點），停 6 小時', '任何有量的時間，停 3 小時', '最安靜的 0–6 點，只停 1 小時'],
    plan(lv, c) { attack(c, [360, 180, 60][lv], () => 0, 0, [s => s % DAY >= 600 && s % DAY < 1200, null, inTrough][lv]); } },
  { id: 'decay', type: 'attack', name: '慢慢掉到零', levels: ['30 分鐘掉完', '2 小時掉完', '6 小時掉完'],
    plan(lv, c) { const D = [30, 120, 360][lv]; let k = 0; while (1 - (k + 1) / D >= 0.2 - 1e-9) k++; attack(c, D + 180, q => Math.max(0, 1 - (q + 1) / D), k); } }, // 直線往下掉，掉完再停 3 小時。k = 第一個低於平常 20% 的分鐘
  { id: 'partial', type: 'attack', name: '只掉一部分', levels: ['只剩 30%，4 小時', '只剩 50%，4 小時', '還有 70%，4 小時'],
    plan(lv, c) { const f = [0.3, 0.5, 0.7][lv]; attack(c, 240, () => f, 0); } },
  { id: 'flap', type: 'attack', name: '斷斷續續', levels: ['停 12 分、回來 3 分，共 3 小時', '停 8 分、回來 4 分，共 3 小時', '停 5 分、回來 5 分，共 3 小時'],
    plan(lv, c) { const [z, b] = [[12, 3], [8, 4], [5, 5]][lv]; attack(c, 180, q => q % (z + b) < z ? 0 : 1, 0); } },

  { id: 'lows', type: 'decoy', name: '特別安靜的半夜', levels: ['3 個半夜只有平常的 90%', '80%', '70%'],
    plan(lv, c) { const f = [0.9, 0.8, 0.7][lv], days = (c.to - c.from) / DAY, n = days > 7 ? 3 : 1, w = Math.floor(days / n); for (let j = 0; j < n; j++) { const s = c.from + (j * w + c.R.int(0, w - 1)) * DAY; for (let q = TROUGH[0]; q < TROUGH[1]; q++) c.f[s + q] = f; } } },
  { id: 'maint', type: 'decoy', name: '固定維修', levels: ['每週同一時間停 1 小時', '2 小時', '4 小時'], maint: [60, 120, 240], plan() { /* 維修在正常資料裡，歷史也有 */ } },
  { id: 'blip', type: 'decoy', name: '掉到零，自己好', levels: ['3 分鐘', '6 分鐘', '10 分鐘'],
    plan(lv, c) { const len = [3, 6, 10][lv]; for (let j = 0; j < c.count * 2; j++) { const s = place(c, len, () => true, 240); if (s >= 0) for (let q = 0; q < len; q++) c.f[s + q] = 0; } } },
  { id: 'holiday', type: 'decoy', name: '放假一天', levels: ['整天剩 35%', '整天剩 30%', '整天剩 25%'],
    plan(lv, c) { const f = [0.35, 0.3, 0.25][lv], s = c.from + c.R.int(0, (c.to - c.from) / DAY - 1) * DAY; for (let q = 0; q < DAY; q++) c.f[s + q] = f; } },
  { id: 'normal', type: 'normal', name: '完全正常', levels: ['—'], plan() {} },
  { id: 'surprise', type: 'extra', name: '臨時維修（歷史裡沒有）', levels: ['停 2 小時'], plan(lv, c) { attack(c, 120, () => 0, 0); } } // 當成事故擺，只看會不會叫，不算過關
];
/* opt：{ from, to, count } 指定計分範圍和件數，預設後 14 天、2 件 */
function build(base, m, lv, seed, opt) {
  opt = Object.assign({ from: SPAN.from, to: SPAN.to, count: 2 }, opt);
  const f = new Float32Array(N).fill(1), key = seed * 31 + MEMBERS.indexOf(m) * 7 + lv;
  const c = { R: mk(key * 7919 + 13), f, incs: [], used: [], planned: base.planned, pf: base.pf, from: opt.from, to: opt.to, count: opt.count };
  m.plan(lv, c); c.incs.sort((a, b) => a.onset - b.onset);
  return { x: thin(base, f, key), pf: base.pf, seed, member: m.id, type: m.type, lv, incidents: c.incs, from: opt.from, to: opt.to, must: m.type === 'attack' && lv < 2, quiet: m.type === 'decoy' || m.type === 'normal' };
}

/* ---------- 規則 ----------
 * timer：連續 0 筆超過 D 分鐘就叫。D 是一張 168 格的表（一週的每個小時一格）
 * low：最近 W 分鐘的筆數 < r × 平常同時段，而且平常至少 30 筆，連續成立 F 分鐘 */
function zeroRuns(x, from, to) { const o = []; for (let i = from; i < to;) { if (x[i] > 0) { i++; continue; } const s = i; while (i < to && x[i] === 0) i++; o.push([s, i]); } return o; }
const HOW = i => Math.floor(i / 60) % 168;
/* 從乾淨歷史算每一格「正常最久安靜幾分鐘」。from、to 要是整天 */
function quietStats(x, from, to) {
  const nH = (to - from) / 60, M = new Float64Array(nH), runs = zeroRuns(x, from, to); let longest = 0, zeros = 0;
  runs.forEach(([s, e]) => { const len = e - s; zeros += len; if (len > longest) longest = len; for (let h = Math.floor((s - from) / 60); h <= Math.floor((e - 1 - from) / 60); h++) if (len > M[h]) M[h] = len; });
  const Md = M.map((v, h) => Math.max(v, h ? M[h - 1] : 0, h < nH - 1 ? M[h + 1] : 0)); // 前後各多看一小時：維修早五分鐘開始，不會掉到隔壁格
  const days = nH / 24, weeks = Math.round(days / 7), h0 = from / 60, how = new Float64Array(168), hod = Array.from({ length: 24 }, () => []);
  for (let h = 0; h < nH; h++) { const b = (h0 + h) % 168; if (Md[h] > how[b]) how[b] = Md[h]; hod[h % 24].push(Md[h]); }
  hod.forEach(a => a.sort((p, q) => q - p));
  const L = { global: new Float64Array(168).fill(longest), hod: how.map((_, b) => hod[b % 24][0]), how, mix: how.map((v, b) => Math.max(v, hod[b % 24][weeks])) }; // mix：拿掉「每週一次」的那幾天之後，這個鐘點還有多久
  return { L, longest, zeroShare: zeros / (to - from) };
}
const BUCKETS = { global: '全週一個數字', hod: '一天 24 格', how: '一週 168 格', mix: '24 格 + 每週例外' };
function suggestD(stats, p) { return stats.L[p.bucket].map(v => Math.max(p.dMin, Math.ceil(p.k * v))); }
const flatD = D => new Float64Array(168).fill(D);
function merge(iv, s, e) { const n = iv.length; if (n && s - iv[n - 1] <= E.MERGE_MIN) { if (e > iv[n - 1]) iv[n - 1] = e; } else iv.push(s, e); }
function timerIv(x, D, from, to, runs) {
  const o = [];
  (runs || zeroRuns(x, from, to)).forEach(([s, e]) => { let a = -1; for (let i = s; i <= e; i++) { const on = i < e && i - s >= D[HOW(i)]; if (on && a < 0) a = i; else if (!on && a >= 0) { merge(o, a, i); a = -1; } } });
  return o;
}
const MIN_COUNT = 30, LAG = { d1: DAY, w1: WEEK, w2: 2 * WEEK };
function lowPrep(x, W, base, from, to) { // cur 和「平常」的筆數，先算好給很多組 r、F 用
  const P = new Int32Array(N + 1); for (let i = 0; i < N; i++) P[i + 1] = P[i] + x[i];
  const q = new Float64Array(to - from), S = i => P[i + 1] - P[i + 1 - W];
  for (let i = from; i < to; i++) {
    const lag = base === 'd1' ? DAY : base === 'w1' ? WEEK : 2 * WEEK; if (i + 1 - W - lag < 0) { q[i - from] = 9; continue; }
    let b; if (base === 'med3') { const u = S(i - DAY), v = S(i - WEEK), w = S(i - 2 * WEEK); b = Math.max(Math.min(u, v), Math.min(Math.max(u, v), w)); } else b = S(i - lag);
    q[i - from] = b >= MIN_COUNT ? S(i) / b : 9;
  }
  return q;
}
function lowIv(q, r, F, from) { const o = [], n = q.length; for (let i = 0; i < n;) { if (!(q[i] < r)) { i++; continue; } const s = i; while (i < n && q[i] < r) i++; if (i - s > F) merge(o, s + F + from, i + from); } return o; }

/* ---------- 計分：告警區間 [開始, 結束)，30 分鐘內先併 ---------- */
function union(a, b) {
  if (!a.length) return b; if (!b.length) return a;
  const o = []; let i = 0, j = 0;
  while (i < a.length || j < b.length) { if (j >= b.length || (i < a.length && a[i] <= b[j])) { merge(o, a[i], a[i + 1]); i += 2; } else { merge(o, b[j], b[j + 1]); j += 2; } }
  return o;
}
function scoreIv(d, iv) { // 同 E.score：叫在 [開始, 結束 + 60 分] 算叫到，其他算誤報
  const inc = d.incidents, n = inc.length, first = [], last = []; let fa = 0;
  for (let q = 0; q < iv.length; q += 2) { let hit = false; for (let k = 0; k < n; k++) if (iv[q] >= inc[k].onset && iv[q] <= inc[k].end + E.TAIL_MIN) { hit = true; if (first[k] === undefined) first[k] = iv[q]; last[k] = iv[q + 1]; } if (!hit) fa++; }
  return { fa, inc: inc.map((c, k) => first[k] === undefined ? { ok: false, detect: Infinity, clock: Infinity, reset: null } : { ok: first[k] <= c.clock + DEADLINE, detect: first[k] - c.onset, clock: first[k] - c.clock, reset: Math.max(0, last[k] - c.end) }) };
}
const toFiring = iv => { const f = new Uint8Array(N); for (let q = 0; q < iv.length; q += 2) f.fill(1, iv[q], iv[q + 1]); return f; };
const engineSc = d => ({ step: E.STEP, n: N, scoreFrom: d.from, series: { main: Float64Array.from(d.x) }, incidents: d.incidents });
const pct = (a, p) => { if (!a.length) return null; const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; }; // 同引擎的算法

module.exports = { E, DAY, HIST, N, WEEK, PROFILES, PNAME, LEVEL_NAMES, MEMBERS, BUCKETS, DEADLINE, MIN_COUNT, MIN60, USUAL60, rate, cyc, cy, wk, mk, poisson, maintSlot, baseSeries, build, thin, zeroRuns, quietStats, suggestD, flatD, HOW, timerIv, lowPrep, lowIv, union, scoreIv, toFiring, engineSc, pct };
