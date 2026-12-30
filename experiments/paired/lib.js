/* 加上請求量：資料、規則、計分。
 * 主線（CPU、Queue、完成量）一律用快照裡的產生器做，不改。這裡只在旁邊多做兩條：requests（每分鐘進來幾筆）、success（每分鐘完成幾筆）。
 * 每一種「說法」（story）都用同一條主線，只換這兩條。所以只看一條線的規則，換哪一種說法成績都一樣。
 * 程式一律讀 snapshot/（commit 02cdb07），不讀工作目錄裡的檔案。
 */
'use strict';
const path = require('path'), SNAP = path.join(__dirname, 'snapshot');
const T = require(path.join(SNAP, 'experiments/tradeoff/lib.js')), X = require(path.join(SNAP, 'experiments/silence-tradeoff/lib.js'));
const { E, RG, HIST } = T, F = X.L, U = E.util, N = E.N, DAY = 1440, WEEK = 10080, RT = E.REDTEAM, mk = U.mk;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const SETS = { tuning: { seeds: range(1, 20), rt: range(401, 408), floor: range(5001, 5012) }, seen: { seeds: range(101, 120), rt: range(301, 308), floor: range(6101, 6112) }, fresh: { seeds: range(1501, 1520), rt: range(1601, 1608), floor: range(6401, 6412) } };
const inUse = JSON.parse(require('fs').readFileSync(path.join(SNAP, 'rules/merged.json'), 'utf8')), baseline = T.baseline, page = l => T.tier(l, 'page');

/* ---------- 說法 ---------- */
const STORIES = {
  cpu: {
    tidy: '整齊版：CPU 跟著請求量等比例走；事故時請求量不變',
    mixed: '事故剛好碰到流量真的多 25%',
    caused: '事故整個是流量造成的（請求量跟 CPU 一起漲）',
    lagidle: 'CPU 晚 20 分鐘才反應，而且有一截固定開銷（流量變很多，CPU 只變一點）',
    convex: 'CPU 晚 20 分鐘才反應，而且越忙越貴（流量多 11%，CPU 就多 20%）',
    retry: '重試風暴：CPU 超過 75% 之後，呼叫的人重送，請求量最多多五成',
    gaps: '請求量缺資料：事故前 1 小時開始斷 3 小時，另外還有長短缺口',
    lowvol: '量很少：平均每分鐘 5 筆',
    lumps: '批次：半小時的量擠在前 3 分鐘進來，CPU 慢慢做',
    heavier: '「永久變一階」其實是每筆變貴，請求量沒變，也沒出事'
  },
  latency: { // 只有做法 B：請求量不會讓告警消失
    tidy: '整齊版：請求量照平常走，變慢跟流量無關',
    mixed: '事故剛好碰到流量真的多 25%',
    caused: '變慢整個是流量造成的（慢 3.2 倍時，請求量約多 1.8 倍）',
    retry: '重試風暴：超過 15 秒之後，呼叫的人重送，請求量最多多五成',
    gaps: '請求量缺資料：事故前 1 小時開始斷 3 小時，另外還有長短缺口'
  },
  queue: {
    tidy: '整齊版：事故是消化變慢，進來的不變；誘餌是一批灌進來再消化掉',
    mixed: '事故一半是進來變多，一半是消化變慢',
    caused: '事故整個是進來變多，消化沒有變慢',
    stall: '誘餌不是灌進來，是消化停一下、自己補回來（例如重啟）',
    retry: '重試風暴：Queue 超過 2,000 之後，呼叫的人重送，請求量最多多五成，重送的沒進 Queue',
    late: '完成晚 10 分鐘才記到',
    gaps: '請求量缺資料：事故前 1 小時開始斷 3 小時，另外還有長短缺口',
    lowvol: '量比較少：平均每分鐘 150 筆',
    bigvol: '量很大：平均每分鐘 6,000 筆，堆積只佔一點點',
    lumps: '批次：完成量每 15 分鐘才記一次'
  },
  floor: {
    tidy: '整齊版，全部是我們壞：請求照來，完成變少',
    upstream: '全部是上游停：請求和完成一起變少',
    mixed: '我們壞的時候，流量剛好多四成',
    retry: '重試風暴：失敗的，10 分鐘內平均再送 2 次；停了之後還會再送 10 分鐘',
    late: '完成晚 8 分鐘才記到',
    gaps: '請求量缺資料：事故前 1 小時開始斷 3 小時，另外還有長短缺口',
    fails: '平常就有失敗：白天約 5%，半夜約 15%，會飄',
    lumps: '批次：一批的請求擠在前 5 分鐘進來（只有批次型態不同）',
    mainton: '固定維修的時候，上游照送'
  }
};
function arNoise(R, n, phi, sig) { const o = new Float64Array(n), s = Math.sqrt(1 - phi * phi) * sig; let e = sig * R.g(); for (let i = 0; i < n; i++) { o[i] = e; e = phi * e + s * R.g(); } return o; }
const count = (R, m) => m <= 0 ? 0 : m < 30 ? F.poisson(R, m) : Math.max(0, Math.round(m + Math.sqrt(m) * R.g()));
function lump(a, every, into) { const o = new Float64Array(a.length); for (let s = 0; s < a.length; s += every) { let t = 0; const e = Math.min(a.length, s + every); for (let i = s; i < e; i++) t += a[i]; for (let k = 0; k < into && s + k < e; k++) o[s + k] = Math.round(t / into); } return o; }
/* 缺口：第一件事故前 60 分開始斷 3 小時；28 天裡另外隨機 4 次 3 小時、12 次 1–10 分鐘。沒有事故的題目只有隨機的 */
function punch(q, key, incs) { const R = mk(key * 6151 + 77), o = Float64Array.from(q), cut = (s, l) => { for (let i = Math.max(0, s); i < s + l && i < N; i++) o[i] = NaN; }; if (incs.length) cut(incs[0].onset - 60, 180); for (let k = 0; k < 4; k++) cut(R.int(0, N - 200), 180); for (let k = 0; k < 12; k++) cut(R.int(0, N - 20), R.int(1, 10)); return o; }

