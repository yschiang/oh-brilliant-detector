/* 全部策略 × 全部指標：資料、格子、快的計分。引擎不改；累積（CUSUM、EWMA）直接用 experiments/cusum/lib.js，分位數用 experiments/sustained/lib.js。
 * 快的計分只用來搜尋；讀數（read.js）一律用 E.scoreRules，check.js 會把兩條路對帳。 */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const E = require('../../site/engine.js'); require('../../site/extra.js'); require('../../site/redteam.js');
const C = require('../cusum/lib.js'), S = require('../sustained/lib.js');
const U = E.util, RT = E.REDTEAM, N = E.N, HIST = E.HIST, DAY = E.DAY, RG = E.REGIMES, GAP = E.MERGE_MIN, TAIL = E.TAIL_MIN, T = E.TARGET;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), P = f => path.join(__dirname, f);
const load = f => JSON.parse(fs.readFileSync(P(f), 'utf8')), save = (f, o) => fs.writeFileSync(P(f), JSON.stringify(o));
const SETS = { tuning: { seeds: range(11001, 11020), rt: range(11301, 11308) }, check: { seeds: range(11101, 11120), rt: range(11401, 11408) }, final: { seeds: range(11201, 11220), rt: range(11501, 11508) } };
const SCEN = { queue: ['queue_steady', 'queue_zigzag'], memory: ['memory'], cpu: ['cpu'], latency: ['latency'] }, METRICS = ['queue', 'memory', 'cpu', 'latency'];
const LIMIT = m => E.SC_BY_ID[SCEN[m][0]].limit, NET = m => ({ method: 'static', params: { thr: LIMIT(m), forMin: T.limitHoldMin } });
const rulesOf = f => JSON.parse(fs.readFileSync(path.join(__dirname, '../../rules', f), 'utf8')), adopted = rulesOf('merged.json'), control = rulesOf('baseline-static.json');
const LEVELS = [0.2, 1, 3];

/* ---------- 封存：沒有 frozen.json，或檔案被改過，就不准產生驗收和最後一批資料 ---------- */
const sha = s => crypto.createHash('sha256').update(s).digest('hex'), FROZEN_FILES = ['picks.json', 'candidates.json'];
function guard(set) {
  if (set === 'tuning') return; if (!fs.existsSync(P('frozen.json'))) throw new Error('還沒有封存（frozen.json），不能產生 ' + set);
  const z = load('frozen.json'); FROZEN_FILES.forEach(f => { if (sha(fs.readFileSync(P(f))) !== z.files[f]) throw new Error(f + ' 和封存時不一樣'); });
}
const simOpt = (m, g) => Object.assign({ lite: m !== 'latency' }, g.opt); // Latency 要「壞的比例」（burn 用），其他用省時間的寫法
function* incidentsOf(m, set, g) { guard(set); for (const s of SETS[set].seeds) for (let k = 0; k < SCEN[m].length; k++) yield { sc: E.simulate(SCEN[m][k], s, simOpt(m, g)), seed: s, k }; }

/* 突升：Latency 用紅隊的 jump（容易、中等）。紅隊沒有其他指標的突升，這裡照同一套排法自己補：一分鐘內超過界限，持續 120 或 30 分鐘，每組三次 */
const JUMP = RT.MEMBERS.find(m => m.id === 'jump'), LEN = [120, 30];
const STEP = id => ({ id: 'jump', type: 'attack', home: id, name: '突升', levels: JUMP.levels, plan(lv, c) {
  for (let j = 0; j < 3; j++) { const onset = HIST + j * 4 * DAY + c.R.int(DAY / 2, 4 * DAY - 300); let k = onset; for (let q = 0; q < LEN[lv]; q++, k++) c.extra[k] = id === 'memory' ? 99.5 - c.base(k) : id === 'cpu' ? 98 - c.base(k) : 5600; c.incs.push({ onset, end: k, kind: 'jump' }); } } });
