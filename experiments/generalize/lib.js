/* 資料：新的序列種類。背景用引擎的積木（日夜起伏、週末、AR 雜訊、資料型態）自己組；每組 28 天只放一種題目。
 * 引擎一律從 _snapshot/ 讀（git archive 7757fd3），不讀工作目錄。 */
'use strict';
const fs = require('fs'), path = require('path'), SNAP = path.join(__dirname, '_snapshot');
const E = require(path.join(SNAP, 'site/engine.js')); require(path.join(SNAP, 'site/extra.js')); require(path.join(SNAP, 'site/redteam.js'));
const U = E.util, N = E.N, HIST = E.HIST, DAY = 1440, WEEK = 10080, RG = E.REGIMES, RT = E.REDTEAM;
const json = f => JSON.parse(fs.readFileSync(path.join(SNAP, f), 'utf8')), merged = json('rules/merged.json'), baseline = json('rules/baseline-static.json');
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const SETS = { tuning: range(8001, 8012), check: range(8101, 8112), final: range(8201, 8212), follow: range(8301, 8312) }; // follow：覆核之後補考的題目專用，不跟挑好的點混在同一張表
const RG4 = ['base', 'flat', 'weekend', 'noisy'].map(id => RG.find(r => r.id === id)); // 錯誤數沒有極限，水位高低只等於量多量少，所以只考四種
const LV = ['強', '中', '弱'];

/* ---------- 積木 ---------- */
const CYC = Float64Array.from({ length: DAY }, (_, m) => Math.cos(2 * Math.PI * (m / 60 - 15) / 24));
const cy = (o, i) => (o.profile === 'flat' ? 0.25 : 1) * CYC[i % DAY], wk = (o, i) => { if (o.profile !== 'weekend') return 1; const w = (5 + Math.floor(i / DAY)) % 7; return w === 0 || w === 6 ? 0.7 : 1; };
function ar(R, phi, sig) { const o = new Float64Array(N), s = Math.sqrt(1 - phi * phi) * sig; let e = sig * R.g(); for (let i = 0; i < N; i++) { o[i] = e; e = phi * e + s * R.g(); } return o; }
function pois(R, m) { if (!(m > 0)) return 0; if (m >= 30) return Math.max(0, Math.round(m + Math.sqrt(m) * R.g())); const L = Math.exp(-m); let k = 0, p = 1; do { k++; p *= R.r(); } while (p > L); return k - 1; }
const gam = (R, k) => { let s = 0; for (let i = 0; i < k; i++) s -= Math.log(1 - R.r()); return s / k; }; // 平均 1、變異 1/k
const mkSc = (id, limit, x, incidents, benign) => ({ id, meta: { id, limit, unit: '' }, step: 60, t0: E.T0, n: N, scoreFrom: HIST, limit, series: { main: x }, incidents, benign: benign || [], simulated: true });
const KEY = { pool: 131, disk: 101, conns: 103, lag: 107, err: 109, zero: 113, mix: 127 };