/* ---------- CPU、Queue ----------
 * d = { sc, plain（同一個種子、什麼事都沒放的主線）, mult, regime, member, key }。extra = sc − plain，就是事故和誘餌墊上去的那一截 */
const VOL = { cpu: 600, latency: 600, queue: 600 };
function story(d, name) {
  if (d.pair && d.pair.name === name) return d.pair;
  const metric = d.sc.id.replace(/_.*/, ''), x = d.sc.series.main, base = d.plain, opt = d.regime.opt, pf = opt.profile || 'daily', nz = opt.noise || 1, R = mk(d.key * 7919 + { cpu: 641, queue: 643, latency: 653 }[metric]), noise = arNoise(R, N, 0.9, 0.03 * nz), inc = d.sc.incidents, m = d.mult;
  let V = VOL[metric], q = new Float64Array(N), s = new Float64Array(N); const w = i => F.wk(pf, i), c = i => F.cy(pf, i);
  if (metric === 'cpu') {
    if (name === 'lowvol') V = 5;
    const flat = name === 'heavier' && d.member === 'shift', B = new Float64Array(N); for (let i = 0; i < N; i++) B[i] = (1 + c(i) / 3) * w(i) * (m && !flat ? m[i] : 1); // 引擎的 CPU = 45 × B × 水位 + 雜訊 + extra
    const D = Float64Array.from(B); if (name === 'lagidle') for (let i = 0; i < N; i++) D[i] = (45 * B[Math.min(N - 1, i + 20)] - 12) / 33; if (name === 'convex') for (let i = 0; i < N; i++) D[i] = Math.pow(B[Math.min(N - 1, i + 20)], 1 / 1.8);
    if (name === 'mixed') inc.forEach(k => { for (let i = k.onset; i < k.end; i++) D[i] *= 1.25; });
    if (name === 'caused') inc.forEach(k => { for (let i = k.onset; i < k.end; i++) if (base[i] > 0) D[i] *= Math.max(1, x[i] / base[i]); });
    const a5 = U.rollAvg(x, 5); if (name === 'retry') for (let i = 4; i < N; i++) D[i] *= 1 + 0.5 * clamp((a5[i] - 75) / 15, 0, 1);
    for (let i = 0; i < N; i++) { q[i] = count(R, V * D[i] * Math.exp(noise[i])); s[i] = Math.round(q[i] * (a5[i] >= 92 ? 0.9 : 0.995)); }
    if (name === 'lumps') q = lump(q, 30, 3);
  } else if (metric === 'latency') {
    const D = new Float64Array(N), a5 = U.rollAvg(x, 5), b5 = U.rollAvg(base, 5); for (let i = 0; i < N; i++) D[i] = (1 + c(i) / 3) * w(i);
    if (name === 'mixed') inc.forEach(k => { for (let i = k.onset; i < k.end; i++) D[i] *= 1.25; });
    if (name === 'caused') inc.forEach(k => { for (let i = k.onset; i < k.end; i++) D[i] *= Math.sqrt(Math.max(1, a5[i] / b5[i])); });
    if (name === 'retry') for (let i = 4; i < N; i++) D[i] *= 1 + 0.5 * clamp((a5[i] - 15) / 15, 0, 1);
    for (let i = 0; i < N; i++) { q[i] = count(R, V * D[i] * Math.exp(noise[i])); s[i] = Math.round(q[i] * (a5[i] >= 30 ? 0.9 : 0.995)); }
  } else {
    if (name === 'lowvol') V = 150; if (name === 'bigvol') V = 6000;
    const add = new Float64Array(N), push = (list, k) => k && list.forEach(b => { const a = b.start === undefined ? b.onset : b.start; for (let i = a; i < b.end && i < N; i++) { const up = (x[i] - base[i]) - (x[i - 1] - base[i - 1]); if (up > 0) add[i] += k * up; } });
    push(d.sc.benign, name === 'stall' ? 0 : 1); push(inc, name === 'mixed' ? 0.5 : name === 'caused' ? 1 : 0);
    for (let i = 0; i < N; i++) { q[i] = count(R, V * (1 + 0.375 * c(i)) * w(i) * Math.exp(noise[i])) + Math.round(add[i]); const gone = q[i] - (i ? x[i] - x[i - 1] : 0); if (gone < 0) { q[i] += Math.ceil(-gone); s[i] = 0; } else s[i] = Math.round(gone); } // 帳要平：進來 − 完成 = Queue 變多少。完成不能是負的，放不下的算進來變多
    if (name === 'retry') for (let i = 0; i < N; i++) q[i] = Math.round(q[i] * (1 + 0.5 * clamp((x[i] - 2000) / 3000, 0, 1)));
    if (name === 'late') { const o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = s[Math.max(0, i - 10)]; s = o; }
    if (name === 'lumps') { const o = new Float64Array(N); for (let i = 14; i < N; i += 15) { let t = 0; for (let k = 0; k < 15; k++) t += s[i - k]; o[i] = t; } s = o; }
  }
  if (name === 'gaps') q = punch(q, d.key, inc);
  return d.pair = { name, q, s, memo: {}, gap: name === 'gaps' };
}
/* 題目：分組照 tradeoff 的 buildSet（就是 site/redteam.js 的 regimeJob），attack = 也要慢變的紅隊攻擊（報告的明細用） */
function buildSet(metric, set, regime, attack) {
  const { seeds, rt } = SETS[set], opt = Object.assign({ lite: true }, regime.opt), short = id => E.SC_BY_ID[id].short, out = [];
  const wrap = (id, seed, member, lv, tag) => {
    let got = null; const plan = member && member.plan.bind(member), fake = member && Object.assign({}, member, { plan: (l, c) => { got = c; plan(l, c); } });
    const sc = member ? RT.build(fake, lv, seed, id, opt)[0] : E.simulate(id, seed, opt), plain = E.simulate(id, seed, Object.assign({ plan: () => {} }, opt)).series.main;
    out.push(Object.assign({ sc, plain, mult: got && got.mult || null, regime, member: member ? member.id : null, lv, key: seed * 31 + (id === 'queue_zigzag' ? 7 : 0), over: tag.quiet ? E.crossed(sc) : false, metric: short(id).split(' ')[0] }, tag));
  };
  T.SCENARIOS[metric].forEach(id => seeds.forEach(s => wrap(id, s, null, 0, { must: true, quiet: short(id) + '（事故題的空檔）' })));
  RT.MEMBERS.forEach(m => T.SCENARIOS[metric].filter(id => m.home === 'all' || m.home === id).forEach(id => {
    if ((m.id === 'jump' && metric !== 'latency') || (m.type === 'attack' && !attack)) return; const n = m.type === 'normal' ? 1 : 3;
    for (let lv = 0; lv < n; lv++) rt.forEach(s => wrap(id, s, m, lv, m.type === 'attack' ? { attack: m.id + '|' + lv, quiet: null } : { quiet: m.name + (m.type === 'normal' ? '' : '，' + RT.LEVEL_NAMES[lv]), qid: m.id + '|' + lv }));
  }));
  return out;
}
const twin = d => ({ sc: Object.assign({}, d.sc, { series: { main: d.plain }, benign: [], incidents: [] }), plain: d.plain, mult: null, regime: d.regime, member: null, key: d.key }); // 分身：同一個種子，把事故和誘餌拿掉