function* redteamOf(m, set, g) { guard(set);
  const opt = simOpt(m, g), home = SCEN[m], rt = SETS[set].rt, go = (mem, lv, id, s) => RT.build(mem, lv, s, id, opt)[0];
  const jm = m === 'latency' ? JUMP : STEP(home[0]); for (let lv = 0; lv < 2; lv++) for (const s of rt) yield { sc: go(jm, lv, home[0], s), step: true, lv, group: '突升' };
  for (const mem of RT.MEMBERS) { if (mem.type === 'attack') continue; for (const id of home) { if (mem.home !== 'all' && mem.home !== id) continue; for (let lv = 0; lv < (mem.type === 'normal' ? 1 : 3); lv++) for (const s of rt) yield { sc: go(mem, lv, id, s), step: false, lv, group: mem.name + (mem.type === 'normal' ? (home.length > 1 ? '（' + E.SC_BY_ID[id].short + '）' : '') : '，' + RT.LEVEL_NAMES[lv]) }; } }
}

/* ---------- 一組資料的各種線，算過就留著 ---------- */
const views = new WeakMap();
function view(sc) { let v = views.get(sc); if (v) return v;
  const memo = new Map(), once = (k, f) => { let r = memo.get(k); if (!r) memo.set(k, r = f()); return r; }, x = sc.series.main;
  let cv = null; v = { sc, x, once, runs: new Map(), get cv() { return cv || (cv = C.view(sc)); },
    s: n => sc.series[n || 'main'], avg: (w, s) => once('a' + (s || '') + w, () => U.rollAvg(v.s(s), w)), base: (w, b) => once('b' + b + w, () => U.baseline(sc, v.avg(w), b)),
    ratio: (w, b) => once('r' + b + w, () => { const a = v.avg(w), q = v.base(w, b), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = q[i] > 0 ? a[i] / q[i] : NaN; return o; }),
    jump: look => once('j' + look, () => { const j = new Float64Array(N); for (let i = 1; i < N; i++) j[i] = x[i - 1] > 0 ? x[i] / x[i - 1] : 0; return U.rollMax(j, look); }),
    reg: w => once('g' + w, () => U.rollReg(x, w)), min2: (key, a, b) => once('m' + key, () => { const o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = a[i] < b[i] ? a[i] : a[i] === a[i] ? b[i] : NaN; return o; }),
    z: (w, b) => once('z' + b + w, () => U.sigmaOf(sc, x, { winMin: w, base: b }).z) };
  views.set(sc, v); return v; }

/* 「A > t，而且 B < u（濾網）或 B > u（高度）」成立的區段 */
const BUF = new Int32Array(N + 2);
function runs(A, t, B, u, less) { let k = 0, on = false, i;
  if (!B) { for (i = 0; i < N; i++) if ((A[i] > t) !== on) { BUF[k++] = i; on = !on; } }
  else if (less) { for (i = 0; i < N; i++) if ((A[i] > t && B[i] < u) !== on) { BUF[k++] = i; on = !on; } }
  else { for (i = 0; i < N; i++) if ((A[i] > t && B[i] > u) !== on) { BUF[k++] = i; on = !on; } }
  if (on) BUF[k++] = N; return BUF.slice(0, k); }

