/* 由 tools/sync_backtest.js 從 backtest/multi.js 複製來的，不要手改。 */
/* 真實資料回測 — 好幾個單位一起看。Node 和瀏覽器共用，不連網路、不讀檔案。
 *
 * 單位＝一條線。同一個指標、同一個服務，用標籤切成好幾條；標籤有粗有細（例如 site、subsite、unit）。
 *   最細的一層、它的上一層：每一條線各自偵測。再上面的只是分組的名字，不偵測。
 *   規則和參數全部共用一組；「平常」、sigma、極限，每個單位用自己的。
 *   別的單位怎麼樣，只加在告警裡給人看，不會把告警壓掉。
 *
 * 每個單位的成績直接呼叫 core.js 的 analyseGen，所以和單獨跑那一條線一樣。這裡自己寫的只有：
 *   1. 認標籤、分層、把事故分給單位、極限分給單位
 *   2. 中間那一層沒有給的時候，用加的（只限可以加的數字）
 *   3. 共用的菜單：同一組規則在全部的單位上加起來叫幾次
 *   4. quick()：和 core.js 的 intervals() 一樣，只是把「連續成立的一段」記起來重用，比較快（selftest 對帳）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.BacktestMulti = factory(root.Backtest);
})(typeof self !== 'undefined' ? self : this, function (B) {
  'use strict';
  const { DAY, LAG, fail, nice, isNum, isBlank, showLabels, tableOf, csvRows, condOf, mergeIv, sigmaSc, simRefs, analyseGen, suggestGen, netRule, ruleKey, frontier, thin, leadWord, chanceOf, outside, table, f1, pct0 } = B.parts;
  const SET = {
    scaleGap: 3,     // Queue：最大的單位是最小的 3 倍以上，又只給一個極限，就先停下來問
    halfDays: 0.5,   // 能打分數的時間，不到最長那個單位的一半，就不算這個單位
    noisy: 1.5,      // 雜訊是「模擬考過最吵的那一種」的 1.5 倍以上，算太吵
    above: 2,        // 「也比平常高」：高出自己的平常 2 個 sigma
    odd: 0.25,       // 一整天的水位，和其他同類的日子差 25% 以上，算不尋常
    shortDays: 21
  };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k), given = v => v !== undefined && v !== null && v !== '', sum = a => a.reduce((p, q) => p + q, 0), tidy = v => Math.round(v * 1e9) / 1e9;
  const mid = a => { if (!a.length) return null; const s = a.slice().sort((p, q) => p - q), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const byName = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
  const letters = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const drain = g => { for (;;) { const r = g.next(); if (r.done) return r.value; } };

  /* ================= 1. 讀進來：好幾個檔 → 一條一條的線（用標籤認） ================= */
  const skipName = k => k === '__name__' || k === 'le' || k === 'quantile';
  const keyOf = l => JSON.stringify(Object.keys(l).filter(k => l[k] !== '').sort().map(k => [k, String(l[k])]));
  const VALUE = /^(value|val|數值|值)$/i;
  function longHead(rows, levels, o) { // CSV 長格式：時間、數值，再加標籤欄。不是就回 null
    const h = rows.length ? rows[0].c : []; if (h.length < 3 || !h.every(c => B.parseTime(c) === null && !isNum(c))) return null;
    const at = (w, d) => { if (!given(w)) return d; const i = h.indexOf(String(w)); return i >= 0 ? i : /^\d+$/.test(String(w)) && +w < h.length ? +w : fail(`找不到欄位「${w}」。`); }, t = at(o && o.timeCol, 0), v = at(o && o.valueCol, h.findIndex(c => VALUE.test(c))); if (v < 0) return null;
    const cols = h.map((c, i) => i).filter(i => i !== t && i !== v && (!levels || levels.includes(h[i]))); return cols.length ? { h, t, v, cols } : null;
  }
  function* collect(texts, o) { // o：levels（可以不給）、match、timeCol、valueCol、tz
    const map = new Map(), add = (labels, where) => { const k = keyOf(labels); if (!map.has(k)) map.set(k, { labels, t: [], v: [], error: null }); return map.get(k); }, want = o.match ? Object.keys(o.match) : [], hit = l => want.every(k => String(l[k] === undefined ? '' : l[k]) === String(o.match[k]));
    for (let f = 0; f < texts.length; f++) {
      let x = texts[f]; if (typeof x === 'string') { x = x.replace(/^\uFEFF/, ''); if (!x.trim()) fail(`第 ${f + 1} 個檔案是空的。`); if (/^\s*[{[]/.test(x)) { try { x = JSON.parse(x); } catch (e) { fail(`第 ${f + 1} 個檔案的 JSON 讀不懂，可能沒下載完整，或中間被改過。請重新匯出一次。`); } } }
      if (typeof x === 'string') {
        const rows = csvRows(x), L = longHead(rows, o.levels, o); if (!L) fail(`第 ${f + 1} 個檔案是 CSV，但看不出每一列是哪個單位。請用「時間, value, 標籤一, 標籤二…」的格式，標籤的欄名寫在第一行；或改用 Prometheus 的 JSON。`);
        for (let i = 1; i < rows.length; i++) { const c = rows[i].c, labels = {}; L.cols.forEach(q => { if (given(c[q])) labels[L.h[q]] = c[q]; }); if (!hit(labels)) continue; const ts = B.parseTime(c[L.t], o.tz), raw = c[L.v]; if (ts === null) fail(`CSV 第 ${rows[i].line} 行的時間讀不懂：「${String(c[L.t]).slice(0, 40)}」。`); if (raw === undefined || (!isNum(raw) && !isBlank(raw))) fail(`CSV 第 ${rows[i].line} 行的數值不是數字：「${String(raw).slice(0, 40)}」。`); const s = add(labels); if (isNum(raw)) { s.t.push(ts); s.v.push(+raw); } if (i % 20000 === 0) yield ['read', f + i / rows.length, texts.length]; }
        continue;
      }
      const n = B.listSeries(x).length, list = x && x.data ? x.data.result : x.result || x;
      for (let i = 0; i < n; i++) { const labels = (list[i] && list[i].metric) || {}; if (!hit(labels)) continue; const s = add(labels); try { const p = B.parse(x, { index: i }); for (let q = 0; q < p.t.length; q++) { s.t.push(p.t[q]); s.v.push(p.v[q]); } } catch (e) { if (!e.friendly) throw e; if (/全部是 NaN|一個點都沒有/.test(e.message)) s.empty = e.message; else s.error = `第 ${f + 1} 個檔案裡，` + e.message; } yield ['read', f + (i + 1) / n, texts.length]; }
    }
    if (!map.size) fail(want.length ? `標籤條件 ${showLabels(o.match)} 沒有對到任何一條線。` : '沒有讀到任何一條線。'); return [...map.values()];
  }
  const peek = (texts, o) => { const m = new Map(); texts.forEach(x => { if (typeof x === 'string') { const s = x.replace(/^\uFEFF/, ''); if (!/^\s*[{[]/.test(s)) { const rows = csvRows(s), L = longHead(rows, null, o); if (L) rows.slice(1).forEach(r => { const l = {}; L.cols.forEach(q => { if (given(r.c[q])) l[L.h[q]] = r.c[q]; }); m.set(keyOf(l), l); }); return; } x = JSON.parse(s); } const list = x && x.data ? x.data.result : x && x.result || x; if (Array.isArray(list)) list.forEach(r => { const l = (r && r.metric) || {}; m.set(keyOf(l), l); }); }); return [...m.values()]; }; // 只看有哪些標籤，不讀數字
  /* 從標籤猜層級，由粗到細。只收「最細的那個值定了，它就跟著定」的標籤；猜不出來回 [] */
  function guessLevels(labels) {
    const most = labels.reduce((a, l) => Math.max(a, Object.keys(l).filter(k => l[k] !== '').length), 0), deep = labels.filter(l => Object.keys(l).filter(k => l[k] !== '').length === most), names = [...new Set([].concat(...labels.map(Object.keys)))].filter(k => !skipName(k)), kinds = (k, a) => new Set(a.map(l => l[k])).size, cand = names.filter(k => kinds(k, labels) > 1);
    if (!cand.length) return []; const fine = cand.slice().sort((a, b) => kinds(b, deep) - kinds(a, deep))[0], got = [fine], tuple = l => JSON.stringify(got.map(k => l[k])), uniq = f => new Set(deep.map(f)).size, follows = k => { const m = {}; return deep.every(l => { const v = tuple(l); if (!own(m, v)) m[v] = l[k]; return m[v] === l[k]; }); };
    // 細的名字在不同上層重複出現：把上層也算進來。每個單位都有每一種值的（例如錯誤種類），不像層級，不收
    while (uniq(tuple) < deep.length) { const more = cand.filter(k => !got.includes(k) && uniq(l => tuple(l) + l[k]) > uniq(tuple) && uniq(l => tuple(l) + l[k]) < uniq(tuple) * kinds(k, deep)).sort((a, b) => kinds(b, deep) - kinds(a, deep))[0]; if (!more) break; got.push(more); }
    return cand.filter(k => got.includes(k) || (follows(k) && kinds(k, deep) < kinds(fine, deep))).sort((a, b) => kinds(a, deep) - kinds(b, deep));
  }
  const levelList = v => { const l = (Array.isArray(v) ? v : String(v || '').split(/[,，、\s]+/)).map(s => String(s).trim()).filter(Boolean); if (new Set(l).size !== l.length) fail('層級裡有重複的標籤名稱。'); return l; };

  /* ================= 2. 分層、極限、事故 ================= */
  /* 每個單位：{ depth（0 開始）, path（到這一層的標籤值，缺的是 null）, labels, level 'fine' | 'mid' } */
  function place(list, levels) {
    const units = [], groups = [], none = [];
    list.forEach(s => { let d = -1; levels.forEach((k, i) => { if (given(s.labels[k])) d = i; }); const u = { s, depth: d, path: levels.slice(0, d + 1).map(k => given(s.labels[k]) ? String(s.labels[k]) : null), level: d === levels.length - 1 ? 'fine' : d >= 0 && d === levels.length - 2 ? 'mid' : null }; (u.level ? units : d >= 0 ? groups : none).push(u); });
    if (none.length) fail(`有 ${none.length} 條線沒有任何一個層級的標籤（${levels.join('、')}），例如 ${showLabels(none[0].s.labels)}。請檢查標籤名稱。`);
    if (!units.some(u => u.level === 'fine')) fail(`沒有一條線帶著最細的標籤「${levels[levels.length - 1]}」。層級要由粗到細寫，例如 --levels site,subsite,unit。`);
    const seen = new Map(); units.forEach(u => { u.id = u.level + JSON.stringify(u.path); const old = seen.get(u.id); if (old) { const a = old.s.labels, b = u.s.labels, diff = [...new Set(Object.keys(a).concat(Object.keys(b)))].filter(k => a[k] !== b[k]); fail(`同一個單位（${sayPath(levels, u)}）有好幾條線，差在標籤「${diff.join('、')}」。如果它是一個層級，請把「${diff[0]}」加進層級。如果它是種類（例如錯誤種類），一次只能看一種：用 --match ${diff[0]}=某個值 挑，不同種類不要加在一起。`); } seen.set(u.id, u); });
    return { units, groups };
  }
  const sayPath = (levels, u) => u.path.map((v, i) => v === null ? null : levels[i] + '=' + v).filter(Boolean).join(', ');
  const parentKey = u => u.path.length > 1 && !u.path.slice(0, -1).every(v => v === null) ? JSON.stringify(u.path.slice(0, -1)) : null;

  /* 極限、線上的門檻：一個數字，或一張對照表。表的鍵：單位的值、「標籤=值」、「標籤=*」、「*」，好幾個條件用 & 接（site=S1&unit=1） */
  function valueSpec(v, what) {
    if (!given(v)) return null; let o = v; if (typeof v === 'string') { const s = v.trim(); if (s === '') return null; if (isNum(s)) return { all: +s, map: null, used: new Set() }; if (s[0] === '{') { try { o = JSON.parse(s); } catch (e) { fail(`${what}的 JSON 讀不懂。`); } } else { o = {}; s.split(/[\n,]+/).map(q => q.trim()).filter(Boolean).forEach(q => { const i = q.lastIndexOf('='); if (i < 1) fail(`${what}要寫成「單位=數字」，看不懂「${q.slice(0, 40)}」。`); o[q.slice(0, i).trim()] = q.slice(i + 1).trim(); }); } }
    if (typeof o === 'number') return { all: o, map: null, used: new Set() }; if (!o || typeof o !== 'object' || Array.isArray(o)) fail(`${what}要是一個數字，或「單位: 數字」的對照表。`);
    const map = Object.keys(o).map(k => { if (!isNum(String(o[k]).trim())) fail(`${what}「${k}」後面要是一個數字。`); return { k, conds: k.split('&').map(c => { const i = c.indexOf('='); return i < 0 ? [null, c.trim()] : [c.slice(0, i).trim(), c.slice(i + 1).trim()]; }), v: +o[k] }; }); return { all: null, map, used: new Set() };
  }
  function specFor(spec, u, levels, units, what, tell) { // 沒有就回 null。最具體的優先。tell.loose：不是專門給它的（一個數字給全部，或用 * 對到）
    if (!spec) return null; if (!spec.map) { if (tell) tell.loose = true; return spec.all; } const me = levels[u.depth]; let best = null;
    spec.map.forEach(q => { const c = q.conds; let score = 0; if (c.length === 1 && c[0][0] === null) { if (c[0][1] === '*') score = u.level === 'fine' ? 1 : 0; else if (c[0][1] === u.path[u.depth]) { score = 3; if (units.filter(x => x.path[x.depth] === c[0][1]).length > 1) fail(`${what}寫「${c[0][1]}」，可是有好幾個單位都叫這個名字。請寫清楚，例如 ${u.path.map((v, i) => v === null ? null : levels[i] + '=' + v).filter(Boolean).join('&')}。`); } } else if (c.some(x => x[0] === me) && c.every(([k, v]) => { const i = levels.indexOf(k); return i >= 0 && i <= u.depth && (v === '*' ? k === me : v === u.path[i]); })) score = 2 * c.length + c.filter(x => x[1] !== '*').length; if (score && (!best || score > best.score)) best = { score, q }; });
    if (!best) return null; spec.used.add(best.q); if (tell) tell.loose = best.q.conds.some(c => c[1] === '*'); return best.q.v;
  }

  /* 事故檔、標記檔可以多寫層級的欄位。每一筆回傳帶了哪些層級的值 */
  function tagsOf(src, what, names, levels) {
    const rows = tableOf(src, what, names); return rows.map(o => { const low = {}; Object.keys(o).forEach(k => { low[k.toLowerCase()] = o[k]; }); return levels.map(k => { const v = own(o, k) ? o[k] : low[k.toLowerCase()]; return given(v) && String(v).trim() !== '' ? String(v).trim() : null; }); });
  }
  /* 一筆紀錄屬於哪些單位：最細的標籤 → 那個單位和它的上一層；只有上層的標籤 → 底下每一個單位 */
  function belongs(tag, units, levels) {
    const same = (u, upto) => tag.every((v, i) => v === null || i > upto || u.path[i] === v), last = levels.length - 1, fine = units.filter(u => u.level === 'fine' && same(u, last)); if (tag[last] === null) return { fine, mid: units.filter(u => u.level === 'mid' && same(u, u.depth)) };
    const ps = new Set(fine.map(parentKey).filter(Boolean)); return { fine, mid: units.filter(u => u.level === 'mid' && ps.has(JSON.stringify(u.path))) };
  }

  /* ================= 3. 中間那一層：可以加的才加 ================= */
  function build(kids, how) { // how：'sum'（每一個都有資料的分鐘才算）、'max'（每分鐘最高的那一個）
    const s = kids.map(k => k.series), end = q => q.t0 + q.n * 60, a = how === 'sum' ? Math.max(...s.map(q => q.t0)) : Math.min(...s.map(q => q.t0)), b = how === 'sum' ? Math.min(...s.map(end)) : Math.max(...s.map(end)), n0 = (b - a) / 60; if (!(n0 >= 2)) return null;
    let x = new Float64Array(n0), miss = new Uint8Array(n0), fill = new Uint8Array(n0); const off = s.map(q => (a - q.t0) / 60);
    s.forEach((q, k) => q.stats.gaps.forEach(g => { if (g.how === 'filled') for (let i = Math.max(0, g.start - off[k]); i < Math.min(n0, g.start + g.len - off[k]); i++) fill[i] = 1; }));
    for (let i = 0; i < n0; i++) { let t = 0, hi = -Infinity, have = 0; for (let k = 0; k < s.length; k++) { const j = off[k] + i; if (j < 0 || j >= s[k].n || s[k].miss[j]) continue; have++; t += s[k].x[j]; if (s[k].x[j] > hi) hi = s[k].x[j]; } miss[i] = (how === 'sum' ? have < s.length : !have) ? 1 : 0; x[i] = miss[i] ? 0 : how === 'sum' ? t : hi; }
    let lo = 0, hi = n0; while (lo < hi && miss[lo]) lo++; while (hi > lo && miss[hi - 1]) hi--; if (hi - lo < 2) return null; x = x.slice(lo, hi); miss = miss.slice(lo, hi); fill = fill.slice(lo, hi); const n = hi - lo, gaps = []; let missing = 0, filled = 0;
    for (let i = 0; i < n;) { if (!miss[i]) { if (fill[i]) filled++; i++; continue; } const st = i; while (miss[i]) i++; const len = i - st; missing += len; gaps.push({ start: st, len, how: 'missing' }); for (let k = st; k < i; k++) x[k] = x[st - 1] + (x[i] - x[st - 1]) * (k - st + 1) / (len + 1); } // 和 normalise 一樣拉直線，那幾分鐘不判斷
    return { t0: a + lo * 60, n, x, miss, tz: s[0].tz, type: 'gauge', stats: { days: n / DAY, intervalSec: Math.max(...s.map(q => q.stats.intervalSec)), points: n - missing, filled, missing, zeroed: 0, gaps, resets: 0, gapMin: s[0].stats.gapMin } };
  }

  /* ================= 4. 快的 intervals ================= */
  function lane(cx, ok) { // 能判斷的分鐘排成一列；中間暫停超過 30 分鐘的地方切開
    const key = ok || cx, m = cx.lanes || (cx.lanes = new Map()); if (m.has(key)) return m.get(key); const n = cx.n, P = B.DEFAULTS.pauseMax; let idx, k = 0; if (!ok) { idx = null; k = n; } else { idx = new Int32Array(n); for (let i = 0; i < n; i++) if (ok[i]) idx[k++] = i; }
    const cut = new Uint8Array(k + 1); if (ok) for (let q = 1; q < k; q++) if (idx[q] - idx[q - 1] - 1 > P) cut[q] = 1; cut[k] = 1;
    const o = { len: k, at: ok ? q => idx[q] : q => q, cut, end: q => !ok ? q : q === k ? (k && n - 1 - idx[k - 1] > P ? idx[k - 1] + 1 + P : n) : cut[q] ? idx[q - 1] + 1 + P : idx[q], runs: new Map(), ends: new Map() }; m.set(key, o); return o;
  }
  function quick(cx, rule) { // 結果 = B.intervals(cx, rule)，不留在 cx.ivs 裡
    const { c, hold } = condOf(cx, rule), L = lane(cx, B.judgeable(cx, rule)), f = rule.params.forMin || 0, len = L.len, cut = L.cut, at = L.at; let R = L.runs.get(c), H = null;
    if (!R) { R = []; let s = -1; for (let q = 0; q < len; q++) { if (cut[q] && s >= 0) { R.push(s, q); s = -1; } if (c[at(q)]) { if (s < 0) s = q; } else if (s >= 0) { R.push(s, q); s = -1; } } if (s >= 0) R.push(s, len); L.runs.set(c, R); }
    if (hold) { H = L.ends.get(hold); if (!H) { H = new Int32Array(len + 1); H[len] = len; for (let q = len - 1; q >= 0; q--) H[q] = hold[at(q)] ? cut[q + 1] ? q + 1 : H[q + 1] : q; L.ends.set(hold, H); } }
    const o = []; let last = -1; for (let q = 0; q < R.length; q += 2) { const a = R[q], b = R[q + 1]; if (a < last || b - a <= f) continue; const e = H && !cut[b] ? H[b] : b; o.push(at(a + f), L.end(e)); last = e; }
    return mergeIv(o, cx.E.MERGE_MIN, rule.params.keepMin, cx.n);
  }

  /* ================= 5. 一次做完 ================= */
  /* texts：檔案內容（文字，或已經解開的 JSON）。opts：和 B.analyse 一樣的 limit、direction、kind、base、lookbackMin、merged、previous、baseline、currentAlert、sim、menu、simMissed，另外：
   *   levels（由粗到細）、match、type、gapMin、missingIsZero、tz、timeCol、valueCol
   *   limit、currentAlert.thr：可以是對照表；incidents、labels：原始文字或陣列（要看標籤欄，所以不先讀）
   *   middle：'max' = 不能加的數字，中間那一層用「每分鐘最高的那個單位」；sameLimit：Queue 的單位差很多，但極限真的一樣 */
  function* gen(E, texts, opts) {
    opts = Object.assign({}, opts); const levels = levelList(opts.levels); if (!levels.length) fail('請給層級，由粗到細，例如 --levels site,subsite,unit。'); if (opts.rules) fail('好幾個單位一起看，還不支援自己的規則檔。請用 --match 一次看一個單位，不寫 --levels。'); if (opts.middle && opts.middle !== 'max') fail(`中間那一層只能指定 max，沒有「${opts.middle}」。`);
    const low = opts.direction === 'low', tz = opts.tz, raw = yield* collect(texts, { levels, match: opts.match, timeCol: opts.timeCol, valueCol: opts.valueCol, tz }), { units, groups } = place(raw, levels), out = [], notes = [], N = (id, data) => notes.push(Object.assign({ id }, data)), drop = (u, why) => { u.out = why; out.push(u); };
    units.sort((a, b) => a.path.map((v, i) => byName(v, b.path[i])).find(Boolean) || 0); if (groups.length) N('top', { n: groups.length });
    /* 讀成每分鐘一個數字；太少的先拿掉 */
    const norm = { type: opts.type, tz, gapMin: opts.gapMin, missingIsZero: opts.missingIsZero }; for (let i = 0; i < units.length; i++) { const u = units[i]; try { if (u.s.error) fail(u.s.error); if (!u.s.t.length) fail(u.s.empty || '這條線一個點都沒有。'); u.series = B.normalise(u.s, norm); u.s.t = u.s.v = null; } catch (e) { if (!e.friendly) throw e; drop(u, e.message); } yield ['norm', i + 1, units.length]; }
    const usable = q => { let from; try { from = B.basisOf(q.n, opts.base).scoreFrom; } catch (e) { if (!e.friendly) throw e; return e.message; } let k = 0; for (let i = from; i < q.n; i++) if (!q.miss[i]) k++; return k / DAY; }, sift = list => { const d = list.filter(u => !u.out).map(u => [u, usable(u.series)]), top = Math.max(0, ...d.map(q => typeof q[1] === 'number' ? q[1] : 0)); d.forEach(([u, v]) => { if (typeof v === 'string') drop(u, v); else if (v < top * SET.halfDays) drop(u, `能打分數的只有 ${f1(v)} 天，不到最長那個單位（${f1(top)} 天）的一半（這個門檻沒驗證過）。`); }); }, fine = units.filter(u => u.level === 'fine'), gave = units.filter(u => u.level === 'mid'); sift(fine); sift(gave);
    if (!fine.some(u => !u.out)) fail('沒有一個單位的資料夠用。' + out.slice(0, 3).map(u => `\n  ${sayPath(levels, u)}：${u.out}`).join(''));
    /* 極限 */
    const spec = low && !given(opts.limit) ? null : valueSpec(opts.limit, '極限'), a = opts.currentAlert, tSpec = a ? valueSpec(a.thr, '你們線上的門檻') : null; if (!low && !spec) fail('請給極限（超過這條線就是真的不正常）：一個數字，或每個單位一個。'); if (a && !given(a.forMin)) fail('你們線上的設定要給撐幾分鐘（current-for）。一碰到就叫請寫 0。'); if (a && !tSpec) fail('你們線上的設定要給門檻（current-thr）。');
    fine.forEach(u => { u.limit = specFor(spec, u, levels, units, '極限', u); u.thr = specFor(tSpec, u, levels, units, '你們線上的門檻'); if (!u.out && spec && u.limit === null) drop(u, '沒有給它的極限。'); if (!u.out && !low && !(u.limit > 0)) drop(u, '極限要大於 0。'); if (!u.out && tSpec && u.thr === null) drop(u, '沒有給它線上的門檻。'); });
    let live = fine.filter(u => !u.out); if (!live.length) fail('沒有一個單位有極限可以用。請檢查極限那張對照表的名稱。'); const D = Object.assign({}, opts), long = live.reduce((p, q) => q.series.n > p.series.n ? q : p);
    if (!low && !D.kind) { const s = yield* suggestGen(E, long.series, long.limit); D.kind = s.kind; N('kind', { text: s.note }); } if (low) D.kind = undefined; if (!low && !B.SCENARIO[D.kind]) fail(`種類只有 queue、memory、cpu、latency，沒有「${D.kind}」。`);
    const mean = u => { let t = 0, k = 0; for (let i = 0; i < u.series.n; i++) if (!u.series.miss[i]) { t += u.series.x[i]; k++; } return k ? t / k : 0; }, spread = l => { const s = l.map(mean).filter(v => v > 0); return s.length > 1 ? Math.max(...s) / Math.min(...s) : 1; }, ratio = spread(live), loose = live.filter(u => u.loose), gap = spread(loose), adds = opts.type === 'counter' || (low ? !!opts.counts : D.kind === 'queue'); if (low && opts.middle) fail('「每分鐘最高的單位」只能用在太高的方向。太低的時候，請另外給中間一層自己的線。');
    if (!low && D.kind === 'queue' && gap >= SET.scaleGap && !opts.sameLimit) fail(`各單位的 Queue 量差很多：沒有自己極限的 ${loose.length} 個單位裡，平均最大的是最小的 ${f1(gap)} 倍，可是共用一個極限（${loose[0].limit}）。量小的單位永遠碰不到那條線，會漏掉。請給每個單位自己的極限。如果極限真的都一樣，${opts.page ? '請勾「每個單位的極限真的一樣」' : '請加 --same-limit'}再跑一次。`);
    if (ratio >= SET.scaleGap) N('scale', { ratio });
    /* 中間那一層 */
    const mids = [], how = {}, kidsOf = key => fine.filter(u => parentKey(u) === key), limitUp = (u, kids, k, sp) => { const v = specFor(sp && sp.map ? sp : null, u, levels, units, '極限'); if (v !== null) { u[k + 'Own'] = true; return v; } const l = kids.map(q => q[k]).filter(q => q !== null && q !== undefined); if (!sp) return null; if (adds) return l.length ? l.length < kids.length ? null : { sum: sum(l) } : sp.map ? null : sp.all; return !sp.map ? sp.all : l.length && l.every(q => q === l[0]) ? l[0] : null; };
    if (levels.length > 1) { const keys = [...new Set(fine.map(parentKey).filter(Boolean).concat(gave.map(u => JSON.stringify(u.path))))].sort((p, q) => byName(p, q)), cannot = [];
      for (const key of keys) { const kids = kidsOf(key), on = kids.filter(u => !u.out); let u = gave.find(q => JSON.stringify(q.path) === key); if (u && u.out) { mids.push(u); continue; }
        if (!u) { const path = JSON.parse(key); u = { path, depth: levels.length - 2, level: 'mid', s: { labels: Object.fromEntries(path.map((v, i) => [levels[i], v]).filter(q => q[1] !== null)) } }; u.id = 'mid' + key; if (path[path.length - 1] === null) continue; if (!adds && opts.middle !== 'max') { cannot.push(u); continue; } if (!on.length) { mids.push(u); units.push(u); drop(u, '底下沒有一個單位有資料。'); continue; } u.how = adds ? 'sum' : 'max'; u.partial = kids.length - on.length; u.series = build(on, u.how); units.push(u); if (!u.series) { mids.push(u); drop(u, '底下的單位，資料的時間沒有重疊。'); continue; } } else u.how = 'given';
        mids.push(u); const b = u.how === 'given' ? kids : on; ['limit', 'thr'].forEach(k => { let v = limitUp(u, b, k, k === 'limit' ? spec : tSpec); if (v && v.sum) { u[k + 'Sum'] = true; v = nice(v.sum); } u[k] = v; }); if (spec && u.limit === null) drop(u, adds ? '沒有給它的極限，底下又有單位沒給極限，加不出來。' : '沒有給它的極限，底下各單位的極限又不一樣。'); else if (tSpec && u.thr === null) drop(u, adds ? '沒有給它線上的門檻，底下又有單位沒給，加不出來。' : '沒有給它線上的門檻，底下各單位的又不一樣。'); if (!u.out) how[u.how] = (how[u.how] || 0) + 1; }
      sift(mids.filter(u => u.how !== 'given' && !u.out)); if (cannot.length) N('cannot', { n: cannot.length }); }
    if (spec && spec.map) { const no = spec.map.filter(q => !spec.used.has(q)); if (no.length) N('unusedLimit', { keys: no.map(q => q.k) }); }
    const flip = levels.slice(1).filter((k, i) => { const a = {}, l = raw.filter(s => given(s.labels[levels[i]]) && given(s.labels[k])); l.forEach(s => { (a[s.labels[levels[i]]] || (a[s.labels[levels[i]]] = new Set())).add(s.labels[k]); }); const v = Object.values(a); return v.length > new Set(l.map(s => s.labels[k])).size && v.every(q => q.size === 1); }); if (flip.length) N('flip');
    /* 代號：上一層 A、B…，底下 A1、A2…。沒有上一層標籤的，排在最後面自成一組 */
    const gk = [...new Set(units.map(u => u.level === 'mid' ? JSON.stringify(u.path) : parentKey(u) || ''))].sort((p, q) => (p === '') - (q === '') || byName(p, q)), cnt = {}; gk.forEach((k, i) => { cnt[k] = [letters(i), 0]; }); units.sort((p, q) => (p.level === 'mid') - (q.level === 'mid') || 0); units.forEach(u => { const g = cnt[u.level === 'mid' ? JSON.stringify(u.path) : parentKey(u) || '']; u.group = g[0]; u.code = u.level === 'mid' ? g[0] : g[0] + (++g[1]); });
    const topOf = u => u.path.length > 1 ? JSON.stringify(u.path.slice(0, -1)) : '';
    /* 事故和標記分給單位 */
    const inc = B.parseIncidents(opts.incidents, tz), it = tagsOf(opts.incidents, '事故檔', ['noticed', 'end', 'start', 'note'], levels), marks = B.parseLabels(opts.labels, tz), mt = tagsOf(opts.labels, '標記檔', ['start', 'end', 'label', 'note'], levels), share = (rec, tags, field, what) => rec.forEach((r, i) => { r.no = i + 1; if (tags[i].every(v => v === null)) fail(`${what}第 ${i + 1} 筆沒有寫是哪個單位。好幾個單位一起看的時候，每一筆至少要有一個層級的欄位：${levels.join('、')}。只知道上層也可以，就算在底下每一個單位上。`);
      const b = belongs(tags[i], units, levels), last = tags[i][levels.length - 1]; r.tag = tags[i]; if (last !== null && b.fine.length > 1) fail(`${what}第 ${i + 1} 筆的「${last}」對到 ${b.fine.length} 個單位。請把上層的標籤也寫上。`); r.fine = b.fine.map(u => u.code); r.mid = b.mid.map(u => u.code); r.wide = last === null; b.fine.concat(b.mid).forEach(u => (u[field] || (u[field] = [])).push(r)); });
    share(inc, it, 'inc', '事故檔'); share(marks, mt, 'marks', '標記檔');
    /* 每個單位各自算。菜單另外一起算 */
    const run = units.filter(u => !u.out), above = []; let done = 0; for (const u of run) { const o = Object.assign({}, D, { limit: u.limit === null ? undefined : u.limit, warn: undefined, menu: false, sim: undefined, incidents: u.inc || [], labels: u.marks || [], currentAlert: a ? { thr: u.thr, forMin: +a.forMin } : undefined }); let r = null; try { r = yield* analyseGen(E, u.series, o); } catch (e) { if (!e.friendly) throw e; drop(u, e.message); } if (r && r.refused) { drop(u, r.suitability.reason); r = null; } if (r) { u.res = r; u.main = r.sets.find(s => s.id === 'current') || r.sets.find(s => s.id === 'suggest'); u.now = r.sets.find(s => s.id === 'baseline') || r.sets.find(s => s.id === 'line'); u.above = aboveOf(E, r.cx, low); r.cx.memo = {}; } yield ['unit', ++done, run.length]; }
    live = fine.filter(u => u.res); const liveMid = mids.filter(u => u.res); if (!live.length) fail('沒有一個單位算得出成績。' + out.slice(0, 3).map(u => `\n  ${sayPath(levels, u)}：${u.out}`).join(''));
    const t0 = Math.min(...live.concat(liveMid).map(u => u.res.cx.s.t0)), res = { multi: true, levels, direction: low ? 'low' : 'high', kind: low ? 'volume' : D.kind, adds, how, t0, tz: live[0].series.tz, units: live, mids: liveMid, all: units, out, incidents: inc, notes, sameLimit: new Set(live.map(u => u.limit)).size === 1, simLimit: low ? null : E.SC_BY_ID[B.SCENARIO[D.kind]].limit, merged: low ? null : opts.merged[B.SCENARIO[D.kind]], realNow: !!a, match: opts.match || null, warnGiven: given(opts.warn), E };
    alertsOf(res, topOf); res.levelRows = [['fine', live], ['mid', liveMid]].filter(q => q[1].length).map(([id, l]) => levelOf(E, res, id, l)); res.odd = oddDays(res); res.short = live.concat(liveMid).filter(u => u.res.basis.days < SET.shortDays - 1 / 24);
    res.menu = low || opts.menu === false ? null : yield* menuGen(E, res, { table: opts.sim, keepMissed: opts.simMissed }); return res;
  }

  /* 每分鐘：0 沒資料或沒有平常可比，1 沒有特別高，2 高出自己的平常 2 個 sigma（貼地看低的） */
  function aboveOf(E, cx, low) { const p = { winMin: 3, base: cx.basis.base }, z = E.util.sigmaOf(sigmaSc(cx, { method: 'sigma_nojump', params: p }), cx.x, p).z, o = new Uint8Array(cx.n); for (let i = cx.from; i < cx.n; i++) if (cx.scorable[i] && z[i] === z[i]) o[i] = (low ? -z[i] : z[i]) > SET.above ? 2 : 1; return o; }
  const minOf = (res, t) => Math.round((t - res.t0) / 60), pad = v => String(v).padStart(2, '0');
  const when = (res, m) => ({ minute: m, day: Math.floor(m / DAY) + 1, clock: pad(Math.floor(m % DAY / 60)) + ':' + pad(m % 60), local: B.local({ t0: res.t0, tz: res.tz }, m) });

  /* 全部的告警，每一次附上「同一個上層底下，另外有幾個單位也比自己的平常高」 */
  function alertsOf(res, topOf) {
    const list = []; [['fine', res.units, parentKey], ['mid', res.mids, topOf]].forEach(([level, units, up]) => units.forEach(u => { const cx = u.res.cx, sib = units.filter(q => q !== u && up(q) === up(u)); u.siblings = sib.length;
      u.main.ev.engine.episodes.forEach(e => { let n = 0, m = 0; const t = cx.s.t0 + e.start * 60; sib.forEach(q => { const i = (t - q.res.cx.s.t0) / 60, v = i >= 0 && i < q.res.cx.n ? q.above[i] : 0; if (v) { m++; if (v === 2) n++; } }); const a = u.main.ev.alerts.find(q => q.start.minute === e.start); list.push({ unit: u, level, start: when(res, minOf(res, t)), durationMin: e.end - e.start, no: e.kind === 'hit' ? cx.incidents[e.inc].no : null, counted: e.kind === 'fa' && !!a && a.counted, label: a ? a.label : null, also: n, of: m }); }); }));
    list.sort((p, q) => p.start.minute - q.start.minute || (p.level === 'mid') - (q.level === 'mid') || byName(p.unit.code, q.unit.code)); res.alerts = list;
    const g = {}; list.filter(q => q.level === 'fine').forEach(q => { (g[q.unit.group] || (g[q.unit.group] = [])).push([q.start.minute, q.start.minute + q.durationMin]); }); let items = 0; Object.values(g).forEach(l => { let e = -1; l.forEach(([s, t]) => { if (s > e) { items++; e = t; } else if (t > e) e = t; }); }); res.bundle = { alerts: list.filter(q => q.level === 'fine').length, items };
  }

  /* 碰巧：這個單位在別的時間多常叫，照這個頻率，它在「算提早」的那段時間裡隨便叫也會中的機率。公式在 core.js 的 chanceOf。
   * 一件事故算在好幾個單位上時，有一個碰巧就中，所以合起來是 1 − Π(1 − p) */
  const luckOf = (u, s, no) => { const cx = u.res.cx, q = chanceOf(cx, outside(cx, s.ev.iv), cx.incidents.find(c => c.no === no)); return q ? q.p : 0; };
  /* 開始往回看到發現之間：全部幾分鐘、沒資料的幾分鐘、不能判斷的幾分鐘（沒資料，或沒有「平常」可比） */
  function blindOf(u, no) { const cx = u.res.cx, c = cx.incidents.find(q => q.no === no); let len = 0, miss = 0, off = 0; for (let i = Math.max(0, c.onset), e = Math.min(cx.n - 1, c.impact < 0 ? c.end : c.impact); i <= e; i++) { len++; if (cx.s.miss[i]) miss++; if (!cx.scorable[i]) off++; } return { len: Math.max(1, len), miss, off }; }
  /* 一層的成績。一件事故可能在好幾個單位上：有一個叫了就算有叫到，最早的那個算提早 */
  function perIncident(res, units, id) {
    return res.incidents.map(r => { const l = []; units.forEach(u => { const s = u.res.sets.find(q => q.id === id) || (id === 'main' ? u.main : id === 'now' ? u.now : null), i = s && s.ev.incidents.find(q => q.no === r.no); if (i) l.push(Object.assign(blindOf(u, i.no), { u, i, p: luckOf(u, s, i.no) }, { at: i.firstAlert ? minOf(res, u.res.cx.s.t0 + i.firstAlert.minute * 60) : null, seen: i.noticed ? minOf(res, u.res.cx.s.t0 + i.noticed.minute * 60) : null })); }); if (!l.length) return null;
      const hit = l.filter(q => q.i.caught).sort((a, b) => a.at - b.at), f = hit[0]; return { no: r.no, on: l.length, wide: r.wide, chance: 1 - l.reduce((a, q) => a * (1 - q.p), 1), noData: l.filter(q => q.miss * 2 >= q.len).length, blind: l.filter(q => q.off * 2 >= q.len).length, off: l.length === 1 ? l[0].off : null, caught: hit.length > 0, early: l.some(q => q.i.early), lit: !hit.length && l.some(q => q.i.lit), lead: f ? f.i.lead : null, first: f ? when(res, f.at) : null, unit: f ? f.u : null, alerted: hit.length, noticed: l[0].seen === null ? null : when(res, l[0].seen) }; }).filter(Boolean);
  }
  const SETS = [['main', null], ['previous', 'previous'], ['now', null]];
  function levelOf(E, res, id, units) {
    const T = units.map(u => u.res.regime ? u.res.regime.traits : B.traits(u.res.cx.s, u.limit)), noise = T.map(t => t.noise).filter(v => v !== null), ref = res.kind !== 'volume' ? simRefs(E, res.kind).rows.find(r => r.id === 'noisy').t.noise : null, zero = T.filter(t => t.median === 0).length, loudU = ref ? units.filter((u, i) => T[i].median === 0 || T[i].noise > ref * SET.noisy) : [], loud = ref ? noise.filter(v => v > ref * SET.noisy).length : null, rows = SETS.filter(([s]) => units.some(u => s === 'main' ? u.main : s === 'now' ? u.now : u.res.sets.some(q => q.id === 'previous'))).map(([s]) => { const get = u => s === 'main' ? u.main : s === 'now' ? u.now : u.res.sets.find(q => q.id === s), l = units.map(u => get(u).ev), per = l.map(e => e.per14d), inc = perIncident(res, units, s); return { set: s, name: id === 'mid' && s === 'now' && res.realNow && units.some(u => !u.thrOwn) ? `現在的門檻${units.some(u => u.thrSum) ? '加起來' : '套在這一層'}（線上沒有這條，只供對照）` : get(units[0]).name, luck: sum(inc.map(q => q.chance)), fa: sum(l.map(e => e.fa)), per14d: tidy(sum(per)), min: Math.min(...per), mid: mid(per), max: Math.max(...per), n: inc.length, caught: inc.filter(q => q.caught).length, early: inc.filter(q => q.early).length, incidents: inc }; });
    return { id, n: units.length, noise: noise.length ? [Math.min(...noise), mid(noise), Math.max(...noise)] : null, ref, loud, zero, bad: loudU.map(u => u.code), rows };
  }

  /* 整天的水位和同類的日子（平日比平日、週末比週末）差很多，而且過半的單位都這樣：可能是假日，或那天本來就怪 */
  function oddDays(res) {
    const by = {}; let base = 0; res.units.forEach(u => { const s = u.res.cx.s, w = ((s.t0 / 60 + s.tz) % DAY + DAY) % DAY, first = Math.floor((s.t0 / 60 + s.tz) / DAY), days = {}; for (let a = -w, d = first; a < s.n; a += DAY, d++) { const v = []; for (let i = Math.max(0, a); i < Math.min(s.n, a + DAY); i++) if (!s.miss[i]) v.push(s.x[i]); if (v.length < 1200) continue; const x0 = s.t0 + a * 60, x1 = x0 + DAY * 60; if ((u.inc || []).some(q => { const p = q.noticed === null ? q.start : q.noticed; return (q.start || p - u.res.lookbackMin * 60) < x1 && (q.end || p + 3600) > x0; })) continue; v.sort((p, q) => p - q); days[d] = v[v.length >> 1]; }
      const cls = d => { const q = ((+d + 4) % 7 + 7) % 7; return q === 0 || q === 6; }, ks = Object.keys(days); if (!ks.length) return; base++; ks.forEach(d => { const o = ks.filter(q => q !== d && cls(q) === cls(d)).map(q => days[q]), m = mid(o); if (o.length < 2 || !(m > 0)) return; (by[d] || (by[d] = [])).push(days[d] / m); }); });
    const last = Math.max(...Object.keys(by).map(Number), 0); return Object.keys(by).filter(d => +d < last && by[d].filter(r => r < 1 - SET.odd || r > 1 / (1 - SET.odd)).length * 2 > base).map(d => { const m = Math.max(0, Math.round(+d * DAY - res.tz - res.t0 / 60)); return { day: Math.floor(m / DAY) + 1, date: B.local({ t0: res.t0, tz: res.tz }, m + (Math.round(+d * DAY - res.tz - res.t0 / 60) < 0 ? 0 : 60)).slice(0, 10), ratio: mid(by[d]) }; });
  }

  /* ================= 6. 共用的菜單 ================= */
  /* 候選和 core.js 的菜單一樣（B.GRID）。每一組規則套到最細那一層的每一個單位，跟極限有關的線照各自的極限換算，再把次數加起來。
   * 模擬裡提早幾成：每個單位看自己最像的那一種模擬資料，再取平均 */
  function* menuGen(E, res, o) {
    const kind = res.kind, G = B.GRID[kind], simLimit = res.simLimit, sim = B.simTable(kind, o.table), units = res.units, J = res.levelRows[0].rows[0].incidents.map(q => q.no), gap = E.MERGE_MIN, relOf = G.map(p => (E.METHODS[p.method].params || []).filter(d => d.rel === 'limit').map(d => d.k)), dims = G.map(p => Object.keys(p.dims)), total = G.reduce((a, p) => a + B.combosOf([p]).length, 0) * units.length;
    const ruleOf = (i, sv, limit, base) => { const k = limit / simLimit, p = Object.assign({}, G[i].fixed); dims[i].forEach((q, d) => { p[q] = k !== 1 && relOf[i].includes(q) ? nice(sv[d] * k) : sv[d]; }); if (p.base) p.base = base; return { method: G[i].method, params: p }; };
    const svs = G.map(p => B.combosOf([p]).map(c => c[0])), combos = B.combosOf(G), n = combos.length, fa = new Float64Array(n), lo = new Float64Array(n).fill(Infinity), hi = new Float64Array(n), early = J.map(() => new Uint8Array(n)), caught = J.map(() => new Uint8Array(n)), alerted = J.map(() => new Uint8Array(n)), hazard = J.map(() => new Float64Array(n)); let done = 0;
    for (const u of units) { const cx = u.res.cx, base = cx.basis.base, parts = []; for (let i = 0; i < G.length; i++) { const l = []; for (const sv of svs[i]) { l.push(quick(cx, ruleOf(i, sv, u.limit, base))); if (++done % 8 === 0) yield ['try', done, total]; } parts.push(l); } let id = 0; const net = quick(cx, netRule(E, u.limit)), no = cx.incidents.map(c => J.indexOf(c.no)), rate = cx.incidents.map(c => { const q = chanceOf(cx, 1, c); return q && cx.outMin ? q.windowMin / cx.outMin : 0; }), k14 = 14 / cx.scoreDays;
      const go = (i, iv) => { if (i < parts.length) { for (const q of parts[i]) go(i + 1, B.union(iv, q, gap)); return; } const z = B.fast(cx, iv), v = z.fa * k14; fa[id] += v; if (v < lo[id]) lo[id] = v; if (v > hi[id]) hi[id] = v; const nOut = no.length ? outside(cx, iv) : 0; for (let q = 0; q < no.length; q++) { const j = no[q], f = z.first[q]; hazard[j][id] += nOut * rate[q]; if (f >= 0) { alerted[j][id] = caught[j][id] = 1; if (cx.incidents[q].impact >= 0 && cx.incidents[q].impact - f >= cx.minLead) early[j][id] = 1; } else if (z.lit[q]) alerted[j][id] = 1; } id++; };
      for (const q of parts[0]) { go(1, B.union(net, q, gap)); if (id % 500 < 60) yield ['try', done, total]; } cx.memo = {}; cx.lanes = null; yield ['try', done, total]; }
    /* 新做法在格子裡的哪裡 */
    const net1 = ruleKey(netRule(E, simLimit)), cur = res.merged.filter(r => E.tierOf(r) === 'page' && ruleKey(r) !== net1).map(ruleKey), at = cur.length === G.length ? svs.map((l, i) => l.find(sv => ruleKey(ruleOf(i, sv, simLimit, 'med3')) === cur[i])) : [], known = at.length > 0 && at.every(Boolean), steps = known ? combos.map(c => sum(c.map((sv, i) => sum(sv.map((v, d) => Math.abs(G[i].dims[dims[i][d]].indexOf(v) - G[i].dims[dims[i][d]].indexOf(at[i][d]))))))) : null;
    const regs = {}; units.forEach(u => { const r = u.res.regime.closest.id; regs[r] = (regs[r] || 0) + 1; }); const R = Object.entries(regs), count = (l, i) => sum(l.map(q => q[i])), cands = combos.map((c, i) => { const s = sim ? R.map(([r, w]) => [sim.of(c, r), w]) : null, ok = s && s.every(q => q[0]); return { id: i, fa: tidy(fa[i]), lo: lo[i], hi: hi[i], early: count(early, i), caught: count(caught, i), alerted: count(alerted, i), sim: ok ? sum(s.map(([q, w]) => q.early * w)) / units.length : null, simFa: ok ? sum(s.map(([q, w]) => q.fa * w)) / units.length : null, simMiss: ok ? sum(s.map(([q]) => q.missed)) : null, steps: steps ? steps[i] : 0 }; }); yield ['sort', 1, 2];
    const axis = sim ? 'sim' : J.length ? 'real' : 'none', near = (a, b) => a.steps - b.steps || a.id - b.id, tie = axis === 'sim' ? (a, b) => a.simFa - b.simFa || near(a, b) : (a, b) => near(a, b); cands.forEach(c => { c.gain = axis === 'sim' ? tidy(c.sim) : axis === 'real' ? c.early : 0; });
    const okay = o.keepMissed ? cands : cands.filter(c => !c.simMiss), line = thin(frontier(okay, tie), 8), mine = known ? cands.find(c => c.steps === 0) : null;
    const base0 = ['med3', 'w1', 'd1'].find(b => units.some(u => u.res.basis.base === b)), rulesFor = (c, limit, base) => [netRule(E, limit)].concat(combos[c.id].map((sv, i) => ruleOf(i, sv, limit, base))), row = (tag, c) => { return { tag, cand: c, rules: rulesFor(c, simLimit, base0), per14d: c.fa, min: c.lo, max: c.hi, midPer14d: res.mids.length ? tidy(midFa.get(c.id)) : null, caught: c.caught, early: c.early, alerted: c.alerted, luck: sum(hazard.map(h => 1 - Math.exp(-h[c.id]))), tied: c.tied, sim: c.sim === null ? null : { early: c.sim, n: sim.n, per14d: c.simFa, missed: c.simMiss }, isCurrent: !!mine && c.id === mine.id }; };
    let picks = null, least = null, tied = [], stay = false; const midFa = new Map();
    if (J.length) { const better = (a, b) => a.early - b.early || a.alerted - b.alerted, best = okay.reduce((a, c) => !a || better(c, a) > 0 ? c : a, null); tied = best ? okay.filter(c => better(c, best) === 0) : []; least = tied.reduce((a, c) => !a || c.fa < a.fa || (c.fa === a.fa && tie(c, a) < 0) ? c : a, null); stay = !!least && !!mine && better(best, mine) <= 0; }
    const need = [...new Set(line.map(c => c.id).concat(mine ? mine.id : [], least ? least.id : []))]; need.forEach(i => midFa.set(i, 0)); let at2 = 0;
    for (const u of res.mids) { const cx = u.res.cx; for (const i of need) { const z = B.fast(cx, rulesFor(cands[i], u.limit, cx.basis.base).reduce((a, r) => B.union(a, quick(cx, r), gap), [])); midFa.set(i, midFa.get(i) + z.fa * 14 / cx.scoreDays); yield ['sort', 1 + (at2 += 1 / need.length) / res.mids.length, 2]; } cx.memo = {}; cx.lanes = null; }
    const rows = line.map((c, i) => row('ABCDEFGH'[i], c)), current = mine ? row('新做法', mine) : null; if (least) picks = [Object.assign(row('P1', least), { tied: tied.length }), Object.assign(row('P2', stay ? mine : least), { stay })];
    yield ['sort', 2, 2]; return { axis, tried: n, units: units.length, leftOut: cands.length - okay.length, included: !!o.keepMissed, missed: cands.filter(c => c.simMiss).length, n: J.length, rows, current, picks, regimes: R.map(([r, w]) => [E.REGIMES.find(q => q.id === r).name, w]), simN: sim ? sim.n : null, base0, rulesFor };
  }

  const analyse = (E, texts, opts) => drain(gen(E, texts, opts));
  const STAGE = { read: [0, 0.12, '讀資料'], norm: [0.12, 0.2, '換成每分鐘一個數字'], look: [0.2, 0.2, '看資料像哪一種'], unit: [0.2, 0.4, '一個一個單位算'], try: [0.4, 0.98, '試共用的規則'], sort: [0.98, 1, '排菜單'] };
  function analyseAsync(E, texts, opts, onProgress) { // 切成小段，中間讓瀏覽器喘口氣
    const later = opts.defer || (f => setTimeout(f, 0)), ms = opts.sliceMs || 25; let at = 0; return new Promise((ok, no) => { const g = gen(E, texts, opts), step = () => { try { const t = Date.now(); let r, seen = null; do { r = g.next(); if (r.done) { if (onProgress) onProgress({ fraction: 1, text: '好了' }); ok(r.value); return; } if (STAGE[r.value[0]]) seen = r.value; } while (Date.now() - t < ms); if (seen && onProgress) { const q = STAGE[seen[0]]; at = Math.max(at, q[0] + (q[1] - q[0]) * Math.min(1, seen[1] / seen[2])); onProgress({ fraction: at, text: q[2] + (seen[0] === 'unit' ? `（${seen[1]}/${seen[2]}）` : '') }); } later(step); } catch (e) { no(e); } }; step(); });
  }

  /* ================= 7. 報告 ================= */
  const LEVEL = { fine: '細的一層', mid: '中間一層' }, minutes = l => leadWord(l);
  const say = (res, rules, L) => rules.map(r => B.sayRule(r, { pctOf: L || 'hide' })).join('；或 ');
  const curRules = res => res.kind === 'volume' ? res.units[0].main.ev.rules : B.fitRules(res.E, res.merged, res.kind, res.simLimit, res.menu ? res.menu.base0 : ['med3', 'w1', 'd1'].find(b => res.units.some(u => u.res.basis.base === b))).filter(r => res.E.tierOf(r) === 'page');
  const noisePct = v => v === null ? '—' : (v * 100).toFixed(v < 0.1 ? 1 : 0) + '%', per3 = r => `${f1(r.min)}／${f1(r.mid)}／${f1(r.max)}`;
  const HOW = { sum: '底下的單位加起來', max: '每分鐘最高的那個單位（不是平均，也不是整體的數字）', given: '你給的' };
  /* 一塊一塊，格式和 core.js 的 report 一樣。o.inside：給自己看，有標籤和當地時間。o.page：給頁面用，不寫 --選項 */
  function report(res, o) {
    o = o || {}; const inside = !!o.inside, out = [], H = (id, h) => out.push({ h, level: 3, id }), P = (...a) => a.forEach(v => out.push(typeof v === 'string' ? { p: v } : v)), T = (name, head, rows) => ({ table: name, head, rows }), nm = u => inside ? `${u.code}（${u.path[u.depth]}）` : u.code, lv = id => LEVEL[id] + (inside ? `（${res.levels[id === 'fine' ? res.levels.length - 1 : res.levels.length - 2]}）` : ''), time = w => !w ? '—' : inside ? w.local : `第 ${w.day} 天 ${w.clock}`, low = res.kind === 'volume', cell = (a, n) => n ? `${a}/${n}` : '—', F = res.levelRows[0], M = res.levelRows[1], state = q => q.on > 1 ? !q.caught && q.blind ? `（其中 ${q.blind} 個單位那時不能判斷）` : '' : q.off === null || q.off === undefined || !q.off ? '' : `（有 ${q.off} 分鐘不能判斷）`, full = q => !q.caught && !q.lit && q.blind === q.on ? q.noData === q.on ? '那時沒資料' : '那時沒有「平常」可比' : minutes(q) + (q.early || !q.caught || q.lead === null ? '' : '（不算提早）') + state(q), many = l => l.length > 12 ? l.slice(0, 12).join('、') + `…（共 ${l.length} 個）` : l.join('、'), note = id => res.notes.find(q => q.id === id);
    out.push({ h: `${o.name ? '線 ' + o.name + '：' : ''}${B.KIND_NAME[res.kind]}，好幾個單位一起看`, level: 2, id: 'top' });
    /* 提醒 */
    const warn = [], sib = {}; res.units.forEach(u => { sib[u.group] = (sib[u.group] || 0) + 1; }); warn.push('單位＝一條線。每個單位只跟自己的平常比；規則共用一組。' + (inside ? '代號是工具編的：上一層 A、B，底下 A1、A2。' : ''));
    res.out.forEach((u, i) => { if (i < 12) warn.push(`**沒算 ${nm(u)}：${inside ? u.out : u.out.replace(/「[^」]*」/g, '')}**`); }); if (res.out.length > 12) warn.push(`**另外還有 ${res.out.length - 12} 個單位沒算${inside ? '，在 result.json 裡' : ''}。**`);
    const D = res.units.concat(res.mids), iv = res.units.map(u => u.res.data.intervalSec), gone = res.units.filter(u => u.res.data.missing).sort((a, b) => b.res.data.missing - a.res.data.missing), mg = res.mids.filter(u => u.res.data.missingInScore + u.res.data.noRef); warn.push(`抓資料的間隔：${Math.min(...iv) === Math.max(...iv) ? `${f1(iv[0])} 秒` : `${f1(Math.min(...iv))} 到 ${f1(Math.max(...iv))} 秒`}。缺太久、當成不知道的：` + (gone.length ? `${gone.length} 個單位有，共 ${sum(gone.map(u => u.res.data.missing))} 分鐘：${many(gone.map(u => `${nm(u)} ${u.res.data.missing}`))}。` : '沒有。'));
    if (mg.length) warn.push(`**中間一層，打分數的時間裡不能判斷的分鐘：${many(mg.map(u => `${nm(u)} ${u.res.data.missingInScore + u.res.data.noRef}`))}。${res.how.sum ? '底下只要有一個單位缺資料，中間一層那幾分鐘就看不到；剛好那時出事，也不會叫。' : ''}**`);
    const lost = []; res.levelRows.forEach(l => l.rows[0].incidents.forEach(q => { if (q.blind && !q.caught && !q.lit) lost.push(`事故 #${q.no} 在${LEVEL[l.id]}${q.blind < q.on ? `有 ${q.blind} 個單位` : ''}那時不能判斷`); })); if (lost.length) warn.push(`**${many(lost)}。沒資料，或沒有「平常」可比，不能說是「沒叫」。**`);
    const short = res.short; if (short.length) { const all = short.length === res.units.length + res.mids.length; warn.push(`**${all ? '資料' : many(short.map(nm)) + ' 的資料'}不到 ${SET.shortDays} 天，「平常」只能跟上週或昨天比。上週同一個時段也出過事的話，這次多半會晚叫；上週是假日的話，誤報會變多。**`); }
    if (res.odd.length) warn.push(`**拿來當「平常」的日子裡，有不尋常的：${res.odd.slice(0, 6).map(d => `第 ${d.day} 天${inside ? `（${d.date}）` : ''}是同類日子的 ${pct0(d.ratio)}`).join('、')}${res.odd.length > 6 ? '…' : ''}。可能是假日，或有沒記到的事故。${res.short.length ? '隔一週的同一天容易亂叫，要分開看。' : '「平常」取三次的中間值，一天怪影響不大；連兩週都怪就會。'}（差 ${pct0(SET.odd)} 以上才寫，這個門檻沒驗證過。）**`);
    if (!low) warn.push(`同一個上層底下，有資料的單位：${many(Object.keys(sib).sort((a, b) => a.length - b.length || byName(a, b)).map(k => `${k} ${sib[k]} 個`))}。`);
    if (M) { const h = Object.keys(res.how); warn.push(`中間一層的線：${h.map(k => `${HOW[k]}${h.length > 1 ? ` ${res.how[k]} 個` : ''}`).join('；')}。` + (res.how.sum ? '每個單位都有資料的分鐘才加。' : '') + (res.mids.some(u => u.limitSum) ? '中間一層沒有另外給極限的，用底下各單位極限的總和。' : '') + (res.mids.some(u => u.partial) ? '有單位沒算的，沒有加進去。' : '')); }
    if (note('flip')) warn.push('**層級的順序好像反了：每個「上層」底下都只有一個值，而且上層的種類比較多。要由粗到細寫。**');
    if (note('cannot')) warn.push(`**中間一層有 ${note('cannot').n} 個沒有算。${low ? `不知道這些數字能不能加：筆數可以，成功率、百分比不行。是筆數的話，${o.page ? '勾「這是筆數，可以加」' : '加 --counts'}。不是的話，` : `${B.KIND_NAME[res.kind]} 不能把底下的單位加起來或平均，那不是真正的數字。`}請另外匯出中間一層自己的線${o.page ? `，一起選進來${low ? '' : '；或勾「用每分鐘最高的單位代替」'}` : `，一起放進 --data${low ? '' : '；或加 --middle max，用每分鐘最高的那個單位代替'}`}。**`);
    if (note('top')) warn.push(`有 ${note('top').n} 條線只有最粗的標籤。那一層只當分組的名字，不偵測。`); if (note('scale')) warn.push(`各單位的量差很多：最大的是最小的 ${f1(note('scale').ratio)} 倍。只看加總，量小的單位出事會被蓋掉。`); if (note('kind')) warn.push(note('kind').text); if (note('unusedLimit')) warn.push(inside ? `極限的對照表裡，這幾個沒有對到單位：${many(note('unusedLimit').keys)}。` : `極限的對照表裡，有 ${note('unusedLimit').keys.length} 個沒有對到單位。`); if (res.warnGiven) warn.push('警戒線（OOC）在好幾個單位一起看時不算。');
    const used = new Set(F.rows[0].incidents.map(q => q.no)), usedM = new Set(M ? M.rows[0].incidents.map(q => q.no) : []); res.incidents.forEach(r => { if (used.has(r.no) || usedM.has(r.no)) return; const u = res.all.filter(q => r.fine.concat(r.mid).includes(q.code)), s = [].concat(...u.filter(q => q.res).map(q => q.res.skipped)).find(q => q.no === r.no); warn.push(`**事故 #${r.no} 沒算：${!u.length ? '標籤對不到任何一個單位' : s ? s.reason : '它的單位沒有算'}。**`); });
    P({ list: warn });
    /* 一層一層 */
    H('levels', '兩層各叫幾次'); const rows = []; res.levelRows.forEach(l => l.rows.forEach(r => rows.push([LEVEL[l.id] + '：' + r.name, l.n, f1(r.per14d), per3(r), cell(r.caught, r.n), cell(r.early, r.n), r.n ? f1(r.luck) : '—']))); P(T('levels', ['哪一層、哪種做法', '幾個單位', '沒有紀錄卻叫了，每 14 天，全部加起來', '每個單位：最少／中間／最多', '有叫到', '提早 15 分鐘以上', '只靠碰巧，大約會提早幾件'], rows));
    P({ list: res.levelRows.map(l => { const bad = (l.loud || 0) + l.zero; return `${lv(l.id)}：${l.n} 個單位，雜訊最小 ${l.noise ? noisePct(l.noise[0]) : '—'}、中間 ${l.noise ? noisePct(l.noise[1]) : '—'}、最大 ${l.noise ? noisePct(l.noise[2]) : '—'}。` + (l.loud === null ? '' : bad ? `其中 ${bad} 個太吵或平常是 0，學不好「平常」：${many(l.bad.map(c => nm(D.find(u => u.code === c && u.level === l.id))))}。` : '沒有一個吵到學不好「平常」。'); }).concat(F.loud === null ? [] : [`雜訊：前後兩分鐘的跳動，是平常水位的幾成。太吵：超過模擬考過最吵那一種（${noisePct(F.ref)}）的 ${SET.noisy} 倍。這個門檻沒驗證過。`]).concat(res.incidents.length ? [`「有叫到」「提早」看事故：一件事故牽涉好幾個單位時，有一個叫了就算。所以單位越多，越容易碰巧叫中。`, '「只靠碰巧」：照每個單位在別的時間多常叫，算它在同樣長的時間裡隨便叫也會中的機率，再把那件事故牽涉的單位合起來。提早的件數和這個數差不多，就等於沒有證據。'] : []).concat(res.realNow || low ? [] : ['「假設的固定門檻」是照極限換算的，想比真的，請' + (o.page ? '填「你們線上的設定」' : '給 --current-thr 和 --current-for') + '。']) });
    /* 同一件事故，兩層比 */
    if (res.incidents.length) { const fi = F.rows[0].incidents, mi = M ? M.rows[0].incidents : [], nos = [...new Set(fi.concat(mi).map(q => q.no))].sort((a, b) => a - b); if (nos.length) { H('incidents', '同一件事故，兩層各自什麼時候叫（' + F.rows[0].name + '）'); P(T('minc', ['事故', '發現的時間', '細的一層：早幾分鐘', '中間一層：早幾分鐘', '細的一層：第一次叫', '中間一層：第一次叫', '細的一層：碰巧的機會', '中間一層：碰巧的機會', '算在幾個單位上'], nos.map(no => { const a = fi.find(q => q.no === no), b = mi.find(q => q.no === no), R = res.incidents.find(q => q.no === no), lvl = (q, l) => q ? full(q) : l.length ? '沒算' : '—', ch = q => q ? pct0(q.chance) : '—', first = q => q && q.first ? `${time(q.first)}，${nm(q.unit)}${q.on > 1 ? `（${q.on} 個單位裡叫了 ${q.alerted} 個）` : ''}` : '—'; return ['#' + no, time((a || b).noticed), lvl(a, R.fine), lvl(b, R.mid), first(a), first(b), ch(a), ch(b), R.wide ? `只標到上層：底下 ${(a || { on: 0 }).on} 個單位，任何一個叫了都算` + (a && a.blind ? `；其中 ${a.blind} 個那時不能判斷` : '') : '1 個']; })), { list: [`沒有紀錄卻叫了，每 14 天：細的一層共 ${f1(F.rows[0].per14d)} 次` + (M ? `，中間一層共 ${f1(M.rows[0].per14d)} 次` : '') + '。', '事故只有上層的標籤時，算在底下每一個單位上；有最細的標籤時，算在那個單位和它的上一層。', M ? '這裡不替你選哪一層。' : ''].filter(Boolean) }); } } else P('**沒有事故紀錄，所以不知道抓不抓得到，只看得到會叫幾次。**');
    /* 菜單 */
    const m = res.menu; if (m) { const sm = q => q ? `${Math.round(q.early / q.n * 100)}%` + (q.missed ? '，有漏' : '') : '', line = (tag, r) => [tag, r.same || say(res, r.rules, res.simLimit), f1(r.per14d), `${f1(r.min)}／${f1(r.max)}`, sm(r.sim), r.midPer14d === null ? '—' : f1(r.midPer14d), cell(r.caught, m.n), cell(r.early, m.n), m.n ? f1(r.luck) : '—'], far = res.units.filter(u => u.res.regime.closest.distance > 1).length, unlike = m.axis === 'sim' && far ? [`**${m.units} 個單位裡，有 ${far} 個和七種模擬資料都不太像（差超過 1 格）。「模擬裡提早」只能當粗略的參考。**`] : [], head = ['點', '規則', '每 14 天叫幾次，全部單位加起來', '單位：最少／最多', '模擬裡提早', '中間一層叫幾次', '真實事故：有叫到', '真實：提早', '真實：只靠碰巧會提早幾件'];
      if (m.picks) { H('picks', m.n < B.DEFAULTS.realMenuMin ? `事故只有 ${m.n} 件，兩種挑法並排` : '兩種挑法並排'); const [p1, p2] = m.picks; P(T('picks', head, [line('P1 抓得一樣多，挑叫最少的', p1), line(p2.stay ? 'P2 沒有更會抓的，留在新做法' : 'P2 有更會抓的，換過去', p2.stay ? p2 : Object.assign({ same: '和 P1 同一組' }, p2))]), ...unlike, { list: [`兩種挑法都看「真實：提早」的件數。只靠碰巧，P1 大約就會提早 ${f1(p1.luck)} 件、P2 ${f1(p2.luck)} 件（共 ${m.n} 件）。件數和碰巧差不多的話，不要照這張表挑。`, `P1：真實事故抓得最多（先看提早幾件，再看有叫到幾件）的有 ${p1.tied.toLocaleString('en-US')} 組同分，挑叫最少的。事故少的時候，叫最少的常常只是比較遲鈍。`, 'P2：除非有別組抓得更多，不然留在新做法。**這是假設，還沒有真實資料證明它比較好。**'] }); }
      H('menu', '共用的菜單：一組規則給全部的單位用'); P(T('mmenu', head, m.rows.map(r => line(r.tag + (r.isCurrent ? '（新做法）' : ''), r)).concat(m.current && !m.rows.some(r => r.isCurrent) ? [line('**新做法**', m.current)] : [])));
      P('**這張表是在同一份資料上挑、同一份資料上算的，會偏樂觀。**', ...unlike, { list: [`試了 ${m.tried.toLocaleString('en-US')} 組，每一組都套到細的一層 ${m.units} 個單位。` + (m.leftOut ? `有 ${m.leftOut.toLocaleString('en-US')} 組沒放進來比：在模擬裡，它們有事故從頭到尾沒叫。` : ''), m.axis === 'sim' ? `怎麼排：越往下，叫得越多，模擬裡也提早得越多。真實事故只列出來當證據，不拿來排，也不拿來篩。` : '沒有模擬成績表，' + (m.axis === 'real' ? '改照真實事故排。' : '只列得出叫最少的那一組。'), m.axis === 'sim' ? `「模擬裡提早」：每個單位看自己最像的那一種模擬資料，再取平均。這次是${m.regimes.map(([r, w]) => `「${r}」${w} 個`).join('、')}。` : '', '跟極限有關的線，照每個單位自己的極限換算。'].filter(Boolean) }); }
    /* 每個單位 */
    H('units', '每個單位'); const uName = low ? '貼地建議' : '新做法', unitInc = (u, s) => { const l = s.ev.incidents.map(q => { const b = blindOf(u, q.no); return [q.no, full({ caught: q.caught, lit: q.lit, lead: q.lead, early: q.early, on: 1, blind: b.off * 2 >= b.len ? 1 : 0, noData: b.miss * 2 >= b.len ? 1 : 0, off: b.off })]; }).concat(u.res.skipped.map(q => [q.no, '沒算'])).sort((a, b) => a[0] - b[0]); return l.length ? l.map(q => `#${q[0]} ${q[1]}`).join('、') : '—'; }, unitRow = u => { const g = u.res.regime, d = u.res.data; return [nm(u), (inside && u.limit !== null ? `極限 ${u.limit}${u.limitSum ? '（加總）' : ''}；` : '') + LEVEL[u.level], noisePct(g ? g.traits.noise : B.traits(u.res.cx.s, u.limit).noise), f1(u.main.ev.per14d), u.now ? f1(u.now.ev.per14d) : '—', g ? `${g.closest.name}，差 ${f1(g.closest.distance)} 格` : '—', unitInc(u, u.main), u.now ? unitInc(u, u.now) : '—', `${f1(d.days)} 天，每 ${f1(d.intervalSec)} 秒一點，缺 ${d.missing} 分鐘` + (d.noRef ? `，另有 ${d.noRef} 分鐘沒有「平常」可比` : '')]; };
    P(T('units', ['單位', '哪一層', '雜訊', uName + '，每 14 天', '現在的做法，每 14 天', '最像哪種模擬資料', uName + '：每件早幾分鐘', '現在的做法：每件早幾分鐘', '資料'], res.units.concat(res.mids).map(unitRow)));
    /* 一起還是單獨 */
    H('together', '每一次叫的時候，旁邊的單位也怪嗎'); const A = res.alerts, half = A.filter(q => q.of && q.also * 2 > q.of).length, most = o.maxAlerts || 40; P({ list: [`共叫 ${A.length} 次，其中 ${half} 次有過半的旁邊單位也比平常${low ? '低' : '高'}。只是資訊，不會因此不叫。`, `「也比平常${low ? '低' : '高'}」：那一分鐘，3 分鐘平均${low ? '低於' : '高出'}自己的平常 ${SET.above} 個 sigma 以上（sigma＝這條線最近 3 天自己抖多大）。只數同一個上層底下、當時有資料的單位。這個門檻沒驗證過。`, `粗估：細的一層叫 ${res.bundle.alerts} 次。同一個上層、時間重疊的併成一則來看，是 ${res.bundle.items} 則。真的通知工具會因為設定而不同，而且每多一個單位出事，都一定要再響一次。`] });
    if (A.length) P(T('together', ['#', '哪個單位', '開始', '旁邊的單位', '亮多久（分）', '對到什麼'], A.slice(0, most).map((q, i) => [i + 1, nm(q.unit), time(q.start), q.of ? `${q.of} 個裡 ${q.also} 個` : '沒有別的可比', q.durationMin, q.no ? '事故 #' + q.no : q.label === 'problem' ? '標記：真的有問題' : q.label === 'fine' ? '標記：真的沒事' : q.counted ? '沒有事故紀錄' : '沒有「平常」可比，不算次數']))); if (A.length > most) out.push({ p: `還有 ${A.length - most} 次沒列${inside ? '，全部在 result.json' : ''}。`, more: true });
    H('off', '這裡故意沒做的'); P({ list: ['拿單位跟旁邊的單位比的規則：旁邊不到 6 個時，會一直亂叫。', '「大家一起升高就當作正常」：不做。那可能就是真的事故。', '缺的那幾週拿旁邊的單位來補、叫人和通知分兩級：還沒有定論。', `單一單位的圖、標記按鈕：請${o.page ? '在上面的選單選一條線' : '用 --match 挑一個單位，不寫 --levels'}，單獨看。`] }); return out;
  }
  const render = (res, o) => report(res, o).map(b => (b.h ? '#'.repeat(b.level) + ' ' + b.h : b.table ? table(b.head, b.rows) : b.list ? b.list.map(l => '- ' + l).join('\n') : b.p) + '\n').join('\n');
  const HEAD = ['# 真實資料回測摘要', '', '只有數字和規則，沒有指標名稱、標籤、原始資料、日期。單位只寫代號：上一層 A、B，底下 A1、A2。「第幾天幾點」從資料的第一分鐘算起，不是真的時刻。線都寫成極限的百分之幾。', ''];
  /* list 可以混著單條線的結果。回傳 { data, markdown }，和 B.summary 一樣 */
  function summary(list, picks) {
    const l = Array.isArray(list) ? list : [list], nm = i => letters(i), one = l.length === 1, body = l.map((r, i) => r.multi ? render(r, { name: one ? '' : nm(i) }) : B.render(r, { name: nm(i), pick: picks && picks[i] }));
    return { data: { note: '只有數字和規則。沒有指標名稱、標籤、原始資料、日期。', series: l.map((r, i) => r.multi ? { series: nm(i), multi: true, kind: r.kind, direction: r.direction, report: report(r, {}).filter(b => !b.more) } : B.summary(r, picks && [picks[i]]).data.series[0]) }, markdown: HEAD.concat(body).join('\n').trimEnd() + '\n' };
  }
  /* 留在本機的 result.json：代號對照、每個單位和單獨跑一樣的完整結果 */
  function toJson(res) {
    const w = q => q && Object.assign({}, q, { unit: q.unit ? q.unit.code : undefined }), r = q => Object.assign({}, q, { cand: undefined });
    return { multi: true, kind: res.kind, direction: res.direction, levels: res.levels, mapping: res.all.map(u => ({ code: u.code, level: u.level, labels: Object.fromEntries(u.path.map((v, i) => [res.levels[i], v]).filter(q => q[1] !== null)), limit: u.limit === undefined ? null : u.limit, currentThr: u.thr === undefined ? null : u.thr, built: u.how || null, leftOut: u.out || null })), overview: res.levelRows.map(l => Object.assign({}, l, { rows: l.rows.map(q => Object.assign({}, q, { incidents: q.incidents.map(w) })) })), incidents: res.incidents.map(q => ({ no: q.no, noticed: q.noticed, start: q.start, end: q.end, note: q.note, units: q.fine.concat(q.mid) })), oddDays: res.odd, menu: res.menu ? Object.assign({}, res.menu, { rulesFor: undefined, rows: res.menu.rows.map(r), current: res.menu.current && r(res.menu.current), picks: res.menu.picks && res.menu.picks.map(r) }) : null, alerts: res.alerts.map(q => Object.assign({}, q, { unit: q.unit.code })), bundle: res.bundle, units: res.units.concat(res.mids).map(u => Object.assign({ code: u.code }, u.res)) };
  }

  /* ================= 8. PromQL：規則只寫一份，標籤全部留著 ================= */
  const pickOf = (res, id) => { id = id || 'current'; if (id === 'current') return { name: res.units[0].main.name, rules: res.kind === 'volume' ? null : curRules(res), at: L => B.fitRules(res.E, res.merged, res.kind, L, 'med3').filter(r => res.E.tierOf(r) === 'page') }; const m = res.menu, up = String(id).toUpperCase(), r = m && (m.rows.concat(m.picks || [])).find(q => q.tag === up); if (!r) fail(`沒有「${id}」這個選項。可以選：${['current'].concat(m ? m.rows.map(q => q.tag).concat((m.picks || []).map(q => q.tag)) : []).join('、')}。`); return { name: (up[0] === 'P' ? '' : '菜單 ') + up, rules: r.rules, at: L => m.rulesFor(r.cand, L, 'med3') }; };
  /* 寫進規則的極限：每個有極限的單位都要有，回測沒算的也一樣，因為線上它的量照樣會加進上一層。上一層沒另外給的，用底下全部單位的總和；有一個沒極限就算不出來（null） */
  const ruleLimits = res => u => { const v = q => q.limit === undefined || !(q.limit > 0) ? null : q.limit; if (u.level === 'fine' || u.limitOwn || !res.adds) return v(u); const l = res.all.filter(q => q.level === 'fine' && parentKey(q) === JSON.stringify(u.path)).map(v); return !l.length ? v(u) : l.some(q => q === null) ? null : nice(sum(l)); };
  const LV = 'backtest_level', q1 = v => JSON.stringify(String(v));
  function promql(res, expr, o) { // expr：最細那一層的查詢；o.middle：中間那一層自己的查詢；o.pick：哪一組
    o = o || {}; const X = String(expr || '').trim(); if (!X) fail('請給你們的 PromQL，每個單位一條線，例如 sum by (site, subsite, unit) (queue_depth)。'); if (res.kind === 'volume') fail('「太低」的規則，好幾個單位一起看時還不會寫成 Prometheus 規則。'); res.levels.forEach(k => { if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k)) fail(`「${k}」不是 Prometheus 的標籤名稱。`); });
    let matched = false; const E = res.E, p = pickOf(res, o.pick), L = res.levels, by = `(${L.join(', ')})`, up = `(${L.slice(0, -1).join(', ')})`, agg = res.adds ? 'sum' : 'max', bare = /^[a-zA-Z_:][a-zA-Z0-9_:]*\s*(\{[^{}]*\})?$/.test(X), counter = res.units[0].series.type === 'counter', per = res.units[0].series.stats.intervalSec, step = per <= 30 ? 1 : 2, keep = (x, mid) => { const m = Object.entries(res.match || {}).filter(([k]) => !mid || k !== L[L.length - 1]); if (!m.length) return x; const w = m.map(([k, v]) => k + '=' + q1(v)).join(', '), z = /^([a-zA-Z_:][a-zA-Z0-9_:]*)\s*(?:\{([^{}]*)\})?$/.exec(x); if (z) { matched = true; return `${z[1]}{${[(z[2] || '').trim().replace(/,$/, ''), w].filter(Boolean).join(', ')}}`; } notes.push(`**這次只看 ${w} 的線，可是給的查詢不是單純的指標名稱，工具沒有辦法自己加上去。請檢查查詢裡有沒有這個條件，沒有的話，線上會把別種也加進來。**`); return x; }, load0 = x => counter && /^[a-zA-Z_:][a-zA-Z0-9_:]*\s*(\{[^{}]*\})?$/.test(x) ? `increase(${x}[${step}m])` + (step > 1 ? ` / ${step}` : '') : x, load = (x, mid) => load0(keep(x, mid)), notes = [], limitOf = ruleLimits(res), named = res.all.filter(u => limitOf(u) !== null), bald = res.all.filter(u => limitOf(u) === null), share = bald.length > 0 || new Set(named.map(u => limitOf(u))).size > 1, RAW = share ? 'backtest:raw:1m' : 'backtest:input:1m', M = 'backtest:input:1m', recs = [], alerts = [];
    recs.push({ record: RAW, expr: `${agg} by ${by} (${load(X)})`, labels: { [LV]: 'finest' } });
    if (res.mids.length) { const g = String(o.middle || '').trim(); if (g) recs.push({ record: RAW, expr: `${agg} by ${up} (${load(g, true)})`, labels: { [LV]: 'middle' } }); else if (res.how.given && !res.adds) notes.push('中間一層的線是另外匯出的，但沒有給它的查詢（--query-middle），所以下面只有細的一層。'); else recs.push({ record: RAW, expr: `${agg} without (${L[L.length - 1]}, ${LV}) (${RAW}{${LV}="finest"})`, labels: { [LV]: 'middle' } }); }
    if (matched) notes.push('跑的時候用標籤挑過線，同樣的條件已經加進查詢。');
    if (share) { named.forEach(u => { if (u.level === 'mid' && !recs.some(r => r.labels[LV] === 'middle')) return; recs.push({ record: 'backtest:limit', expr: `vector(${limitOf(u)})`, labels: Object.assign(Object.fromEntries(u.path.map((v, i) => [L[i], v]).filter(q => q[1] !== null)), { [LV]: u.level === 'fine' ? 'finest' : 'middle' }) }); }); recs.push({ record: M, expr: `${RAW} / on (${L.concat(LV).join(', ')}) backtest:limit` }); notes.push('每個單位的極限不一樣，所以先除以自己的極限：backtest:input:1m 是「極限的幾成」，1 就是碰到極限。規則裡的線也都是幾成。', '新的單位要在 backtest:limit 補一條，不然它不會被看到；它的量也會加進上一層，所以上一層的極限要一起改。'); }
    const nameOf = u => `${u.code}（${sayPath(L, u)}）`, off = res.out.filter(u => limitOf(u) !== null), noRow = bald.filter(u => u.level === 'fine' || recs.some(r => r.labels && r.labels[LV] === 'middle')); if (noRow.length) notes.push(`**沒有極限、所以線上不會被看到的，有 ${noRow.length} 個：${noRow.map(nameOf).join('；')}。請補上 backtest:limit。**`); if (off.length) notes.push(`回測沒算、但規則照樣看著的，有 ${off.length} 個：${off.map(nameOf).join('；')}。它們會叫幾次，回測沒有數字。`);
    p.at(share ? 1 : limitOf(res.units[0])).forEach((r, i) => { const m = E.METHODS[r.method], name = `Backtest${i + 1}`; if (m.records) m.records(r.params, M).forEach(q => { if (!recs.some(z => z.record === q.record)) recs.push(q); }); if (r.method === 'sigma_nojump') notes.push(`用 sigma 量的那條，每個單位要多存 3 條線，其中一條每分鐘掃 3 天。剛上線要滿 ${E.SIGMA.minPts / 60} 小時才會開始叫，滿 3 天才準。`); alerts.push({ alert: name, expr: m.promql(r.params, M, { alert: name }), for: r.params.forMin || 0, keep: r.params.keepMin || 0, tier: E.tierOf(r), say: B.sayRule(r, share ? { pctOf: 1 } : undefined) }); });
    if (res.adds && recs.some(q => q.expr.startsWith('sum without'))) notes.push('中間一層是把底下的單位加起來。線上少一個單位的資料時，加總會跟著變低；回測裡那幾分鐘是不判斷。');
    notes.push('「平常」要往回看，剛上線時要等 14 天才準，或請平台的人回填。', '告警帶著全部的層級標籤。不要改成只留最細的標籤，那樣會不知道是哪個上層。'); if (res.units.some(u => u.series.stats.intervalSec < 60)) notes.push('回測先把一分鐘內的點平均。線上看的是單一個點，會稍微敏感一點。');
    const block = e => '|-\n' + e.split('\n').map(l => '      ' + l).join('\n'), top = L.slice(0, -1).length ? L.slice(0, -1) : L, yaml = ['groups:', '- name: backtest', '  interval: 1m', '  rules:'].concat(recs.map(r => `  - record: ${r.record}\n    expr: ${block(r.expr)}` + (r.labels ? '\n    labels:\n' + Object.keys(r.labels).map(k => `      ${k}: ${q1(r.labels[k])}`).join('\n') : '')), alerts.map(a => `  # ${a.say}\n  - alert: ${a.alert}\n    expr: ${block(a.expr)}\n` + (a.for ? `    for: ${a.for}m\n` : '') + (a.keep ? `    keep_firing_for: ${a.keep}m\n` : '') + `    labels:\n      severity: ${a.tier}`), ['# 通知怎麼併成一則（Alertmanager 的設定，沒有測過，只是起點）：', '#   route:', `#     group_by: [${top.join(', ')}]`, '#     group_wait: 30s', '#     group_interval: 1m   # 同一則裡多一個單位出事，要再響一次，所以不要設太長', '# 不要用 inhibit_rules 因為「別的單位也在叫」就把某個單位壓掉。']).join('\n') + '\n';
    return { yaml, records: recs, alerts, noLimit: noRow.map(nameOf), notes: notes.map(n => n.replace(/\*\*/g, '')).filter((v, i, l) => l.indexOf(v) === i), name: p.name };
  }

  /* ================= 9. 示範資料：2 個上層 × 3 個中間 × 2 到 3 個單位的 Queue ================= */
  function sample(E, more) { // 用既有的引擎產生。量小的單位，極限也照比例小。more：給測速用 { kids, seed }
    const o = more || {}, kids = o.kids || [3, 2, 3, 2, 3, 2], size = [1, 0.5, 0.15, 0.8, 0.3, 0.6, 1, 0.4], seed = o.seed || 11, tops = o.tops || 2, per = Math.ceil(kids.length / tops), H = E.HIST, limit = {}, result = [], inc = []; let k = 0;
    const ramp = (at, perHour) => q => { let v = 0, i = at; while (v < 5600 && i < E.N) { v += perHour / 60; q.extra[i++] += v; } for (let h = 0; h < 30 && i < E.N; h++) q.extra[i++] += v; while (v > 0 && i < E.N) { v -= 100; q.extra[i++] += Math.max(0, v); } q.incs.push({ onset: at, end: Math.min(i, E.N - 1), kind: 'slow' }); };
    const bursts = q => { for (let b = 0; b < 4; b++) { const s = q.R.int(H + 60, E.N - 200), h = q.R.u(1500, 4900); for (let i = 0; i < 24; i++) q.extra[s + i] += h * (i < 3 ? (i + 1) / 3 : i < 10 ? 1 : (24 - i) / 14); } };
    const hits = { 2: ramp(H + 3 * DAY + 600, 1100), 5: ramp(H + 7 * DAY + 840, 1500), 6: ramp(H + 7 * DAY + 900, 1700), 11: ramp(H + 11 * DAY + 200, 700) }, t = m => B.local({ t0: E.T0, tz: 480 }, m);
    kids.forEach((c, g) => { for (let j = 0; j < c; j++, k++) { const f = size[k % size.length], sc = E.simulate('queue_steady', seed + k, { noise: k % 5 === 3 ? 3 : 1, level: 0.9 + k % 4 * 0.08, plan: q => { bursts(q); if (hits[k]) hits[k](q); } }), site = 'S' + (Math.floor(g / per) + 1), sub = site + '-' + letters(g % per).toLowerCase(), unit = sub + (j + 1), x = sc.series.main; limit[unit] = 5000 * f; result.push({ metric: { site, subsite: sub, unit }, values: Array.from(x, (v, i) => [sc.t0 + i * 60, String(Math.round(v * f))]) }); sc.incidents.forEach(z => { if (z.impact >= 0) inc.push({ k, m: z.impact, end: z.end, site, sub, unit }); }); } });
    const row = (z, unit) => `${t(z.m)},${t(z.end)},${z.site},${z.sub},${unit}`, lines = inc.filter(z => z.k !== 5 && z.k !== 6).map(z => row(z, z.unit)), pair = inc.filter(z => z.k === 5 || z.k === 6).sort((a, b) => a.m - b.m)[0]; if (pair) lines.push(row(pair, '')); lines.sort();
    return { data: { status: 'success', data: { resultType: 'matrix', result } }, levels: 'site,subsite,unit', limit, incidents: 'noticed,end,site,subsite,unit\n' + lines.join('\n') + '\n', kind: 'queue' };
  }

  /* 單獨看其中一條線時：事故檔裡寫了別的單位的，拿掉。沒寫標籤的照舊留著。回傳 { list 讀好的事故（編號照原本的檔）, other 拿掉幾件 } */
  const PLAIN = ['noticed', 'end', 'start', 'note', 'kind'];
  function oneUnit(src, labels, tz) { const keys = Object.keys(labels).filter(k => !PLAIN.includes(k.toLowerCase())), all = B.parseIncidents(src, tz), tags = tagsOf(src, '事故檔', PLAIN.slice(0, 4), keys), list = all.map((a, i) => Object.assign(a, { no: i + 1 })).filter((_, i) => tags[i].every((v, q) => v === null || v === String(labels[keys[q]]))); return { list, other: all.length - list.length }; }
  const otherNote = n => `事故檔裡有 ${n} 件寫的是別的單位，這裡沒算。`, skipNote = n => `有 ${n} 個檔案裡沒有這條線，跳過了（例如中間一層的檔）。如果那是它自己的某一段時間，那一段會變成缺資料。`;
  /* 單獨看其中一條線，又給了好幾個檔：沒有這條線的檔先拿掉。pick：{ match } 或 { index }（第一個檔的第幾條）。CSV 不管 */
  function filesFor(texts, pick) {
    const all = { texts, skipped: 0 }; if (texts.length < 2 || (!pick.match && pick.index === undefined)) return all; let o; try { o = texts.map(x => typeof x === 'string' ? JSON.parse(x.replace(/^\uFEFF/, '')) : x); } catch (e) { return all; } const of = x => { const l = x && x.data ? x.data.result : x && x.result || x; return Array.isArray(l) ? l.map(r => (r && r.metric) || {}) : []; }, first = pick.match ? null : of(o[0])[pick.index]; if (!pick.match && !first) return all;
    const hit = l => first ? keyOf(l) === keyOf(first) : Object.keys(pick.match).every(k => l[k] === String(pick.match[k])), on = o.filter(x => of(x).some(hit)); return on.length && on.length < o.length ? { texts: on, skipped: o.length - on.length } : all;
  }

  /* 錯誤訊息可能帶著標籤名稱和值。這裡只看它是哪一種，回傳寫死的一句話，所以裡面不會有名稱 */
  const SAFE = [['M01', /有好幾條線，差在標籤/, '同一個單位有好幾條線，差在一個不是層級的標籤'], ['M02', /沒有任何一個層級的標籤/, '有的線沒有任何層級的標籤'], ['M03', /帶著最細的標籤/, '沒有一條線帶著最細那一層的標籤'], ['M04', /沒有一個單位的資料夠用/, '沒有一個單位的資料夠用'], ['M05', /沒有一個單位有極限/, '極限的對照表對不到單位'], ['M06', /好幾個單位都叫這個名字/, '對照表裡的名字對到好幾個單位'], ['M07', /要寫成「單位=數字」|後面要是一個數字|對照表。$|JSON 讀不懂。$/, '極限或門檻的對照表寫法不對'], ['M08', /各單位的 Queue 量差很多/, 'Queue 各單位的量差很多，卻共用一個極限'], ['M09', /沒有寫是哪個單位/, '事故檔或標記檔有一筆沒寫層級'], ['M10', /對到 \d+ 個單位/, '事故檔或標記檔有一筆對到好幾個單位'], ['M11', /標籤條件/, '--match 的條件對不到剛好一條線'], ['M12', /請給層級|請填層級|層級裡有重複/, '層級沒填，或有重複'], ['M13', /看不出每一列是哪個單位/, 'CSV 看不出每一列是哪個單位'], ['M14', /沒有一個單位算得出成績/, '沒有一個單位算得出成績'], ['M15', /還不支援|還不會|只能用在太高/, '用了還不支援的選項'],
    ['D01', /條線，請指定/, '檔案裡有好幾條線，沒有指定哪一條'], ['D02', /裡找不到同一條線/, '分段的檔案之間，標籤對不起來'], ['D03', /Prometheus 回的是錯誤|回了 HTTP|連不上 Prometheus|回的不是 JSON/, 'Prometheus 沒有回傳資料'], ['D04', /0 條線|沒有讀到任何一條線/, '查詢沒有查到任何一條線'], ['D05', /JSON|data\.result|沒有 values/, 'JSON 檔的格式不對'], ['D06', /數值|小數點|不是數字/, '有一個數值讀不懂'], ['D07', /時間讀不懂|的時間|讀不懂：/, '有一個時間讀不懂'], ['D08', /檔案是空的|沒有資料|沒有一個可用|全部是 NaN|一個點都沒有|只有一個點/, '檔案裡沒有可用的資料'], ['D09', /CSV|UTF-8/, 'CSV 檔的格式不對'], ['D10', /天，不夠|最少要 2 天|太短|歷史不到/, '資料的天數不夠'], ['D11', /太稀了/, '抓資料的間隔太長'], ['D12', /沒有一分鐘可以打分數/, '缺的資料太多，沒有一分鐘可以打分數'], ['D13', /極限/, '極限沒給，或寫錯'], ['D14', /線上的(設定|門檻)/, '線上的設定沒給完整'], ['D15', /事故檔|標記檔/, '事故檔或標記檔的內容不對'], ['D16', /打不開/, '有檔案打不開'], ['D17', /選項|--/, '選項寫錯，或少給了'], ['D18', /設定檔/, '設定檔的內容不對']];
  const safeError = e => { if (!e || !e.friendly) return `[P01] 程式出錯了（${e && ['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError'].includes(e.name) ? e.name : '其他'}）`; const m = SAFE.find(q => q[1].test(e.message)); return m ? `[${m[0]}] ${m[2]}` : '[X00] 沒有歸類的錯誤。請用自己的話描述，不要寫名稱'; };


  return { SET, collect: (texts, o) => drain(collect(texts, o || {})), peek, guessLevels, levelList, build, quick, analyse, analyseAsync, report, render, summary, toJson, promql, sample, oneUnit, filesFor, otherNote, skipNote, safeError };
});
