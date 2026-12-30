/* 由 tools/sync_backtest.js 從 backtest/core.js 複製來的，不要手改。 */
/* 真實資料回測 — 核心。Node 和瀏覽器共用同一份，沒有相依套件。
 *
 * 這個檔案不連網路、不讀檔案。文字和引擎都由外面傳進來：
 *   Node：const B = require('./core.js'), E = require('../site/engine.js'); require('../site/extra.js');
 *   瀏覽器：<script src="engine.js"></script><script src="extra.js"></script><script src="core.js"></script>，然後用 window.Backtest、window.Engine
 *
 * 規則的條件一律呼叫 E.METHODS[...].fn，計分一律呼叫 E.score，這裡不重寫。自己寫的只有三樣：
 *   1. 「撐幾分鐘」：引擎沒有「缺資料」的概念，這裡的 walk() 多了暫停。沒有缺資料時，結果和 E.evalRule 一樣（selftest 對帳）
 *   2. 菜單用的快速計分 fast()：和 E.score 一樣（selftest 對帳）
 *   3. 貼地的兩種規則：experiments/silence/lib.js 只能在 Node 跑、長度寫死 28 天，所以照它重寫成能處理缺資料的版本（selftest 對帳）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Backtest = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 1440, WEEK = 7 * DAY;
  const DEFAULTS = {
    tz: '+08:00',
    gapMin: 5,        // 缺 5 分鐘以內，沿用上一個值。和 Prometheus 查詢時最多回頭看 5 分鐘一樣
    pauseMax: 30,     // 規則最多暫停 30 分鐘，再久就從頭數。和引擎把 30 分鐘內的告警併成一次同一個數字
    realMenuMin: 10,  // 事故有 10 件以上，才自動多印「照真實事故排」的那張表
    minScoreDays: 7,  // 選「跟誰比」時，至少留 7 天可以打分數（一週每一天都看到一次）
    incidentLenMin: 60 // 事故沒寫結束時間，當成 60 分鐘
  };
  // 往回看多久內的告警算這件事故的：約等於模擬裡九成的事故提早多久叫（Queue 374、Latency 315、CPU 1417、Memory 2375 分），最多一天
  const LOOKBACK = { queue: 360, latency: 360, cpu: 1440, memory: 1440, volume: 240 };
  const LAG = { d1: DAY, w1: WEEK, med3: 2 * WEEK }, REFS = { d1: [DAY], w1: [WEEK], med3: [DAY, WEEK, 2 * WEEK] };
  const BASE_NAME = { d1: '前 1 天同時段', w1: '前 7 天同時段', med3: '前 1 天、前 7 天、前 14 天同時段，取中位數' };
  const KIND_NAME = { queue: 'Queue', memory: 'Memory', cpu: 'CPU', latency: 'Latency', volume: '交易量（驟降或歸零）' };
  const SCENARIO = { queue: 'queue_steady', memory: 'memory', cpu: 'cpu', latency: 'latency' };

  class BacktestError extends Error { constructor(m) { super(m); this.name = 'BacktestError'; this.friendly = true; } }
  const fail = m => { throw new BacktestError(m); };
  const median = a => { if (!a.length) return null; const s = Float64Array.from(a).sort(), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const nice = v => Number.isInteger(v) ? v : +v.toPrecision(4);
  const r2 = v => v === null || v === undefined || !isFinite(v) ? null : Math.round(v * 100) / 100;

  /* ================= 1. 讀進來 ================= */
  function tzMinutes(tz) { // '+08:00'、'Z'、或直接給分鐘數
    if (typeof tz === 'number' && isFinite(tz) && Math.abs(tz) <= 14 * 60) return tz;
    if (tz === undefined || tz === null || tz === '') return 480;
    if (tz === 'Z' || tz === 'UTC') return 0;
    const m = /^([+-])(\d{1,2}):?(\d{2})?$/.exec(String(tz)); if (!m || +m[2] > 14 || +(m[3] || 0) > 59) fail(`看不懂時區「${tz}」。請寫成 +08:00 這種格式。`);
    return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0));
  }
  /* 時間 → epoch 秒。純數字看大小分秒和毫秒；ISO 沒寫時區的，用 tz 那個時區 */
  function parseTime(v, tz) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' || /^\s*-?\d+(\.\d+)?([eE]\+?\d+)?\s*$/.test(v)) { const n = Number(v); if (n >= 1e8 && n < 1e11) return n; if (n >= 1e11 && n < 1e14) return n / 1000; return null; }
    const m = /^\s*(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?\s*$/i.exec(String(v)); if (!m) return null;
    const [mo, d, h, mi, s] = [+m[2], +m[3], +(m[4] || 0), +m[5] || 0, +m[6] || 0]; if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59 || s > 60) return null;
    const utc = Date.UTC(+m[1], mo - 1, d, h, mi, s); if (new Date(Date.UTC(+m[1], mo - 1, d)).getUTCDate() !== d) return null; // 2 月 30 日這種
    return utc / 1000 + (m[7] ? +m[7] : 0) - (m[8] ? tzMinutes(m[8].toUpperCase()) : tzMinutes(tz)) * 60;
  }
  const isNum = s => /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s), isBlank = s => s === '' || /^([+-]?(nan|inf|infinity)|null|none|-|undefined)$/i.test(s);
  const showLabels = m => '{' + Object.keys(m || {}).map(k => k + '="' + m[k] + '"').join(', ') + '}';

  /* 讀一份 Prometheus JSON 或 CSV。opts：format 'json' | 'csv'（不寫就看內容）、index（第幾條，從 0 開始）、match（{ 標籤: 值 }）、timeCol、valueCol（欄名，或從 0 開始的編號）、tz */
  function parse(text, opts) {
    opts = opts || {};
    if (text && typeof text === 'object') return parseProm(text, opts);
    const s = String(text === undefined || text === null ? '' : text).replace(/^\uFEFF/, ''); if (!s.trim()) fail('檔案是空的。');
    const f = opts.format || (/^\s*[{[]/.test(s) ? 'json' : 'csv'); if (f === 'csv') return parseCsv(s, opts); if (f !== 'json') fail(`不認得的格式「${f}」。只收 json（Prometheus 匯出）和 csv。`);
    let o; try { o = JSON.parse(s); } catch (e) { fail('這份 JSON 讀不懂，可能沒下載完整，或中間被改過。請重新匯出一次。'); }
    return parseProm(o, opts);
  }
  function seriesOf(o) {
    if (o && o.status === 'error') fail('Prometheus 回的是錯誤，不是資料：' + (o.error || o.errorType || '沒有說明') + '。請先把查詢修好再匯出。');
    const d = o && o.data ? o.data : o, list = Array.isArray(d) ? d : d && d.result;
    if (d && d.resultType && d.resultType !== 'matrix') fail(`這份資料是「${d.resultType}」，只有一個時間點。請改用 /api/v1/query_range 匯出一段時間。`);
    if (!Array.isArray(list)) fail('JSON 裡找不到 data.result。請用 Prometheus 的 /api/v1/query_range 匯出，整份存檔，不要剪。');
    if (!list.length) fail('Prometheus 回了 0 條序列。查詢沒查到東西：請檢查指標名稱、標籤、時間範圍。'); return list;
  }
  function parseProm(o, opts) {
    const list = seriesOf(o); let k;
    if (opts.match) {
      const want = opts.match, hit = list.map((r, i) => i).filter(i => Object.keys(want).every(q => list[i].metric && list[i].metric[q] === String(want[q])));
      if (hit.length !== 1) fail(`標籤條件 ${showLabels(want)} 對到 ${hit.length} 條序列，要剛好 1 條。` + menuOf(list)); k = hit[0];
    } else if (opts.index !== undefined && opts.index !== null) { k = +opts.index; if (!(k >= 0 && k < list.length && k % 1 === 0)) fail(`沒有第 ${opts.index} 條序列。從 0 開始數，這份有 ${list.length} 條。` + menuOf(list)); }
    else if (list.length > 1) fail(`這份資料有 ${list.length} 條序列，請指定要哪一條（編號或標籤）。` + menuOf(list)); else k = 0;
    const row = list[k], v = row && row.values; if (!Array.isArray(v)) fail('這條序列沒有 values。' + (row && row.value ? '它是單一時間點的查詢結果，請改用 query_range。' : ''));
    if (!v.length) fail('這條序列一個點都沒有。');
    const t = [], x = [];
    v.forEach((p, i) => { const ts = Array.isArray(p) ? parseTime(p[0], 0) : null, raw = Array.isArray(p) ? String(p[1]).trim() : ''; if (ts === null) fail(`第 ${i + 1} 個點的時間讀不懂。每個點要長這樣：[1700000000, "12.3"]。`); if (isNum(raw)) { t.push(ts); x.push(+raw); } else if (!isBlank(raw)) fail(`第 ${i + 1} 個點的數值不是數字。`); });
    if (!t.length) fail('這條序列全部是 NaN，沒有可用的數字。');
    return { t, v: x, labels: row.metric || {}, lines: list.length, index: k, source: 'json' };
  }
  /* 檔案裡有哪幾條線，給頁面做選單。label 只能顯示在畫面上，不要放進摘要。CSV 有好幾欄時，每一欄算一條，parse 時把 valueCol 帶回來 */
  function listSeries(text) {
    const s = typeof text === 'string' ? text.replace(/^\uFEFF/, '') : text;
    if (typeof s === 'string' && s.trim() && !/^\s*[{[]/.test(s)) { const rows = csvRows(s), h = rows.length ? rows[0].c : [], head = h.length > 0 && h.every(c => parseTime(c) === null && !isNum(c)), body = head ? rows.slice(1) : rows; if (h.length < 2) fail('CSV 每一行要有兩欄：時間、數值，中間用逗號分開。'); return h.slice(1).map((c, i) => ({ index: i, samples: body.filter(r => isNum(r.c[i + 1] || '')).length, label: head ? c : '', valueCol: i + 1 })); }
    let o = s; if (typeof s === 'string') { if (!s.trim()) fail('檔案是空的。'); try { o = JSON.parse(s); } catch (e) { fail('這份 JSON 讀不懂，可能沒下載完整，或中間被改過。請重新匯出一次。'); } }
    return seriesOf(o).map((r, i) => ({ index: i, samples: r && Array.isArray(r.values) ? r.values.length : 0, label: showLabels(r && r.metric) }));
  }
  const menuOf = list => '\n' + list.slice(0, 12).map((r, i) => `  #${i} ${showLabels(r.metric)}`).join('\n') + (list.length > 12 ? `\n  …還有 ${list.length - 12} 條` : '');
  function splitRow(line, sep) { const o = []; let c = '', q = false; for (let i = 0; i < line.length; i++) { const h = line[i]; if (q) { if (h === '"') { if (line[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += h; } else if (h === '"') q = true; else if (h === sep) { o.push(c.trim()); c = ''; } else c += h; } o.push(c.trim()); return o; }
  function csvRows(text) { // 收 Windows、Excel 存的檔：BOM、CRLF、引號（引號裡可以換行）、最後的空行
    const s = text.replace(/^\uFEFF/, ''), rows = [], L = []; if (s.includes('\u0000')) fail('這個檔不是 UTF-8。請在 Excel 另存成「CSV UTF-8（逗號分隔）」。');
    if (s.includes('"')) { let c = '', q = false, no = 1, at = 1; for (let i = 0; i < s.length; i++) { const h = s[i]; if (h === '"') q = !q; if (!q && (h === '\n' || h === '\r')) { L.push([at, c]); c = ''; if (h === '\r' && s[i + 1] === '\n') i++; at = ++no; continue; } if (h === '\n') no++; c += h; } if (q) fail(`CSV 第 ${at} 行開始的引號沒有關起來。`); L.push([at, c]); }
    else s.split(/\r\n|\n|\r/).forEach((l, i) => L.push([i + 1, l]));
    const first = (L.find(l => l[1].trim()) || [0, ''])[1], sep = ['\t', ';', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0]; L.forEach(([line, l]) => { if (!l.trim() || /^\s*#/.test(l)) return; const c = splitRow(l, sep); if (c.some(v => v !== '')) rows.push({ line, c }); }); return rows;
  }
  function parseCsv(s, opts) {
    const rows = csvRows(s); if (!rows.length) fail('CSV 裡沒有資料。');
    const tz = opts.tz, head = rows[0].c, given = opts.timeCol !== undefined || opts.valueCol !== undefined, isHead = head.every(c => parseTime(c, tz) === null && !isNum(c)), body = isHead ? rows.slice(1) : rows;
    if (head.length < 2) fail('CSV 每一行要有兩欄：時間、數值，中間用逗號分開。');
    if (head.length > 2 && !given) fail(`CSV 有 ${head.length} 欄，不知道要用哪一欄。請指定時間欄和數值欄（${isHead ? '欄名是：' + head.join('、') : '從 0 開始數。如果小數點寫成逗號，請改成「.」'}）。`);
    const col = (w, def, what) => { if (w === undefined || w === null) return def; const i = head.indexOf(String(w)); if (isHead && i >= 0) return i; if (/^\d+$/.test(String(w)) && +w < head.length) return +w; return fail(`找不到${what}「${w}」。`); };
    const a = col(opts.timeCol, 0, '時間欄'), b = col(opts.valueCol, a === 1 ? 0 : 1, '數值欄'), t = [], v = []; if (!body.length) fail('CSV 只有標題，沒有資料。');
    body.forEach(r => { if (r.c.slice(head.length).some(c => c !== '')) fail(`CSV 第 ${r.line} 行有 ${r.c.length} 欄，比第一行多。如果小數點寫成逗號（3,5），請改成 3.5。`); const ts = parseTime(r.c[a], tz), raw = r.c[b]; if (ts === null) fail(`CSV 第 ${r.line} 行的時間讀不懂：「${String(r.c[a]).slice(0, 40)}」。可以用 epoch 秒、epoch 毫秒，或 2026-11-27T00:00:00+08:00。`); if (raw === undefined) fail(`CSV 第 ${r.line} 行少了數值。`); if (isNum(raw)) { t.push(ts); v.push(+raw); } else if (/^[+-]?\d[\d.]*(,\d+)+(\.\d+)?$/.test(raw)) fail(`CSV 第 ${r.line} 行的數值「${raw.slice(0, 40)}」裡有逗號。小數點請用「.」，也不要有千分位逗號。`); else if (!isBlank(raw)) fail(`CSV 第 ${r.line} 行的數值不是數字：「${raw.slice(0, 40)}」。不要寫單位。`); });
    if (!t.length) fail('CSV 裡沒有一個可用的數字。');
    return { t, v, labels: {}, lines: 1, index: 0, source: 'csv' };
  }
  /* 分段匯出的好幾份（query_range 一次最多 11,000 點），接成一條 */
  function parseMany(texts, opts) {
    const list = Array.isArray(texts) ? texts : [texts], first = parse(list[0], opts); if (list.length === 1) return first;
    const same = Object.keys(first.labels).length ? { match: undefined, exact: first.labels } : {};
    const t = first.t.slice(), v = first.v.slice();
    list.slice(1).forEach((x, i) => {
      let o = opts || {}; if (same.exact) { let j; try { j = typeof x === 'string' ? JSON.parse(x.replace(/^\uFEFF/, '')) : x; } catch (e) { fail(`第 ${i + 2} 份 JSON 讀不懂。`); } const l = j && j.data && j.data.result, k = JSON.stringify(Object.entries(same.exact).sort()); if (Array.isArray(l)) { const at = l.findIndex(r => JSON.stringify(Object.entries(r.metric || {}).sort()) === k); if (at < 0) fail(`第 ${i + 2} 份裡找不到同一條序列 ${showLabels(same.exact)}。可能是標籤中途換過（例如 pod 重建）。請先用 sum 或 max 併成一條再匯出。`); o = Object.assign({}, o, { index: at, match: undefined }); } x = j; }
      const p = parse(x, o); for (let q = 0; q < p.t.length; q++) { t.push(p.t[q]); v.push(p.v[q]); }
    });
    return Object.assign({}, first, { t, v });
  }

  /* ================= 2. 每分鐘一個數字 ================= */
  /* opts：type 'gauge'（量表：當下的數字）| 'counter'（累計值：只會往上，重開會歸零）、tz、gapMin、missingIsZero（沒有資料 = 0 筆，只給筆數用） */
  function normalise(p, opts) {
    opts = opts || {}; const G = opts.gapMin === undefined ? DEFAULTS.gapMin : +opts.gapMin, tz = tzMinutes(opts.tz), type = opts.type || 'gauge';
    if (type !== 'gauge' && type !== 'counter') fail(`資料種類只有 gauge（當下的數字）和 counter（累計值），沒有「${type}」。`); if (!(G >= 0 && G <= 60)) fail('短缺口的分鐘數要在 0 到 60 之間。');
    const ix = p.t.map((_, i) => i).sort((a, b) => p.t[a] - p.t[b] || a - b), t = ix.map(i => p.t[i]), v = ix.map(i => p.v[i]);
    if (t.length < 2) fail('只有一個點，沒辦法回測。');
    const df = []; for (let i = 1; i < t.length; i++) if (t[i] > t[i - 1]) df.push(t[i] - t[i - 1]); const interval = median(df); if (!interval) fail('所有點都是同一個時間。');
    if (interval > (G + 1) * 60) fail(`每 ${Math.round(interval)} 秒才一個點，太稀了。請用 step=60（每分鐘一點）重新匯出。`);
    const m0 = Math.floor(t[0] / 60), n0 = Math.floor(t[t.length - 1] / 60) - m0 + 1; if (n0 > 400 * DAY) fail(`第一點和最後一點差 ${Math.round(n0 / DAY)} 天，太長了。時間欄可能混了秒和毫秒。`);
    const sum = new Float64Array(n0), w = new Float64Array(n0); let resets = 0;
    if (type === 'gauge') { for (let i = 0; i < t.length; i++) { const m = Math.floor(t[i] / 60) - m0; sum[m] += v[i]; w[m]++; } for (let m = 0; m < n0; m++) if (w[m]) sum[m] /= w[m]; }
    else { // 每一段增加量，按時間攤給它蓋到的分鐘。變小 = 重開過，增加量就是重開後的數字（和 Prometheus 的 increase 一樣，重開前最後一小段會少算）
      for (let i = 1; i < t.length; i++) { const a = t[i - 1], b = t[i], dt = b - a; if (dt <= 0) continue; if (v[i] < 0) fail('累計值不會是負的。這條序列可能是 gauge。'); let d = v[i] - v[i - 1]; if (d < 0) { d = v[i]; resets++; } if (dt > (G + 1) * 60) continue;
        for (let m = Math.floor(a / 60); m * 60 < b; m++) { const o = Math.min(b, m * 60 + 60) - Math.max(a, m * 60); if (o > 0) { sum[m - m0] += d * o / dt; w[m - m0] += o; } } }
      if (resets > df.length * 0.05 && resets > 20) fail(`這條序列變小了 ${resets} 次，不像累計值。請改用 gauge。`);
      for (let m = 0; m < n0; m++) if (w[m] < 59.9) w[m] = 0; // 沒有蓋滿的分鐘不算
    }
    let lo = 0, hi = n0; while (lo < hi && !w[lo]) lo++; while (hi > lo && !w[hi - 1]) hi--; if (hi - lo < 2) fail('換成每分鐘之後，沒有剩下可用的資料。');
    const n = hi - lo, x = new Float64Array(n), miss = new Uint8Array(n), gaps = []; let filled = 0, missing = 0, zeroed = 0;
    for (let i = 0; i < n; i++) x[i] = sum[lo + i];
    for (let i = 0; i < n;) {
      if (w[lo + i]) { i++; continue; } const s = i; while (!w[lo + i]) i++; const len = i - s; // 頭尾都修掉了，缺口兩邊一定有資料
      if (opts.missingIsZero) { x.fill(0, s, i); zeroed += len; gaps.push({ start: s, len, how: 'zero' }); }
      else if (len <= G) { x.fill(x[s - 1], s, i); filled += len; gaps.push({ start: s, len, how: 'filled' }); }
      else { miss.fill(1, s, i); missing += len; gaps.push({ start: s, len, how: 'missing' }); for (let k = s; k < i; k++) x[k] = x[s - 1] + (x[i] - x[s - 1]) * (k - s + 1) / (len + 1); } // 拉一條直線，只是讓平均算得下去。缺的那幾分鐘規則不判斷，所以不會偷看未來
    }
    return { t0: (m0 + lo) * 60, n, x, miss, tz, type, stats: { days: n / DAY, intervalSec: interval, points: t.length, filled, missing, zeroed, gaps, resets, gapMin: G } };
  }
  function slice(s, from) { // 從第 from 分鐘開始切
    const q = Object.assign({}, s, { t0: s.t0 + from * 60, n: s.n - from, x: s.x.slice(from), miss: s.miss.slice(from), stats: Object.assign({}, s.stats, { days: (s.n - from) / DAY, dropped: from }) }); q.stats.gaps = s.stats.gaps.filter(g => g.start >= from).map(g => Object.assign({}, g, { start: g.start - from }));
    ['filled', 'missing', 'zeroed'].forEach((k, i) => { q.stats[k] = q.stats.gaps.reduce((a, g) => a + (g.how === (k === 'zeroed' ? 'zero' : k) ? g.len : 0), 0); }); return q;
  }
  const localMin = s => ((s.t0 / 60 + s.tz) % WEEK + WEEK + 4 * DAY) % WEEK; // 第 0 分鐘是當地「一週裡的第幾分鐘」，0 = 週日 00:00（1970-01-01 是週四）

  /* ================= 3. 跟誰比、哪幾天可以打分數 ================= */
  function basisOf(n, want) {
    const days = n / DAY, left = b => (n - LAG[b]) / DAY, slack = 1 / 24; let base; // 差一小時以內當作夠
    if (want) { if (!LAG[want]) fail(`「跟誰比」只有 med3、w1、d1，沒有「${want}」。`); if (left(want) < 1 - slack) fail(`資料只有 ${days.toFixed(1)} 天，不夠跟「${BASE_NAME[want]}」比。`); base = want; }
    else { base = ['med3', 'w1', 'd1'].find(b => left(b) >= DEFAULTS.minScoreDays - slack) || 'd1'; if (left('d1') < 1 - slack) fail(`資料只有 ${days.toFixed(1)} 天。最少要 2 天，建議 28 天。`); }
    const from = LAG[base], d = left(base);
    return { base, scoreFrom: from, days, scoreDays: d, fallback: base !== 'med3', note: `資料有 ${days.toFixed(1)} 天。基線是${BASE_NAME[base]}。前 ${from / DAY} 天只作為歷史資料，後 ${d.toFixed(1)} 天列入評估。` + (base === 'med3' ? '' : `（要 21 天以上才能取三個同時段的中位數。${base === 'd1' ? '只跟前 1 天同時段比，週一會拿週日來比，容易誤報。' : '只跟前 7 天同時段比，那天剛好異常，今天就會判錯。'}）`) };
  }

  /* ================= 4. 事故紀錄和標記 ================= */
  function tableOf(src, what, names) { // JSON 陣列、CSV 文字、或已經是陣列。回傳 [{ 欄名: 值 }]
    if (src === undefined || src === null || src === '') return []; if (Array.isArray(src)) return src;
    if (typeof src === 'object') { const a = src.incidents || src.labels; if (Array.isArray(a)) return a; return fail(`${what}要是一個陣列。`); }
    const s = String(src).replace(/^\uFEFF/, ''); if (!s.trim()) return []; if (/^\s*[[{]/.test(s)) { let o; try { o = JSON.parse(s); } catch (e) { fail(`${what}的 JSON 讀不懂，請檢查逗號和引號。`); } return tableOf(o, what, names); }
    const rows = csvRows(s), h = rows.length ? rows[0].c.map(c => c.toLowerCase()) : []; if (!rows.length) return []; const hasHead = h.some(c => names.includes(c)), keys = hasHead ? h : names;
    return rows.slice(hasHead ? 1 : 0).map(r => { const o = { _line: r.line }; keys.forEach((k, i) => { o[k] = r.c[i]; }); return o; });
  }
  const timeOf = (o, k, tz, what, i) => { const v = o[k]; if (v === undefined || v === null || v === '') return null; const t = parseTime(v, tz); if (t === null) fail(`${what}第 ${i + 1} 筆的 ${k} 讀不懂：「${String(v).slice(0, 40)}」。請寫成 2026-11-27T14:30+08:00。`); return t; };
  function parseIncidents(src, tz) { // noticed：發現或回報的時間；start：真正開始的時間（知道才寫）；end：恢復的時間（知道才寫）
    return tableOf(src, '事故檔', ['noticed', 'end', 'start', 'note']).map((o, i) => {
      const a = { noticed: timeOf(o, 'noticed', tz, '事故檔', i), start: timeOf(o, 'start', tz, '事故檔', i), end: timeOf(o, 'end', tz, '事故檔', i), kind: o.kind, note: o.note || '' };
      if (a.noticed === null && a.start === null) fail(`事故檔第 ${i + 1} 筆沒有 noticed（發現的時間）。`); if (a.end !== null && a.end < (a.noticed === null ? a.start : a.noticed)) fail(`事故檔第 ${i + 1} 筆的結束時間比發現時間還早。`); if (a.start !== null && a.noticed !== null && a.start > a.noticed) fail(`事故檔第 ${i + 1} 筆的開始時間比發現時間還晚。`); return a;
    });
  }
  const LABEL = { fine: 'fine', ok: 'fine', 真的沒事: 'fine', 沒事: 'fine', problem: 'problem', bad: 'problem', 真的有問題: 'problem', 有問題: 'problem' };
  function parseLabels(src, tz) { return tableOf(src, '標記檔', ['start', 'end', 'label', 'note']).map((o, i) => { const a = { start: timeOf(o, 'start', tz, '標記檔', i), end: timeOf(o, 'end', tz, '標記檔', i), label: LABEL[String(o.label || '').trim().toLowerCase()] }; if (a.start === null || a.end === null) fail(`標記檔第 ${i + 1} 筆要有 start 和 end。`); if (a.end < a.start) fail(`標記檔第 ${i + 1} 筆的 end 比 start 早。`); if (!a.label) fail(`標記檔第 ${i + 1} 筆的 label 只能寫 fine（非事故）或 problem（有問題）。`); return a; }); }

  /* ================= 5. 轉成引擎認得的樣子 ================= */
  function checkEngine(E) { if (!E || !E.METHODS || !E.score) fail('沒有傳進引擎。要先載入 site/engine.js。'); if (!E.METHODS.ratio_height || !E.METHODS.sigma_nojump) fail('引擎少了 site/extra.js 的偵測方法。請在 engine.js 之後載入它。'); }
  /* opts：limit、direction 'high' | 'low'、kind、incidents（parseIncidents 的結果）、labels、base、lookbackMin、noHistory（規則不跟平常比，全部的天數都能打分數） */
  function adapt(E, series, opts) {
    checkEngine(E); opts = opts || {}; const low = opts.direction === 'low'; let s = series;
    if (low) { const into = localMin(s) % DAY; if (into) { if (s.n < 2 * DAY) fail('資料太短。'); s = slice(s, DAY - into); } } // 貼地的表是「一週的每個小時」一格，要從當地半夜 0 點開始
    const basis = opts.noHistory ? { base: null, scoreFrom: 0, days: s.n / DAY, scoreDays: s.n / DAY, fallback: false, note: `資料有 ${(s.n / DAY).toFixed(1)} 天，這條規則不跟基線比，全部列入評估。` } : basisOf(s.n, opts.base);
    const from = basis.scoreFrom, n = s.n, at = t => Math.floor((t - s.t0) / 60), look = opts.lookbackMin || LOOKBACK[low ? 'volume' : opts.kind] || 360, T = E.TARGET; if (!(look >= 1)) fail('回看的分鐘數要大於 0。');
    const skipped = [], inc = [];
    (opts.incidents || []).map((a, i) => Object.assign({ no: i + 1 }, a)).sort((a, b) => (a.noticed === null ? a.start : a.noticed) - (b.noticed === null ? b.start : b.noticed)).forEach(a => {
      const im = a.noticed === null ? -1 : at(a.noticed), key = im < 0 && a.noticed === null ? at(a.start) : im; if (key < from || key >= n) { skipped.push({ no: a.no, reason: key < 0 || key >= n ? '不在資料的時間裡' : '在前面只作為歷史資料的那幾天，沒有基線可以比', minute: key }); return; }
      let onset = a.start !== null ? at(a.start) : im - look; const prev = inc[inc.length - 1]; if (a.start === null && prev && onset <= prev.end + E.TAIL_MIN) onset = Math.min(im, prev.end + E.TAIL_MIN + 1); // 上一件的尾巴不算這一件的提早
      const end = a.end !== null ? Math.max(at(a.end), im, onset) : Math.min(n - 1, (im < 0 ? onset : im) + DEFAULTS.incidentLenMin);
      const q = { no: a.no, onset, end, impact: im, kind: a.kind || 'real', guessed: a.start === null }; let m = 0; for (let i = Math.max(0, onset); i <= (im < 0 ? end : im); i++) m += s.miss[i]; q.missingMin = m; inc.push(q);
    });
    inc.sort((a, b) => a.onset - b.onset);
    const lags = basis.base ? REFS[basis.base] : [], ok = new Uint8Array(n); let scoreMin = 0, noRef = 0, missIn = 0;
    for (let i = from; i < n; i++) { if (s.miss[i]) { missIn++; continue; } if (lags.some(l => s.miss[i - l])) { noRef++; continue; } ok[i] = 1; scoreMin++; }
    const labels = (opts.labels || []).map(l => ({ start: at(l.start), end: at(l.end), label: l.label })), problem = new Uint8Array(n + 1); labels.forEach(l => { if (l.label === 'problem') problem.fill(1, Math.max(0, l.start), Math.max(0, Math.min(n, l.end + 1))); });
    const near = new Uint8Array(n); inc.forEach(c => near.fill(1, Math.max(0, c.onset), Math.min(n, c.end + E.TAIL_MIN + 1))); let outMin = 0; for (let i = from; i < n; i++) if (ok[i] && !near[i]) outMin++;
    const limit = opts.limit === undefined || opts.limit === null || opts.limit === '' ? null : +opts.limit; if (limit !== null && !isFinite(limit)) fail('界限要是一個數字。');
    const sc = { id: 'real', meta: { id: 'real', unit: '', limit }, seed: 0, step: 60, t0: s.t0, n, scoreFrom: from, limit, series: { main: s.x }, incidents: inc, benign: [], simulated: false };
    if (!scoreMin) fail('沒有一分鐘可以評估：缺的資料太多，或缺在基線參考的那幾天。');
    return { E, sc, s, x: s.x, n, from, basis, lookback: look, incidents: inc, skipped, labels, problem, scorable: ok, scoreMin, scoreDays: scoreMin / DAY, noRef, missingInScore: missIn, outMin, near, low, kind: opts.kind, limit, hasMiss: s.stats.missing > 0, minLead: T.minLead, memo: {}, cum: null, ivs: opts.ivs || new Map() };
  }

  /* ================= 6. 規則 → 告警區間 ================= */
  /* 缺資料的規矩（README 也寫了）
   *   缺 gapMin 分鐘以內：沿用上一個值，照常判斷。
   *   缺更久：那幾分鐘規則「暫停」：不會開始叫，已經數到的分鐘也不歸零；正在叫的繼續亮。
   *   暫停連續超過 30 分鐘：數到的分鐘歸零，正在叫的熄掉。
   *   補回來之後，規則要看的那一段（平均的那幾分鐘、還有平常的那幾分鐘）至少一半是真的資料，才恢復判斷。 */
  function windows(rule) { // 這條規則在第 i 分鐘要看哪幾段：[往回幾分鐘, 多長]
    const p = rule.params, w = p.winMin || p.W, refs = b => (REFS[b] || []).map(l => [l, w]);
    switch (rule.method) {
      case 'static': case 'gradual': case 'silence_timer': case 'floor_line': return [];
      case 'slope': case 'predict': return [[0, w]];
      case 'floor_rise': return [[0, w], [w, w]];
      case 'spc': case 'spc_points': return [[0, p.pointMin * p.nPoints], [p.offsetMin || DAY, p.pointMin * p.nPoints]];
      case 'avg_two': return [[0, p.longMin]];
      case 'ratio_two': return [[0, p.longMin]].concat(refs(p.base).map(q => [q[0], p.longMin]));
      default: return p.base ? [[0, w]].concat(refs(p.base)) : w ? [[0, w]] : [];
    }
  }
  function judgeable(cx, rule) { // 每分鐘能不能判斷。沒有缺資料就回 null（全部能）
    if (!cx.hasMiss) return null; const win = windows(rule), key = 'ok' + JSON.stringify(win); if (cx.memo[key]) return cx.memo[key];
    if (!cx.cum) { cx.cum = new Int32Array(cx.n + 1); for (let i = 0; i < cx.n; i++) cx.cum[i + 1] = cx.cum[i] + cx.s.miss[i]; }
    const c = cx.cum, m = cx.s.miss, o = new Uint8Array(cx.n); for (let i = 0; i < cx.n; i++) { if (m[i]) continue; let ok = 1; for (let q = 0; q < win.length; q++) { const e = i - win[q][0] + 1, b = e - win[q][1]; if (b < 0 || (c[e] - c[b]) * 2 > win[q][1]) { ok = 0; break; } } o[i] = ok; } return (cx.memo[key] = o);
  }
  /* 條件 → 告警。f：撐幾分鐘（和 E.applyFor 一樣，要連續 f + 1 分鐘）。hold：正在叫的時候，用哪個比較鬆的條件決定要不要繼續 */
  function walk(cond, ok, f, hold, from) {
    const n = cond.length, o = []; let run = 0, st = -1, pause = 0;
    for (let i = from || 0; i < n; i++) {
      if (ok && !ok[i]) { if (++pause > DEFAULTS.pauseMax) { if (st >= 0) { o.push(st, i); st = -1; } run = 0; } continue; }
      pause = 0; if (cond[i] || (hold && run > f && hold[i])) { if (++run === f + 1) st = i; } else { if (st >= 0) { o.push(st, i); st = -1; } run = 0; }
    }
    if (st >= 0) o.push(st, n); return o;
  }
  function mergeIv(iv, gap, keep, n) { const o = []; for (let q = 0; q < iv.length; q += 2) { const e = keep ? Math.min(n, iv[q + 1] + keep) : iv[q + 1], k = o.length; if (k && iv[q] - o[k - 1] <= gap) { if (e > o[k - 1]) o[k - 1] = e; } else o.push(iv[q], e); } return o; }
  function union(a, b, gap) { if (!a.length) return b; if (!b.length) return a; const o = []; let i = 0, j = 0; while (i < a.length || j < b.length) { let s, e; if (j >= b.length || (i < a.length && a[i] <= b[j])) { s = a[i]; e = a[i + 1]; i += 2; } else { s = b[j]; e = b[j + 1]; j += 2; } const k = o.length; if (k && s - o[k - 1] <= gap) { if (e > o[k - 1]) o[k - 1] = e; } else o.push(s, e); } return o; }

  function condOf(cx, rule) { // 條件由引擎的手法算。forMin 不影響條件，所以同一個條件只算一次
    const p = Object.assign({}, rule.params), m = cx.E.METHODS[rule.method]; if (!m) fail(`沒有「${rule.method}」這種規則。`); if (m.ratio) fail(`「${rule.method}」要用「異常比例」那種資料，這個工具還不支援。`);
    delete p.forMin; delete p.keepMin; let clear = null; if (rule.method === 'ratio_height') { clear = p.clear; p.clear = Infinity; }
    const once = q => { const k = 'c' + rule.method + JSON.stringify(q, (_, v) => v === Infinity ? 'inf' : v === -Infinity ? '-inf' : v); return cx.memo[k] || (cx.memo[k] = m.fn(rule.method === 'sigma_nojump' || m.skips ? sigmaSc(cx, rule) : cx.sc, Object.assign({ forMin: 0 }, q), cx.x)); };
    return { c: once(p), hold: clear === null ? null : once(Object.assign({}, p, { ratio: clear, height: -Infinity })) }; // 撐住的條件 = 只看倍數有沒有高過解除的線，不看高度
  }
  /* 用 sigma 量的規則：缺的分鐘、沒有「平常」可比的分鐘，不拿來算那 3 天的中位數。剩下不到 360 分鐘，sigma 就算不出來，那一分鐘這條規則不看 */
  function sigmaSc(cx, rule) { const ok = judgeable(cx, rule); if (!ok) return cx.sc; const k = 'skip' + JSON.stringify(windows(rule)); return Object.assign({}, cx.sc, { skip: cx.memo[k] || (cx.memo[k] = ok.map(v => 1 - v)) }); }
  function sigmaState(cx, rule) { // 打分數的時間裡：幾分鐘算不出 sigma、幾分鐘的歷史還不滿 3 天、幾分鐘 sigma 是 0
    const G = cx.E.SIGMA, s = cx.E.util.sigmaOf(sigmaSc(cx, rule), cx.x, rule.params).sigma, first = cx.from + rule.params.winMin - 1, o = { offMin: 0, shortMin: 0, zeroMin: 0, scoreMin: cx.scoreMin, days: G.days, minPts: G.minPts };
    for (let i = cx.from; i < cx.n; i++) { if (!cx.scorable[i]) continue; if (s[i] !== s[i]) o.offMin++; else if (i - first < G.days * DAY - 1) o.shortMin++; if (s[i] === 0) o.zeroMin++; } return o;
  }
  const span = m => m >= 2 * DAY ? f1(m / DAY) + ' 天' : m >= 90 ? f1(m / 60) + ' 小時' : m + ' 分鐘';
  const saySigma = o => `有一條規則用 sigma 衡量。sigma＝這條序列自身的波動幅度，用最近 ${o.days} 天算。` + (o.offMin >= o.scoreMin ? `這份資料的歷史一直不到 ${o.minPts} 分鐘，算不出 sigma，所以**這一條全程沒有運作**，只剩另外幾條。` : (o.offMin ? `評估時間裡，有 ${span(o.offMin)}這一條沒有運作（歷史不到 ${o.minPts} 分鐘）。` : '') + (o.shortMin ? o.offMin + o.shortMin >= o.scoreMin ? `這份資料從頭到尾都不滿 ${o.days} 天的歷史，這一條只能參考。` : `另外 ${span(o.shortMin)}比較不準（歷史不滿 ${o.days} 天）。` : '')) + (o.zeroMin > o.scoreMin * 0.05 ? `有 ${pct0(o.zeroMin / o.scoreMin)} 的時間 sigma 是 0（多半的時間與基線相同），高一點點就會告警。` : '');
  /* 瞬跳濾網（剛剛有一分鐘跳很多，就先不叫）關著的時間，佔打分數的時間多少。每一條有濾網的規則各算一個，依關著的時間由多到少排。沒有這種規則就回 null。
   * 算法照線上的 Prometheus：從 0 升到大於 0，除出來是 +Inf，也算瞬跳。引擎（site/extra.js）不把這個算瞬跳，所以有這種分鐘的線，重播會叫、線上不會。其他的分鐘兩邊一樣。
   * 整段都是 0 的時候不算關著：那時數字是 0，本來就不會叫。cache：同一條線換規則再問時，算過的不重算 */
  const GATE = { dead: 0.995, near: 0.98, weak: 0.7 }; // 切點來自模擬（experiments/hierarchy），沒有用真實資料驗證過
  function jumpClosed(cx, rules, cache) {
    const x = cx.x, page = rules.filter(r => cx.E.tierOf(r) === 'page'), l = page.filter(r => r.params.jump && r.params.lookMin).map(r => { const { jump, lookMin } = r.params, key = jump + '|' + lookMin; let shut = cache && cache.get(key); if (shut === undefined || shut === null) { shut = 0; let last = -Infinity; for (let i = 1; i < cx.n; i++) { if (x[i - 1] > 0 ? x[i] / x[i - 1] >= jump : x[i - 1] === 0 && x[i] > 0) last = i; if (i >= cx.from && cx.scorable[i] && i - last < lookMin) shut++; } if (cache) cache.set(key, shut); } return { method: r.method, jump, lookMin, closedMin: shut, share: shut / cx.scoreMin }; }).sort((a, b) => b.share - a.share);
    if (!l.length) return null; let zero = 0, rise = 0; for (let i = cx.from; i < cx.n; i++) { if (!cx.scorable[i]) continue; if (x[i] === 0) zero++; else if (x[i] > 0 && x[i - 1] === 0) rise++; }
    return { share: l[0].share, scoreMin: cx.scoreMin, rules: l, plain: page.length > l.length, zeroMin: zero, riseFromZero: rise };
  }
  /* 一條線：dead 每一條有濾網的都幾乎不會叫；part 只有一部分是；weak 關最久的那條在 70% 到 99.5%；ok 其他 */
  const gateOf = g => g.rules.every(r => r.share >= GATE.dead) ? 'dead' : g.share >= GATE.dead ? 'part' : g.share >= GATE.weak ? 'weak' : 'ok', gatePct = v => (Math.floor(v * 1000 + 1e-9) / 10).toFixed(1) + '%', gateRule = m => ({ sigma_nojump: '依 sigma 的規則', ratio_nojump: '依倍數的規則' })[m] || '有突波濾除的規則';
  const gateList = g => g.rules.map(r => gateRule(r.method) + ' ' + gatePct(r.share) + (r.share >= GATE.dead ? '（幾乎不會告警）' : r.share >= GATE.near ? '（多半無法提前偵測）' : r.share >= GATE.weak ? '（可能無法提前偵測）' : '')).join('、');
  const gateLeft = g => g.plain ? '只剩靜態門檻保底' : '沒有別的規則在運作', sayRise = g => g.riseFromZero ? `從 0 升上來 ${g.riseFromZero} 次（評估時間裡 ${g.zeroMin} 分鐘是 0）：線上把它當突波、暫不告警，這裡的重播沒有，所以這裡算的次數比線上實際告警的多` : '';
  const sayGate = (g, who) => gateOf(g) === 'ok' && !g.riseFromZero ? `${who}的突波濾除啟動中（規則被抑制）占 ${g.rules.map(r => `${gatePct(r.share)}（${gateRule(r.method).replace(/ ?的規則/, '')}）`).join('、')}的時間。70% 以上可能無法提前偵測，低也不代表偵測得好；模擬的分級點。` : `${who}的突波濾除啟動中（規則被抑制）的時間：${gateList(g)}。` + ({ dead: `**有突波濾除的規則都幾乎不會告警，${gateLeft(g)}。沒有誤報，不代表偵測得到。**`, part: `**${g.rules.filter(r => r.share < GATE.dead).map(r => gateRule(r.method)).join('、')}仍在運作。**`, weak: '', ok: '70% 以上可能無法提前偵測，低也不代表偵測得好' })[gateOf(g)] + (gateOf(g) === 'ok' ? '（模擬的分級點）。' : '分級點來自模擬，沒驗證過。') + (g.riseFromZero ? `**${sayRise(g)}。**` : '');
  function intervals(cx, rule) { const k = ruleKey(rule); let v = cx.ivs.get(k); if (!v) cx.ivs.set(k, v = freshIv(cx, rule)); return v; } // 算過的留著，重新標記時不用再算
  function freshIv(cx, rule) { // 一條規則 → [開始, 結束, 開始, 結束…]，中間斷 30 分鐘以內的已經併起來
    const p = rule.params, gap = cx.E.MERGE_MIN, f = p.forMin || 0;
    if (rule.method === 'silence_timer') return mergeIv(timerRaw(cx, dTable(quiet(cx), p), p.below), gap);
    if (rule.method === 'low_ratio') return mergeIv(walk(lowCond(cx, p), judgeable(cx, rule), p.F, null, cx.from), gap);
    if (rule.method === 'floor_line') { const c = new Uint8Array(cx.n); for (let i = 0; i < cx.n; i++) c[i] = cx.x[i] < p.thr ? 1 : 0; return mergeIv(walk(c, judgeable(cx, rule), f), gap); }
    const { c, hold } = condOf(cx, rule); return mergeIv(walk(c, judgeable(cx, rule), f, hold), gap, p.keepMin, cx.n);
  }
  const firingOf = (iv, n) => { const o = new Uint8Array(n); for (let q = 0; q < iv.length; q += 2) o.fill(1, iv[q], iv[q + 1]); return o; };

  /* ---------- 貼地的兩種規則（照 experiments/silence/lib.js，多了缺資料的處理） ---------- */
  const MIN_COUNT = 30; // 平常那一段不到 30 筆就不比，太少了
  function quietRuns(cx, from, to, skip, below) { const lo = below || 0, o = [], m = cx.s.miss, x = cx.x; let s = -1, len = 0, last = -1, pause = 0; const end = () => { if (s >= 0) o.push([s, last + 1, len]); s = -1; len = 0; }; for (let i = from; i < to; i++) { if (skip && skip[i]) { end(); continue; } if (m[i]) { if (++pause > DEFAULTS.pauseMax) end(); continue; } pause = 0; if (x[i] <= lo) { if (s < 0) s = i; len++; last = i; } else end(); } end(); return o; }
  function histSkip(cx) { const to = cx.from, skip = new Uint8Array(to); let skipped = 0; (cx.histIncidents || []).forEach(([a, b]) => { for (let i = Math.max(0, a); i <= b && i < to; i++) { if (!skip[i]) skipped++; skip[i] = 1; } }); return { skip, skipped }; }
  function quiet(cx) { // 從對照的那幾天，學「每個時段正常最久安靜幾分鐘」。有紀錄的事故先拿掉
    if (cx.memo.quiet) return cx.memo.quiet; const to = cx.from, { skip, skipped } = histSkip(cx);
    const nH = to / 60, M = new Float64Array(nH); let longest = 0, zeros = 0, seen = 0; for (let i = 0; i < to; i++) if (!cx.s.miss[i] && !skip[i]) seen++;
    quietRuns(cx, 0, to, skip).forEach(([s, e, len]) => { zeros += len; if (len > longest) longest = len; for (let h = Math.floor(s / 60); h <= Math.floor((e - 1) / 60); h++) if (len > M[h]) M[h] = len; });
    const Md = M.map((v, h) => Math.max(v, h ? M[h - 1] : 0, h < nH - 1 ? M[h + 1] : 0)), weeks = Math.round(nH / 168), how = new Float64Array(168), hod = Array.from({ length: 24 }, () => []); // 前後多看一小時，維修早一點開始也不會誤叫
    for (let h = 0; h < nH; h++) { if (Md[h] > how[h % 168]) how[h % 168] = Md[h]; hod[h % 24].push(Md[h]); } hod.forEach(a => a.sort((p, q) => q - p));
    const L = { global: new Float64Array(168).fill(longest), hod: how.map((_, b) => hod[b % 24][0]), how, mix: how.map((v, b) => Math.max(v, hod[b % 24][Math.min(weeks, hod[b % 24].length - 1)])) };
    return (cx.memo.quiet = { L, longest, zeroShare: seen ? zeros / seen : 1, skipped, historyDays: to / DAY });
  }
  const dTable = (st, p) => p.N ? new Float64Array(168).fill(p.N - 1) : p.D ? new Float64Array(168).fill(p.D) : st.L[p.bucket].map(v => Math.max(p.dMin, Math.ceil(p.k * v)));
  function timerRaw(cx, D, below, a, b, skip) { // 連續 0 筆（或不超過 below 筆）超過 D 分鐘就叫。D 看現在是一週的哪個小時。a、b、skip：只看哪一段、跳過哪幾分鐘，不寫就是要評估的全部
    const o = [], m = cx.s.miss, x = cx.x, lo = below || 0, n = b === undefined ? cx.n : b; let len = 0, st = -1, pause = 0; const off = i => { if (st >= 0) o.push(st, i); st = -1; };
    for (let i = a === undefined ? cx.from : a; i < n; i++) { if (skip && skip[i]) { off(i); len = pause = 0; continue; } if (m[i]) { if (++pause > DEFAULTS.pauseMax) { off(i); len = 0; } continue; } pause = 0; if (x[i] > lo) { off(i); len = 0; continue; } len++; if (len > D[Math.floor(i / 60) % 168]) { if (st < 0) st = i; } else off(i); }
    off(n); return o;
  }
  function lowCond(cx, p) { // 最近 W 分鐘的筆數，不到平常的 r 倍，而且平常至少 30 筆
    const k = 'q' + p.W + p.base, q = cx.memo[k] || (cx.memo[k] = (() => { const P = cx.memo.P || (cx.memo.P = cx.E.util.prefix(cx.x)), W = p.W, S = i => P[i + 1] - P[i + 1 - W], lags = REFS[p.base], o = new Float64Array(cx.n).fill(9); for (let i = cx.from; i < cx.n; i++) { if (i + 1 - W - lags[lags.length - 1] < 0) continue; let b; if (lags.length === 3) { const u = S(i - lags[0]), v = S(i - lags[1]), w = S(i - lags[2]); b = Math.max(Math.min(u, v), Math.min(Math.max(u, v), w)); } else b = S(i - lags[0]); if (b >= MIN_COUNT) o[i] = S(i) / b; } return o; })());
    const key = 'l' + k + p.r; return cx.memo[key] || (cx.memo[key] = Uint8Array.from(q, v => v < p.r ? 1 : 0));
  }
  /* 使用者自己定義的歸零時間：連續幾分鐘（quietFor）、每分鐘幾筆以下算歸零（quietBelow，預設 0）。只多一列，不影響別的規則和候選 */
  function customRule(opts, low) {
    const f = opts.quietFor, b = opts.quietBelow; if (!given(f) && !given(b)) return null; if (!low) fail('「連續幾分鐘歸零」（quiet-for、quiet-below）只能用在異常方向是過低的時候（--direction low）。'); if (!given(f)) fail('只給了「幾筆以下算歸零」（quiet-below），還缺「連續幾分鐘」（quiet-for）。');
    if (!(Number.isInteger(+f) && +f >= 1 && +f <= WEEK)) fail(`「連續幾分鐘歸零」（quiet-for）要是 1 到 ${WEEK} 的整數。`); if (given(b) && !(+b >= 0 && isFinite(+b))) fail('「幾筆以下算歸零」（quiet-below）要是 0 以上的數字。'); return { method: 'silence_timer', params: +b > 0 ? { N: +f, below: +b } : { N: +f } }; // N：連續滿 N 分鐘就告警（第 N 分鐘）。實驗的 D 是「超過 D 分鐘」
  }
  const customName = p => `你定義的：連續 ${p.N} 分鐘${p.below ? '不超過你給的筆數' : '歸零'}`;
  const SLOTS = [['day', '平日白天（8–21 點）'], ['night', '平日夜間（21–8 點）'], ['weekend', '週末（整天）']], SLOTNOTE = '一段無訊號，算在它占最多分鐘的那個時段', slotOf = w => { const d = Math.floor(w / DAY), h = w % DAY / 60; return d === 0 || d === 6 ? 2 : h >= 8 && h < 21 ? 0 : 1; }; // w：一週裡的第幾分鐘，0 = 週日 00:00
  /* 歷史（前面不評估的那幾天，有紀錄的事故先拿掉）裡，每個時段最長的無訊號時間，還有照使用者定的時間會告警幾次。一段無訊號算在它占最多分鐘的那個時段 */
  function customStats(cx, p) {
    const to = cx.from, { skip, skipped } = histSkip(cx), w0 = localMin(cx.s), slot = i => slotOf((w0 + i) % WEEK), out = SLOTS.map(([id, name]) => ({ id, name, minutes: 0, longest: 0, fired: 0 })); for (let i = 0; i < to; i++) if (!skip[i] && !cx.s.miss[i]) out[slot(i)].minutes++;
    const runs = quietRuns(cx, 0, to, skip, p.below).map(([s, e, len]) => { const c = [0, 0, 0]; for (let i = s; i < e; i++) c[slot(i)]++; const k = c.indexOf(Math.max(...c)); if (len > out[k].longest) out[k].longest = len; return [s, e, k]; });
    const raw = timerRaw(cx, dTable(null, p), p.below, 0, to, skip); let all = 0, end = -Infinity, seen = null, q = 0; for (let i = 0; i < raw.length; i += 2) { if (raw[i] - end > cx.E.MERGE_MIN) { all++; seen = {}; } while (runs[q][1] <= raw[i]) q++; const k = runs[q][2]; if (!seen[k]) { seen[k] = 1; out[k].fired++; } end = Math.max(end, raw[i + 1]); } // 中間斷不到 30 分鐘，算同一次
    return { forMin: p.N, below: p.below || 0, historyDays: to / DAY, skippedMin: skipped, fired: all, slots: out.map(v => Object.assign(v, { longest: v.minutes ? v.longest : null, shorter: v.longest >= p.N })) };
  }
  /* 每一件事故，從開始變差到告警幾分鐘。事故檔沒寫 start 的，從發現的時間算，負的就是發現之前 */
  const LIMIT60 = 60, reactOf = (cx, ev) => ev.incidents.map(i => { const c = cx.incidents.find(q => q.no === i.no), fromNoticed = !!c.guessed; return { no: i.no, caught: i.caught, lit: i.lit, fromNoticed, min: !i.caught ? null : fromNoticed ? i.firstAlert.minute - c.impact : i.detect }; }), in60 = l => l.filter(q => q.caught && q.min <= LIMIT60).length;
  const reactWord = q => !q.caught ? q.lit ? '更早已在告警' : '未告警' : !q.fromNoticed ? `開始後 ${q.min} 分` : q.min < 0 ? `發現前 ${-q.min} 分` : q.min ? `發現後 ${q.min} 分` : '發現的同時', reactCell = l => l.length ? l.slice(0, 12).map(q => `#${q.no} ${reactWord(q)}`).join('、') + (l.length > 12 ? `…（共 ${l.length} 件）` : '') : '—';
  const REACTNOTE = l => `「開始後」：從開始變差（事故檔的 start）算起，變差的第一分鐘是第 0 分，所以連續 20 分鐘歸零，會寫開始後 19 分。${l.some(q => q.fromNoticed) ? '沒寫 start 的，從發現的時間算，寫成「發現前／發現後」。' : ''}「60 分鐘內告警」用同一個起點。`;
  const REACT_HEAD = ['規則', '全部告警，每 14 天', '其中：對應到事故的', '其中：無事故紀錄的告警', '60 分鐘內告警', '每一件：什麼時候告警', '規則'], reactRow = (name, cx, ev, say) => { const l = reactOf(cx, ev), n = l.length; return [name, f1(ev.all14d), n ? f1(ev.hit14d) : '—', unmatched(ev), n ? `${in60(l)}/${n}` : '—', reactCell(l), say(ev.rules)]; };
  const daysOf = v => Math.round(v), customWarn = c => { const l = c.slots.filter(q => q.shorter), d = daysOf(c.historyDays); return l.length ? `**沒出事的時候，也會連續 ${c.forMin} 分鐘以上無訊號的時段：${l.map(q => `${q.name}：最長 ${q.longest} 分鐘，前 ${d} 天會告警 ${q.fired} 次`).join('；')}。照這樣設，這些時段沒出事也會告警。**` : `前 ${d} 天的歷史裡，每個時段的無訊號時間都不到 ${c.forMin} 分鐘，一次都不會告警。這不代表以後不會誤報。`; };
  /* 第一句話：直接回答「我定的這個時間會怎樣」 */
  function customSay(res, what) { const c = res.custom, ev = res.sets.find(q => q.id === 'custom').ev, a = ev.alerts.filter(q => q.counted).length, h = ev.engine.episodes.filter(e => e.kind === 'hit').length, p = ev.alerts.filter(q => q.label === 'problem').length, l = c.slots.filter(q => q.shorter); return `**${what || ''}你定的 ${c.forMin} 分鐘：評估的 ${f1(res.cx.scoreDays).replace(/\.0$/, '')} 天裡告警 ${a + h + p} 次，其中 ${h} 次對應到事故、${a} 次沒有事故紀錄${p ? `、${p} 次標記為有問題` : ''}${ev.n ? `；偵測到 ${ev.caught}/${ev.n} 件` : ''}。${l.length ? `平時就會安靜這麼久的時段：${l.map(q => q.name).join('、')}。` : '歷史裡，每個時段平時都不會安靜這麼久。'}**`; }
  /* 這條規則什麼時候告警：每一次一列 */
  const timesOf = (cx, ev) => ev.engine.episodes.map(e => { const a = e.kind === 'fa' ? ev.alerts.find(q => q.start.minute === e.start) : null; return { start: e.start, durationMin: e.end - e.start, slot: SLOTS[slotOf((localMin(cx.s) + e.start) % WEEK)][1], no: e.kind === 'hit' ? cx.incidents[e.inc].no : null, label: a ? a.label : null, counted: !a || a.counted }; });
  const timeWord = q => q.no ? '事故 #' + q.no : q.label === 'problem' ? '標記：有問題' : q.label === 'fine' ? '標記：非事故' : q.counted ? '無事故紀錄' : '沒有基線可比，不算次數';
  /* 換成別的時間會怎樣：只列數字，不挑 */
  const tryMins = n => [...new Set([Math.ceil(n / 2), n, Math.round(n * 1.5), n * 2, n * 3].filter(v => v >= 1 && v <= WEEK))], evalMins = (cx, p, n) => { const r = { method: 'silence_timer', params: Object.assign({}, p, { N: n }) }; return evaluate(cx, [r], 'page', [freshIv(cx, r)]); }, paramsOf = c => c.below ? { below: c.below } : {};
  function calmMin(cx, p) { // 這段評估時間裡，最短幾分鐘就一次無事故紀錄的告警都沒有
    const bad = n => fast(cx, freshIv(cx, { method: 'silence_timer', params: Object.assign({}, p, { N: n }) })).fa > 0; let lo = 0, hi = 1; while (hi < WEEK && bad(hi)) { lo = hi; hi = Math.min(WEEK, hi * 2); } if (bad(hi)) return null; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bad(m)) lo = m; else hi = m; } return hi;
  }
  const TRYNOTE = '只是把同一份資料換幾個時間再算一次，不替你挑，也不是建議。';
  function customBlocks(res, o) { // o：{ inside, say, most }
    const c = res.custom, cx = res.cx, mine = res.sets.find(q => q.id === 'custom'), sug = res.sets.find(q => q.id === 'suggest'), l = reactOf(cx, mine.ev), say = o.say, d = daysOf(c.historyDays), e = f1(cx.scoreDays).replace(/\.0$/, ''), T = timesOf(cx, mine.ev), at = i => o.inside ? local(cx.s, i) : `第 ${Math.floor(i / DAY) + 1} 天 ${hhmm(i % DAY)}`, n = l.length;
    return [{ h: '你定義的歸零時間', level: 3, id: 'custom' }, { p: customWarn(c) }, { table: 'react', head: REACT_HEAD, rows: [mine, sug].map(q => reactRow(q.name, cx, q.ev, say)), picks: ['custom', 'suggest'] },
      { table: 'tryMins', head: ['連續幾分鐘', '全部告警，每 14 天', '其中：無事故紀錄的告警', '有偵測到', '60 分鐘內告警'], rows: tryMins(c.forMin).map(v => { const ev = v === c.forMin ? mine.ev : evalMins(cx, paramsOf(c), v), q = reactOf(cx, ev); return [v + ' 分鐘' + (v === c.forMin ? '（你定的）' : ''), f1(ev.all14d), unmatched(ev), n ? `${ev.caught}/${n}` : '—', n ? `${in60(q)}/${n}` : '—']; }) }, { p: TRYNOTE },
      { table: 'slots', head: ['時段', `前 ${d} 天歷史：平時最長的無訊號時間（分）`, '你定的時間（分）', `前 ${d} 天歷史：會告警幾次`], rows: c.slots.map(q => q.longest === null ? [q.name, '歷史裡沒有', String(c.forMin), '—'] : [q.name, String(q.longest), String(c.forMin), String(q.fired)]) },
      ...(T.length ? [{ table: 'times', title: '你定的時間，什麼時候告警', head: ['#', '開始', '告警持續（分）', '時段', '對到什麼'], rows: T.slice(0, o.most).map((q, i) => [i + 1, at(q.start), q.durationMin, q.slot, timeWord(q)]) }] : []), ...(T.length > o.most ? [{ p: `還有 ${T.length - o.most} 次沒列${o.inside ? '，全部在 result.json' : ''}。` }] : []),
      { list: [`**兩段時間不同，次數不能相加：**時段那張表看前 ${d} 天的歷史；其他的表看後 ${e} 天，也就是評估的那幾天。`, '這是你自己定的，不影響候選規則集和實驗的設定。', `「平時」已經拿掉有紀錄的事故${c.skippedMin ? `（${c.skippedMin} 分鐘）` : ''}。${SLOTNOTE}。固定維修也算在平時裡：什麼時候告警的那張表裡，每週同一天、同一個時間出現的，多半就是。歷史裡有沒記到的事故，「最長」會偏長。`, ...(c.below ? ['無訊號：每分鐘不超過你給的筆數，不是一定要 0 筆。'] : []), ...(n ? [REACTNOTE(l)] : [])] }];
  }
  const SUIT = { ok: 0.1, no: 0.5, zero: 0.8, rule: { bucket: 'mix', k: 1.5, dMin: 30 } }; // 同 experiments/silence/run.js 的「適不適合」
  function suitability(cx) {
    const st = quiet(cx), D = dTable(st, SUIT.rule), blind = D.filter(v => v > 60).length / 168, no = blind > SUIT.no || st.zeroShare > SUIT.zero;
    return { ok: !no, partial: !no && blind > SUIT.ok, zeroShare: st.zeroShare, blindShare: blind, longestQuiet: st.longest, reason: no ? `這條序列平時有 ${(st.zeroShare * 100).toFixed(0)}% 的時間是 0，一週有 ${(blind * 100).toFixed(0)}% 的時間要無訊號超過 60 分鐘才看得出異常。平時就常常是 0，「掉到 0」不代表出事，所以不算。` : blind > SUIT.ok ? `一週有 ${(blind * 100).toFixed(0)}% 的時間，要無訊號超過 60 分鐘才會告警。那些時段等於沒有偵測。` : '平時一直有量，適合看「掉到 0」。', instead: no ? '請改給一條平時一直有量的序列，例如「每分鐘處理完幾筆交易」，或把好幾台加起來（sum）。' : '' };
  }

  /* ================= 7. 計分 ================= */
  function fast(cx, iv) { // 同 E.score，另外：缺對照的時間、標成「真的有問題」的，不算誤報
    const inc = cx.incidents, m = inc.length, tail = cx.E.TAIL_MIN, first = new Array(m).fill(-1), lit = new Array(m).fill(false); let fa = 0;
    for (let q = 0; q < iv.length; q += 2) { const s = iv[q], e = iv[q + 1]; if (e <= cx.from) continue; let hit = false; for (let k = 0; k < m; k++) if (s >= inc[k].onset && s <= inc[k].end + tail) { hit = true; if (first[k] < 0) first[k] = s; } else if (litThrough(inc[k], s, e)) lit[k] = true; if (!hit && counts(cx, s, e)) fa++; }
    let early = 0, caught = 0, alerted = 0; for (let k = 0; k < m; k++) if (first[k] < 0) { if (lit[k]) alerted++; } else { alerted++; caught++; if (inc[k].impact >= 0 && inc[k].impact - first[k] >= cx.minLead) early++; } return { fa, early, caught, alerted, first, lit };
  }
  // 開始往回看之前就亮了，而且一直亮到發現的時候。照 E.score 不算「有叫到」（可能只是一直亮），但也不是「沒叫」，所以分開寫；挑菜單時當作有叫
  const litThrough = (c, s, e) => s < c.onset && e > (c.impact >= 0 ? c.impact : c.onset);
  const leadsOf = (cx, first, lit) => cx.incidents.map((c, k) => ({ no: c.no, caught: first[k] >= 0, lit: first[k] < 0 && lit[k], lead: first[k] >= 0 && c.impact >= 0 ? c.impact - first[k] : null })).sort((a, b) => a.no - b.no);
  function counts(cx, s, e) { if (s >= cx.from && !cx.scorable[s]) return false; if (cx.labels.length) for (let i = Math.max(0, s); i < e; i++) if (cx.problem[i]) return false; return true; }
  /* 碰巧：假設這條規則在沒有紀錄的時間，每分鐘叫的機率固定。那麼在「算提早」的那段時間裡，它隨便叫也會中的機率 = 1 − e^(−每分鐘幾次 × 幾分鐘) */
  function chanceOf(cx, nOut, c) { if (c.impact < 0) return null; const len = Math.max(0, c.impact - cx.minLead - c.onset + 1), per = cx.outMin ? nOut / cx.outMin : 0; return { p: 1 - Math.exp(-per * len), windowMin: len, elsewherePerDay: per * DAY, elsewhere: nOut }; }
  const outside = (cx, iv) => { let k = 0; for (let q = 0; q < iv.length; q += 2) { const s = iv[q]; if (s >= cx.from && !cx.near[s] && counts(cx, s, iv[q + 1])) k++; } return k; };
  function when(cx, i) { return { minute: i, day: Math.floor(i / DAY) + 1, clock: hhmm(i % DAY), local: local(cx.s, i) }; } // clock：資料開始後的第幾天第幾時幾分；local：當地時間
  const pad = v => String(v).padStart(2, '0'), hhmm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  function local(s, i) { const d = new Date((s.t0 + i * 60 + s.tz * 60) * 1000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); }

  /* 一組規則的完整成績 */
  function evaluate(cx, rules, tier, given) { // given：已經算好的區間（成功率規則用）
    const E = cx.E, list = rules.filter(r => E.tierOf(r) === (tier || 'page')).map((r, i) => ({ rule: r, iv: given ? given[i] : intervals(cx, r) })), iv = list.reduce((a, r) => union(a, r.iv, E.MERGE_MIN), []), firing = firingOf(iv, cx.n), z = E.score(cx.sc, firing);
    const whoAt = i => { const a = list.map((r, k) => k).filter(k => { const v = list[k].iv; for (let q = 0; q < v.length; q += 2) if (v[q] === i) return true; return false; }); return a.length ? a : list.map((r, k) => k).filter(k => { const v = list[k].iv; for (let q = 0; q < v.length; q += 2) if (v[q] <= i && i < v[q + 1]) return true; return false; }); };
    const nOut = list.map(r => outside(cx, r.iv));
    const inc = z.incidents.map((r, k) => { const c = cx.incidents[k], o = { no: c.no, caught: r.caught, early: r.early, lead: r.lead, detect: r.detect, reset: r.reset, missingMin: c.missingMin, noticed: c.impact >= 0 ? when(cx, c.impact) : null, windowMin: c.impact >= 0 ? c.impact - c.onset : null, firstAlert: null, rules: [], chance: null, openBefore: null, lit: false };
      if (r.caught) { const s = c.onset + r.detect; o.firstAlert = when(cx, s); o.rules = whoAt(s); if (r.early) { const t = o.rules.map(q => chanceOf(cx, nOut[q], c)); o.chance = t.reduce((a, b) => !a || b.p < a.p ? b : a, null); } }
      z.episodes.forEach(e => { if (e.start < c.onset && e.end > c.onset && o.openBefore === null) o.openBefore = c.onset - e.start; if (!r.caught && litThrough(c, e.start, e.end)) o.lit = true; }); return o; });
    const alerts = z.episodes.filter(e => e.kind === 'fa').map(e => { const lb = cx.labels.filter(l => l.start < e.end && l.end >= e.start).map(l => l.label), label = lb.includes('problem') ? 'problem' : lb.length ? 'fine' : null, into = cx.incidents.findIndex(c => e.start < c.onset && e.end > c.onset); return { start: when(cx, e.start), durationMin: e.end - e.start, rules: whoAt(e.start), label, counted: counts(cx, e.start, e.end), overLimit: over(cx, e.start, e.end), intoIncident: into >= 0 ? cx.incidents[into].no : null }; });
    const fa = alerts.filter(a => a.counted).length, per = fa / cx.scoreDays * 14;
    inc.sort((a, b) => a.no - b.no);
    return hide({ rules: list.map(r => r.rule), n: inc.length, caught: inc.filter(i => i.caught).length, early: inc.filter(i => i.early).length, fa, faRaw: z.fa, per14d: per, confirmedFine: alerts.filter(a => a.label === 'fine').length, foundProblem: alerts.filter(a => a.label === 'problem').length, unlabelled: alerts.filter(a => !a.label).length, incidents: inc, alerts, luck: luckOf(cx, outside(cx, iv)) }, { engine: z, firing, iv, hit14d: (z.episodes.filter(e => e.kind === 'hit').length) / cx.scoreDays * 14, all14d: (z.episodes.filter(e => e.kind === 'hit').length + alerts.filter(a => a.counted || a.label === 'problem').length) / cx.scoreDays * 14 }); // all14d：全部的告警；hit14d：對應到事故的。沒有基線可比的那幾次不算
  }
  function hide(o, extra) { Object.keys(extra).forEach(k => Object.defineProperty(o, k, { value: extra[k], enumerable: false })); return o; } // 大陣列不進 result.json
  const luckOf = (cx, nOut) => cx.incidents.length ? cx.incidents.reduce((a, c) => a + (chanceOf(cx, nOut, c) || { p: 0 }).p, 0) : null; // 只靠碰巧，平均會「提早抓到」幾件
  function over(cx, a, b) { if (cx.limit === null || cx.low) return false; let run = 0; for (let i = a; i < Math.min(cx.n, b + 60); i++) { if (cx.s.miss[i]) continue; run = cx.x[i] > cx.limit ? run + 1 : 0; if (run > cx.E.TARGET.limitHoldMin) return true; } return false; }

  /* ================= 8. 菜單 ================= */
  // CPU、Memory、Queue 的格子照 experiments/tradeoff/lib.js 的 GROUPS，Latency 是 experiments/both 的一部分（selftest 對帳）。順序也一樣，才查得到模擬成績
  const GRID = {
    latency: [ // 兩條一起用：用倍數量的一條 × 用 sigma 量的一條。從 experiments/both 的格子縮小，圍著它找到的線挑（怎麼縮的寫在 build-sim-table.js）
      { method: 'ratio_nojump', fixed: { base: 'med3' }, dims: { winMin: [1, 3, 10], ratio: [1.1, 1.2, 1.3, 1.4], jump: [1.5, 1.7], lookMin: [15], forMin: [10, 20, 45, 60] } },
      { method: 'sigma_nojump', fixed: { base: 'med3' }, dims: { winMin: [1, 3], sigma: [3, 4, 4.5, 5, 5.5, 7], jump: [1.4, 1.7], lookMin: [30], forMin: [0, 2] } }],
    cpu: [{ method: 'ratio_height', fixed: { base: 'med3' }, dims: { winMin: [5, 10, 20, 30], ratio: [1.05, 1.08, 1.1, 1.12, 1.15, 1.2, 1.25, 1.3], height: [60, 65, 70, 75, 80, 85], forMin: [0, 5, 10, 15, 20, 30, 45, 60], clear: [1.01, 1.02, 1.04, 1.06, 1.1] } }],
    memory: [{ method: 'ratio_base', fixed: { base: 'med3' }, dims: { winMin: [1, 5, 15, 30], ratio: [1.03, 1.05, 1.075, 1.1, 1.125, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.7], forMin: [0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180] } }],
    queue: [{ method: 'static', fixed: {}, dims: { thr: [3000, 3500, 4000, 4300, 4600, 4800], forMin: [0, 5] } }, { method: 'ratio_base', fixed: { base: 'med3', winMin: 5 }, dims: { ratio: [1.5, 2, 3, 4, 6], forMin: [45, 90, 120, 180] } }, { method: 'floor_rise', fixed: {}, dims: { winMin: [45, 60, 90, 120], rise: [250, 400, 600, 800, 1200], forMin: [0, 10, 20] } }]
  };
  const PREVIOUS = '2026-12-27'; // 新做法的前一版是哪一天的：rules/merged-2026-12-27.json
  const SIM_N = { latency: 60, cpu: 40, memory: 40, queue: 100 }; // 模擬裡一種型態幾件事故（調參的 20 組種子）
  const LOW_GRID = { bucket: ['global', 'hod', 'how', 'mix'], k: [1, 1.25, 1.5, 2, 3], dMin: [10, 15, 20, 30], base: ['d1', 'w1', 'med3'], W: [15, 30, 45, 60, 90], r: [0.3, 0.4, 0.5, 0.55, 0.6, 0.65, 0.7], F: [5, 10, 15, 20, 30] }; // 照 experiments/silence/search.js
  /* 規則裡「跟極限有關」的數字（引擎標了 rel: 'limit'），照這個系統的極限等比例換算；「跟誰比」照能用的天數換 */
  function fitRules(E, rules, kind, limit, base) {
    const sim = E.SC_BY_ID[SCENARIO[kind]].limit, k = limit / sim;
    return rules.map(r => { const p = Object.assign({}, r.params); if (k !== 1) (E.METHODS[r.method].params || []).forEach(d => { if (d.rel === 'limit' && typeof p[d.k] === 'number') p[d.k] = nice(p[d.k] * k); }); if (p.base && LAG[p.base] > LAG[base]) p.base = base; return Object.assign({}, r, { params: p }); });
  }
  const netRule = (E, limit) => ({ method: 'static', params: { thr: limit, forMin: E.TARGET.limitHoldMin } });
  const ruleKey = r => r.method + JSON.stringify(Object.keys(r.params).sort().map(k => [k, r.params[k]]));
  const combosOf = parts => { let all = [[]]; parts.forEach(p => { const ks = Object.keys(p.dims); let l = [[]]; ks.forEach(q => { l = [].concat(...l.map(c => p.dims[q].map(v => c.concat(v)))); }); l = l.filter(v => { const o = {}; ks.forEach((q, i) => { o[q] = v[i]; }); return !(o.clear >= o.ratio); }); all = [].concat(...all.map(c => l.map(v => c.concat([v])))); }); return all; }; // 解除的線要比叫的線低
  /* sim-table.js 的內容 → 查表。沒有就回 null。表的順序 = 表裡寫的格子展開的順序 */
  function simTable(kind, t) { const q = t && t.kinds && t.kinds[kind]; if (!q) return null; if (!q.index) Object.defineProperty(q, 'index', { value: new Map(combosOf(q.parts).map((c, i) => [JSON.stringify(c), i])), enumerable: false }); return { n: q.n, of: (sv, reg) => { const i = q.index.get(JSON.stringify(sv)); return i === undefined || !q.early[reg] ? null : { early: q.early[reg][i], fa: q.fa[reg][i], missed: missOf(q, reg).get(i) || 0 }; } }; }
  function missOf(q, reg) { const m = q.missMap || Object.defineProperty(q, 'missMap', { value: {}, enumerable: false }).missMap; if (!m[reg]) { m[reg] = new Map(); const a = q.missed && q.missed[reg] || []; for (let i = 0; i < a.length; i += 2) m[reg].set(a[i], a[i + 1]); } return m[reg]; } // 表裡只記「有漏」的：[第幾個候選, 漏幾件, …]

  function frontier(cands, tie) { // 誤報由少到多；提早的要嚴格變多
    const s = cands.slice().sort((a, b) => a.fa - b.fa || b.gain - a.gain || tie(a, b)), line = []; s.forEach(c => { const l = line[line.length - 1]; if (!l || c.gain > l.gain) line.push(Object.assign({ tied: 0 }, c)); }); line.forEach(l => { l.tied = s.filter(c => c.fa === l.fa && c.gain === l.gain).length; }); return line;
  }
  function thin(line, most) { // 兩頭一定留，再一個一個加「離已選的最遠」的。同 experiments/tradeoff/run.js
    if (line.length <= most) return line; const X = c => Math.log1p(c.fa), xs = line.map(X), ys = line.map(c => c.gain), sx = Math.max(...xs) - Math.min(...xs) || 1, sy = Math.max(...ys) - Math.min(...ys) || 1, d = (a, b) => Math.hypot((X(a) - X(b)) / sx, (a.gain - b.gain) / sy), pick = [line[0], line[line.length - 1]];
    while (pick.length < most) { let best = null, bd = -1; line.forEach(c => { if (pick.includes(c)) return; const v = Math.min(...pick.map(p => d(p, c))); if (v > bd) { bd = v; best = c; } }); pick.push(best); } return line.filter(c => pick.includes(c));
  }
  /* 兩張菜單共用同一批候選，每個候選只算一次：
   *   main：這份資料上叫幾次（量得準）對上模擬裡提早幾成。只收「每一件有紀錄的事故都有叫到」的。真實事故只列出來當證據，不拿來排
   *   real：照真實事故提早幾件排。事故少的時候幾乎是運氣，所以 10 件以上才自動給，不然要自己要（menu: 'real'）
   * 沒有模擬表時，main 退回照真實事故排。
   * 兩張都一樣：最像的那一種模擬資料裡，有事故從頭到尾沒叫的候選先拿掉（opts.simMissed 放回來）。貼地的表只有「60 分鐘內叫到幾件」，沒有漏抓數，所以不拿 */
  const wantReal = (cx, ask) => cx.incidents.length > 0 && (ask === 'real' || cx.incidents.length >= DEFAULTS.realMenuMin);
  function buildMenu(cx, o) { // o：{ kind, axis, cands, tie, rulesOf, unionOf, cur, scale }
    const gainOf = c => o.axis === 'sim' ? c.sim : o.axis === 'real' ? c.early : 0, all = o.cands.map(c => Object.assign({}, c, { gain: gainOf(c) })).filter(c => c.gain !== null), okay = o.keepMissed ? all : all.filter(c => !c.simMiss), top = l => l.reduce((a, c) => Math.max(a, c.alerted), 0), most = okay.reduce((a, c) => Math.max(a, c.alerted), 0), pool = okay.filter(c => c.alerted === most), line = frontier(pool, o.tie), cur = o.cur ? all.find(c => c.id === o.cur.id) : null, better = cur ? okay.filter(c => c.fa <= cur.fa && c.gain >= cur.gain && c.alerted >= cur.alerted && (c.fa < cur.fa || c.gain > cur.gain)).length : null;
    const simOf = c => c.sim === null || c.sim === undefined ? null : { early: c.sim, n: o.simN, per14d: c.simFa, missed: c.simMiss === undefined ? null : c.simMiss, approx: !!cx.basis.fallback };
    return { kind: o.kind, axis: o.axis, tried: o.cands.length, simMissed: { leftOut: all.length - okay.length, included: !!o.keepMissed, count: all.filter(c => c.simMiss).length, bestCaught: top(all) }, pool: pool.length, lineCount: line.length, maxCaught: most, scale: o.scale, rows: thin(line, 8).map((c, i) => ({ tag: o.own ? 'R' + (i + 1) : 'ABCDEFGH'[i], rules: o.rulesOf(c), fa: c.fa, per14d: c.fa / cx.scoreDays * 14, early: c.early, caught: c.caught, leads: leadsOf(cx, c.first, c.lit), tied: c.tied, sim: simOf(c), luck: luckOf(cx, outside(cx, o.unionOf(c))), isCurrent: !!cur && c.id === cur.id })), current: cur ? { fa: cur.fa, early: cur.early, caught: cur.caught, sim: simOf(cur), betterCount: better, onLine: better === 0 && cur.alerted === most } : null };
  }
  /* 寫成 generator（可以中途停一下的函式）：一次做完或切小段做，走的是同一份程式。每次 yield [階段, 做了幾個, 全部幾個] */
  function* menuGen(cx, kind, opts) { // opts：current 新做法（已換算）、table（sim-table.js）、regime 最像的型態、ask
    const E = cx.E, simLimit = E.SC_BY_ID[SCENARIO[kind]].limit, k = cx.limit / simLimit, net = intervals(cx, netRule(E, cx.limit)), sim = simTable(kind, opts.table), gap = E.MERGE_MIN, parts = [], total = GRID[kind].reduce((a, p) => a + combosOf([p]).length, 0); let done = 0;
    for (const part of GRID[kind]) { const ks = Object.keys(part.dims), rel = (E.METHODS[part.method].params || []).filter(d => d.rel === 'limit').map(d => d.k), l = [];
      for (const [sv] of combosOf([part])) { const p = Object.assign({}, part.fixed); ks.forEach((q, i) => { p[q] = k !== 1 && rel.includes(q) ? nice(sv[i] * k) : sv[i]; }); if (p.base) p.base = cx.basis.base; const rule = { method: part.method, params: p }; l.push({ sv, rule, at: ks.map((q, i) => part.dims[q].indexOf(sv[i])), iv: intervals(cx, rule) }); yield ['try', ++done, total]; } parts.push(l); }
    const net1 = ruleKey(netRule(E, cx.limit)), curKeys = (opts.current || []).filter(r => E.tierOf(r) === 'page' && ruleKey(r) !== net1).map(ruleKey), curAt = curKeys.length === parts.length ? parts.map((l, i) => { const o = l.find(q => ruleKey(q.rule) === curKeys[i]); return o ? o.at : null; }) : [], known = curAt.length > 0 && curAt.every(Boolean), cands = [];
    const go = (i, iv, ch) => { if (i < parts.length) { parts[i].forEach(o => go(i + 1, union(iv, o.iv, gap), ch.concat(o))); return; } const z = fast(cx, iv), s = sim ? sim.of(ch.map(o => o.sv), opts.regime) : null; cands.push({ id: cands.length, ch, fa: z.fa, early: z.early, caught: z.caught, alerted: z.alerted, first: z.first, lit: z.lit, sim: s ? s.early : null, simFa: s ? s.fa : null, simMiss: s ? s.missed : null, steps: known ? ch.reduce((a, o, q) => a + o.at.reduce((b, v, d) => b + Math.abs(v - curAt[q][d]), 0), 0) : 0 }); };
    for (let i = 0; i < parts[0].length; i++) { go(1, union(net, parts[0][i].iv, gap), [parts[0][i]]); yield ['sort', i + 1, parts[0].length + 2]; }
    const near = (a, b) => a.steps - b.steps || a.id - b.id, base = { kind, cands, keepMissed: !!opts.keepMissed, simN: sim && sim.n, scale: k, cur: known ? cands.find(c => c.steps === 0) : null, rulesOf: c => [netRule(E, cx.limit)].concat(c.ch.map(o => o.rule)), unionOf: c => c.ch.reduce((a, o) => union(a, o.iv, gap), net) }, tieReal = (a, b) => (b.sim || 0) - (a.sim || 0) || (a.simFa || 0) - (b.simFa || 0) || near(a, b), axis = sim ? 'sim' : cx.incidents.length ? 'real' : 'none';
    const main = buildMenu(cx, Object.assign({ axis, tie: axis === 'sim' ? (a, b) => a.simFa - b.simFa || near(a, b) : tieReal }, base)); yield ['sort', parts[0].length + 1, parts[0].length + 2];
    return { main, real: axis !== 'real' && wantReal(cx, opts.ask) ? buildMenu(cx, Object.assign({ axis: 'real', own: true, tie: tieReal }, base)) : null };
  }
  /* 貼地的菜單。main 的候選 = 貼地實驗取捨線上的那幾組（只有它們有模擬成績）；real 是整個格子：靜音計時 × 比平常低，兩條可以各自沒有 */
  function* lowMenuGen(cx, opts) {
    const E = cx.E, gap = E.MERGE_MIN, V = opts.table && opts.table.volume, out = { main: null, real: null }, fit = p => p.base && LAG[p.base] > LAG[cx.basis.base] ? Object.assign({}, p, { base: cx.basis.base }) : p, okBucket = b => b !== 'how' || cx.from >= WEEK, un = l => l.reduce((a, r) => union(a, intervals(cx, r), gap), []);
    if (V) { const cands = []; for (const [t, l, ok, fa] of V.rows) { if (t && t.bucket && !okBucket(t.bucket)) continue; const rules = lowFrom({ t, l: l && fit(l) }), z = fast(cx, un(rules)); cands.push({ id: cands.length, rules, fa: z.fa, early: z.early, caught: z.caught, alerted: z.alerted, first: z.first, lit: z.lit, sim: ok, simFa: fa }); yield ['try', cands.length, V.rows.length * 40]; }
      out.main = buildMenu(cx, { kind: 'volume', axis: 'sim', cands, simN: V.n, tie: (a, b) => a.simFa - b.simFa || a.id - b.id, rulesOf: c => c.rules, unionOf: c => un(c.rules) }); }
    if (out.main ? !wantReal(cx, opts.ask) : !cx.incidents.length) return out.main ? out : { main: { kind: 'volume', axis: 'none', tried: 0, rows: [], note: '沒有事故紀錄，也沒有模擬評估結果表（sim-table.js），排不出候選規則集。' }, real: null };
    const g = LOW_GRID, bases = g.base.filter(b => LAG[b] <= LAG[cx.basis.base]), T = [null], W = [null], cands = [];
    g.bucket.filter(okBucket).forEach(bucket => g.k.forEach(k => g.dMin.forEach(dMin => T.push({ method: 'silence_timer', params: { bucket, k, dMin } })))); bases.forEach(base => g.W.forEach(w => g.r.forEach(r => g.F.forEach(F => W.push({ method: 'low_ratio', params: { base, W: w, r, F } })))));
    const ti = [], wi = [], total = T.length + W.length; for (const r of T) { ti.push(r ? intervals(cx, r) : []); yield ['try', ti.length, total]; } for (const r of W) { wi.push(r ? intervals(cx, r) : []); yield ['try', ti.length + wi.length, total]; }
    for (let a = 0; a < T.length; a++) { for (let b = 0; b < W.length; b++) { if (!a && !b) continue; const z = fast(cx, union(ti[a], wi[b], gap)); cands.push({ id: cands.length, a, b, fa: z.fa, early: z.early, caught: z.caught, alerted: z.alerted, first: z.first, lit: z.lit }); } yield ['sort', a + 1, T.length + 1]; }
    // 一樣好的：規則少的在前；再來靠近貼地實驗的建議（24 格 + 每週例外、2 倍、最少 10 分；平常的 0.5 倍、撐 30 分）
    const far = c => (c.a ? (T[c.a].params.bucket === 'mix' ? 0 : 1) + Math.abs(g.k.indexOf(T[c.a].params.k) - 3) + Math.abs(g.dMin.indexOf(T[c.a].params.dMin)) : 0) + (c.b ? (LAG[cx.basis.base] - LAG[W[c.b].params.base]) / WEEK + Math.abs(g.r.indexOf(W[c.b].params.r) - 2) + Math.abs(g.F.indexOf(W[c.b].params.F) - 4) + Math.abs(g.W.indexOf(W[c.b].params.W)) : 0);
    const real = buildMenu(cx, { kind: 'volume', axis: 'real', own: !!out.main, cands, tie: (p, q) => (!!p.a + !!p.b) - (!!q.a + !!q.b) || far(p) - far(q) || p.id - q.id, rulesOf: c => [T[c.a], W[c.b]].filter(Boolean), unionOf: c => union(ti[c.a], wi[c.b], gap) }); if (out.main) out.real = real; else out.main = real; return out;
  }
  const lowFrom = r => [r.t && { method: 'silence_timer', params: r.t }, r.l && { method: 'low_ratio', params: r.l }].filter(Boolean);

  /* ================= 9. 像哪一種模擬資料 ================= */
  function traits(s, limit) {
    const n = s.n, x = s.x, v = [], d = [], wd = [], we = [], H = Array.from({ length: 24 }, () => []), w0 = localMin(s); let zero = 0;
    for (let i = 0; i < n; i++) { if (s.miss[i]) continue; const q = (w0 + i) % WEEK, day = Math.floor(q / DAY); v.push(x[i]); if (!x[i]) zero++; (day === 0 || day === 6 ? we : wd).push(x[i]); if (day !== 0 && day !== 6) H[Math.floor(q % DAY / 60)].push(x[i]); if (i && !s.miss[i - 1]) d.push(Math.abs(x[i] - x[i - 1])); }
    const med = median(v), h = H.map(median).filter(q => q !== null);
    return { median: med, zeroShare: zero / v.length, level: limit ? med / limit : null, noise: med > 0 ? 1.4826 * median(d) / Math.SQRT2 / med : null, weekend: we.length >= DAY && wd.length >= DAY && median(wd) > 0 ? median(we) / median(wd) : null, swing: h.length === 24 && med > 0 ? (Math.max(...h) - Math.min(...h)) / med : null };
  }
  const simTraits = {};
  function* simRefGen(E, kind) { // 同一把尺量模擬資料。現場產生，不存數字
    if (simTraits[kind]) return simTraits[kind]; const id = SCENARIO[kind], rows = []; for (const r of E.REGIMES) { const a = []; for (const seed of [1, 2]) { const sc = E.simulate(id, seed, Object.assign({ lite: true, plan: () => {} }, r.opt)); a.push(traits({ n: sc.n, x: sc.series.main, miss: new Uint8Array(sc.n), t0: sc.t0, tz: 480 }, sc.limit)); yield ['look', rows.length * 2 + a.length, 15]; } const o = {}; ['level', 'noise', 'weekend', 'swing'].forEach(k => { o[k] = (a[0][k] + a[1][k]) / 2; }); rows.push({ id: r.id, name: r.name, t: o }); }
    const by = q => rows.find(r => r.id === q).t, b = by('base'); return (simTraits[kind] = { rows, unit: { level: Math.log(by('level115').level / b.level), noise: Math.log(by('noisy').noise / b.noise), weekend: Math.abs(by('weekend').weekend - b.weekend), swing: Math.abs(by('flat').swing - b.swing) } });
  }
  /* 每一項差幾「格」。1 格 = 模擬裡一次改一件事的那一步（水位高 15%、雜訊 3 倍、週末七成、流量變平） */
  const regime = (E, s, kind, limit) => drain(regimeGen(E, s, kind, limit));
  function* regimeGen(E, s, kind, limit) {
    const t = traits(s, limit), ref = yield* simRefGen(E, kind), rows = ref.rows.map(r => { const g = {}; let sum = 0; ['level', 'noise', 'weekend', 'swing'].forEach(k => { const a = t[k], b = r.t[k]; if (a === null) { g[k] = null; return; } g[k] = k === 'level' || k === 'noise' ? (a > 0 && b > 0 ? Math.log(a / b) / ref.unit[k] : 99) : (a - b) / ref.unit[k]; sum += g[k] * g[k]; }); return { id: r.id, name: r.name, traits: r.t, gaps: g, distance: Math.sqrt(sum) }; }).sort((a, b) => a.distance - b.distance);
    const c = rows[0], pc = v => v === null ? '量不出來' : (v * 100).toFixed(v < 0.1 ? 1 : 0) + '%', worst = Object.keys(c.gaps).filter(k => c.gaps[k] !== null).sort((a, b) => Math.abs(c.gaps[b]) - Math.abs(c.gaps[a]))[0], N = { level: '基線水位', noise: '雜訊', weekend: '週末', swing: '日夜起伏' };
    return { kind, traits: t, closest: { id: c.id, name: c.name, distance: c.distance, gaps: c.gaps, traits: c.traits }, all: rows.map(r => ({ id: r.id, name: r.name, distance: r.distance })), like: c.distance <= 1,
      lines: [['基線水位是界限的幾成', pc(t.level), pc(c.traits.level), c.gaps.level, '一半的時間低於這個數。越靠近 100%，離出事越近'], ['雜訊', pc(t.noise), pc(c.traits.noise), c.gaps.noise, '前後兩分鐘的跳動，是基線水位的幾成。越大越容易誤報'], ['週末是平日的幾成', pc(t.weekend), pc(c.traits.weekend), c.gaps.weekend, '100% 就是週末和平日一樣'], ['日夜起伏', pc(t.swing), pc(c.traits.swing), c.gaps.swing, '一天最高和最低的差，是基線水位的幾成。0% 就是整天很平']],
      note: `最像「${c.name}」，差 ${c.distance.toFixed(1)} 格。` + (c.distance <= 1 ? '差不到一格，模擬評估結果可以拿來參考。' : `差超過一格（主要差在${N[worst]}），等於七種都不太像。模擬評估結果只能當粗略的參考。`) };
  }
  const suggestKind = (E, s, limit) => drain(suggestGen(E, s, limit));
  function* suggestGen(E, s, limit) { const max = s.x.reduce((a, b) => Math.max(a, b), 0), pct = limit <= 100 && max <= 100, l = []; for (const k of ['queue', 'memory', 'cpu', 'latency']) { if (!pct && (k === 'memory' || k === 'cpu')) continue; const r = yield* regimeGen(E, s, k, limit); l.push({ kind: k, distance: r.closest.distance, regime: r.closest.name }); } l.sort((a, b) => a.distance - b.distance); return { kind: l[0].kind, all: l, note: `沒有指定種類。照水位、雜訊、週末、日夜起伏量，最像 ${KIND_NAME[l[0].kind]}（差 ${l[0].distance.toFixed(1)} 格），其次 ${KIND_NAME[l[1].kind]}（差 ${l[1].distance.toFixed(1)} 格）。這只是建議，請人確認。` }; }

  /* ================= 10. 規則的中文 ================= */
  const BUCKET = { global: '全週一個數字', hod: '分 24 小時', how: '分一週 168 小時', mix: '分 24 小時，每週固定的例外另外算' };
  const sayRule = (r, o) => rawSay(r, o).replace(/ +([，；（])/g, '$1').trim();
  function rawSay(r, o) { // o.pctOf：給了極限，就把跟極限有關的數字寫成「極限的幾成」，不露出原本的數字
    const p = r.params, L = o && o.pctOf, q = v => L === 'hide' ? '一條固定值' : L ? `界限的 ${+(v / L * 100).toFixed(1)}% ` : ` ${v} `, hold = (p.forMin ? `，持續 ${p.forMin} 分鐘就告警` : '，立即告警') + (p.keepMin ? `，至少維持 ${p.keepMin} 分鐘` : ''), B = { d1: '前 1 天同時段', w1: '前 7 天同時段', med3: '基線' }[p.base], up = v => `${v} 倍`, dev = p.unit === 'z' ? '幾個 sigma' : '高出幾倍', gated = p.jump ? `；${p.lookMin} 分鐘內有突波（一分鐘內升到 ${p.jump} 倍以上）的不算` : '';
    switch (r.method) {
      case 'static': return `超過${q(p.thr)}${hold}`;
      case 'ratio_base': return `到${B}的 ${up(p.ratio)}（${p.winMin} 分鐘平均）${hold}`;
      case 'ratio_nojump': return `到${B}的 ${up(p.ratio)}（${p.winMin} 分鐘平均）${hold}；${p.lookMin} 分鐘內有突波（一分鐘內升到 ${p.jump} 倍以上）的不算`;
      case 'sigma_nojump': return `比${B}高出 ${p.sigma} 個 sigma（${p.winMin} 分鐘平均）${hold}；${p.lookMin} 分鐘內有突波（一分鐘內升到 ${p.jump} 倍以上）的不算`;
      case 'ratio_height': return `到${B}的 ${up(p.ratio)}、而且高過${q(p.height)}（${p.winMin} 分鐘平均）${hold}；掉到 ${p.clear} 倍以下才解除`;
      case 'slope': return `最近 ${p.winMin} 分鐘，每小時增量超過${q(p.perHour)}${hold}`;
      case 'floor_rise': return `${p.winMin} 分鐘內的最低點，比前 ${p.winMin} 分鐘高${q(p.rise)}${hold}`;
      case 'silence_timer': return p.N ? p.below ? `連續 ${p.N} 分鐘，每分鐘都不超過${q(p.below)}${L ? '' : '筆'}就告警` : `連續 ${p.N} 分鐘一筆都沒有就告警` : p.D ? `連續超過 ${p.D} 分鐘一筆都沒有就告警` : `無訊號時間超過平時最長的 ${p.k} 倍就告警，最少等 ${p.dMin} 分鐘（${BUCKET[p.bucket]}）`;
      case 'low_ratio': return `最近 ${p.W} 分鐘的量，不到${B}的 ${Math.round(p.r * 100)}%，持續 ${p.F} 分鐘就告警`;
      case 'floor_line': return `低於${q(p.thr)}${hold}`;
      case 'success_rate': return `成功率低於 ${+(p.r * 100).toFixed(2)}%，而且${L ? '筆數夠多' : `每分鐘至少 ${p.m} 筆`}，持續 ${p.F} 分鐘就告警`;
      case 'success_share': return `最近 ${p.W} 分鐘的「成功 ÷ 交易」低於 ${+(p.r * 100).toFixed(2)}%，而且那 ${p.W} 分鐘至少 ${p.minVol} 筆交易，持續 ${p.F} 分鐘就告警`;
      case 'gradual': return `超過${q(p.thr)}，而且最近 ${p.lookMin} 分鐘沒有突波（一分鐘內升到 ${p.jump} 倍以上）${hold}`;
      case 'predict': return `照最近 ${p.winMin} 分鐘的趨勢，${p.aheadMin} 分鐘後會超過${q(p.limit)}${hold}`;
      case 'spc': return `每 ${p.pointMin} 分鐘一點，連續 ${p.nPoints} 點都比前 1 天同時段高 ${p.k} 個標準差（平時上下變動的幅度）就告警`;
      case 'spc_points': return `每 ${p.pointMin} 分鐘一點，連續 ${p.nPoints} 點都比前 ${p.offsetMin / DAY} 天同時段高 ${p.k} 個標準差${hold}`;
      case 'avg_two': return `最近 ${p.longMin} 分鐘和最近 ${p.shortMin} 分鐘的平均，都超過${q(p.thr)}${hold}`;
      case 'ratio_two': return `最近 ${p.longMin} 分鐘和最近 ${p.shortMin} 分鐘的平均，都到${B}的 ${up(p.ratio)}${hold}${gated}`;
      case 'ewma': return `偏離${B}的程度（${dev}，${p.winMin} 分鐘平均）做指數加權平均，最新一分鐘占 ${+(p.a * 100).toFixed(1)}%，超過 ${p.h}${hold}${gated}`;
      case 'cusum': return `偏離${B}的程度（${dev}，${p.winMin} 分鐘平均）每分鐘扣掉 ${p.k} 再累加${p.top ? `（最多加到 ${+(p.top * p.h).toFixed(4)}）` : ''}，超過 ${p.h}${hold}${gated}`;
      case 'sustained': return `最近 ${p.n} 分鐘裡有 ${p.m} 分鐘（${p.winMin} 分鐘平均）高過「過去 14 天第 ${+(p.q * 100).toFixed(1)} 百分位的 ${up(p.ratio)}」就告警`;
      default: return r.method + (L ? '' : ' ' + JSON.stringify(p));
    }
  }
  const orJoin = l => !l.length ? '沒有規則' : l.reduce((a, b) => a + '；或' + (/^[0-9]/.test(b) ? ' ' : '') + b), sayAll = (rules, o) => orJoin(rules.map(r => sayRule(r, o)));

  /* ================= 11. 一次做完 ================= */
  /* opts：limit、warn（警戒線）、direction、kind、incidents、labels、base、lookbackMin、
   *       merged（rules/merged.json 的內容）、previous（前一版 rules/merged-2026-12-27.json 的內容，有換過的種類才多列一行）、baseline（rules/baseline-static.json 的內容）、rules（自己的一組規則，照原樣用）、currentAlert（你們線上真的設定：{ thr, forMin }）、sim（sim-table.js 的內容）、menu：false 不搜尋，'real' 多給一張照真實事故排的、
   *       simMissed：true 就把「模擬裡有漏抓」的候選也放進菜單 */
  const drain = g => { for (;;) { const r = g.next(); if (r.done) return r.value; } };
  const analyse = (E, series, opts) => drain(analyseGen(E, series, opts));
  /* 和 analyse 一樣，但是切成小段，中間讓瀏覽器喘口氣。回傳 Promise。onProgress({ fraction 0–1, text })。opts.sliceMs：一段最多做幾毫秒（預設 25） */
  const STAGE = { look: [0, 0.08, '看資料像哪一種'], rules: [0.08, 0.1, '算基線規則'], try: [0.1, 0.85, '一組一組試規則'], sort: [0.85, 0.9, '排候選規則集'], strat: [0.9, 1, '比各種策略'] };
  const analyseAsync = (E, series, opts, onProgress) => slices(() => analyseGen(E, series, opts), opts, onProgress);
  function slices(start, opts, onProgress) {
    const later = opts && opts.defer || (typeof setTimeout === 'function' ? f => setTimeout(f, 0) : null), ms = opts && opts.sliceMs || 25; let at = 0;
    return new Promise((ok, no) => { if (!later) fail('這個環境沒有 setTimeout，請用 analyse。'); const g = start(), tell = (f, text) => { at = Math.max(at, f); if (onProgress) onProgress({ fraction: at, text }); };
      const step = () => { try { const t = Date.now(); let r; do { r = g.next(); if (r.done) { tell(1, '好了'); ok(r.value); return; } } while (Date.now() - t < ms); const [k, d, n] = r.value, q = STAGE[k]; tell(q[0] + (q[1] - q[0]) * Math.min(1, d / n), q[2]); later(step); } catch (e) { no(e); } }; step(); });
  }
  /* 換標記重算。告警區間都留著，所以不用重跑規則，只重新數誤報、重新排菜單。labels：parseLabels 的結果，要給全部的標記，不是只給新的 */
  const relabel = (res, labels, more) => drain(res.redo(labels, more));
  const relabelAsync = (res, labels, more, onProgress) => slices(() => res.redo(labels, more), more, onProgress); // 切成小段的版本。more：順便換的選項，頁面用它換 simMissed
  const given = v => v !== undefined && v !== null && v !== '';
  function currentSet(cx, opts, low) { const a = opts.currentAlert; if (!a) return null; if (!given(a.thr) || !isFinite(+a.thr)) fail('現行設定要給門檻（current-thr），是一個數字。'); if (!given(a.forMin) || !(+a.forMin >= 0)) fail('現行設定要給持續時間（current-for，單位是分鐘）。要立即告警請寫 0。'); return { id: 'baseline', name: '靜態門檻（現行設定）', real: true, ev: evaluate(cx, [{ method: low ? 'floor_line' : 'static', params: { thr: +a.thr, forMin: +a.forMin } }]) }; }
  function* analyseGen(E, series, opts, cache) {
    checkEngine(E); opts = Object.assign({}, opts); const dir = opts.direction || 'high'; if (dir !== 'high' && dir !== 'low') fail(`異常方向只有 high（太高）和 low（太低），沒有「${dir}」。`); if (opts.kind && dir === 'high' && !SCENARIO[opts.kind]) fail(`種類只有 queue、memory、cpu、latency，沒有「${opts.kind}」。`);
    customRule(opts, dir === 'low'); if (dir === 'high' && !(+opts.limit > 0)) fail('請給界限（超過就是真的不正常），要大於 0。'); if (dir === 'low') return yield* analyseLow(E, series, opts, cache); cache = cache || { ivs: new Map() };
    const limit = +opts.limit, notes = []; let kind = opts.kind, sug = null; if (!kind) { sug = cache.sug || (cache.sug = yield* suggestGen(E, series, limit)); kind = sug.kind; notes.push(sug.note); }
    const cx = adapt(E, series, Object.assign({}, opts, { kind, limit, ivs: cache.ivs })), reg = cache.reg || (cache.reg = yield* regimeGen(E, series, kind, limit)), base = cx.basis.base;
    const own = opts.rules ? (Array.isArray(opts.rules) ? opts.rules : opts.rules[SCENARIO[kind]]) : null; if (opts.rules && !Array.isArray(own)) fail(`規則檔裡沒有 ${SCENARIO[kind]} 這一組。`);
    const inUse = own ? own.map(r => Object.assign({}, r, { params: r.params.base && LAG[r.params.base] > LAG[base] ? Object.assign({}, r.params, { base }) : r.params })) : fitRules(E, (opts.merged || fail('沒有給基線規則的規則（rules/merged.json）。'))[SCENARIO[kind]], kind, limit, base);
    if (reg.traits.median === 0) notes.push('這條序列平時是 0。「比基線高幾倍」算不出來，那類規則永遠不會告警，只剩靜態門檻有用。');
    if (series.type === 'gauge' && series.stats.missing > cx.n * 0.1) notes.push(`缺了 ${(series.stats.missing / cx.n * 100).toFixed(0)}% 的資料，評估結果會偏。`);
    const sets = [{ id: 'current', name: own ? '目前規則集（你給的規則檔）' : '基線規則', ev: evaluate(cx, inUse) }], nt = E.ofTier(inUse, 'notify'), old = !own && opts.previous && opts.previous[SCENARIO[kind]];
    if (old && JSON.stringify(old) !== JSON.stringify(opts.merged[SCENARIO[kind]])) sets.push({ id: 'previous', name: `基線規則的前一版（${PREVIOUS}）`, ev: evaluate(cx, fitRules(E, old, kind, limit, base)) }); // 規則沒換過的種類，不多列
    const bySigma = inUse.find(r => r.method === 'sigma_nojump') || (GRID[kind].some(q => q.method === 'sigma_nojump') && opts.menu !== false ? { params: { base, winMin: 3 }, method: 'sigma_nojump' } : null), sigma = bySigma ? sigmaState(cx, bySigma) : undefined; if (sigma) notes.push(saySigma(sigma)); const gate = jumpClosed(cx, inUse); if (gate) notes.push(sayGate(gate, own ? '目前規則集（你給的規則檔）' : '基線規則'));
    yield ['rules', 1, 2]; const real = currentSet(cx, opts); if (real) sets.push(real); else if (opts.baseline) sets.push({ id: 'baseline', name: '靜態門檻（對照組，本專案自訂）', ev: evaluate(cx, fitRules(E, opts.baseline[SCENARIO[kind]], kind, limit, base)) });
    if (given(opts.warn)) { if (!(+opts.warn > 0)) fail('警戒線要是大於 0 的數字。'); if (+opts.warn > limit) fail('警戒線比界限還高。異常方向是過高的話，警戒線要比界限低。'); sets.push({ id: 'warn', name: '警戒線（OOC）持續 5 分鐘', ev: evaluate(cx, [{ method: 'static', params: { thr: +opts.warn, forMin: 5 } }]) }); }
    yield ['rules', 2, 2]; const m = opts.menu === false ? {} : yield* menuGen(cx, kind, { table: opts.sim, regime: reg.closest.id, current: inUse, ask: opts.menu, keepMissed: opts.simMissed });
    const st = opts.strategies && opts.menu !== false && opts.sim && opts.sim.strategies && opts.merged ? yield* opts.strategies.one(E, cx, { kind, table: opts.sim.strategies, merged: opts.merged[SCENARIO[kind]], budgets: opts.budgets, regime: reg.closest, now: (q => q && { name: q.name, real: !!q.real, ev: q.ev })(sets.find(q => q.id === 'baseline')) }) : null; // 各種策略的比較、三級建議（strategies.js）。沒有給就和以前一樣
    return finish(cx, { st: st && { data: st, by: opts.strategies, adopted: fitRules(E, opts.merged[SCENARIO[kind]], kind, limit, base) }, redo: (l, more) => analyseGen(E, series, Object.assign({}, opts, more, { labels: l }), cache), direction: 'high', kind, suggested: sug, limit, warn: opts.warn || null, regime: reg, sets, notify: nt.length ? evaluate(cx, nt, 'notify') : null, sigma, menu: m.main || null, menuReal: m.real || null, simGiven: !!opts.sim, notes, inUse, gate });
  }
  function* analyseLow(E, series, opts, cache) {
    cache = cache || { ivs: new Map() }; const redo = (l, more) => analyseGen(E, series, Object.assign({}, opts, more, { labels: l }), cache), o = Object.assign({}, opts, { kind: 'volume', ivs: cache.ivs }), cx = adapt(E, series, o), at = t => Math.floor((t - cx.s.t0) / 60); if (cx.from < DAY) fail('歷史不到一天。');
    cx.histIncidents = (opts.incidents || []).map(a => [at(a.start !== null ? a.start : a.noticed) - (a.start !== null ? 0 : cx.lookback), a.end !== null ? at(a.end) : at(a.noticed !== null ? a.noticed : a.start) + DEFAULTS.incidentLenMin]).filter(a => a[1] >= 0 && a[0] < cx.from); // 對照期裡有紀錄的事故，不拿來學
    if (series.x.some(v => v < 0)) fail('筆數不會是負的。驟降或歸零要給「每分鐘幾筆」。');
    const suit = suitability(cx), notes = ['「太低」這條路比較少測過：規則只在模擬的交易量上試過，請當參考。']; if (!opts.role) notes.push('只看一條量，看不到「有進來，但是做不完」。有成功量的話，可以一起給，兩條對照著看。'); if (cx.s.stats.missing) notes.push(`有 ${cx.s.stats.missing} 分鐘沒有資料。這裡當成「不知道」，不是 0 筆。如果你們沒有交易時整條序列會不見，請啟用「無資料視為 0 筆」再算一次，不然真正的斷線會漏報。`); if (suit.partial) notes.push(suit.reason);
    if (!suit.ok && !opts.force) return finish(cx, { redo, role: opts.role, direction: 'low', kind: 'volume', refused: true, suitability: suit, sets: [], menu: null, notes, limit: cx.limit });
    const sets = [], mine = customRule(opts, true); if (opts.rules) sets.push({ id: 'current', name: '目前規則集（你給的規則檔）', ev: evaluate(cx, opts.rules) }); const real = currentSet(cx, opts, true); if (real) sets.push(real); if (cx.limit > 0) sets.push({ id: 'line', name: '靜態下限', ev: evaluate(cx, [{ method: 'floor_line', params: { thr: cx.limit, forMin: E.TARGET.limitHoldMin } }]) });
    sets.push({ id: 'suggest', name: '實驗的設定（無訊號計時）', ev: evaluate(cx, [{ method: 'silence_timer', params: { bucket: 'mix', k: 2, dMin: 10 } }]) }); if (opts.role) sets.push({ id: 'below', name: '低於基線', ev: evaluate(cx, [{ method: 'low_ratio', params: Object.assign({ base: cx.basis.base }, BELOW) }]) }); if (mine) sets.push({ id: 'custom', name: customName(mine.params), ev: evaluate(cx, [mine]) }); yield ['rules', 1, 1]; const m = opts.menu === false ? {} : yield* lowMenuGen(cx, { table: opts.sim, ask: opts.menu });
    return finish(cx, { redo, role: opts.role, custom: mine ? customStats(cx, mine.params) : undefined, direction: 'low', kind: 'volume', limit: cx.limit, suitability: suit, sets, menu: m.main || null, menuReal: m.real || null, notes, simGiven: !!opts.sim });
  }
  /* 成功率：成功量 ÷ 交易量。req 交易量（全部收到的：成功＋失敗）、suc 成功量，兩條都是每分鐘筆數。
   * p：使用者給的門檻 { r 成功率, F 持續幾分鐘, m 每分鐘至少幾筆 }，一分鐘一分鐘看；不給就沒有那一列。
   * opts.share：另外加一列「模擬實驗的寫法」，看最近 W 分鐘的平均（experiments/paired 的「難2」裡，看比例的那一條）。兩種算法 selftest 都用另外寫的一份對過帳 */
  const SHARE = { W: 15, r: 0.75, F: 30, minVol: 10 }, BELOW = { W: 15, r: 0.5, F: 30 };
  function analyseSuccess(E, req, suc, p, opts) {
    opts = Object.assign({}, opts, { direction: undefined }); // 不切到半夜 0 點：下面的分鐘是照整條序列數的
    if (p || !opts.share) { ['r', 'F', 'm'].forEach(k => { if (typeof p[k] !== 'number' || !isFinite(p[k])) fail('成功率規則要三個數字：成功率 r（0 到 1）、持續幾分鐘 F、每分鐘至少幾筆 m。'); }); if (!(p.r > 0 && p.r <= 1)) fail('成功率 r 要在 0 到 1 之間，例如 0.95。'); if (!(p.m >= 1)) fail('每分鐘至少幾筆 m 要是 1 以上。'); if (!(p.F >= 0)) fail('持續幾分鐘 F 不能是負的。'); }
    const t0 = Math.max(req.t0, suc.t0), n = Math.min(req.t0 + req.n * 60, suc.t0 + suc.n * 60) / 60 - t0 / 60; if (n < DAY) fail('兩條序列重疊的時間不到一天。'); const a = (t0 - req.t0) / 60, b = (t0 - suc.t0) / 60, x = new Float64Array(n), miss = new Uint8Array(n), c = new Uint8Array(n); let miN = 0, above = 0;
    for (let i = 0; i < n; i++) { miss[i] = req.miss[a + i] | suc.miss[b + i]; miN += miss[i]; const q = req.x[a + i], s = suc.x[b + i]; if (s > q * 1.001 + 1) above++; x[i] = q > 0 ? s / q : 1; c[i] = p && q >= p.m && s / q < p.r ? 1 : 0; }
    const s = { t0, n, x, miss, tz: req.tz, type: 'ratio', source: req.type, stats: Object.assign({}, req.stats, { days: n / DAY, missing: miN, filled: req.stats.filled + suc.stats.filled, gaps: [] }) }, cx = adapt(E, s, Object.assign({}, opts, { limit: null, kind: 'volume', noHistory: true })), ok = cx.hasMiss ? miss.map(v => 1 - v) : null, sets = [], notes = [];
    if (p) { const rule = { method: 'success_rate', params: { r: p.r, F: p.F, m: p.m } }; sets.push({ id: 'success', name: '成功率（你給的門檻）', ev: evaluate(cx, [rule], 'page', [mergeIv(walk(c, ok, p.F), E.MERGE_MIN)]) }); notes.push('你給的成功率門檻沒有在模擬裡評過分。工具只照定義算它什麼時候告警。'); }
    if (opts.share) { const Q = new Float64Array(n + 1), S = new Float64Array(n + 1), H = new Int32Array(n + 1), W = SHARE.W, c2 = new Uint8Array(n), ok2 = new Uint8Array(n); for (let i = 0; i < n; i++) { const v = miss[i] ? 0 : 1; H[i + 1] = H[i] + v; Q[i + 1] = Q[i] + (v ? req.x[a + i] : 0); S[i + 1] = S[i] + (v ? suc.x[b + i] : 0); }
      for (let i = W - 1; i < n; i++) { const have = H[i + 1] - H[i + 1 - W], q = Q[i + 1] - Q[i + 1 - W], u = S[i + 1] - S[i + 1 - W]; ok2[i] = !miss[i] && have * 2 >= W ? 1 : 0; c2[i] = q > 1e-9 && q / have * W >= SHARE.minVol - 1e-6 && u / q < SHARE.r ? 1 : 0; } // 平均只算有資料的分鐘
      sets.push({ id: 'share', name: '成功 ÷ 交易（模擬實驗的寫法）', ev: evaluate(cx, [{ method: 'success_share', params: Object.assign({}, SHARE) }], 'page', [mergeIv(walk(c2, cx.hasMiss ? ok2 : null, SHARE.F), E.MERGE_MIN)]) }); notes.push('「成功 ÷ 交易」的門檻來自模擬，沒有用真實資料驗證過。'); }
    if (above > n * 0.01) notes.push(`有 ${above} 分鐘成功比總數還多。兩條序列可能給反了，或算的不是同一件事。`);
    const lost = [req.miss.subarray(a, a + n), suc.miss.subarray(b, b + n)].map(m => m.reduce((q, v) => q + v, 0)), w0 = localMin(s), fail3 = SLOTS.map(([id, name], k) => { let q = 0, u = 0; for (let i = 0; i < n; i++) if (!miss[i] && !cx.near[i] && slotOf((w0 + i) % WEEK) === k) { q += req.x[a + i]; u += suc.x[b + i]; } return { id, name, fail: q > 0 ? Math.max(0, 1 - u / q) : null }; }); // 平時的失敗率：有紀錄的事故拿掉
    return finish(cx, { redo: function* (l) { return analyseSuccess(E, req, suc, p, Object.assign({}, opts, { labels: l })); }, direction: 'low', kind: 'success', limit: null, sets, menu: null, notes, ratio: { missingTxn: lost[0], missingSuccess: lost[1], usualFail: fail3, aboveMin: above } });
  }
  /* 交易量、成功量一起看。每一條各跑一次「過低」（無訊號計時、低於基線、使用者定的時間），再加成功 ÷ 交易。回傳 [交易量, 成功量, 成功 ÷ 交易]，每一個都是單獨可用的結果 */
  function* pairGen(E, txn, suc, p, opts) {
    const A = yield* analyseGen(E, txn, Object.assign({}, opts, { direction: 'low', role: 'txn' })), C = opts || {}, B2 = yield* analyseGen(E, suc, Object.assign({}, opts, { direction: 'low', role: 'success', limit: undefined, currentAlert: undefined, rules: undefined }));
    return setPair([A, B2, analyseSuccess(E, txn, suc, p, { incidents: C.incidents, labels: C.labels, lookbackMin: C.lookbackMin, share: true })]);
  }
  const analysePair = (E, txn, suc, p, opts) => drain(pairGen(E, txn, suc, p, opts)), analysePairAsync = (E, txn, suc, p, opts, onProgress) => slices(() => pairGen(E, txn, suc, p, opts), opts, onProgress);
  function setPair(l) { l.forEach((r, i) => Object.defineProperty(r, 'pair', { value: i ? null : l, enumerable: false, configurable: true })); return l; } // 對照表掛在第一個結果上，印報告時放最前面
  const titleOf = res => res.kind === 'success' ? '成功 ÷ 交易' : res.role === 'success' ? '成功量（驟降或歸零）' : KIND_NAME[res.kind];
  const PAIRSET = { suggest: '無訊號計時', below: '低於基線', custom: '你定義的時間', line: '靜態下限', baseline: '靜態門檻（現行設定）', current: '你給的規則檔', success: '成功率（你給的門檻）', share: '成功 ÷ 交易' }, FAILHIGH = 0.05;
  const SENT0 = '假設：交易量＝全部收到的（成功＋失敗），成功量＝成功完成的。交易量如果只算成功的，「成功 ÷ 交易」不能用，只看兩條各自的規則。';
  /* 有沒有歸零看資料，不看哪一條規則告警：無訊號計時可能還在等。事故期間連續 ZEROMIN 分鐘以上是 0 筆（或不超過使用者給的筆數）才算。
   * 回傳 'gone' 歸零、而且比這個時段平時久（或無訊號計時有告警）；'usual' 有歸零，但平時就會安靜這麼久；null 沒有歸零 */
  const ZEROMIN = 10;
  function zeroIn(res, no) {
    const cx = res.cx, c = cx.incidents.find(q => q.no === no); if (!c) return null; const below = res.custom ? res.custom.below : 0, n = Math.min(cx.n - 1, c.end); let run = 0, best = 0, at = 0; for (let i = Math.max(0, c.onset); i <= n; i++) { run = !cx.s.miss[i] && cx.x[i] <= below ? run + 1 : 0; if (run > best) { best = run; at = i; } } if (best < ZEROMIN) return null;
    const timer = res.sets.find(q => q.id === 'suggest'), hit = timer && timer.ev.incidents.find(q => q.no === no); if (hit && hit.caught) return 'gone'; const usual = customStats(cx, { N: 1, below }).slots, long = [0, 1, 2].map(k => { let m = 0; for (let i = at - best + 1; i <= at; i++) if (slotOf((localMin(cx.s) + i) % WEEK) === k) m++; return m; }); return best > (usual[long.indexOf(Math.max(...long))].longest || 0) ? 'gone' : 'usual';
  }
  /* 照資料和哪幾條告警了，寫看得出什麼。t 交易量的規則、s 成功量或比例、ratio 比例、mine 任何一條（含你定的時間）；tz、sz：交易量、成功量的 zeroIn */
  function looks(q) {
    const SIDE = '上游變少、放假都有可能'; if (!q.mine) return '沒有一條告警'; const gone = q.tz === 'gone';
    if (q.ratio && (q.t || gone)) return `交易量${gone ? '歸零' : '變少'}，成功的比例也變低：兩種都有，分不出來`; if (gone) return '交易量歸零：比較像上游停了';
    if (q.t) return q.tz ? '交易量變少，也歸零過，但平時就會安靜這麼久：分不出來' : q.sz === 'gone' ? '成功量歸零，交易量變少、沒有歸零：兩種都有，分不出來' : q.s ? q.sz ? '交易量和成功量一起變少，交易量沒有歸零：看不出是哪一邊，' + SIDE : '交易量和成功量一起變少，都沒有歸零：看不出是哪一邊，' + SIDE : '交易量變少，沒有歸零：看不出原因，' + SIDE;
    if (q.s) return q.tz && !q.ratio ? '成功量變少，交易量也安靜過，但平時就會這樣：分不出來' : q.sz === 'gone' ? '成功量歸零、交易照來：比較像我們這邊壞了' : '交易照來、成功變少：比較像我們這邊壞了';
    if (!q.tz && q.sz === 'gone') return '成功量歸零、交易照來：比較像我們這邊壞了'; return q.tz || q.sz ? '只有你定義的時間告警，平時也會安靜這麼久：分不出來' : '只有你定義的時間告警，分不出來';
  }
  const WEAK = ['**弱點一：平時就有 5% 到 15% 失敗的系統，「成功 ÷ 交易」容易誤報**（模擬裡每 14 天約 2 到 10 次，看門檻多近）。', '**弱點二：交易量缺資料好幾個小時，「成功 ÷ 交易」就看不到，也不會說。**要另外加一條「資料不見了」的告警。', '**弱點三：一批一批來的量，「成功 ÷ 交易」在模擬裡只偵測到大約一半。**', '**弱點四：固定維修的時候，上游還一直送，「成功 ÷ 交易」會誤報**（模擬裡每 14 天約 2 次）。'], RATIOSAY = '「成功 ÷ 交易」管的是我們這邊壞了：比例掉到 75% 以下才看得到，掉得比較少就看不到。不需要假日表。**上游停了，兩條一起變少，它看不到**，要靠交易量的無訊號計時。「低於基線」在放假那天也會告警。', LOOKNOTE = `「看起來」只照資料和告警寫，不是查出來的原因，要由人確認。歸零：事故期間連續 ${ZEROMIN} 分鐘以上是 0 筆（有給「幾筆以下算歸零」的，照你給的）；沒寫 start 的，從回看的起點算。這個時段平時就會安靜一樣久、無訊號計時也沒告警的，不說是上游停了。`, RATIODAYS = '交易量、成功量各自只評估歷史之後的那幾天。「成功 ÷ 交易」不跟基線比，所以評估的天數比較多，「每 14 天」已經換算過。';
  function pairBlocks(l, o) { // l：[交易量, 成功量, 成功 ÷ 交易]。沒有名稱、沒有日期，所以摘要也用這一份
    const who = ['交易量：', '成功量：', ''], R = []; l.forEach((res, k) => { if (!res.refused) res.sets.forEach(q => R.push({ k, id: q.id, name: who[k] + PAIRSET[q.id], cx: res.cx, ev: q.ev, react: reactOf(res.cx, q.ev) })); });
    const nos = [...new Set([].concat(...R.map(q => q.react.map(i => i.no))))].sort((a, b) => a - b), no = l.map(r => !!r.refused), g = l[2].ratio, pc = v => v === null ? '沒有資料' : (v * 100).toFixed(1) + '%', high = g.usualFail.filter(q => q.fail >= FAILHIGH), out = [{ h: '交易量和成功量一起看：哪一條規則偵測到哪一件', level: 2, id: 'pair' }];
    l.slice(0, 2).forEach((r, k) => { if (r.refused) out.push({ p: `**${who[k].slice(0, -1)}不適合看歸零，沒有算。原因寫在那一條的結果裡。**` }); });
    l.slice(0, 2).forEach((r, k) => { if (r.custom) out.push({ p: customSay(r, who[k]) }); }); out.push({ p: SENT0 }); out.push({ table: 'pairRules', head: REACT_HEAD, rows: R.map(q => reactRow(q.name + (q.k === 2 ? `（評估 ${f1(q.cx.scoreDays).replace(/\.0$/, '')} 天）` : ''), q.cx, q.ev, rs => sayAll(rs, o.inside ? undefined : { pctOf: l[q.k].limit || 'hide' }))) });
    if (nos.length) { const fired = (n, f) => R.filter(q => f(q) && q.react.some(i => i.no === n && i.caught)), lit = (n, k) => R.some(q => q.k === k && q.react.some(i => i.no === n && i.lit)), say = n => { const own = q => q.id !== 'custom', t = fired(n, q => q.k === 0 && own(q)).length, s = fired(n, q => q.k > 0 && own(q)).length, ratio = fired(n, q => q.k === 2).length; if (no[0]) return '交易量不適合，分不出來'; if (!R.some(q => q.k === 0 && q.react.some(i => i.no === n))) return '交易量那時沒有評估，分不出來'; return !t && lit(n, 0) ? '交易量更早已在告警，分不出來' : looks({ t, s, ratio, mine: fired(n, () => true).length, tz: zeroIn(l[0], n), sz: no[1] ? null : zeroIn(l[1], n) }); };
      out.push({ table: 'pairWho', head: ['事故', '有告警的規則', '看起來'], rows: nos.map(n => ['#' + n, fired(n, () => true).map(q => `${q.name}（${reactWord(q.react.find(i => i.no === n))}）`).join('、') || '沒有', say(n)]) }); }
    out.push({ list: [...(nos.length ? [REACTNOTE([].concat(...R.map(q => q.react))), LOOKNOTE] : ['沒有事故紀錄，所以看不到哪一條偵測得到。']),
      RATIODAYS, RATIOSAY,
      `${WEAK[0]}這份資料平時的失敗率：${g.usualFail.map(q => `${q.name} ${pc(q.fail)}`).join('、')}。${high.length ? `**${high.map(q => q.name).join('、')}已經在 ${FAILHIGH * 100}% 以上。**` : ''}`,
      `${WEAK[1]}這份資料裡，交易量缺 ${g.missingTxn} 分鐘，成功量缺 ${g.missingSuccess} 分鐘。`,
      WEAK[2], WEAK[3]] });
    return out;
  }
  /* 成功量的檔：只有一條序列就用它；好幾條的話，用和交易量同樣的標籤挑（指標名稱不算） */
  function parseLike(texts, line, opts) {
    const l = Array.isArray(texts) ? texts : [texts]; let n = 1; try { n = listSeries(l[0]).length; } catch (e) { if (!e.friendly) throw e; } const want = Object.assign({}, line.labels); delete want.__name__; if (n < 2 || !Object.keys(want).length) return parseMany(l, opts || {}); return parseMany(l, Object.assign({}, opts, { match: want }));
  }
  function finish(cx, o) {
    const redo = o.redo, gate = o.gate, st = o.st; delete o.redo; delete o.gate; delete o.st; cx.memo = {}; // 大的暫存丟掉，只留告警區間
    if (st) o.strategies = st.data;
    return Object.assign(hide(o, { cx, redo, st }), { basis: cx.basis, data: { days: cx.n / DAY, scoreDays: cx.scoreDays, filled: cx.s.stats.filled, missing: cx.s.stats.missing, zeroed: cx.s.stats.zeroed || 0, resets: cx.s.stats.resets || 0, intervalSec: cx.s.stats.intervalSec, noRef: cx.noRef, missingInScore: cx.missingInScore, gapMin: cx.s.stats.gapMin, jumpClosed: gate || undefined }, lookbackMin: cx.lookback, incidentCount: cx.incidents.length, skipped: cx.skipped, evidence: evidence(cx) });
  }
  function evidence(cx) { const n = cx.incidents.length; if (!n) return '沒有事故紀錄，所以不知道能不能偵測到，只看得到告警次數。'; const lo = cx.E.wilsonLo; return (n < DEFAULTS.realMenuMin ? `只有 ${n} 件事故，「提前偵測幾件」是很弱的證據。` : `有 ${n} 件事故。`) + `就算 ${n} 件全部提前偵測，也只能說真正的提前偵測率大概在 ${Math.round(lo(n, n) * 100)}% 以上；一組規則贏另一組一件，可能只是運氣。`; }

  /* ================= 12. 印成表、可以帶走的摘要 ================= */
  const table = (h, rows) => ['| ' + h.join(' | ') + ' |', '|' + h.map(() => '---|').join(''), ...rows.map(r => '| ' + r.join(' | ') + ' |')].join('\n');
  const f1 = v => v === null || v === undefined || !isFinite(v) ? '—' : (Math.round(v * 10) / 10).toFixed(1), pct0 = v => v === null || v === undefined ? '—' : v > 0 && v < 0.01 ? '不到 1%' : Math.round(v * 100) + '%';
  /* 選一組規則：'current'、'previous'、'baseline'、'warn'、'line'、'suggest'、'success'，或菜單的 A–H。回傳 { id, name, rules, ev } */
  function pick(res, id) {
    const own = res.sets.find(s => s.id === id); if (own) return { id, name: own.name, rules: id === 'current' && res.inUse ? res.inUse : own.ev.rules, ev: own.ev };
    const all = [].concat(res.menu ? res.menu.rows : [], res.menuReal ? res.menuReal.rows : []), row = all.find(r => r.tag === String(id).toUpperCase()); if (row) return { id: row.tag, name: '候選 ' + row.tag, rules: row.rules, ev: evaluate(res.cx, row.rules) };
    const st = res.st, s = st && st.data.find(id); if (s) { const rules = s.current ? st.adopted : st.data.rulesAt(s.template, res.cx.limit, res.cx.basis.base); return { id: String(id).toUpperCase(), name: s.name, rules, ev: evaluate(res.cx, rules) }; }
    return fail(`沒有「${id}」這個選項。可以選：${res.sets.map(s => s.id).concat(all.map(r => r.tag), st ? st.data.codes : []).join('、')}。`);
  }
  const defaultPick = res => res.custom ? pick(res, 'custom') : basePick(res), basePick = res => res.sets.length ? pick(res, res.sets.some(s => s.id === 'current') ? 'current' : res.sets.some(s => s.id === 'suggest') ? 'suggest' : res.sets[0].id) : null;
  const leadWord = l => !l.caught ? l.lit ? '更早已在告警' : '未告警' : l.lead === null ? '有告警' : l.lead > 0 ? '提前 ' + l.lead : l.lead === 0 ? '同時' : '落後 ' + -l.lead;
  /* 把結果拿掉所有不能帶走的東西：沒有名稱、標籤、原始數字、日期。時間只剩「第幾天幾點幾分」，從資料的第一分鐘算起；線只寫成「極限的百分之幾」 */
  function strip(res, name, chosen) {
    const say = r => sayRule(r, { pctOf: res.limit || 'hide' }), at = w => w && { day: w.day, clock: w.clock }, set = (id, nm, ev) => ({ id, name: nm, rules: ev.rules.map(say), alerts: ev.fa, per14d: r2(ev.per14d), all14d: r2(ev.all14d), hit14d: r2(ev.hit14d), caught: ev.caught, early: ev.early, n: ev.n, luck: r2(ev.luck), unlabelled: ev.unlabelled, confirmedFine: ev.confirmedFine, foundProblem: ev.foundProblem });
    const g = res.regime, c = chosen, menuOut = m => m ? { tried: m.tried, simMissed: m.simMissed, pool: m.pool, maxCaught: m.maxCaught, axis: m.axis, note: m.note, current: m.current, rows: m.rows.map(r => ({ tag: r.tag, rules: r.rules.map(say), alerts: r.fa, per14d: r2(r.per14d), caught: r.caught, early: r.early, leads: r.leads, tied: r.tied, sim: r.sim, luck: r2(r.luck), isCurrent: !!r.isCurrent })) } : null;
    return { series: name, kind: res.kind, direction: res.direction, refused: res.refused ? res.suitability.reason : undefined, basis: { base: res.basis.base, note: res.basis.note }, data: Object.assign({}, res.data, { days: r2(res.data.days), scoreDays: r2(res.data.scoreDays), intervalSec: r2(res.data.intervalSec) }), lookbackMin: res.lookbackMin, incidentCount: res.incidentCount, incidentsNotScored: res.skipped.map(s => ({ no: s.no, reason: s.reason })), evidence: res.evidence,
      regime: g ? { closest: g.closest.id, closestName: g.closest.name, distance: r2(g.closest.distance), level: r2(g.traits.level), noise: g.traits.noise === null ? null : +g.traits.noise.toFixed(4), weekend: r2(g.traits.weekend), swing: r2(g.traits.swing), note: g.note, lines: g.lines.map(l => [l[0], l[1], l[2], r2(l[3]), l[4]]) } : null,
      suitability: res.suitability ? { ok: res.suitability.ok, zeroShare: r2(res.suitability.zeroShare), blindShare: r2(res.suitability.blindShare) } : undefined, custom: res.custom ? Object.assign({}, res.custom, { below: undefined, belowGiven: res.custom.below > 0, react: reactOf(res.cx, res.sets.find(s => s.id === 'custom').ev), times: timesOf(res.cx, res.sets.find(s => s.id === 'custom').ev).map(q => Object.assign({}, q, { start: undefined, day: Math.floor(q.start / DAY) + 1, clock: hhmm(q.start % DAY) })) }) : undefined, pair: res.pair ? pairBlocks(res.pair, {}) : undefined, sets: res.sets.map(s => set(s.id, s.name, s.ev)), notify: res.notify ? set('notify', 'notify 層', res.notify) : null,
      menu: menuOut(res.menu), menuReal: menuOut(res.menuReal),
      picked: c ? { id: c.id, name: c.name, incidents: c.ev.incidents.map(i => ({ no: i.no, caught: i.caught, lit: i.lit, early: i.early, lead: i.lead, noticed: at(i.noticed), firstAlert: at(i.firstAlert), rules: i.rules.map(q => say(c.ev.rules[q])), missingMin: i.missingMin, openBefore: i.openBefore, chance: i.chance ? { p: r2(i.chance.p), windowMin: i.chance.windowMin, elsewhere: i.chance.elsewhere } : null })), alerts: c.ev.alerts.map(a => ({ at: at(a.start), durationMin: a.durationMin, rules: a.rules.map(q => say(c.ev.rules[q])), label: a.label, counted: a.counted, overLimit: a.overLimit, intoIncident: a.intoIncident })) } : null, notes: res.notes, strategies: res.st ? res.st.by.strip(res.strategies) : undefined };
  }
  /* 同一件事故，兩組規則誰先告警。a、b：{ caught, lead, lit } */
  function versus(a, b) { if (!a || !b || a.lit || b.lit || a.blind || b.blind || (a.caught && a.lead === null) || (b.caught && b.lead === null)) return { k: 'none', cell: '不能比' }; if (!a.caught && !b.caught) return { k: 'none', cell: '都沒有告警' }; if (!b.caught) return { k: 'early', cell: '只有它告警' }; if (!a.caught) return { k: 'late', cell: '它沒有告警' }; const d = a.lead - b.lead; return d ? { k: d > 0 ? 'early' : 'late', d: Math.abs(d), cell: `${d > 0 ? '早' : '晚'} ${Math.abs(d)} 分鐘` } : { k: 'same', cell: '同時' }; }
  function tally(V, nos, A, S) { const n = k => V.filter(v => v && v.k === k).length, late = V.map((v, i) => v && v.k === 'late' ? `**事故 #${nos[i]}：這一件${A}${v.d ? `比${S}晚 ${v.d} 分鐘` : `沒有告警，${S}有`}。**` : '').filter(Boolean); return [`**${A}和${S}比，${V.length} 件裡：早的 ${n('early')} 件，晚的 ${n('late')} 件，同時的 ${n('same')} 件${n('none') ? `，不能比的 ${n('none')} 件` : ''}。**`, ...late]; }
  const ALLNOTE = '「全部告警」＝對應到事故的＋無事故紀錄的＋標記為有問題的（有才寫），也就是這段時間一共響幾次，換算成 14 天。以後會響幾次，要看那時候有幾件事故。', noIncident = given => `**${given ? '給的事故都沒有算進來' : '這次沒有給事故紀錄'}，所以「無事故紀錄的告警」就是全部的告警，真的事故也在裡面，不是誤報次數；也看不到有沒有偵測到。**`,
    unmatched = r => { const rest = r.all14d - r.hit14d - r.per14d; return f1(r.per14d) + (rest > 0.005 ? `（另有標記為有問題的 ${f1(rest)}）` : ''); }, // 標記為有問題的不算誤報，所以不在這一欄的數字裡；寫出來，三個數加起來才等於全部
    LUCKNOTE = '「隨機命中」0.0，只代表它在別的時間很少告警，所以不像是碰巧；不代表以後不會誤報，也不代表下一件一定偵測得到。';
  /* 事故檔的時區寫錯，不會出錯，只會讓前置時間多出好幾個小時。這裡只提醒，不改任何數字。
   * 看法：發現的那一刻，告警應該還在（前後 30 分鐘內）。照現在的時間對不上，整批往前或往後移幾個小時卻都對得上，就很可能是時區。
   * 碰巧對上的機會（告警占的時間 ^ 件數 × 試了幾種）要在 5% 以內才寫。另外一種：告警早了 6 小時以上，而且發現時早就停了；時區常見的差距是 8 小時，緩慢的事故可以早好幾個小時，但發現時告警多半還在。 */
  const CLOCK = { near: 30, far: 360, most: 14, luck: 0.05 };
  function clockCheck(list) { // list：每一件 { at 發現的分鐘, lead, on: [{ iv, from, n }] }
    const n = list.length; if (!n) return null; const hit = (c, m) => c.on.some(u => { const v = u.iv; for (let q = 0; q < v.length; q += 2) if (v[q] <= m + CLOCK.near && v[q + 1] >= m - CLOCK.near) return true; return false; }), fits = h => list.filter(c => hit(c, c.at - h * 60)).length, now = fits(0), over = list.filter(c => c.lead !== null && c.lead > CLOCK.far && !hit(c, c.at)).length;
    let k = 0, ok = []; for (let a = 1; a <= CLOCK.most; a++) [a, -a].forEach(h => { const f = fits(h); if (f > k) { k = f; ok = []; } if (f === k) ok.push(h); }); // 對得最多的移法，常常連著好幾個小時都一樣好
    const best = ok.find(h => Math.abs(h) === 8) || ok[0], run = ok.filter(h => h * best > 0).map(Math.abs).sort((a, b) => a - b), span = run.length > 1 ? `${run[0]} 到 ${run[run.length - 1]}` : `${Math.abs(best)}`;
    const share = list.reduce((a, c) => { let t = 0, all = 0; c.on.forEach(u => { all += Math.max(1, u.n - u.from); for (let q = 0; q < u.iv.length; q += 2) if (u.iv[q + 1] > u.from) t += u.iv[q + 1] - Math.max(u.from, u.iv[q]) + 2 * CLOCK.near; }); return a + Math.min(1, t / all * c.on.length); }, 0) / n;
    if (n >= 2 && now * 2 < n && k * 2 > n && k >= 2 && 2 * CLOCK.most * Math.pow(share, k) < CLOCK.luck) return { hours: best, text: `事故檔的時間，可能和資料差了幾個小時：照現在的時間，${n} 件裡只有 ${now} 件在發現的時候有告警；全部${best > 0 ? '往前' : '往後'}移 ${span} 小時，就有 ${k} 件。+08:00 和 UTC 差 8 小時。請檢查事故檔的時區（時間後面寫 +08:00，或用 --tz）。數字沒有改，這份的前置時間先不要用。`, safe: `[W01] 事故檔的時間可能和資料差了 ${span} 小時，請檢查時區` };
    if (over * 2 > n) return { hours: null, text: `${n} 件事故裡，有 ${over} 件的告警早了 ${CLOCK.far / 60} 小時以上，而且發現的時候早就停了。多半是事故檔的時區寫錯（時間後面寫 +08:00，或用 --tz），請檢查。數字沒有改，這份的前置時間先不要用。`, safe: '[W01] 告警都早了 6 小時以上，請檢查事故檔的時區' }; return null;
  }
  function clockOf(res) { if (res.refused || !res.cx || !res.sets.length) return null; const cx = res.cx, ev = basePick(res).ev; return clockCheck(cx.incidents.filter(c => c.impact >= 0).map(c => ({ at: c.impact, lead: (ev.incidents.find(q => q.no === c.no) || { lead: null }).lead, on: [{ iv: ev.iv, from: cx.from, n: cx.n }] }))); }
  const LOWHEAD = '# 過低（驟降或歸零）的實驗設定：來自模擬，比別的指標少測過。不是建議採用。\n# severity 已經寫成 shadow（只記錄、不 page），通知那邊不要送出去。先影子上線，由人決定。\n';
  /* rules.yml 最前面的話：它是 page 規則，影子上線要改哪裡，或改用哪一份 */
  /* sfx：好幾條序列時檔名後面的 -1、-2，要和 cli.js 寫出來的檔名一樣 */
  function pageHead(res, sfx, page) { if (res.direction === 'low') return LOWHEAD; const st = res.strategies, t = st && st.tiers.find(q => q.keep); if (page) return '# 這份是 page 規則（severity: page），照這樣載入就會叫人。\n# 先影子上線的話，每一條規則 labels 裡的 severity，還有 ALERTS{…} 裡面的 severity，兩個地方都要改成 shadow。\n# 命令列版會另外寫一份 severity 已經是 shadow 的規則檔；這一頁不寫檔。\n'; return '# 這份是 page 規則（severity: page），照這樣載入就會叫人。\n# 先影子上線的話，每一條規則 labels 裡的 severity，還有 ALERTS{…} 裡面的 severity，兩個地方都要改成 shadow。\n' + (t ? `# 不想自己改：rules-${t.file}${sfx || ''}.yml 是同一組規則，severity 已經寫成 shadow（這次「${t.name}」的基線規則不變）。\n` : st ? '# 這次三級都列了別的候選，沒有一份是同一組規則的 shadow 版，要自己改。\n' : ''); }
  /* 一條線的報告（Markdown）。o.inside：給自己看，有當地時間、有原本的數字。不寫就是可以帶走的版本 */
  const render = (res, o) => report(res, o).map(b => (b.h ? '#'.repeat(b.level) + ' ' + b.h : b.table ? table(b.head, b.rows) : b.list ? b.list.map(l => '- ' + l).join('\n') : b.p) + '\n').join('\n');
  /* 報告的內容，一塊一塊：{ h 標題, level, id }、{ p 一段字 }、{ list: [一點…] }、{ table: 名字, head, rows, picks 每一列用 pick() 選的代號 }。
   * render 把它印成 Markdown；頁面把同一份畫成表。所以命令列和頁面的數字、提醒的話是同一份。
   * o.page：給頁面用，「怎麼做」寫成頁面上的欄位名字，不寫 --選項 */
  function report(res, o) {
    o = o || {}; const inside = !!o.inside, c = o.pick ? pick(res, o.pick) : defaultPick(res), d = strip(res, o.name || 'A', c), out = [], P = (...a) => a.forEach(v => out.push(typeof v === 'string' ? { p: v } : v)), H = (id, h, level) => out.push({ h, level: level || 3, id }), T = (name, head, rows, picks) => ({ table: name, head, rows, picks }), W = o.page ? { real: '填「現行的靜態門檻設定」', look: '把「回看幾分鐘」調長', back: '勾「也列出模擬中有漏報的組合」' } : { real: '給 --current-thr 和 --current-for', look: '把 --lookback 調長', back: '加 --with-sim-missed' }, say = inside ? rs => sayAll(rs) : null, time = w => !w ? '—' : inside ? w.local : `第 ${w.day} 天 ${w.clock}`;
    if (res.pair && !o.page) P(...pairBlocks(res.pair, { inside })); const clock = clockOf(res); H('top', `序列 ${d.series}：${titleOf(res)}，${res.direction === 'low' ? '異常方向：過低' : '異常方向：過高'}`, 2); if (res.custom) P(customSay(res));
    P({ list: [d.basis.note, `短缺口（${d.data.gapMin} 分鐘以內）補了 ${d.data.filled} 分鐘。缺太久、當成不知道的有 ${d.data.missing} 分鐘。` + (d.data.zeroed ? `當成 0 筆的有 ${d.data.zeroed} 分鐘。` : '') + (d.data.resets ? `累計值歸零過 ${d.data.resets} 次。` : ''), `可評估的有 ${f1(res.data.scoreDays)} 天。` + (d.data.noRef ? `另外 ${d.data.noRef} 分鐘，因為基線參考的那天缺資料，沒有基線可比，不列入評估。` : ''), ...d.notes, ...(clock ? [`**${clock.text}**`] : []), ...d.incidentsNotScored.map(s => `事故 #${s.no} 沒算：${s.reason}。`)] });
    if (res.refused) { H('refused', '這條序列不適合'); P(res.suitability.reason, res.suitability.instead); return out; }
    if (d.regime) H('like', '像哪一種模擬資料'), P(d.regime.note + '（1 格 = 模擬裡一次改一件事的那一步，例如水位高 15%。）', T('like', ['量什麼', '這條序列', '模擬的「' + d.regime.closestName + '」', '差幾格', '意思'], d.regime.lines.map(l => [l[0], l[1], l[2], l[3] === null ? '—' : f1(l[3]), l[4]])));
    const inc = res.incidentCount > 0, cnt = (a, n) => inc ? `${a}/${n}` : '—';
    H('now', '各規則集在這份資料上的結果'); P(T('now', ['規則集', '規則', '全部告警，每 14 天', '其中：對應到事故的', '其中：無事故紀錄的告警', '有偵測到', '提前 15 分鐘以上', '隨機命中（chance）件數，約'], res.sets.concat(res.notify ? [{ name: 'notify 層（另外計算）', ev: res.notify }] : []).map((s, i) => [s.name, inside ? say(s.ev.rules) : d.sets[i] ? orJoin(d.sets[i].rules) : orJoin(d.notify.rules), f1(s.ev.all14d), inc ? f1(s.ev.hit14d) : '—', unmatched(s.ev), cnt(s.ev.caught, s.ev.n), cnt(s.ev.early, s.ev.n), f1(s.ev.luck)]), res.sets.map(s => s.id)));
    P(ALLNOTE + (inc ? LUCKNOTE : '')); if (!inc) P(noIncident(d.incidentsNotScored.length)); if (res.sets.some(s => s.id === 'baseline' && !s.real)) P((res.sets.some(s => s.name === '基線規則') ? '「基線規則」是動態基線規則（Dynamic baseline）的簡稱：以自身基線為主，另留靜態門檻保底。' : '') + '「對照組」的門檻是本專案參考常見做法自訂、照你的界限換算的，不是現行設定。想和真的比，請' + W.real + '。');
    if (res.custom) P(...customBlocks(res, { inside, say: rs => inside ? sayAll(rs) : sayAll(rs, { pctOf: res.limit || 'hide' }), most: o.maxAlerts || 40 }));
    if (res.st) P(...res.st.by.blocks(res.strategies, { inside, page: o.page }));
    const simCell = q => q ? `${q.approx ? '約 ' : ''}${Math.round(q.early / q.n * 100)}%（${q.early}/${q.n}）${q.missed ? `，漏報 ${q.missed} 件` : ''}` : '', simFa = q => q ? f1(q.per14d) : '', leadsCell = l => !l.length ? '—' : l.slice(0, 12).map(q => `#${q.no} ${leadWord(q)}`).join('、') + (l.length > 12 ? `…（共 ${l.length} 件）` : ''), rulesCell = (m, dm, i) => inside ? say(m.rows[i].rules) : orJoin(dm.rows[i].rules), low = res.kind === 'volume';
    const others = m => res.sets.filter(q => !['previous', 'custom', 'below'].includes(q.id) && !(q.id === 'current' && m.rows.some(r => r.isCurrent))).map(q => ({ tag: '**' + q.name + '**', pick: q.id, rules: '（見上表）', per: q.ev.per14d, caught: q.ev.caught, early: q.ev.early, leads: q.ev.incidents, luck: q.ev.luck, sim: q.id === 'current' && m.current ? m.current.sim : null }));
    const showMenu = (m, dm, id, title) => { H(id, title); if (m.note) P(m.note); if (!m.rows.length) return; const list = m.rows.map((r, i) => ({ tag: r.tag + (r.isCurrent ? '（基線規則）' : ''), pick: r.tag, rules: rulesCell(m, dm, i), per: r.per14d, caught: r.caught, early: r.early, leads: r.leads, luck: r.luck, sim: r.sim })).concat(others(m)), A = '無事故紀錄的告警，每 14 天', S = low ? '模擬裡 60 分鐘內偵測到' : '模擬裡提前偵測率', simCols = m.axis === 'sim';
      P(simCols ? T(id, ['點', '規則', A, S, '模擬裡誤報，每 14 天', '真實事故：有偵測到', '真實：提前偵測', '真實：每件的前置時間（分）', '真實：隨機命中（chance）件數'], list.map(r => [r.tag, r.rules, f1(r.per), simCell(r.sim), simFa(r.sim), cnt(r.caught, res.incidentCount), cnt(r.early, res.incidentCount), leadsCell(r.leads), f1(r.luck)]), list.map(r => r.pick)) : T(id, ['點', '規則', A, '有偵測到', '提前偵測', '每件的前置時間（分）', '隨機命中（chance）件數'].concat(low || !res.simGiven ? [] : [S]), list.map(r => [r.tag, r.rules, f1(r.per), cnt(r.caught, res.incidentCount), cnt(r.early, res.incidentCount), leadsCell(r.leads), f1(r.luck)].concat(low || !res.simGiven ? [] : [simCell(r.sim)])), list.map(r => r.pick)));
      P('**這張表是在同一份資料上挑、同一份資料上算的，會偏樂觀。**'); if (simCols && res.regime && !res.regime.like) P('**這條序列和七種模擬資料都不太像，「模擬裡」那兩欄只能當粗略的參考。**');
      const who = !inc ? '' : m.maxCaught === res.incidentCount ? `只留每一件有紀錄的事故都偵測到的（剩 ${m.pool} 組）。` : `沒有一組能偵測到全部，最多 ${m.maxCaught}/${res.incidentCount} 件，只留這些（剩 ${m.pool} 組）。`, litNote = list.some(r => r.leads.some(l => l.lit)) ? `「更早已在告警」：開始回看（發現前 ${res.lookbackMin} 分鐘）之前就在告警，一直到發現。不算進「有偵測到」和「提前偵測」，但也不算漏報。${W.look}再跑，就會算進來。` : '', tied = m.rows.some(r => r.tied > 1) ? '同一列常常有好幾組一樣好（' + m.rows.map(r => `${r.tag} 有 ${r.tied} 組`).join('、') + '）。表上只放一組：' + (simCols ? '模擬裡誤報少的在前' + (low ? '。' : '，再來是離基線規則近的。') : low ? '規則少的、離實驗的設定近的在前。' : res.simGiven ? '模擬裡提前偵測率高的在前，再來是模擬裡誤報少的。' : '離基線規則近的在前。') : '';
      const q = m.simMissed, at = res.regime && res.regime.closest.name, wide = list.some(r => r.sim && r.sim.missed), missNote = !q || !q.count || low ? '' : q.included ? `模擬的「${at}」裡，有 ${q.count} 組有事故完全沒有告警，這次也放進來比。` : `有 ${q.leftOut} 組沒放進來比：在模擬的「${at}」裡，它們有事故完全沒有告警。想一起看，${W.back}。` + (q.bestCaught > m.maxCaught ? `放進來的話，真實事故最多偵測得到 ${q.bestCaught}/${res.incidentCount} 件。` : '');
      P({ list: [`試了 ${m.tried} 組。` + (low ? who.replace(/，?只留這些（剩 (\d+) 組）。$|（剩 (\d+) 組）。$/, (_, a, b) => `${a ? '，' : ''}留下 ${a || b} 組比較，表上只放其中 ${m.rows.length} 組。`) : who), missNote, wide ? '「漏報 n 件」：模擬裡有 n 件完全沒有告警。' : '', simCols ? '怎麼排：越往下，這份資料上告警越多，模擬裡的提前偵測也越多。真實事故只列出來給你看，不拿來排，因為件數少，多半是運氣。' : m.axis === 'real' ? '怎麼排：每多提前偵測一件真實事故，列出告警最少的那一組。' + (res.incidentCount < DEFAULTS.realMenuMin ? `只有 ${res.incidentCount} 件，順序多半是運氣。` : '') : '沒有事故紀錄，也沒有模擬評估結果可對照，只列得出告警最少的那一組。',
        litNote, m.current ? m.current.onLine ? '基線規則在取捨線上：沒有一組兩樣都不比它差、又有一樣更好。' : m.current.betterCount ? `基線規則不在取捨線上：有 ${m.current.betterCount} 組不比它差、而且有一樣更好。` : '基線規則不在取捨線上：它偵測到的事故比別組少。' : '', tied, m.scale && m.scale !== 1 ? '跟界限有關的門檻，已經照這條序列的界限等比例換算。' : '',
        simCols ? low ? '「模擬裡」是五種資料情境合起來，沒有分哪一種最像。' : `「模擬裡」用的是「${d.regime.closestName}」。誤報算最差的一種狀況（對抗測試（Red team）的干擾案例也在內），所以通常比真實資料多。` : !res.simGiven ? '沒有模擬評估結果表（sim-table.js），所以沒有「模擬裡」那幾欄，欄位留空。' : '', res.simGiven && res.basis.fallback && !(low && !simCols) ? '模擬是跟三個同時段的中位數比，這裡天數不夠、比法不同，所以寫「約」。' : ''].filter(Boolean) }); };
    if (res.menu) showMenu(res.menu, d.menu, 'menu', res.kind === 'volume' ? '候選規則集：這份資料上的告警次數，和模擬裡的偵測率' : '候選規則集：多接受幾次誤報，可以多提前偵測幾件');
    if (res.menuReal) showMenu(res.menuReal, d.menuReal, 'menuReal', '第二張表：照真實事故排');
    P('**' + d.evidence + '**');
    if (c) { const startOf = no => { const q = res.direction === 'low' && res.cx.incidents.find(v => v.no === no); return q && !q.guessed && q.impact >= 0 ? `（開始 ${inside ? local(res.cx.s, q.onset).slice(11) : hhmm((q.onset % DAY + DAY) % DAY)}）` : ''; }, rl = i => inside ? sayRule(c.ev.rules[i]) : sayRule(c.ev.rules[i], { pctOf: res.limit || 'hide' });
      const st = res.sets.find(s => s.id === 'baseline') || res.sets.find(s => s.id === 'line'), other = st && st.id !== c.id ? st : null, vs = i => other ? versus(i, other.ev.incidents.find(q => q.no === i.no)) : null, V = c.ev.incidents.map(vs);
      if (c.ev.incidents.length) H('incidents', `每一件事故（${c.name}）`), P(T('incidents', ['事故', '發現的時間', '第一次告警', '早幾分鐘', (other ? other.name : '靜態門檻') + '：早幾分鐘', '和靜態門檻比', '哪條規則先告警', '隨機命中的機率'], c.ev.incidents.map((i, k) => ['#' + i.no, time(i.noticed) + startOf(i.no), time(i.firstAlert), leadWord(i) + (i.early ? '' : i.caught && i.lead !== null ? '（不算提前偵測）' : '') + (i.openBefore ? `；開始看之前 ${i.openBefore} 分鐘已在告警` : '') + (i.missingMin ? `；中間缺 ${i.missingMin} 分鐘` : ''), other ? leadWord(other.ev.incidents.find(q => q.no === i.no)) : '—', V[k] ? V[k].cell : '—', i.rules.map(rl).join('；') || '—', i.chance ? `${pct0(i.chance.p)}（別的時間告警 ${i.chance.elsewhere} 次）` : '—'])), { list: [...(other ? tally(V, c.ev.incidents.map(i => i.no), c.name, other.name) : []), `回看 ${res.lookbackMin} 分鐘，到事故結束後 60 分鐘，中間開始的告警都算這件事故的。`, '隨機命中的機率：看這條規則在沒有事故紀錄的時間多常告警，算它在同樣長的時間裡隨機告警也會命中的機率。越高越可能是運氣。0 次不代表不會誤報，只是這段資料沒看到。', c.ev.incidents.some(i => i.openBefore) ? '有告警在回看的範圍之前就開始。它可能真的更早偵測到，也可能是一直處於告警。想把它算進來，把回看的時間調長再跑。' : ''].filter(Boolean) });
      const L = { fine: '非事故', problem: '有問題（不算誤報）' }, a = c.ev.alerts, most = o.maxAlerts || 40; H('alerts', `已告警，但沒有事故紀錄（${c.name}）`); if (!a.length) P('一次都沒有。'); else P(`共 ${a.length} 次。請人看過，` + (o.page ? '按「非事故」或「有問題」，次數馬上重算。' : '標「非事故」或「有問題」，再跑一次。'), T('alerts', ['#', '開始', '告警持續（分）', '哪條規則', '標記', '備註'], a.slice(0, most).map((x, i) => [i + 1, time(x.start), x.durationMin, x.rules.map(rl).join('；'), L[x.label] || '未標記', [x.overLimit ? '這段真的超過界限 10 分鐘以上，照定義是事故' : '', x.intoIncident ? `持續告警到事故 #${x.intoIncident}` : '', !x.counted && x.label !== 'problem' ? '沒有基線可比，不算次數' : ''].filter(Boolean).join('；')]))); if (a.length > most) P(`還有 ${a.length - most} 次沒列，全部在 result.json。`); }
    return out;
  }
  /* 畫圖用。每一格留最低、最高、平均，尖峰不會不見。整格都缺的是 null。告警的 kind：hit 對到事故、fa 沒有紀錄 */
  function chartSeries(res, maxPoints, id) {
    const cx = res.cx, n = cx.n, k = Math.max(1, Math.ceil(n / Math.max(2, maxPoints || 1000))), points = [], tm = i => cx.s.t0 + i * 60, c = id ? pick(res, id) : defaultPick(res);
    for (let a = 0; a < n; a += k) { let lo = Infinity, hi = -Infinity, sum = 0, m = 0; const b = Math.min(n, a + k); for (let i = a; i < b; i++) if (!cx.s.miss[i]) { const v = cx.x[i]; if (v < lo) lo = v; if (v > hi) hi = v; sum += v; m++; } points.push({ minute: a, time: tm(a), min: m ? lo : null, max: m ? hi : null, mean: m ? sum / m : null }); }
    return { bucketMin: k, minutes: n, t0: cx.s.t0, tzMin: cx.s.tz, points, limit: cx.limit, warn: res.warn ? +res.warn : null, scoreFrom: cx.from, ruleSet: c ? { id: c.id, name: c.name } : null, alerts: c ? c.ev.engine.episodes.map(e => ({ start: e.start, end: e.end, startTime: tm(e.start), endTime: tm(e.end), kind: e.kind })) : [], incidents: cx.incidents.map(q => ({ no: q.no, lookFrom: q.onset, noticed: q.impact >= 0 ? q.impact : null, end: q.end })), gaps: cx.s.stats.gaps.filter(g => g.how === 'missing').map(g => ({ start: g.start, end: g.start + g.len })) };
  }
  const DAYNOTE = '「第幾天幾點」從資料的第一分鐘算起，看不出日期；但資料從當地 00:00 開始的話，「幾點」就是真的時刻，攜出前請確認可以。';
  /* 可以帶走的摘要。list：一條或好幾條線的結果；picks：每條選哪一組（可以不給）。回傳 { data, markdown } */
  function summary(list, picks) {
    const l = Array.isArray(list) ? list : [list], nm = i => i < 26 ? String.fromCharCode(65 + i) : 'S' + (i + 1), who = i => picks && picks[i] ? pick(l[i], picks[i]) : defaultPick(l[i]);
    return { data: { note: '只有數字和規則。沒有指標名稱、標籤、原始資料、日期。', series: l.map((r, i) => strip(r, nm(i), who(i))) }, markdown: ['# 真實資料回測摘要', '', '只有數字和規則，沒有指標名稱、標籤、原始資料、日期。' + DAYNOTE + '門檻都寫成界限的百分之幾。', ''].concat(l.map((r, i) => render(r, { name: nm(i), pick: picks && picks[i] }))).join('\n').trimEnd() + '\n' };
  }

  /* ================= 13. PromQL ================= */
  /* rules：選好的一組。expr：你們自己的查詢，原封不動放進去。寫法用引擎每個手法自己的 promql()。貼地的照 experiments/silence/REPORT.md */
  /* 名字 = backtest ＋ 指標種類 ＋ opts.tag（--tag、第幾條序列、哪一級或哪個代號）。群組、先存的線、告警都用它。好幾個檔一起載入時，名字一樣會互相影響：先存的線會重複，「維持告警」的規則會讀到別人的 ALERTS。
   * opts.severity：全部改成這個（候選用 shadow）。候選一律先存成每分鐘一個點再讀：有的規則要數點，直接讀原本的指標，抓資料的間隔不一樣就會數錯 */
  const KIND_TAG = { queue: 'Queue', memory: 'Memory', cpu: 'Cpu', latency: 'Latency', volume: 'Low', success: 'Success' }, fullTag = (kind, tag) => (KIND_TAG[kind] || 'Other') + (tag || '');
  const LOADNOTE = '同一個 Prometheus 裡載入兩次同一種指標的輸出時，用 --tag 分開，或把幾個指標寫在同一份設定檔。不然名字會重複。', SHADOWNOTE = days => `這一份讀的是先存的序列，基線規則那一份直接讀你們的指標。先存的序列要滿 ${days} 天才有歷史，${days} 天以前不要拿兩邊的告警來比。`;
  const SHADOW = '先影子上線（只記錄、不 page），由人決定。', SHADOWHEAD = `# 不是建議採用。${SHADOW}severity 寫成 shadow，通知那邊不要送出去。\n`;
  /* 細看的那一組（--pick，或網頁上點的那一列）：自己的名字、自己的標頭、severity 是 shadow。現行的基線規則不算 */
  const isAdopted = (res, id) => id !== 'share' && (!id || id === (res.multi || !res.sets || !res.sets.length ? 'current' : ['current', 'suggest'].find(d => res.sets.some(s => s.id === d)) || res.sets[0].id)), pickTag = id => id[0].toUpperCase() + id.slice(1).toLowerCase() + 'Pick', pickHead = name => `# 候選（選來細看的一組）：${name}\n${SHADOWHEAD}`;
  function headOf(res, id) { const st = res.strategies, t = st && st.tiers.find(q => q.code === String(id).toUpperCase()), f = st && st.find && st.find(id); return t && st.headOf ? st.headOf(t) : id === 'custom' ? customHead : pickHead(f ? f.name : ((res.sets || []).find(s => s.id === id) || {}).name || '候選規則集的 ' + String(id).toUpperCase()); }
  function userTag(v) { if (v === undefined || v === null || v === '') return ''; const t = String(v); if (!/^[A-Za-z0-9]{1,20}$/.test(t)) fail('--tag 只能用英文字母和數字，最多 20 個字，例如 --tag west。'); if (/(conservative|balanced|aggressive|pick|mid|middle|custom|succ|share|s\d+)$/i.test(t)) fail('--tag 的結尾和工具自己用的名字一樣（conservative、balanced、aggressive、pick、mid、middle、custom、succ、share、s 加數字）。請換一個。'); return t[0].toUpperCase() + t.slice(1).toLowerCase(); }
  const HOLDNOTE = '有「維持告警」的規則（掉到解除倍數以下才解除）會讀自己的 ALERTS，裡面寫了 severity。要改 severity 的話，那裡也要一起改，不然會提早解除。';
  /* 查詢 → 每分鐘幾筆。累計值才要換：單純的指標名稱，或 sum by (…) (指標名稱)。已經有 increase 的照原樣。其他寫法看不出來，raw 是 true，規則檔裡要警告 */
  const bareName = q => /^[a-zA-Z_:][a-zA-Z0-9_:]*\s*(\{[^{}]*\})?$/.test(q);
  function perMinute(q, s) {
    const counter = s.type === 'counter' || s.source === 'counter', w = s.stats.intervalSec <= 30 ? 1 : 2, tail = w > 1 ? ' / ' + w : ''; if (!counter) return { x: q, raw: false }; if (bareName(q)) return { x: `increase(${q}[${w}m])` + tail, raw: false };
    const m = /^sum\s*((?:by|without)\s*\([^()]*\))?\s*\(\s*([a-zA-Z_:][a-zA-Z0-9_:]*\s*(?:\{[^{}]*\})?)\s*\)\s*((?:by|without)\s*\([^()]*\))?$/.exec(q); if (m) return { x: `sum ${m[1] ? m[1] + ' ' : ''}(increase(${m[2].trim()}[${w}m]))${m[3] ? ' ' + m[3] : ''}${tail}`, raw: false };
    return { x: q, raw: !/\bincrease\s*\(/.test(q) };
  }
  const RAWNOTE = '你給的是累計值，但工具看不出這段查詢有沒有換成每分鐘幾筆。沒換的話，這份規則算的是一直往上的累計數字，可能永遠不會告警。請寫成 sum(increase(x_total[1m])) 這種，再跑一次。';
  /* 只管選出來的那一條序列。p：{ labels 選到的那一條, all 同一份資料裡其他的 }。單純的指標名稱：把標籤條件寫進去；別種查詢：後面加 and on (標籤)。結果裡沒有標籤可以分辨的，不寫 */
  const PINNOTE = '這份規則只管選出來的那一條序列：查詢已經加上它的標籤條件。規則是照這一條的資料算的，別的序列要各自再跑一次；一起載入的話，每次跑加不同的 --tag。', PINNED = '查詢裡已經寫了這一條序列的標籤條件，照原樣用。這份規則只管那一條。';
  /* 查詢的結果還留著哪些標籤（只問 ks 裡的）。看不懂的寫法一律當成沒有留，寧可不寫規則檔 */
  function labelsLeft(X, ks) {
    X = X.trim(); const close = i => { let d = 0, str = ''; for (; i < X.length; i++) { const h = X[i]; if (str) { if (h === '\\') i++; else if (h === str) str = ''; } else if (h === '"' || h === "'" || h === '`') str = h; else if ('([{'.includes(h)) d++; else if (')]}'.includes(h) && !--d) return i; } return -1; };
    if (/^([a-zA-Z_:][a-zA-Z0-9_:]*\s*(\{[^{}]*\})?|\{[^{}]*\})\s*(\[[^\]:]*\])?(\s*offset\s+-?[0-9a-z]+)?$/.test(X)) return ks; if (X[0] === '(' && close(0) === X.length - 1) return labelsLeft(X.slice(1, -1), ks);
    const parts = [], ops = []; let from = 0; for (let i = 0; i < X.length; i++) { if ('([{"\'`'.includes(X[i])) { if ('([{'.includes(X[i])) { i = close(i); if (i < 0) return []; } else { const z = X.indexOf(X[i], i + 1); if (z < 0) return []; i = z; } } else if ('+-*/%^'.includes(X[i])) { parts.push(X.slice(from, i).trim()); ops.push(X[i]); from = i + 1; } else if ('<>=!@'.includes(X[i])) return []; } parts.push(X.slice(from).trim());
    if (ops.length) { const vec = parts.filter(q => !/^\d+(\.\d+)?$/.test(q)); return vec.length && vec.every(Boolean) ? vec.reduce((l, q) => labelsLeft(q, l), ks) : []; }
    const list = t => t.split(',').map(v => v.trim()), m = /^([a-z_]+)\s*(?:(by|without)\s*\(([^()]*)\)\s*)?\(/.exec(X); if (!m) return []; const open = m[0].length - 1, end = close(open); if (end < 0) return []; const inner = X.slice(open + 1, end), tail = X.slice(end + 1).trim(), t2 = /^(by|without)\s*\(([^()]*)\)$/.exec(tail);
    if (['sum', 'min', 'max', 'avg', 'count', 'group', 'stddev', 'stdvar'].includes(m[1])) { const how = m[2] || t2 && t2[1], L = m[2] ? m[3] : t2 && t2[2]; if (!how || (tail && (m[2] || !t2))) return []; return labelsLeft(inner, ks).filter(k => list(L).includes(k) === (how === 'by')); }
    if (m[2] || tail) return []; if (/^(histogram_quantile|quantile_over_time)$/.test(m[1])) { const c = inner.indexOf(','); return c > 0 && /^\s*\d*\.?\d+\s*$/.test(inner.slice(0, c)) ? labelsLeft(inner.slice(c + 1), ks) : []; }
    if (/^(round|abs|ceil|floor|clamp_min|clamp_max|increase|rate|irate|delta|idelta|deriv|(avg|min|max|sum|count|last)_over_time)$/.test(m[1])) return labelsLeft(inner.replace(/,\s*\d+(\.\d+)?\s*$/, ''), ks); return [];
  }
  function pinTo(X, p) {
    const L = p.labels, same = (p.all || []).filter(l => (l.__name__ || '') === (L.__name__ || '')), q = v => JSON.stringify(String(v)), has = (t, k) => new RegExp('(^|[{,\\s])' + k + '\\s*=\\s*' + q(L[k]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(t), one = ks => ks.length > 0 && !same.some(l => ks.every(k => String(l[k] === undefined ? '' : l[k]) === String(L[k])));
    const no = () => fail('選了一條序列，可是沒有辦法把這段查詢限定在它：查詢的結果沒有足夠的標籤可以分辨是哪一條。照原樣寫的話，規則會套到別的序列，所以不寫規則檔。請把最細的標籤留在查詢裡（sum by (…)），或把條件直接寫進查詢的 { } 裡。');
    let ks = Object.keys(L).filter(k => k !== '__name__' && String(L[k]) !== ''); if (!same.length && (p.all || []).length) return { x: X, wrap: v => v, note: null }; if (bareName(X)) { if (!one(ks)) return no(); const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)\s*(?:\{([^{}]*)\})?$/.exec(X), old = (m[2] || '').trim().replace(/,$/, ''); return { x: `${m[1]}{${[old].concat(ks.filter(k => !has(old, k)).map(k => k + '=' + q(L[k]))).filter(Boolean).join(', ')}}`, wrap: v => v, note: PINNOTE }; }
    const braces = X.match(/\{[^{}]*\}/g) || [], written = ks.filter(k => braces.length && braces.every(b => has(b, k))); if (one(written) && !/\bor\b/.test(X)) return { x: X, wrap: v => v, note: PINNED };
    const left = labelsLeft(X, ks); ks = ks.filter(k => left.includes(k)); if (!one(ks)) return no(); const v = ks.reduce((a, k) => `label_replace(${a}, "${k}", ${q(String(L[k]).replace(/\$/g, '$$$$'))}, "", "")`, 'vector(1)');
    return { x: X, wrap: e => `(${e})\n  and on (${ks.join(', ')})\n${v}`, note: PINNOTE };
  }
  const nsOf = tag => 'backtest' + String(tag || '').toLowerCase(), groupOf = tag => 'backtest' + (tag ? '-' + String(tag).toLowerCase() : '');
  function promql(res, rules, expr, opts) {
    const tag = fullTag(res.kind, opts && opts.tag), shadow = !!(opts && opts.severity), sev = r => opts && opts.severity || (res.direction === 'low' ? 'shadow' : E.tierOf(r)), IN = nsOf(tag) + ':input:1m';
    const E = res.cx.E, s = res.cx.s, X0 = String(expr || '').trim(), notes = []; if (!X0) fail('請給你們的 PromQL，例如 sum(queue_depth{app="x"})。'); if (res.kind === 'success') return successQl(res, rules, X0, opts); const pin = opts && opts.pin ? pinTo(X0, opts.pin) : null, X = pin ? pin.x : X0, load = perMinute(X, s); if (load.raw) notes.push(RAWNOTE); if (pin && pin.note) notes.push(pin.note);
    const plain = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(X), sel = plain || /^[a-zA-Z_:][a-zA-Z0-9_:]*\s*\{[^{}]*\}$/.test(X), recs = [], alerts = []; let M = X;
    const rec = (record, e) => { if (!recs.some(r => r.record === record)) recs.push({ record, expr: e }); };
    if (s.type === 'counter' && sel) { M = IN; rec(M, load.x); if (!pin) notes.push('你給的是累計值，先換成每分鐘增加多少。有好幾條序列的話，請自己包 sum(...)，再把整段給進來。'); }
    else if (!plain || res.direction === 'low' || shadow) { M = IN; if (plain && res.direction !== 'low') notes.push(SHADOWNOTE(res.basis.scoreFrom / DAY)); rec(M, sel && s.type === 'gauge' && s.stats.intervalSec < 60 && res.direction !== 'low' ? `avg_over_time(${X}[1m])` : pin ? pin.wrap(load.x) : load.x); }
    else if (s.stats.intervalSec < 60) notes.push('回測先把一分鐘內的點平均。線上的靜態門檻看的是單一個點，會稍微敏感一點。');
    if (M !== X && rules.every(r => r.params.N)) notes.push('先用 ' + IN + ' 存成一條序列（recording rule）。這條規則不跟基線比，不用等 14 天的歷史。'); else if (M !== X) notes.push('先用 ' + IN + ' 存成一條序列（recording rule），規則才能回看前 1 天、前 7 天同時段。剛上線時沒有歷史：偏離基線的規則要等 ' + (res.basis.scoreFrom / DAY) + ' 天才準，或請平台的人回填。'); if (!sel || s.type === 'counter') notes.push('查詢的結果要剛好一條序列。');
    const add = (e, r, i, more) => { const a = { alert: `Backtest${tag}${i + 1}${more || ''}`, expr: e, for: r.params.forMin || r.params.F || 0, keep: r.params.keepMin || 0, tier: sev(r), say: sayRule(r) }; alerts.push(a); };
    rules.forEach((r, i) => { const p = r.params, m = E.METHODS[r.method];
      if (r.method === 'floor_line') return add(`${M} < ${p.thr}`, r, i); if (r.method === 'low_ratio') { const b = E.util.baseExpr(M, p.W, p.base); return add(`avg_over_time(${M}[${p.W}m])\n  < ${p.r} * ${b}\n  and\n${b} >= ${nice(MIN_COUNT / p.W)}`, r, i); }
      if (r.method === 'silence_timer' && p.N) { const w = (p.N > 1 ? p.N - 1 + 'm' : '') + '30s'; add(`max_over_time(${M}[${w}]) <= ${p.below || 0}\n  and\ncount_over_time(${M}[${w}]) >= ${p.N}`, r, i); notes.push(`視窗寫 ${w}，剛好看 ${p.N} 個每分鐘的點。要 ${p.N} 個點都在才會告警：剛載入、中間缺過資料，都要再滿 ${p.N} 分鐘。這裡的回測缺 30 分鐘以內會接著數，所以線上可能比較晚。`, '整條序列消失時，這條不會告警，要另外加 absent_over_time。'); return undefined; }
      if (r.method === 'silence_timer') { const D = dTable(quiet(res.cx), p), start = localMin(s) / 60, by = new Map(); if (s.tz % 60) notes.push('時區不是整點，時段會差半小時，請自己調。'); D.forEach((d, b) => { const u = ((b + start - Math.round(s.tz / 60)) % 168 + 168) % 168; if (!by.has(d)) by.set(d, []); by.get(d).push(u); }); [...by.keys()].sort((a, b) => a - b).forEach((d, k) => { const h = by.get(d).sort((a, b) => a - b), rs = []; h.forEach(u => { const l = rs[rs.length - 1]; if (l && l[1] === u) l[1] = u + 1; else rs.push([u, u + 1]); }); add(`max_over_time(${M}[${d + 1}m]) == 0` + (h.length === 168 ? '' : '\n  and on ()\n(' + rs.map(q => `(day_of_week() * 24 + hour()) >= ${q[0]} < ${q[1]}`).join('\n  or ') + ')'), r, i, by.size > 1 ? 'Slot' + (k + 1) : ''); }); notes.push('時段是 UTC：day_of_week() × 24 + hour()，0 = 週日 00:00 UTC。整條序列消失時，這條不會告警，要另外加 absent_over_time。'); return undefined; }
      if (!m) fail(`沒有「${r.method}」的 PromQL。`); if (m.records) m.records(p, M).forEach(q => rec(q.record, q.expr)); if (r.method === 'ratio_height') notes.push(HOLDNOTE); if (r.method === 'sigma_nojump') notes.push(`依 sigma 的規則要多存 3 條序列，其中一條每分鐘掃 3 天，比別的規則重。剛上線要滿 ${E.SIGMA.minPts / 60} 小時才會開始告警，滿 3 天才準。`); return add((m.exactQl || m.promql).call(m, p, M, { alert: `Backtest${tag}${i + 1}`, severity: sev(r) }), r, i); });
    if (M === X) { const names = recs.map(r => r.record), own = n => nsOf(tag) + n.slice(n.indexOf(':')), fix = t => t.replace(/[a-zA-Z_:][a-zA-Z0-9_:]*/g, w => names.includes(w) ? own(w) : w); recs.forEach(r => { r.expr = fix(r.expr); r.record = own(r.record); }); alerts.forEach(a => { a.expr = fix(a.expr); }); } // 直接讀原本的指標時，中間那幾條的名字是照指標取的，換成自己的
    notes.push(LOADNOTE); return { yaml: yamlOf(recs, alerts, groupOf(tag)), records: recs, alerts, notes: notes.filter((v, i) => notes.indexOf(v) === i) };
  }
  function successQl(res, rules, X, opts) { const Y = String(opts && opts.success || '').trim(); if (rules[0].method === 'success_share') return shareQl(res, rules, X, Y, opts); const in2 = successIn(res, X, Y, opts), p = rules[0].params, tag = fullTag('success', opts && opts.tag), ns = nsOf(tag); if (!Y) fail('成功率要兩段 PromQL：總數和成功數。'); const recs = [{ record: ns + ':requests:1m', expr: in2.x }, { record: ns + ':successes:1m', expr: in2.y }], alerts = [{ alert: `Backtest${tag}1`, expr: `${ns}:successes:1m / ${ns}:requests:1m < ${p.r}\n  and\n${ns}:requests:1m >= ${p.m}`, for: p.F, keep: 0, tier: opts && opts.severity || 'shadow', say: sayRule(rules[0]) }]; return { yaml: yamlOf(recs, alerts, groupOf(tag)), records: recs, alerts, notes: [...in2.notes, '兩段查詢的標籤要一樣，不然對不起來。', LOADNOTE] }; }
  function successIn(res, X, Y, opts) { const one = (q, p) => { const a = p ? pinTo(q, p) : { x: q, wrap: v => v, note: null }, b = perMinute(a.x, res.cx.s); return { x: a.wrap(b.x), notes: [b.raw ? RAWNOTE : null, a.note] }; }, a = one(X, opts && opts.pin), b = one(Y, opts && opts.successPin); return { x: a.x, y: b.x, notes: a.notes.concat(b.notes).filter((v, i, l) => v && l.indexOf(v) === i) }; }
  const SENT = '假設：交易量＝全部收到的（成功＋失敗）。交易量如果只算成功的，這份規則不能用。', customHead = '# 你定義的歸零時間（quiet-for）。這是你自己定的，不是建議。' + SHADOW + 'severity 寫成 shadow，通知那邊不要送出去。\n', shareHead = '# 成功 ÷ 交易的規則，門檻來自模擬，沒有用真實資料驗證過。\n' + SHADOWHEAD;
  function shareQl(res, rules, X, Y, opts) { // 看最近 W 分鐘的平均。多一條「資料不見了」：交易量缺資料時，上面那條不會告警
    const p = rules[0].params, s = res.cx.s, tag = fullTag('success', opts && opts.tag), ns = nsOf(tag), in2 = Y ? successIn(res, X, Y, opts) : null, tier = opts && opts.severity || 'shadow', zero = s.stats.zeroed > 0; if (!Y) fail('成功率要兩段 PromQL：總數和成功數。');
    const recs = [{ record: ns + ':requests:1m', expr: in2.x }, { record: ns + ':successes:1m', expr: in2.y }], avg = k => `avg_over_time(${ns}:${k}:1m[${p.W}m])`, alerts = [{ alert: `Backtest${tag}1`, expr: `${avg('successes')} / (${avg('requests')} > 0) < ${p.r}\n  and\n${avg('requests')} * ${p.W} >= ${p.minVol}`, for: p.F, keep: 0, tier, say: sayRule(rules[0]) }]; if (!zero) alerts.push({ alert: `Backtest${tag}DataMissing`, expr: `absent_over_time(${ns}:requests:1m[${DEFAULTS.pauseMax}m])\n  or\nabsent_over_time(${ns}:successes:1m[${DEFAULTS.pauseMax}m])`, for: 0, keep: 0, tier, say: `交易量或成功量超過 ${DEFAULTS.pauseMax} 分鐘沒有資料` });
    return { yaml: yamlOf(recs, alerts, groupOf(tag)), records: recs, alerts, notes: [...in2.notes, SENT, '兩段查詢的標籤要一樣，不然對不起來。', zero ? '沒有交易時整條序列會不見，所以沒有寫「資料不見了」的告警。那種情形要自己想辦法分辨。' : '「資料不見了」那一條：交易量或成功量缺資料時，上面那條不會告警，所以要有它。', LOADNOTE] };
  }

  function yamlOf(recs, alerts, group) { const block = (e, n) => '|-\n' + e.split('\n').map(l => ' '.repeat(n) + l).join('\n'); return ['groups:', '- name: ' + (group || 'backtest'), '  interval: 1m', '  rules:'].concat(recs.map(r => `  - record: ${r.record}\n    expr: ${block(r.expr, 6)}`), alerts.map(a => `  # ${a.say}\n  - alert: ${a.alert}\n    expr: ${block(a.expr, 6)}\n` + (a.for ? `    for: ${a.for}m\n` : '') + (a.keep ? `    keep_firing_for: ${a.keep}m\n` : '') + `    labels:\n      severity: ${a.tier}`)).join('\n') + '\n'; }


  return { PREVIOUS, DEFAULTS, LOOKBACK, GRID, LOW_GRID, SIM_N, SCENARIO, KIND_NAME, BASE_NAME, SUIT, BacktestError, listSeries, parse, parseMany, parseTime, tzMinutes, parseIncidents, parseLabels, normalise, basisOf, adapt, intervals, judgeable, evaluate, fast, combosOf, traits, regime, suggestKind, suitability, quiet, dTable, fitRules, simTable, sayRule, sayAll, analyse, analyseAsync, analyseSuccess, analysePair, analysePairAsync, setPair, parseLike, relabel, relabelAsync, pick, report, render, summary, chartSeries, promql, firingOf, union, local,
    parts: { zeroIn, labelsLeft, slotAt: (s, i) => SLOTS[slotOf((localMin(s) + i) % WEEK)][1], looks, WEAK, RATIOSAY, LOOKNOTE, RATIODAYS, reactWord, FAILHIGH, customSay, timesOf, timeWord, tryMins, evalMins, paramsOf, calmMin, TRYNOTE, SENT0, SHARE, BELOW, pinTo, perMinute, RAWNOTE, PINNOTE, PINNED, customRule, customWarn, reactOf, in60, reactCell, REACTNOTE, SLOTNOTE, REACT_HEAD, reactRow, pairBlocks, titleOf, customHead, shareHead, versus, tally, ALLNOTE, LUCKNOTE, noIncident, unmatched, DAYNOTE, clockCheck, clockOf, pageHead, fullTag, userTag, LOADNOTE, SHADOW, SHADOWHEAD, isAdopted, pickTag, headOf, DAY, LAG, REFS, fail, nice, isNum, isBlank, showLabels, tableOf, csvRows, condOf, mergeIv, sigmaSc, simRefs: (E, kind) => drain(simRefGen(E, kind)), analyseGen, suggestGen, netRule, ruleKey, frontier, thin, leadWord, jumpClosed, gateOf, gatePct, gateRule, gateList, gateLeft, sayRise, GATE, chanceOf, outside, table, f1, pct0, yamlOf, nsOf, groupOf, HOLDNOTE } }; // parts：給 multi.js（好幾個單位一起看）用的零件，算法只有這一份
});