/* ---------- 每個家族：條件的區段（不含 for）。算式照抄引擎 ---------- */
const COND = {
  static: (v, p) => runs(v.x, p.thr),
  slope: (v, p) => runs(v.reg(Math.max(2, p.winMin)).slope, p.perHour * 60 / 3600),
  predict: (v, p) => runs(v.once('p' + p.winMin + '|' + p.aheadMin, () => { const r = v.reg(Math.max(2, p.winMin)), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = r.now[i] + r.slope[i] * p.aheadMin; return o; }), p.limit),
  burn: (v, p, s) => runs(v.min2('u' + s + p.longMin + '|' + p.shortMin, v.avg(p.longMin, s), v.avg(p.shortMin, s)), p.factor * (p.budget || 0.05)),
  ratio_base: (v, p) => runs(v.ratio(p.winMin, p.base), p.ratio),
  ratio_nojump: (v, p) => runs(v.ratio(p.winMin, p.base), p.ratio, v.jump(p.lookMin), p.jump, true),
  sigma_nojump: (v, p) => runs(v.z(p.winMin, p.base), p.sigma + 1e-9, v.jump(p.lookMin), p.jump, true),
  gradual: (v, p) => runs(v.x, p.thr, v.jump(p.lookMin), p.jump, true),
  ratio_height: (v, p) => runs(v.ratio(p.winMin, p.base), p.ratio, v.avg(p.winMin), p.height, false),
  floor_rise: (v, p) => runs(v.once('f' + p.winMin, () => { const w = p.winMin, m = U.rollMin(v.x, w), o = new Float64Array(N).fill(NaN); for (let i = 2 * w - 1; i < N; i++) o[i] = m[i] - m[i - w]; return o; }), p.rise),
  spc: (v, p) => runs(v.once('s' + [p.pointMin, p.offsetMin, p.k], () => { const w = p.pointMin, off = p.offsetMin, [r, sg] = v.once('S' + w + '|' + off, () => { const a = v.avg(w), r = new Float64Array(N).fill(NaN); for (let i = off; i < N; i++) r[i] = a[i] - a[i - off]; return [r, U.rollStd(r, 1440, 360)]; }), o = new Int16Array(N); for (let i = 0; i < N; i++) if (sg[i] === sg[i] && r[i] > p.k * sg[i]) o[i] = (i >= w ? o[i - w] : 0) + 1; return o; }), p.nPoints - 0.5),
  /* 下面四個引擎沒有 */
  multiwin: (v, p) => { const s = p.longMin / p.div, A = v.min2('w' + p.base + p.longMin + '|' + s, v.ratio(p.longMin, p.base), v.ratio(s, p.base)); return p.jump ? runs(A, p.ratio, v.jump(p.lookMin), p.jump, true) : runs(A, p.ratio); },
  cusum: (v, p) => line(v, p, 'cusum'), ewma: (v, p) => line(v, p, 'ewma'),
  sustained: (v, p) => { const Q = [0.75, 0.9, 0.95, 0.99, 0.999], a = v.avg(p.winMin), l = v.once('q' + p.winMin, () => S.rollQs(a, 14 * DAY, Q))[Q.indexOf(p.q)];
    const c = v.once('Q' + [p.winMin, p.q, p.ratio, p.n], () => { const b = v.once('B' + [p.winMin, p.q, p.ratio], () => { const o = new Uint8Array(N); for (let i = HIST; i < N; i++) o[i] = a[i] > p.ratio * l[i] * (1 + 1e-9) ? 1 : 0; return o; }); return S.counts(b, p.n); }); return runs(c, p.m - 0.5); }
};
const acc = (p, form) => Object.assign({ form, unit: p.unit, win: p.winMin, h: p.h }, form === 'cusum' ? { k: p.k } : { a: p.a }, p.top ? { top: p.top } : {}, p.jump ? { jump: p.jump, look: p.lookMin } : {}, { forMin: p.forMin || 0 }); // 我們的寫法 → cusum 實驗的寫法
const line = (v, p, form) => { const q = acc(p, form), s = v.once('L' + [form, q.unit, q.win, q.k, q.a, q.top ? q.h : '', q.top], () => C.lineOf(v.cv, q)); return p.jump ? runs(s, p.h + C.EPS, v.jump(p.lookMin), p.jump, true) : runs(s, p.h + C.EPS); };
/* 掛進引擎（只在記憶體裡），讀數才能用 E.scoreRules */
['multiwin', 'cusum', 'ewma', 'sustained'].forEach(k => { E.METHODS[k] = { name: k, params: [], fn(sc, p) { const r = COND[k](view(sc), p), o = new Uint8Array(N); for (let i = 0; i < r.length; i += 2) o.fill(1, r[i], r[i + 1]); return o; } }; });

const keyOf = r => r.method + (r.series || '') + JSON.stringify(Object.keys(r.params).filter(k => k !== 'forMin' && k !== 'clear').sort().map(k => r.params[k])), full = r => r.method + '|' + (r.series || '') + '|' + Object.keys(r.params).sort().map(k => k + '=' + r.params[k]).join(',');
function fire(v, r) { // 規則 → 告警區間，中間斷不到 30 分鐘的併起來
  const ck = r.ck || (r.ck = keyOf(r)); let c = v.runs.get(ck); if (!c) v.runs.set(ck, c = COND[r.method](v, r.params, r.series));
  const f = r.params.forMin || 0, o = []; let e = -1, z = null; if (r.params.clear) { const q = v.ratio(r.params.winMin, r.params.base), t = r.params.clear; z = v.once('c' + r.params.winMin + r.params.base + t, () => { const y = new Int32Array(N + 1); y[N] = N; for (let i = N - 1; i >= 0; i--) y[i] = q[i] > t ? y[i + 1] : i; return y; }); }
  for (let i = 0; i < c.length; i += 2) { const a = c[i], b = c[i + 1]; if (z && a <= e) { if (b > e) o[o.length - 1] = e = z[b]; continue; } if (b - a <= f) continue; e = z ? z[b] : b; const k = o.length; if (k && a + f - o[k - 1] <= GAP) o[k - 1] = e; else o.push(a + f, e); }
  return o; }