/* ---------- 有極限的三種 ---------- */
const LIMIT = { disk: 98, conns: 1000, lag: 100000, pool: 1000 };
const KINDS = {
  disk: { name: '磁碟用量', cells: { creep: ['1 天滿', '3 天滿', '7 天滿'], cleanstop: ['長 4 倍快', '長 2 倍快', '照平常長'], fill: ['1 小時滿', '3 小時滿', '8 小時滿'] }, harmless: { lateclean: ['晚 3 小時', '晚 8 小時', '晚 20 小時'], bigfile: ['多 10', '多 20', '多 30'], shift: ['永久多 4', '永久多 8', '永久多 12'] } },
  conns: { name: '連線數', cells: { leak: ['3 小時滿', '12 小時滿', '48 小時滿'], stepleak: ['先跳 200', '先跳 120', '先跳 60'] }, harmless: { burst: ['衝到 75%', '衝到 85%', '衝到 95%'], holiday: ['放 1 天', '放 3 天', '放 9 天'], shift: ['永久多 8%', '永久多 20%', '永久多 40%'] } },
  lag: { name: '訊息落後量', cells: { stall: ['45 分鐘滿', '2 小時滿', '6 小時滿'], zigup: ['掉回 50%', '掉回 70%', '掉回 85%'] }, harmless: { batch: ['多 3 萬', '多 5 萬', '多 7.5 萬'], swing: ['起伏 3 萬', '起伏 5 萬', '起伏 7.5 萬'] } }
};
const TNAME = { creep: '低點慢慢墊高', cleanstop: '清理停了', fill: '一直寫、沒有停', leak: '慢慢漏', stepleak: '先跳一階再漏', stall: '停止消化', zigup: '忽上忽下往上爬', rise: '一段時間變多', drift: '慢慢飄高', step: '跳一階，之後 24 小時', dense: '零星變密集', sparse: '很多分鐘都有，量很少', pulse: '一陣一陣：每 10–15 分鐘爆一分鐘',
  lateclean: '清理晚到', bigfile: '暫時的大檔', shift: '永久變一階', burst: '瞬間衝高', holiday: '假日', batch: '一批灌進來', swing: '起伏大但有掉回來', surge: '流量變多，錯誤等比例變多', badday: '稍微差的一天', quiet: '完全正常' };