/* ---------- 請求量的滾動計算。缺的分鐘是 NaN：平均只用有的，全缺就沒有值；平常 = 三次裡有的取中位數。和 Prometheus 一樣 ---------- */
function gapAvg(a, w) { const n = a.length, o = new Float64Array(n).fill(NaN), P = new Float64Array(n + 1), C = new Int32Array(n + 1); for (let i = 0; i < n; i++) { const ok = a[i] === a[i]; P[i + 1] = P[i] + (ok ? a[i] : 0); C[i + 1] = C[i] + (ok ? 1 : 0); const j = Math.max(0, i + 1 - w), k = C[i + 1] - C[j]; if (i >= w - 1 && k) o[i] = (P[i + 1] - P[j]) / k; } return o; }
function usual(a) { const o = new Float64Array(N).fill(NaN); for (let i = 2 * WEEK; i < N; i++) { const l = [a[i - DAY], a[i - WEEK], a[i - 2 * WEEK]].filter(v => v === v); if (l.length === 3) { const [u, v, w] = l; o[i] = Math.max(Math.min(u, v), Math.min(Math.max(u, v), w)); } else if (l.length === 2) o[i] = (l[0] + l[1]) / 2; else if (l.length) o[i] = l[0]; } return o; }
const once = (p, k, f) => p.memo[k] || (p.memo[k] = f());
const avgQ = (p, w) => once(p, 'q' + w, () => gapAvg(p.q, w)), avgS = (p, w) => once(p, 's' + w, () => gapAvg(p.s, w));
const upQ = (p, w) => once(p, 'u' + w, () => { const a = avgQ(p, w), b = usual(a), o = new Float64Array(N).fill(NaN); for (let i = HIST; i < N; i++) o[i] = b[i] > 0 ? a[i] / b[i] : NaN; return o; }); // 請求量是平常的幾倍
const doneQ = (p, w) => once(p, 'd' + w, () => { const a = avgQ(p, w), b = avgS(p, w), o = new Float64Array(N).fill(NaN); for (let i = HIST; i < N; i++) o[i] = a[i] > 0 ? b[i] / a[i] : NaN; return o; }); // 完成 ÷ 請求
/* CPU ÷ 平常 ÷ 請求量的倍數。lo = 倍數最低當多少：1 = 流量變少時不把標準調低；0.2 = 變少也調。請求量沒有值時當 1，等於只看 CPU */
const effort = (v, p, w, lo) => once(p, 'e' + w + '|' + lo, () => { const c = v.ratio(w), u = upQ(p, w), o = new Float64Array(N).fill(NaN); for (let i = HIST; i < N; i++) o[i] = c[i] / (u[i] === u[i] ? Math.max(lo, u[i]) : 1); return o; });