const union = C.union;
function cut(iv) { let i = 0; while (i < iv.length && iv[i + 1] <= HIST) i += 2; return i ? iv.slice(i) : iv; } // 基準期裡就結束的不算分
const OUT = new Int32Array(3), H0 = new Int32Array(8);
function tally(inc, iv) { const m = inc.length; let fa = 0, early = 0, miss = 0; for (let k = 0; k < m; k++) H0[k] = -1; // 和 E.score 一樣
  for (let q = 0; q < iv.length; q += 2) { const s = iv[q]; if (iv[q + 1] <= HIST) continue; let hit = false; for (let k = 0; k < m; k++) if (s >= inc[k].onset && s <= inc[k].end + TAIL) { hit = true; if (H0[k] < 0) H0[k] = s; } if (!hit) fa++; }
  for (let k = 0; k < m; k++) { if (H0[k] < 0) miss++; else if (inc[k].kind === 'jump' ? H0[k] - inc[k].onset <= T.jumpAlertMin : inc[k].impact >= 0 && inc[k].impact - H0[k] >= T.minLead) early++; }
  OUT[0] = early; OUT[1] = miss; OUT[2] = fa; return OUT; }

/* ---------- 格子 ---------- */
const cross = o => Object.entries(o).reduce((a, [k, l]) => a.flatMap(x => l.map(v => Object.assign({}, x, { [k]: v }))), [{}]), seq = (a, b, s) => { const o = []; for (let i = 0; a + i * s <= b + 1e-9; i++) o.push(+(a + i * s).toFixed(4)); return o; };
const B3 = ['med3', 'd1', 'w1'], pick = (m, o) => o[m] || o._;
const FOR25 = [0, 1, 2, 3, 5, 7, 10, 12, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 105, 120, 150, 180, 240, 300], FOR13 = [0, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240], FOR15 = [0, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240, 300];
const RATIO = { queue: [1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10], memory: [1.03, 1.05, 1.07, 1.1, 1.12, 1.15, 1.18, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.6], cpu: [1.05, 1.08, 1.1, 1.12, 1.15, 1.18, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.7, 2], latency: [1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.6, 1.8, 2, 2.3, 2.6] };
/* 稽核後（封存前）放寬：挑中的設定卡在格子盡頭、再往外走成績會變好的，見 AUDIT.md。設定數維持在 1,925–3,072 */
const JUMP2 = { queue: [1.3, 1.5], memory: [1.1, 1.15], cpu: [1.25, 1.4], latency: [1.5, 1.7] };
const JUMPS = { queue: [1.1, 1.2, 1.4, 2], memory: [1.05, 1.1, 1.15, 1.2], cpu: [1.15, 1.25, 1.4, 1.6], latency: [1.4, 1.5, 1.7, 2] }, FOR5 = { queue: [0, 10, 30, 60, 120], memory: [0, 5, 15, 30, 60], cpu: [0, 5, 15, 30, 60], latency: [0, 2, 5, 10, 30] };
const FAMS = { // 每個家族：method、每個指標的格子
  static: m => ({ dims: { thr: seq(...{ queue: [1000, 5000, 50], memory: [60, 98, 0.5], cpu: [55, 95, 0.5], latency: [14, 34, 0.25] }[m]), forMin: FOR25 } }),
  ratio_base: m => ({ dims: { base: B3, winMin: [1, 5, 15, 30], ratio: RATIO[m], forMin: FOR15 } }),
  ratio_nojump: m => ({ dims: { base: B3, winMin: [1, 3, 10], ratio: { queue: [1.25, 1.5, 2, 2.5, 3, 4, 6, 8], memory: [1.03, 1.05, 1.07, 1.1, 1.15, 1.2, 1.3, 1.4], cpu: [1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.6], latency: [1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.7] }[m], jump: JUMPS[m], lookMin: [15, 30], forMin: FOR5[m] } }),
  sigma_nojump: m => ({ dims: { base: B3, winMin: [1, 3, 10], sigma: { queue: [2, 4, 6, 10, 15, 20, 30, 45], memory: [2, 3, 4, 5, 6, 8, 11, 15], cpu: [1, 1.5, 2, 2.5, 3, 4, 5, 7], latency: [2, 3, 3.5, 4, 4.5, 5, 6, 8] }[m], jump: JUMPS[m], lookMin: [15, 30], forMin: FOR5[m] } }),
  slope: m => ({ dims: { winMin: pick(m, { queue: [5, 15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720], latency: [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360], _: [15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440] }), perHour: { queue: [100, 200, 300, 400, 600, 800, 1200, 1600, 2000, 2400, 3000, 4000, 5000, 6000, 8000, 10000], memory: [0.3, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30], cpu: [0.3, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 45], latency: [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 15, 20, 30, 45, 60] }[m], forMin: FOR13 } }),
  floor_rise: m => ({ dims: { winMin: pick(m, { queue: [15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240, 360], latency: [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360], _: [15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440] }), rise: { queue: [100, 200, 250, 300, 400, 500, 600, 700, 800, 1000, 1200, 1500, 1800, 2200, 2600, 3000], memory: [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25], cpu: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 25, 30], latency: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 12, 15, 18] }[m], forMin: FOR13 } }),
  ratio_height: m => ({ dims: { base: B3, winMin: { latency: [1, 3, 10], queue: [1, 5, 15, 30] }[m] || [5, 15, 30], ratio: { queue: [1.5, 2, 3, 4, 6, 8], memory: [1.05, 1.08, 1.1, 1.15, 1.2, 1.3], cpu: [1.08, 1.12, 1.16, 1.2, 1.3, 1.5], latency: [1.1, 1.2, 1.3, 1.4, 1.6, 1.8] }[m], height: { queue: [1000, 2000, 3000, 4000], memory: [60, 65, 70, 80, 90], cpu: [60, 65, 70, 75, 85], latency: [14, 16, 18, 21, 25] }[m], forMin: { queue: [0, 10, 30, 90], memory: [0, 10, 30, 60], cpu: [5, 15, 30, 60], latency: [0, 2, 10, 30] }[m], clear: { queue: [1.2, 1.4, 2], memory: [1.02, 1.04, 1.08], cpu: [1.02, 1.06, 1.1], latency: [1.05, 1.1, 1.2] }[m] }, ok: p => p.clear < p.ratio }),
  burn: m => m === 'latency' ? { dims: { series: ['bad15', 'bad30'], longMin: [5, 10, 15, 30, 60, 120, 180], shortMin: [1, 3, 5, 10], factor: [0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10], forMin: [0, 2, 10, 30] } }
    : { dims: { series: ['main'], longMin: (m === 'queue' ? [5] : []).concat([10, 15, 30, 60, 120, 180, 360]), shortMin: [1, 3, 5, 10], factor: { queue: [0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.84, 0.88, 0.92, 0.96, 1], memory: seq(0.62, 0.96, 0.02), cpu: seq(0.64, 0.98, 0.02) }[m], forMin: [0, 5, 10, 30, 60], budget: [LIMIT(m)] } },
  multiwin: m => ({ dims: Object.assign({ base: B3, longMin: (m === 'queue' ? [5] : []).concat([10, 20, 30, 60, 120, 240]), div: [5, 10], ratio: m === 'latency' ? [1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.7, 2] : RATIO[m], forMin: m === 'latency' ? [0, 2, 10, 30] : [0, 5, 15, 30, 60] }, m === 'latency' ? { jump: [0, 1.5], lookMin: [30] } : {}), ok: p => p.longMin >= p.div }),
  predict: m => ({ dims: { winMin: pick(m, { queue: [3, 5, 10, 20, 30, 60, 90, 120, 240], latency: [5, 10, 20, 30, 60, 90, 120, 240], _: [15, 30, 60, 120, 240, 480, 720, 1440] }), aheadMin: [5, 15, 30, 60, 120, 240, 480, 1440], limit: [0.6, 0.7, 0.8, 0.9, 1, 1.1].map(f => +(f * LIMIT(m)).toFixed(4)), forMin: [0, 5, 10, 20, 30, 60, 120] } }),
  spc: m => ({ dims: { pointMin: (m === 'queue' ? [1] : []).concat([2, 5, 10, 15, 30]), nPoints: [2, 3, 4, 6, 9, 12], k: [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 7, 10], offsetMin: [1440, 10080], forMin: [0, 10, 30, 60] } }),
  gradual: m => ({ dims: { thr: { queue: seq(1000, 4500, 250), memory: seq(62, 90, 2), cpu: seq(60, 88, 2), latency: seq(15, 29, 1) }[m], jump: JUMPS[m], lookMin: [5, 10, 15, 30], forMin: { latency: [0, 1, 2, 3, 5, 7, 10, 15, 20, 30] }[m] || [0, 2, 5, 10, 15, 20, 30, 45, 60, 120] } }),
  cusum: m => ({ unit: { ratio: { queue: { k: [0.25, 0.5, 1, 2, 3], h: [2, 5, 10, 20, 40, 80, 150, 300, 500, 800] }, memory: { k: [0.02, 0.03, 0.05, 0.08, 0.12], h: [0.1, 0.2, 0.4, 0.7, 1, 1.5, 2.5, 4, 7, 12] }, cpu: { k: [0.03, 0.05, 0.08, 0.12, 0.2], h: [0.3, 0.7, 1, 2, 3, 5, 8, 12, 20, 30] }, latency: { k: [0.05, 0.1, 0.15, 0.2, 0.3], h: [0.2, 0.4, 0.7, 1, 1.5, 2.5, 4, 6, 10, 15] } }[m], z: { queue: { k: [1, 2, 4, 8, 12], h: [10, 30, 60, 100, 200, 400, 800, 1500, 3000, 5000] }, memory: { k: [0.5, 1, 1.5, 2, 3], h: [3, 6, 10, 15, 25, 40, 70, 120, 200, 400] }, cpu: { k: [0.5, 1, 1.5, 2, 3], h: [3, 6, 10, 20, 40, 60, 100, 160, 250, 400] }, latency: { k: [0.5, 1, 1.5, 2, 3], h: [3, 6, 10, 15, 25, 40, 60, 100, 160, 250] } }[m] }, dims: { winMin: [1, 5], top: [0, 1.2], jump: [0].concat(JUMP2[m]), lookMin: [30], forMin: [0, 10] } }),
  ewma: m => { const c = { queue: [[0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6], [2, 4, 6, 10, 15, 20, 25, 30, 40, 60]], memory: [[0.03, 0.05, 0.07, 0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4], [1, 1.5, 2, 3, 4, 5, 6, 8, 11, 15]], cpu: [[0.05, 0.08, 0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4, 0.6], [0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8]], latency: [[0.05, 0.08, 0.1, 0.13, 0.16, 0.2, 0.25, 0.3, 0.4, 0.6], [0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6]] }[m]; return { unit: { ratio: { h: c[0] }, z: { h: c[1] } }, dims: { winMin: [1, 5], a: m === 'latency' ? [0.7, 0.5, 0.3, 0.15, 0.05] : [0.5, 0.2, 0.1, 0.05, 0.02], jump: [0].concat(JUMP2[m]), lookMin: [30], forMin: FOR5[m].slice(0, 4) } }; },
  sustained: m => ({ dims: { winMin: [1, 5, 15], q: [0.75, 0.9, 0.95, 0.99, 0.999], ratio: { queue: [1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8], memory: [0.98, 1, 1.02, 1.04, 1.06, 1.08, 1.1, 1.13, 1.16, 1.2, 1.25, 1.3, 1.4, 1.5], cpu: [0.9, 0.95, 1, 1.04, 1.08, 1.12, 1.16, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.6], latency: [0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.6, 1.8, 2, 2.2] }[m], mn: ['5/5', '8/10', '10/10', '12/15', '15/15', '24/30', '30/30', '48/60', '60/60', '72/90', '90/90', '120/120', '180/180'] }, fix: p => { const [a, b] = p.mn.split('/').map(Number); p.m = a; p.n = b; delete p.mn; return p; } })
};
const FAM = Object.keys(FAMS);
/* 展開成設定。at = 每個參數在自己那一串裡的位置，拿來找鄰居 */
function grid(m, fam) { const G = FAMS[fam](m), out = [], parts = G.unit ? Object.entries(G.unit).map(([u, d]) => Object.assign({ unit: [u] }, d, G.dims)) : [G.dims];
  parts.forEach((dims, pi) => { const ks = Object.keys(dims); cross(Object.fromEntries(ks.map(k => [k, dims[k].map((_, i) => i)]))).forEach(ix => { let p = Object.fromEntries(ks.map(k => [k, dims[k][ix[k]]])); if (G.ok && !G.ok(p)) return; if (G.fix) p = G.fix(p); const r = { method: fam, params: p }; if (p.series) { if (p.series !== 'bad15') r.series = p.series; delete p.series; if (r.series === undefined && fam === 'burn') r.series = 'bad15'; } if (p.jump === 0) { delete p.jump; delete p.lookMin; } if (p.top === 0) delete p.top; r.at = pi + ':' + ks.map(k => ix[k]).join(','); out.push(r); }); });
  const idx = new Map(out.map((r, i) => [r.at, i])); out.near = i => { const [pi, s] = out[i].at.split(':'), a = s.split(',').map(Number), o = []; a.forEach((q, d) => [-1, 1].forEach(z => { const b = a.slice(); b[d] = q + z; const j = idx.get(pi + ':' + b.join(',')); if (j !== undefined) o.push(j); })); return o; }; return out; }