function background(kind, seed, regime, story) { // 什麼事都沒有的 28 天，可以帶走再改
  const o = regime.opt, lv = o.level || 1, nz = o.noise || 1, R = U.mk(seed * 7919 + KEY[kind]), x = new Float64Array(N), b = { kind, seed, regime, story, R, lv, nz, o };
  const dayf = Float64Array.from({ length: 28 }, () => story === 'uneven' ? Math.exp(0.12 * R.g()) : 1); // uneven：每一天不一樣高
  if (kind === 'pool') { // 不照 CPU 寫的連線數：上班時間一段平的高原，其他時間低；開始和結束是跳的；數字是 20 個一組的；大約每 3 天重啟一次，掉下去 10 分鐘內回來
    const e = ar(R, 0.97, 15 * nz), up = range(0, 27).map(() => [480 + R.int(-20, 20), 1200 + R.int(-20, 20)]), lvl = range(0, 27).map(() => 560 + 40 * R.g()); b.base = new Float64Array(N); b.e = e; const re = []; for (let t = R.int(0, 4320); t < N; t += R.int(2880, 5760)) re.push(t);
    for (let i = 0; i < N; i++) { const d = Math.floor(i / DAY), m = i % DAY, on = m >= up[d][0] && m < up[d][1], h = o.profile === 'flat' ? 500 : on ? lvl[d] : 180; b.base[i] = h * lv * wk(o, i); } re.forEach(t => { for (let q = 0; q < 10 && t + q < N; q++) b.base[t + q] *= 0.2 + 0.08 * q; }); for (let i = 0; i < N; i++) x[i] = Math.max(0, 20 * Math.round((b.base[i] + e[i]) / 20));
  } else if (kind === 'disk') { // 平常：一天長 10，凌晨 3 點清掉。uneven：隔 14–34 小時才清一次
    const e = ar(R, 0.9, 0.15 * nz); b.grow = new Float64Array(N); b.cleans = []; let next = 180, v = 6; for (let i = 0; i < N; i++) { b.grow[i] = 10 / DAY * (1 + cy(o, i) / 3) * wk(o, i) * dayf[Math.floor(i / DAY)]; if (i === next) { b.cleans.push(i); next = i + (story === 'uneven' ? R.int(840, 2040) : DAY); v = 0; } else v += b.grow[i]; x[i] = 45 * lv + v + e[i]; }
  } else if (kind === 'conns') { const e = ar(R, 0.9, 12 * nz); b.base = new Float64Array(N); b.e = e; for (let i = 0; i < N; i++) { b.base[i] = (400 + 150 * cy(o, i)) * lv * wk(o, i) * dayf[Math.floor(i / DAY)]; x[i] = Math.max(0, b.base[i] + e[i]); }
  } else { const e = ar(R, 0.9, 900 * nz); let k = 0; const z = new Float64Array(N); while (k < N) { const p = R.int(10, 25), a = 6000 * R.u(0.5, 1); for (let q = 0; q < p && k < N; q++) z[k++] = a * (q < p * 0.6 ? q / (p * 0.6) : (p - q) / (p * 0.4)); } for (let i = 0; i < N; i++) x[i] = Math.max(0, (12000 + 5000 * cy(o, i)) * lv * wk(o, i) * dayf[Math.floor(i / DAY)] + z[i] + e[i]); }
  b.x = x; return b;
}
const hash = s => { let h = 7; for (const c of s) h = Math.imul(h, 31) + c.charCodeAt(0) | 0; return h >>> 0; };
/* 幾乎是 0 的那一種，型態只影響請求量。每個型態用不同的亂數，不然四種型態會是同一題重複算 */
const rngOf = (b, role, type, lv) => U.mk((b.seed * 7919 + hash([b.kind, type, lv, b.share || '', b.vol || ''].concat(b.kind === 'zero' ? [b.regime.id] : []).join('|'))) >>> 0);
const atLimit = (x, L) => { let r = 0; for (let i = HIST; i < N; i++) { r = x[i] >= L ? r + 1 : 0; if (r > 10) return true; } return false; }; // 數字被極限擋住，不會「超過」，所以碰到極限 10 分鐘就算真的出事，不算誤報
function place(b, type, lv, role) { // 在背景上放一題。回傳 { sc, bg, role, type, lv }
  const R = rngOf(b, role, type, lv), x = Float64Array.from(b.x), L = LIMIT[b.kind], incs = [], ben = [], o = b.o; let k, q;
  const climb = (s, rate, from) => { let v = from || 0; k = s; while (k < N - 200) { v += rate; x[k] = b.x[k] + v; if (x[k++] >= L) break; } const hold = R.int(20, 40); for (q = 0; q < hold && k < N; q++) { x[k] = b.x[k] + v; k++; } incs.push({ onset: s, end: Math.min(k, N - 1), kind: type }); };
  const at = need => HIST + R.int(720, Math.max(721, 14 * DAY - Math.ceil(need) - 300));
  if (type === 'creep') { const D = [1, 3, 7][lv] * DAY; climb(at(D * 1.2), (L - 55 * b.lv) / D); }
  else if (type === 'cleanstop') { const g = [4, 2, 1][lv], c = b.cleans.filter(i => i > HIST + 720 && i < N - 6.5 * DAY / g), s = c[R.int(0, Math.max(0, Math.min(c.length - 1, 5)))]; let v = b.x[s - 1]; k = s; while (k < N - 200) { v += g * b.grow[k]; x[k] = v + 0.15 * R.g(); if (x[k++] >= L) break; } const h = R.int(20, 40); for (q = 0; q < h && k < N; q++) x[k++] = v; incs.push({ onset: s, end: Math.min(k, N - 1), kind: type }); }
  else if (type === 'fill') { const D = [60, 180, 480][lv]; climb(at(D), (L - 50 * b.lv) / D); }
  else if (type === 'leak') { const D = [180, 720, 2880][lv]; climb(at(D * 1.5), (L - 400 * b.lv) / D); }
  else if (type === 'stepleak') climb(at(1500), (L - 400 * b.lv - 100) / 720, [200, 120, 60][lv]);
  else if (type === 'stall') { const D = [45, 120, 360][lv]; climb(at(D * 1.3), (L - 14000 * b.lv) / D); }
  else if (type === 'zigup') { const s = at(1800), back = [0.5, 0.7, 0.85][lv]; let v = 0, hit = false; k = s; while (!hit && k < N - 200) { const per = R.int(40, 90), up = Math.round(per * 0.6), a = L * R.u(0.2, 0.4); for (q = 0; q < up && !hit; q++) { v += a / up; x[k] = b.x[k] + v; if (x[k++] >= L) hit = true; } if (hit) break; for (q = 0; q < per - up; q++) { v -= a * back / (per - up); x[k] = b.x[k] + v; k++; } } const h = R.int(20, 40); for (q = 0; q < h && k < N; q++) { x[k] = b.x[k] + v; k++; } incs.push({ onset: s, end: Math.min(k, N - 1), kind: type }); }
  else if (type === 'lateclean') { const late = [180, 480, 1200][lv]; [1, 5, 9].forEach(j => { const s = b.cleans.filter(i => i > HIST + j * DAY)[0]; if (!s || s + late > N - 10) return; const nx = b.cleans.find(i => i > s) || N; for (k = s; k < Math.min(s + late, nx); k++) x[k] = b.x[k] + b.x[s - 1] - 45 * b.lv; ben.push({ start: s, end: k }); }); }
  else if (type === 'bigfile') { [0, 1, 2].forEach(j => { const s = HIST + j * 4 * DAY + R.int(DAY, 3 * DAY), h = R.int(10, 60); for (k = s; k < s + h; k++) x[k] += [10, 20, 30][lv] * Math.min(1, (k - s + 1) / 5); ben.push({ start: s, end: k }); }); }
  else if (type === 'burst') { [0, 1, 2].forEach(j => { const s = HIST + j * 4 * DAY + R.int(DAY, 3 * DAY), h = R.int(5, 15), top = [0.75, 0.85, 0.95][lv] * L; for (k = s; k < s + h; k++) x[k] = Math.max(x[k], top + 5 * R.g()); ben.push({ start: s, end: k }); }); }
  else if (type === 'shift') { const s = HIST + R.int(2, 5) * DAY + R.int(0, DAY - 1); for (k = s; k < N; k++) x[k] = b.kind === 'disk' ? b.x[k] + [4, 8, 12][lv] : b.base[k] * [1.08, 1.2, 1.4][lv] + b.e[k]; ben.push({ start: s, end: N - 1 }); }
  else if (type === 'holiday') { const s = HIST + R.int(1, 2) * DAY, e = s + [1, 3, 9][lv] * DAY; for (k = s; k < e; k++) x[k] = Math.max(0, b.base[k] * 0.6 + b.e[k]); ben.push({ start: s, end: e + DAY }); }
  else if (type === 'batch') { [0, 1, 2, 3].forEach(j => { const s = HIST + j * 3 * DAY + R.int(DAY, 3 * DAY), a = [30000, 50000, 75000][lv] * R.u(0.8, 1), d = R.int(20, 40); for (k = s; k < s + 5; k++) x[k] += a * (k - s + 1) / 5; for (q = d; q > 0; q--) x[k++] += a * q / d; ben.push({ start: s, end: k }); }); }
  else if (type === 'swing') { [0, 1, 2].forEach(j => { let s = HIST + j * 4 * DAY + R.int(DAY, 3 * DAY); k = s; for (let c = 0; c < 5; c++) { const per = R.int(40, 90), up = Math.round(per * 0.6), a = [30000, 50000, 75000][lv] * R.u(0.8, 1); for (q = 1; q <= up; q++) x[k++] += a * q / up; for (q = per - up - 1; q >= 0; q--) x[k++] += a * q / (per - up); } ben.push({ start: s, end: k }); }); }
  else if (type !== 'quiet') throw new Error(type);
  if (b.kind !== 'lag') for (k = HIST; k < N; k++) x[k] = Math.min(b.kind === 'disk' ? 100 : L, x[k]);
  incs.forEach(c => { c.impact = -1; for (let i = c.onset; i <= c.end; i++) if (x[i] >= L) { c.impact = i; break; } });
  const sc = mkSc(b.kind, L, x, incs, ben); return { kind: b.kind, seed: b.seed, regime: b.regime, role, type, lv, sc, b, over: !incs.length && (E.crossed(sc) || (b.kind === 'pool' && atLimit(x, L))) };
}