/* ---------- 規則：回傳告警區間 [開始, 結束, ...]，斷不到 30 分鐘的併起來 ---------- */
function gate(p, g) { const u = g.g ? upQ(p, g.W) : null, d = g.r ? doneQ(p, g.W) : null; return i => !(u && u[i] > g.g) && !(d && d[i] >= g.r); } // 只會擋：請求量沒有值就不擋
function fire(v, p, r) {
  const a = r.params, x = v.x;
  if (r.method === 'cpu_effort') { const e = effort(v, p, a.winMin, a.lo), c = v.avg(a.winMin), t = a.ratio, h = a.height, z = a.clear, f = a.forMin, o = []; let run = 0, st = 0; const push = q => { const k = o.length; if (k && st - o[k - 1] <= E.MERGE_MIN) o[k - 1] = q; else o.push(st, q); };
    for (let i = HIST; i < N; i++) { if ((e[i] > t && c[i] > h) || (run > f && e[i] > z)) { if (++run === f + 1) st = i; } else { if (run > f) push(i); run = 0; } } if (run > f) push(N); return o; }
  if (r.method === 'queue_pair' || r.method === 'queue_rise') { // 已經堆到 h、正在漲、完成 ÷ 請求 < r、請求量沒有比平常多 g 倍以上
    const raw = once(p, 'z' + [a.h, a.W, a.perHour, a.r, a.g].join('|'), () => { // 條件連續成立的每一段。撐幾分鐘不同的，共用這一份
      const sl = v.slope(a.W), k = a.perHour / 60, h = a.h, R = a.r || Infinity, G = a.g || Infinity, d = a.r ? doneQ(p, a.W) : null, u = a.g ? upQ(p, a.W) : null, l = []; let st = -1;
      for (let i = HIST; i < N; i++) { const on = x[i] > h && sl[i] > k && !(d && !(d[i] < R)) && !(u && u[i] > G); if (on) { if (st < 0) st = i; } else if (st >= 0) { l.push(st, i); st = -1; } } if (st >= 0) l.push(st, N); return Int32Array.from(l); });
    const o = [], f = a.forMin; for (let q = 0; q < raw.length; q += 2) if (raw[q + 1] - raw[q] > f) mergeIn(o, raw[q] + f, raw[q + 1]); return o; }
  if (r.method === 'gated') { // 原本的規則，加上「不是流量造成的」才算。原本規則的條件段落先存，再逐段看擋不擋
    const b = r.of.params, f = b.forMin || 0, w = b.winMin, raw = v['raw' + T.key(r.of)] || (v['raw' + T.key(r.of)] = (() => { const c = r.of.method === 'static' ? i => x[i] > b.thr : r.of.method === 'ratio_base' ? (q => i => q[i] > b.ratio)(v.ratio(w)) : (m => i => m[i] - m[i - w] > b.rise)(v.low(w)), l = []; let st = -1; for (let i = HIST; i < N; i++) { if (c(i)) { if (st < 0) st = i; } else if (st >= 0) { l.push(st, i); st = -1; } } if (st >= 0) l.push(st, N); return l; })());
    const ok = gate(p, a), o = []; for (let q = 0; q < raw.length; q += 2) { let run = 0; for (let i = raw[q]; i <= raw[q + 1]; i++) { if (i < raw[q + 1] && ok(i)) run++; else { if (run > f) mergeIn(o, i - run + f, i); run = 0; } } } return o; }
  return T.fire(v, r);
}
const fireAll = (v, p, rules) => rules.map(r => fire(v, p, r)).reduce(T.union, []);
const usesPair = rules => rules.some(r => ['cpu_effort', 'queue_pair', 'gated'].includes(r.method));