const bare = r => r.series ? { method: r.method, series: r.series, params: r.params } : { method: r.method, params: r.params };

/* ---------- 兩個工人分著做 ---------- */
function pool(file, tasks, log) { const { fork } = require('child_process'), out = new Array(tasks.length); let next = 0, done = 0; const t0 = Date.now();
  return new Promise((ok, bad) => { for (let w = 0; w < Math.min(2, tasks.length); w++) { const c = fork(file, ['--worker'], { execArgv: ['--max-old-space-size=3000'] }), give = () => { if (next < tasks.length) { c.send({ i: next, t: tasks[next] }); next++; } else c.disconnect(); };
    c.on('message', q => { out[q.i] = q.r; done++; if (log) console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s ${done}/${tasks.length} ${JSON.stringify(tasks[q.i]).slice(0, 80)}`); if (done === tasks.length) ok(out); give(); }); c.on('exit', code => { if (code) bad(new Error('worker ' + code)); }); give(); } }); }
const worker = f => { if (process.argv.includes('--worker')) { process.on('message', q => process.send({ i: q.i, r: f(q.t) })); return true; } return false; };
/* 干擾案例和完全正常的資料：每一組（同一種案例、同一個強度）各自平均，取最差的一組。over = 照定義已經是事故（事故以外超過界限 10 分鐘以上），不算誤報，和網站的 faClean 一樣。回傳「每 14 天次數」 */
function Decoy(nc) { const G = new Map(); return { add(d) { if (d.over === undefined) d.over = E.crossed(d.sc); if (d.over) return null; let q = G.get(d.group); if (!q) G.set(d.group, q = { n: 0, c: new Uint16Array(nc) }); q.n++; return q.c; }, worst(i) { let w = 0; for (const q of G.values()) { const x = q.c[i] / q.n; if (x > w) w = x; } return +w.toFixed(3); }, by(i) { return [...G].map(([k, q]) => [k, +(q.c[i] / q.n).toFixed(3)]); } }; }
module.exports = { Decoy, E, C, S, U, RT, N, HIST, DAY, RG, GAP, TAIL, T, SETS, SCEN, METRICS, LEVELS, LIMIT, NET, adopted, control, P, load, save, sha, FROZEN_FILES, guard, incidentsOf, redteamOf, view, runs, fire, union, cut, tally, full, FAM, FAMS, grid, bare, pool, worker, acc, range };