/* ---------- 錯誤數 ----------
 * 請求 q：每分鐘平均 600 筆，跟日夜、週末走；錯誤 = Poisson(q × 平常失敗的比例 × 倍數)。平常失敗的比例自己也會慢慢晃（約一成）。
 * story（難題，一次改一件）見 STORIES。 */
const SHARES = [0.01, 0.1];
const STORIES = {
  tidy: '整齊版：錯誤大致跟著請求走', night: '半夜的失敗比例是白天的 3 倍，每天一樣', wander: '失敗比例自己慢慢飄，常常差到三成', clumpy: '錯誤一團一團來，比單純的機率更抖', fixed: '一半的錯誤跟流量無關，固定在那裡',
  traffic: '出事時流量剛好多四成', halved: '出事時流量剛好剩一半', retry: '失敗的會重送，請求量跟著變多', gaps: '請求量缺資料：出事前 1 小時開始斷 3 小時', lowvol: '量很少：平均每分鐘 60 筆', dirty: '歷史不乾淨：前 14 天有兩次同樣的事故、三次瞬間爆量', uneven: '每一天的流量不一樣高（約一成多）' };
function errBackground(seed, regime, share, story, vol) {
  const o = regime.opt, nz = o.noise || 1, lv = o.level || 1, R = U.mk(seed * 7919 + KEY.err + Math.round(share * 1e4)), V = (vol || (story === 'lowvol' ? 60 : 600)) * lv, a = ar(R, 0.9, 0.03 * nz), w = ar(R, story === 'wander' ? 0.998 : 0.99, (story === 'wander' ? 0.3 : 0.1) * (story === 'wander' ? 1 : nz)), q = new Float64Array(N), p = new Float64Array(N), y = new Float64Array(N);
  const df = Float64Array.from({ length: 28 }, () => story === 'uneven' ? Math.exp(0.12 * R.g()) : 1);
  const b = { kind: 'err', seed, regime, share, story: story || 'tidy', vol, V, o, q, p, fix: story === 'fixed' ? V * share / 2 : 0, clump: story === 'clumpy' };
  for (let i = 0; i < N; i++) { q[i] = pois(R, V * (1 + cy(o, i) * (story === 'steep' ? 0.9 : 1 / 3)) * wk(o, i) * df[Math.floor(i / DAY)] * Math.exp(a[i])); p[i] = share * Math.exp(w[i]) * (story === 'fixed' ? 0.5 : 1) * (story === 'night' && i % DAY < 360 ? 3 : 1); y[i] = draw(R, b, i, q[i], 1); }
  if (story === 'dirty') { [3, 9].forEach(d => { const s = d * DAY + R.int(0, 1200); for (let i = s; i < s + 120; i++) y[i] = draw(R, b, i, q[i], 3); }); [1, 6, 11].forEach(d => { const s = d * DAY + R.int(0, 1400); y[s] = Math.round(y[s] * 15 + 5); q[s] = Math.max(q[s], y[s]); }); }
  b.x = y; return b;
}
const draw = (R, b, i, q, f) => Math.min(q, pois(R, (q * b.p[i] + b.fix) * f * (b.clump ? gam(R, 2) : 1)));
const ERR = { cells: { rise: ['4 倍', '2 倍', '1.5 倍'], drift: ['4 倍', '2 倍', '1.5 倍'], step: ['4 倍', '2 倍', '1.5 倍'] }, harmless: { burst: ['5 倍', '15 倍', '40 倍'], holiday: ['流量剩 70%', '流量剩 40%', '流量剩 20%'] }, surge: ['流量 1.5 倍', '流量 2 倍', '流量 3 倍'] };
KINDS.pool = { name: '連線數，不照 CPU 寫的', cells: KINDS.conns.cells, harmless: KINDS.conns.harmless };
KINDS.err = { name: '錯誤數，平常就有', cells: ERR.cells, harmless: ERR.harmless, surge: { surge: ERR.surge } };
const DUR = [30, 60, 120, 240], ri = r => RG.indexOf(r);
function placeErr(b, type, lv, role) {
  const R = rngOf(b, role, type, lv), y = Float64Array.from(b.x), q = Float64Array.from(b.q), incs = [], ben = [], f = [4, 2, 1.5][lv]; let k;
  const seg = (s, e, g, m) => { for (k = s; k < e && k < N; k++) { const up = g(k - s), t = m ? m(k - s) : 1; if (t !== 1) q[k] = pois(R, b.q[k] * t); if (b.story === 'retry' && !m) { const extra = pois(R, q[k] * b.p[k] * (up - 1)); q[k] += extra; } y[k] = Math.min(q[k], draw(R, b, k, q[k], up)); } };
  const mul = b.story === 'traffic' ? () => 1.4 : b.story === 'halved' ? () => 0.5 : null;
  if (type === 'rise') { const D = DUR[(b.seed + ri(b.regime) + lv) % 4], s = HIST + R.int(720, 14 * DAY - D - 300); seg(s, s + D, () => f, mul); incs.push({ onset: s, end: s + D, kind: type, dur: D, f, ref: 0 }); }
  else if (type === 'step') { const s = HIST + R.int(720, 12 * DAY); seg(s, s + DAY, () => f, mul); incs.push({ onset: s, end: s + DAY, kind: type, dur: DAY, f, ref: 0 }); }
  else if (type === 'drift') { const D = Math.round(R.u(6, 36) * 60), s = HIST + R.int(720, 14 * DAY - D - 500); seg(s, s + D + 120, i => 1 + (f - 1) * Math.min(1, i / D), mul); incs.push({ onset: s, end: s + D + 120, kind: type, dur: D + 120, f, ramp: D, ref: Math.round(D / 2) }); }
  else if (type === 'burst') [0, 1, 2].forEach(j => { const s = HIST + j * 4 * DAY + R.int(DAY, 3 * DAY), n = pois(R, (b.q[s] * b.p[s] + b.fix) * [5, 15, 40][lv]); y[s] = n; q[s] += n; ben.push({ start: s, end: s + 1 }); });
  else if (type === 'holiday') { const s = HIST + R.int(1, 9) * DAY; seg(s, s + DAY, () => 1, () => [0.7, 0.4, 0.2][lv]); ben.push({ start: s, end: s + DAY }); }
  else if (type === 'surge') [0, 1, 2].forEach(j => { const s = HIST + j * 4 * DAY + R.int(DAY, 3 * DAY), D = R.int(60, 180); seg(s, s + D, () => 1, () => [1.5, 2, 3][lv]); ben.push({ start: s, end: s + D }); });
  else if (type !== 'quiet') throw new Error(type);
  if (b.story === 'gaps' && incs.length) { for (k = incs[0].onset - 60; k < incs[0].onset + 120; k++) q[k] = NaN; }
  return finishErr(b, y, q, role, type, lv, incs, ben);
}
function finishErr(b, y, q, role, type, lv, incs, ben) { incs.forEach(c => { c.impact = felt(c, 'T60'); }); return { kind: b.kind, seed: b.seed, regime: b.regime, share: b.share, story: b.story, role, type, lv, sc: mkSc(b.kind, null, y, incs, ben), q, b, over: false }; }
/* 錯誤數沒有極限，所以「使用者有感」是約定的。預設 T60：出事後 60 分鐘（慢慢飄的，從漲到一半算起）；事故先結束，就是結束那一刻。 */
const FELT = { T30: '出事 30 分鐘後', T60: '出事 60 分鐘後（預設）', T120: '出事 120 分鐘後', budget: '多出來的錯誤，累積到平常 60 分鐘的量', pt1: '失敗比例多 1 個百分點，撐 30 分鐘', pt5: '失敗比例多 5 個百分點，撐 30 分鐘' };
function felt(c, def, share) { // 回傳分鐘位置；-1 = 照這個定義沒有感覺
  const last = c.end; if (def[0] === 'T') return Math.min(last, c.onset + c.ref + +def.slice(1));
  const up = i => c.ramp ? 1 + (c.f - 1) * Math.min(1, i / c.ramp) : c.f; let sum = 0, run = 0;
  for (let i = 0; i < c.end - c.onset; i++) { if (def === 'budget') { sum += up(i) - 1; if (sum >= 60) return c.onset + i; } else { run = share * (up(i) - 1) >= +def.slice(2) / 100 - 1e-9 ? run + 1 : 0; if (run >= 30) return c.onset + i; } } return -1;
}