/* ---------- 貼地（沒聲音）。主線 = 完成量，就是上次的「交易量」 ---------- */
function buildFloor(set, pfs) { // 同 silence-tradeoff 的 build，多留一份底（沒有放題目的那一份）
  const out = [];
  (pfs || F.PROFILES).forEach(pf => SETS[set].floor.forEach(seed => { const cache = {}, get = m => cache[m] || (cache[m] = (() => { const b = F.baseSeries(pf, seed, { sys: seed, maintMin: m }); return { b, stats: F.quietStats(b.x, 0, HIST) }; })());
    F.MEMBERS.forEach((m, mi) => m.levels.forEach((_, lv) => { const g = get(m.maint ? m.maint[lv] : seed % 2 ? 0 : 120), d = F.build(g.b, m, lv, seed); d.stats = g.stats; d.back = g.b; d.key = seed * 31 + mi * 7 + lv; out.push(d); })); }));
  return out;
}
const OURS = { zero: 1, decay: 1, partial: 1, flap: 1, blip: 1 }; // 這幾題是我們壞。放假、安靜的半夜、維修、臨時維修：請求和完成一起變少
function floorStory(d, name) {
  if (d.pair && d.pair.name === name) return d.pair;
  const R = mk(d.key * 7919 + 647), x = d.x, b = d.back.x, ours = OURS[d.member] && !(name === 'upstream' && d.type === 'attack'), q = new Float64Array(N), wander = name === 'fails' ? arNoise(R, N, 0.995, 0.3) : null;
  for (let i = 0; i < N; i++) { const p = name === 'fails' ? clamp((i % DAY < 360 ? 0.15 : 0.05) * Math.exp(wander[i]), 0.01, 0.4) : 0.01; q[i] = (ours ? b[i] : x[i]) + (x[i] ? F.poisson(R, x[i] * p / (1 - p)) : 0); }
  if (name === 'mixed') d.incidents.forEach(k => { for (let i = k.onset; i < k.end; i++) q[i] += F.poisson(R, b[i] * 0.4); });
  if (name === 'retry') { const bad = new Float64Array(N); for (let i = 0; i < N; i++) bad[i] = Math.max(0, q[i] - x[i]); const a = U.rollAvg(bad, 10); for (let i = 10; i < N; i++) q[i] += F.poisson(R, 2 * a[i - 1]); }
  let o = q; if (name === 'late') { o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = q[Math.min(N - 1, i + 8)]; } // 主線不動，所以把請求往前挪 8 分鐘，等於完成晚 8 分鐘
  if (name === 'mainton') d.back.planned.forEach(([s, e]) => { for (let i = s; i < e; i++) o[i] = F.poisson(R, F.rate(d.pf, i)); });
  if (name === 'lumps' && d.pf === 'batch') { o = new Float64Array(N); for (let i = 0; i < N;) { if (!q[i]) { i++; continue; } let e = i, z = 0, t = 0; const s = i; while (i < N && z < 3) { t += q[i]; if (q[i]) { z = 0; e = i; } else z++; i++; } const w = Math.min(5, e - s + 1); for (let k = 0; k < w; k++) o[s + k] = Math.floor(t / w) + (k < t % w ? 1 : 0); } }
  if (name === 'gaps') o = punch(o, d.key, d.incidents);
  return d.pair = { name, q: o, s: x, memo: {}, gap: name === 'gaps' };
}
const barePair = (d, name) => floorStory({ x: d.back.x, back: d.back, pf: d.pf, planned: d.planned, incidents: [], member: 'normal', type: 'normal', key: d.key }, name); // 把攻擊拿掉，量碰巧用
/* 完成 ÷ 請求 < r，最近 W 分鐘的請求至少 minVol 筆，撐 F 分鐘 */
const share = (p, W) => once(p, 'f' + W, () => { const a = gapAvg(p.q, W), P = new Float64Array(N + 1); for (let i = 0; i < N; i++) P[i + 1] = P[i] + p.s[i]; const o = new Float64Array(N).fill(9), v = new Float64Array(N); for (let i = HIST; i < N; i++) if (a[i] > 0) { o[i] = (P[i + 1] - P[i + 1 - W]) / W / a[i]; v[i] = Math.round(a[i] * W * 1e6) / 1e6; } return { o, v }; });
function shareIv(p, r, from, to) { const { o, v } = share(p, r.W), out = []; let run = 0, st = 0; for (let i = from; i < to; i++) { if (o[i] < r.r && v[i] >= r.minVol) { if (++run === r.F + 1) st = i; } else { if (run > r.F) mergeIn(out, st, i); run = 0; } } if (run > r.F) mergeIn(out, st, to); return out; }
function mergeIn(o, s, e) { const n = o.length; if (n && s - o[n - 1] <= E.MERGE_MIN) { if (e > o[n - 1]) o[n - 1] = e; } else o.push(s, e); }
const statsQ = p => p.memo.stats || (p.memo.stats = F.quietStats(p.gap ? Float64Array.from(p.q, v => v === v ? v : 1) : p.q, 0, HIST)); // 缺的不算 0
/* 請求量的靜音計時：請求連續 0 筆超過平常最久的 k 倍。缺資料不等於 0 */
function reqTimer(p, t, from, to) {
  const D = F.suggestD(statsQ(p), t); if (!p.gap) return F.timerIv(p.q, D, from, to);
  const o = []; let ln = from - 1, lp = from - 1, st = -1; for (let i = from; i < to; i++) { const v = p.q[i]; if (v === v) { lp = i; if (v > 0) ln = i; } const d = D[F.HOW(i)], on = i - ln > d && i - lp <= d; if (on && st < 0) st = i; else if (!on && st >= 0) { mergeIn(o, st, i); st = -1; } } if (st >= 0) mergeIn(o, st, to); return o;
}
/* 貼地的一組規則：{ share, req（請求量計時）, one（只看完成量的舊規則 { t, l }） } */
function floorIv(d, p, r) { let o = []; if (r.share) o = F.union(o, shareIv(p, r.share, d.from, d.to)); if (r.req) o = F.union(o, reqTimer(p, r.req, d.from, d.to)); if (r.one) { const [a, b] = X.ivs(d, d.stats, r.one); o = F.union(o, F.union(Array.from(a), Array.from(b))); } return o; }

module.exports = { SNAP, T, X, F, E, RG, HIST, N, DAY, WEEK, SETS, STORIES, VOL, inUse, baseline, page, buildSet, story, twin, fire, fireAll, usesPair, gapAvg, usual, upQ, doneQ, effort, buildFloor, floorStory, barePair, share, shareIv, reqTimer, statsQ, floorIv, mergeIn, range };