/* ---------- 幾乎都是 0 的錯誤數：平常一天約 4 個，請求每分鐘 600 筆 ---------- */
KINDS.zero = { name: '錯誤數，平常幾乎是 0', cells: { dense: ['每分鐘 8 個', '每分鐘 4 個', '每分鐘 2 個'], sparse: ['每分鐘 1.2 個', '每分鐘 0.5 個', '每分鐘 0.15 個'], pulse: ['一次 50 個', '一次 20 個', '一次 8 個'] }, harmless: { burst: ['一分鐘 10 個', '一分鐘 50 個', '一分鐘 200 個'], badday: ['一天 8 個', '一天 12 個', '一天 20 個'] } };
const ZSTORIES = { tidy: '整齊版', dirty: '歷史不乾淨：前 14 天有兩次同樣的事故、三次瞬間爆量', busier: '平常一天 40 個', nightly: '每天凌晨 2 點的固定工作，10 分鐘內約 15 個錯誤', gaps: '請求量缺資料', lowvol: '請求很少：平均每分鐘 6 筆', clumpy: '錯誤三五個一起來' };
function zeroBackground(seed, regime, story, vol) {
  const o = regime.opt, nz = o.noise || 1, R = U.mk(seed * 7919 + KEY.zero + RG.indexOf(regime) * 1000003), V = story === 'lowvol' ? 6 : vol || 600, a = ar(R, 0.9, 0.03 * nz), q = new Float64Array(N), y = new Float64Array(N), r0 = (story === 'busier' ? 40 : 4) / DAY;
  for (let i = 0; i < N; i++) { q[i] = pois(R, V * (1 + cy(o, i) / 3) * wk(o, i) * Math.exp(a[i])); y[i] = story === 'clumpy' ? (R.r() < r0 / 3 ? 1 + pois(R, 2) : 0) : pois(R, r0); if (story === 'nightly' && i % DAY >= 120 && i % DAY < 130) y[i] += pois(R, 1.5); q[i] = Math.max(q[i], y[i]); }
  if (story === 'dirty') { [3, 9].forEach(d => { const s = d * DAY + R.int(0, 1200); for (let i = s; i < s + 60; i++) y[i] = pois(R, 4); }); [1, 6, 11].forEach(d => { y[d * DAY + R.int(0, 1400)] = 50; }); }
  return { kind: 'zero', seed, regime, story: story || 'tidy', o, V, q, x: y };
}
function placeZero(b, type, lv, role) {
  const R = rngOf(b, role, type, lv), y = Float64Array.from(b.x), q = Float64Array.from(b.q), incs = [], ben = []; let k;
  if (type === 'dense' || type === 'sparse') { const D = (type === 'dense' ? [30, 60, 90, 120] : [120, 180, 240, 360])[(b.seed + ri(b.regime) + lv) % 4], r = (type === 'dense' ? [8, 4, 2] : [1.2, 0.5, 0.15])[lv], s = HIST + R.int(720, 14 * DAY - D - 300); for (k = s; k < s + D; k++) { y[k] = b.story === 'clumpy' ? (R.r() < r / 3 ? 1 + pois(R, 2) : 0) : pois(R, r); q[k] = Math.max(q[k], y[k]); } incs.push({ onset: s, end: s + D, kind: type, dur: D, f: r, ref: 0 }); }
  else if (type === 'pulse') { const D = [60, 90, 120, 180][(b.seed + ri(b.regime) + lv) % 4], s = HIST + R.int(720, 14 * DAY - D - 300); for (k = s; k < s + D; k += R.int(10, 15)) { y[k] = Math.max(1, pois(R, [50, 20, 8][lv])); q[k] = Math.max(q[k], y[k]); } incs.push({ onset: s, end: s + D, kind: type, dur: D, f: [50, 20, 8][lv], ref: 0 }); }
  else if (type === 'burst') [0, 1, 2].forEach(j => { const s = HIST + j * 4 * DAY + R.int(DAY, 3 * DAY); y[s] = [10, 50, 200][lv]; q[s] += y[s]; ben.push({ start: s, end: s + 1 }); });
  else if (type === 'badday') [2, 8].forEach(j => { const s = HIST + j * DAY; for (k = s; k < s + DAY; k++) y[k] += pois(R, [4, 8, 16][lv] / DAY); ben.push({ start: s, end: s + DAY }); });
  else if (type !== 'quiet') throw new Error(type);
  if (b.story === 'gaps' && incs.length) for (k = incs[0].onset - 60; k < incs[0].onset + 120; k++) q[k] = NaN;
  return finishErr(b, y, q, role, type, lv, incs, ben);
}

/* ---------- 原本的五種：引擎自己的事故題，加紅隊誘餌 ---------- */
function* oldData(id, seeds, regimes) {
  for (const regime of regimes) for (const seed of seeds) { const opt = Object.assign({ lite: true }, regime.opt), plain = E.simulate(id, seed, Object.assign({ plan: () => {} }, opt)), b = { kind: id, seed, regime, x: plain.series.main }; const one = (sc, role, type, lv) => ({ kind: id, seed, regime, role, type, lv, sc, b, over: role !== 'trouble' && E.crossed(sc) });
    yield one(E.simulate(id, seed, opt), 'trouble', 'incidents', 0); yield one(plain, 'quiet', 'quiet', 0);
    for (const m of RT.MEMBERS) if (m.type === 'decoy' && m.home === id) for (let lv = 0; lv < 3; lv++) yield one(RT.build(m, lv, seed, id, opt)[0], 'harmless', m.id, lv); }
}
/* 一種新序列的全部題目。先給背景，再給每一題；同一個背景的題目連著給 */
function* data(kind, seeds, regimes, opt) {
  opt = opt || {}; if (!KINDS[kind]) { yield* oldData(kind, seeds, regimes); return; }
  const K = KINDS[kind], put = kind === 'err' ? placeErr : kind === 'zero' ? placeZero : place;
  for (const regime of regimes) for (const seed of seeds) for (const share of kind === 'err' ? opt.shares || SHARES : [null]) {
    const b = kind === 'err' ? errBackground(seed, regime, share, opt.story) : kind === 'zero' ? zeroBackground(seed, regime, opt.story) : background(kind, seed, regime, opt.story);
    if (!opt.only || opt.only === 'harmless') yield put(b, 'quiet', 0, 'quiet');
    for (const [role, g] of [['trouble', K.cells], ['harmless', K.harmless], ['surge', K.surge || {}]]) if (!opt.only || opt.only === role) for (const t of Object.keys(g)) for (let lv = 0; lv < 3; lv++) yield put(b, t, lv, role);
  }
}
module.exports = { draw, E, U, N, HIST, DAY, WEEK, RG, RG4, RT, SNAP, merged, baseline, SETS, LV, KINDS, LIMIT, TNAME, SHARES, STORIES, ZSTORIES, FELT, felt, background, errBackground, zeroBackground, place, placeErr, placeZero, data, mkSc, pois, range, clamp, ar, finishErr, rngOf };
