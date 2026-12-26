/* 提早偵測實驗室 — 共用引擎
 * 同一份程式在 Node（回測）和瀏覽器（頁面）都跑，確保頁面數字和回測數字一致。
 * 內容：1) 模擬資料  2) 偵測手法（每個都對應一段 PromQL）  3) 計分
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY = 1440, HIST = 14 * DAY, N = HIST + 14 * DAY, STEP = 60;
  // 每組資料 28 天：前 14 天是基準期（只有正常狀況，給「跟平常比」當歷史），後 14 天才有事故、才打分數
  var T0 = Date.UTC(2026, 10, 26, 16, 0, 0) / 1000; // 2026-11-27 00:00 台北時間，週五

  /* 流量型態：daily 每天一樣、flat 24 小時都在跑（日夜差很小）、weekend 週末只有平日七成 */
  function wk(pf, i) { if (pf !== 'weekend') return 1; var wd = (5 + Math.floor(i / DAY)) % 7; return (wd === 0 || wd === 6) ? 0.7 : 1; } // 第 0 天是週五；0 = 週日，6 = 週六
  function cy(pf, i) { return pf === 'flat' ? 0.25 * cyc(i) : cyc(i); }

  /* ---------- 亂數（固定種子，結果可重現） ---------- */
  var lastG = null; // 上一次的一整串亂數。同一個種子換資料型態再算一次時，不用重抽
  function mk(seed) {
    var a = seed >>> 0;
    function r() {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    var spare = null;
    function g() {
      if (spare !== null) { var s = spare; spare = null; return s; }
      var u = 0; while (u === 0) u = r();
      var v = r(), m = Math.sqrt(-2 * Math.log(u));
      spare = m * Math.sin(2 * Math.PI * v);
      return m * Math.cos(2 * Math.PI * v);
    }
    return {
      r: r, g: g,
      firstG: function (n) { // 一開頭就抽 n 個 g()。只能在還沒抽過別的之前用；結果和一個一個抽完全一樣
        if (!lastG || lastG.seed !== seed || lastG.v.length !== n) {
          var v = new Float64Array(n); for (var i = 0; i < n; i++) v[i] = g();
          lastG = { seed: seed, v: v, a: a, spare: spare };
        }
        a = lastG.a; spare = lastG.spare; return lastG.v;
      },
      u: function (lo, hi) { return lo + (hi - lo) * r(); },
      int: function (lo, hi) { return Math.floor(lo + (hi - lo + 1) * r()); }
    };
  }
  var CYC = new Float64Array(DAY); for (var ci = 0; ci < DAY; ci++) CYC[ci] = Math.cos(2 * Math.PI * ((ci / 60) - 15) / 24); // 下午 3 點最高
  function cyc(i) { return CYC[i % DAY]; }
  function ar(R, n, phi, sigma) {
    var e = new Float64Array(n), s = Math.sqrt(1 - phi * phi) * sigma, g = R.firstG(n);
    e[0] = sigma * g[0];
    for (var i = 1; i < n; i++) e[i] = phi * e[i - 1] + s * g[i];
    return e;
  }
  function shuffle(R, a) {
    for (var i = a.length - 1; i > 0; i--) { var j = R.int(0, i), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function pickDays(R, k, lo, hi, gap) {
    for (var tries = 0; tries < 800; tries++) {
      var d = [], ok = true, j;
      for (j = 0; j < k; j++) d.push(R.int(lo, hi));
      d.sort(function (x, y) { return x - y; });
      for (j = 1; j < k; j++) if (d[j] - d[j - 1] < gap) ok = false;
      if (ok) return d;
    }
    var f = []; for (var q = 0; q < k; q++) f.push(Math.round(lo + (hi - lo) * q / Math.max(1, k - 1)));
    return f;
  }
  function placeBenign(R, count, incs, len, pad) {
    var out = [], tries = 0;
    while (out.length < count && tries < 4000) {
      tries++;
      var s = R.int(HIST + DAY / 2, N - len - 120), ok = true, j;
      for (j = 0; j < incs.length; j++) if (s + len > incs[j].onset - pad && s < incs[j].end + pad) ok = false;
      for (j = 0; j < out.length; j++) if (Math.abs(out[j] - s) < len + 240) ok = false;
      if (ok) out.push(s);
    }
    return out.sort(function (x, y) { return x - y; });
  }
  function phi(z) { // 常態分佈累積機率
    var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var d = 0.3989422804014327 * Math.exp(-z * z / 2);
    var p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z >= 0 ? 1 - p : p;
  }
  function firstAtOrAbove(x, from, to, lim) { for (var i = from; i < to; i++) if (x[i] >= lim) return i; return -1; }

  /* ---------- 1) 模擬資料：5 種 pattern，各 14 天、每分鐘一點 ---------- */

  function simQueueSteady(seed, lv, pf, plan, nz) {
    var R = mk(seed * 7919 + 11), i;
    var e = ar(R, N, 0.9, 40 * nz), x = new Float64Array(N), extra = new Float64Array(N);
    var kinds = shuffle(R, ['slow', 'fast', 'medium']), days = pickDays(R, 3, 2, 12, 3), incs = [], benign = [];
    var mult = plan ? new Float64Array(N).fill(1) : null;
    if (plan) plan({ R: R, extra: extra, mult: mult, incs: incs, benign: benign }); else {
    kinds.forEach(function (kind, j) {
      var onset = HIST + days[j] * DAY + R.int(0, DAY - 1);
      var rph = kind === 'slow' ? R.u(500, 900) : kind === 'fast' ? R.u(4000, 8000) : R.u(1500, 2500);
      var target = R.u(5800, 7000) - 400, level = 0, k = onset;
      while (level < target && k < N) { level += rph / 60; extra[k++] = level; }
      var hold = R.int(20, 40); while (hold-- > 0 && k < N) extra[k++] = level;
      while (level > 0 && k < N) { level -= 100; extra[k++] = Math.max(0, level); }
      incs.push({ onset: onset, end: Math.min(k, N - 1), kind: kind });
    });
    var bs = placeBenign(R, R.int(6, 10), incs, 40, 240);
    bs.forEach(function (s) {
      var amp = R.u(1500, 3200), hold = R.int(2, 8), drain = R.int(10, 15), k = s, q;
      for (q = 1; q <= 3; q++) extra[k++] += amp * q / 3;
      for (q = 0; q < hold; q++) extra[k++] += amp;
      for (q = drain - 1; q >= 0; q--) extra[k++] += amp * q / drain;
      benign.push({ start: s, end: k });
    });
    }
    for (i = 0; i < N; i++) x[i] = Math.max(0, (400 + 150 * cy(pf, i)) * lv * wk(pf, i) * (mult ? mult[i] : 1) + e[i] + extra[i]);
    incs.forEach(function (c) { c.impact = firstAtOrAbove(x, c.onset, c.end, 5000); });
    return { series: { main: x }, incidents: incs, benign: benign };
  }

  function simQueueZigzag(seed, lv, pf, plan, nz) {
    var R = mk(seed * 7919 + 23), i;
    var e = ar(R, N, 0.9, 40 * nz), x = new Float64Array(N), extra = new Float64Array(N);
    var kinds = shuffle(R, ['slow', 'quick']), days = pickDays(R, 2, 2, 11, 4), incs = [], benign = [];
    var mult = plan ? new Float64Array(N).fill(1) : null;
    if (plan) plan({ R: R, extra: extra, mult: mult, incs: incs, benign: benign }); else {
    kinds.forEach(function (kind, j) {
      var onset = HIST + days[j] * DAY + R.int(0, DAY - 1), level = 0, k = onset;
      var target = R.u(6000, 7000) - 400, peak = 0;
      while (peak < target && k < N - 200) { // 每一輪：衝上去，再掉回來一部分。谷底一輪比一輪高。
        var per = R.int(40, 90), upMin = Math.round(per * 0.6), dnMin = per - upMin;
        var up = kind === 'slow' ? R.u(900, 1600) : R.u(1800, 3000);
        var back = up * (kind === 'slow' ? R.u(0.55, 0.8) : R.u(0.45, 0.65)), q;
        for (q = 0; q < upMin && k < N; q++) { level += up / upMin; extra[k++] = level; }
        peak = level;
        if (peak >= target) break;
        for (q = 0; q < dnMin && k < N; q++) { level -= back / dnMin; extra[k++] = level; }
      }
      var hold = R.int(20, 40); while (hold-- > 0 && k < N) extra[k++] = level;
      while (level > 0 && k < N) { level -= 100; extra[k++] = Math.max(0, level); }
      incs.push({ onset: onset, end: Math.min(k, N - 1), kind: kind });
    });
    // 良性的忽上忽下：上去多少就下來多少，谷底沒有抬高
    var bs = placeBenign(R, R.int(3, 5), incs, 480, 300);
    bs.forEach(function (s) {
      var cycles = R.int(4, 6), k = s, q;
      for (var c = 0; c < cycles; c++) {
        var per = R.int(40, 90), upMin = Math.round(per * 0.6), dnMin = per - upMin, amp = R.u(1200, 2800);
        for (q = 1; q <= upMin && k < N; q++) extra[k++] += amp * q / upMin;
        for (q = dnMin - 1; q >= 0 && k < N; q--) extra[k++] += amp * q / dnMin;
      }
      benign.push({ start: s, end: k });
    });
    }
    for (i = 0; i < N; i++) x[i] = Math.max(0, (400 + 150 * cy(pf, i)) * lv * wk(pf, i) * (mult ? mult[i] : 1) + e[i] + extra[i]);
    incs.forEach(function (c) { c.impact = firstAtOrAbove(x, c.onset, c.end, 5000); });
    return { series: { main: x }, incidents: incs, benign: benign };
  }

  function simMemory(seed, lv, pf, plan, nz) {
    var R = mk(seed * 7919 + 37), i;
    var e = ar(R, N, 0.9, 0.6 * nz), x = new Float64Array(N), extra = new Float64Array(N);
    function base(k) { return (52 + 4 * cy(pf, k)) * lv * (0.5 + 0.5 * wk(pf, k)) + e[k] + 2 * (((k % 20) / 20) - 0.5); }
    var kinds = shuffle(R, ['slow', 'fast']), starts = [R.int(2, 3), R.int(8, 10)], incs = [], benign = [];
    if (plan) plan({ R: R, extra: extra, incs: incs, benign: benign, base: base }); else {
    kinds.forEach(function (kind, j) {
      var onset = HIST + starts[j] * DAY + R.int(0, DAY - 1), rph = kind === 'slow' ? R.u(0.9, 1.6) : R.u(5, 10);
      var level = 0, k = onset;
      while (k < N && base(k) + level < 99.5) { level += rph / 60; extra[k++] = level; }
      var hold = R.int(2, 5); while (hold-- > 0 && k < N) extra[k++] = level; // OOM，然後重啟
      incs.push({ onset: onset, end: Math.min(k, N - 1), kind: kind });
    });
    var bs = placeBenign(R, R.int(5, 8), incs, 30, 240);
    bs.forEach(function (s) {
      var amp = R.u(12, 28), hold = R.int(10, 25), k = s, q;
      for (q = 1; q <= 2; q++) extra[k++] += amp * q / 2;
      for (q = 0; q < hold; q++) extra[k++] += amp;
      for (q = 1; q >= 0; q--) extra[k++] += amp * q / 2;
      benign.push({ start: s, end: k });
    });
    }
    for (i = 0; i < N; i++) x[i] = Math.min(100, Math.max(0, base(i) + extra[i]));
    incs.forEach(function (c) { c.impact = firstAtOrAbove(x, c.onset, c.end + 1, 98); });
    return { series: { main: x }, incidents: incs, benign: benign };
  }

  function simCpu(seed, lv, pf, plan, nz) {
    var R = mk(seed * 7919 + 41), i;
    var e = ar(R, N, 0.7, 2.5 * nz), x = new Float64Array(N), extra = new Float64Array(N);
    var mult = plan ? new Float64Array(N).fill(1) : null;
    function base(k) { return (45 + 15 * cy(pf, k)) * lv * wk(pf, k) * (mult ? mult[k] : 1) + e[k]; }
    var kinds = shuffle(R, ['creep', 'step']), starts = [R.int(2, 3), R.int(8, 9)], incs = [], benign = [];
    if (plan) plan({ R: R, extra: extra, mult: mult, incs: incs, benign: benign, base: base }); else {
    kinds.forEach(function (kind, j) {
      var onset = HIST + starts[j] * DAY + R.int(0, DAY - 1);
      var rph = kind === 'creep' ? R.u(1.2, 2.0) : R.u(0.5, 0.8);
      var level = kind === 'step' ? R.u(15, 22) : 0, k = onset, win = [], sum = 0, impact = -1;
      while (k < N - 200) {
        level += rph / 60; extra[k] = level;
        var v = Math.min(100, base(k) + level);
        win.push(v); sum += v; if (win.length > 5) sum -= win.shift();
        k++;
        if (win.length === 5 && sum / 5 >= 92) { impact = k - 1; break; }
      }
      var hold = R.int(60, 120); while (hold-- > 0 && k < N) extra[k++] = level;
      incs.push({ onset: onset, end: Math.min(k, N - 1), kind: kind, impact: impact });
    });
    var bs = placeBenign(R, R.int(7, 11), incs, 12, 240);
    bs.forEach(function (s) {
      var top = R.u(88, 99), hold = R.int(3, 8), k = s;
      for (var q = 0; q < hold; q++) { extra[k] += Math.max(0, top - base(k)); k++; }
      benign.push({ start: s, end: k });
    });
    }
    for (i = 0; i < N; i++) x[i] = Math.min(100, Math.max(0, base(i) + extra[i]));
    incs.forEach(function (c) { // 沒先算好「有感」時間的（紅隊的事故），這裡補算：最近 5 分鐘平均 >= 92%
      if (c.impact !== undefined) return;
      c.impact = -1;
      for (var k = c.onset + 4; k < c.end; k++) if ((x[k] + x[k - 1] + x[k - 2] + x[k - 3] + x[k - 4]) / 5 >= 92) { c.impact = k; break; }
    });
    return { series: { main: x }, incidents: incs, benign: benign };
  }

  function simLatency(seed, lv, pf, plan, nz, lite) {
    var R = mk(seed * 7919 + 53), i, SIG = 0.6, REQ = 240, P95 = Math.exp(1.645 * SIG);
    var e = ar(R, N, 0.9, 0.05 * nz), f = new Float64Array(N).fill(1);
    var kinds = shuffle(R, ['slow', 'step', 'fast']), days = pickDays(R, 3, 2, 12, 3), incs = [], benign = [];
    if (plan) plan({ R: R, f: f, incs: incs, benign: benign }); else {
    kinds.forEach(function (kind, j) {
      var onset = HIST + days[j] * DAY + R.int(0, DAY - 1), k = onset, q, top, n;
      if (kind === 'slow') {
        top = R.u(3, 4); n = Math.round(R.u(6, 10) * 60);
        for (q = 1; q <= n && k < N; q++) f[k++] = 1 + (top - 1) * q / n;
      } else if (kind === 'fast') {
        top = R.u(3.5, 4.5); n = R.int(30, 60);
        for (q = 1; q <= n && k < N; q++) f[k++] = 1 + (top - 1) * q / n;
      } else { // 先跳一階停住（還在規格內），幾小時後再往上爬
        var st = R.u(1.4, 1.7); n = Math.round(R.u(3, 6) * 60);
        for (q = 0; q < n && k < N; q++) f[k++] = st;
        top = R.u(2.8, 3.5);
        for (q = 1; q <= 60 && k < N; q++) f[k++] = st + (top - st) * q / 60;
      }
      for (q = 0; q < 60 && k < N; q++) f[k++] = top;
      incs.push({ onset: onset, end: Math.min(k, N - 1), kind: kind });
    });
    var bs = placeBenign(R, R.int(7, 11), incs, 12, 240);
    bs.forEach(function (s) {
      var m = R.u(2, 3.5), hold = R.int(3, 9), k = s;
      for (var q = 0; q < hold; q++) f[k++] = m;
      benign.push({ start: s, end: k });
    });
    }
    var p95 = new Float64Array(N), bad15 = new Float64Array(N), bad30 = new Float64Array(N), need = null;
    if (lite) { need = new Uint8Array(N); incs.forEach(function (c) { need.fill(1, c.onset, c.end + 1); }); } // 只有事故期間要知道使用者有沒有感
    for (i = 0; i < N; i++) {
      var med = 5 * lv * (0.6 + 0.4 * wk(pf, i)) * (1 + 0.1 * cy(pf, i)) * f[i] * Math.exp(e[i]);
      p95[i] = med * P95 * (1 + 0.03 * nz * R.g());
      if (need && !need[i]) { R.g(); R.g(); continue; } // 亂數照抽，後面的才會一樣
      var a = 1 - phi((Math.log(15) - Math.log(med)) / SIG), b = 1 - phi((Math.log(30) - Math.log(med)) / SIG);
      bad15[i] = Math.min(1, Math.max(0, a + Math.sqrt(a * (1 - a) / REQ) * R.g()));
      bad30[i] = Math.min(1, Math.max(0, b + Math.sqrt(b * (1 - b) / REQ) * R.g()));
    }
    incs.forEach(function (c) { // 使用者有感 = 最近 5 分鐘超過 30 秒的比例 > 5%，也就是掉出規格
      c.impact = -1;
      for (var k = c.onset + 4; k < c.end; k++) {
        if ((bad30[k] + bad30[k - 1] + bad30[k - 2] + bad30[k - 3] + bad30[k - 4]) / 5 > 0.05) { c.impact = k; break; }
      }
    });
    return { series: lite ? { main: p95 } : { main: p95, bad15: bad15, bad30: bad30 }, incidents: incs, benign: benign };
  }

  var SCENARIOS = [
    { id: 'queue_steady', title: 'Queue 一直堆', short: 'Queue 一直堆', unit: '筆', metric: 'queue_depth', limit: 5000,
      limitLabel: '5,000 筆：交易開始逾時', what: '進來的比消化的快，數量一路往上。有慢的、有快的。',
      benignWhat: '批次灌進來，衝高幾分鐘就消化完', sim: simQueueSteady, yMax: 7500 },
    { id: 'queue_zigzag', title: 'Queue 忽上忽下往上爬', short: 'Queue 忽上忽下', unit: '筆', metric: 'queue_depth', limit: 5000,
      limitLabel: '5,000 筆：交易開始逾時', what: '衝上去又掉回來，但每次掉回來的谷底都比上次高。',
      benignWhat: '忽上忽下但谷底沒抬高，上去多少就下來多少', sim: simQueueZigzag, yMax: 7500 },
    { id: 'memory', title: 'Memory 慢慢爬', short: 'Memory 慢慢爬', unit: '%', metric: 'memory_used_percent', limit: 98,
      limitLabel: '98%：快被 OOM 砍掉', what: '記憶體洩漏。有的一天多才滿，有的幾小時就滿。',
      benignWhat: '大工作進來，高十幾分鐘就還回去', sim: simMemory, yMax: 105 },
    { id: 'cpu', title: 'CPU 慢慢爬（有日夜起伏）', short: 'CPU 慢慢爬', unit: '%', metric: 'cpu_used_percent', limit: 92,
      limitLabel: '92%：CPU 吃滿，開始排隊', what: '平常白天高、晚上低。事故是整條線被往上墊高，直到白天尖峰吃滿。',
      benignWhat: '短暫衝到九十幾，幾分鐘就下來', sim: simCpu, yMax: 105 },
    { id: 'latency', title: 'Latency 慢慢飄', short: 'Latency 慢慢飄', unit: '秒', metric: 'txn_duration_seconds', limit: 30,
      limitLabel: '30 秒：規格線（95% 交易要在 30 秒內）', limitWord: '規格', what: '回應時間變慢。有慢慢飄的、先跳一階再爬的、一小時內衝上去的。',
      benignWhat: '瞬間變慢幾分鐘，自己掉回來', sim: simLatency, yMax: 70, hasRatio: true }
  ];
  var SC_BY_ID = {}; SCENARIOS.forEach(function (s) { SC_BY_ID[s.id] = s; });

  function simulate(id, seed, opt) { // opt.level：平常水位的倍數（1.15 = 平常就高 15%）；opt.profile：流量型態；opt.noise：每分鐘雜訊的倍數（3 = 三倍大）。雜訊在產生資料時就放大，所以「使用者有感」的時間也跟著算對；opt.lite：不產生「壞的比例」那兩條線（只有 burn 用得到），其他完全一樣，比較快
    if (typeof opt === 'number') opt = { level: opt };
    opt = opt || {};
    var lv = opt.level || 1, pf = opt.profile || 'daily', nz = opt.noise || 1, meta = SC_BY_ID[id], d = meta.sim(seed, lv, pf, opt.plan, nz, opt.lite);
    return { id: id, meta: meta, seed: seed, level: lv, profile: pf, step: STEP, t0: T0, n: N, scoreFrom: HIST, limit: meta.limit,
      series: d.series, incidents: d.incidents, benign: d.benign, simulated: true };
  }

  /* ---------- 滾動計算工具 ---------- */
  function wpts(sc, minutes) { return Math.max(1, Math.round(minutes * 60 / sc.step)); }
  function prefix(x) { var P = new Float64Array(x.length + 1); for (var i = 0; i < x.length; i++) P[i + 1] = P[i] + x[i]; return P; }
  function rollAvg(x, w) { // 最近 w 點的平均（不足 w 點為 NaN）
    var n = x.length, P = prefix(x), o = new Float64Array(n);
    for (var i = 0; i < n; i++) o[i] = i >= w - 1 ? (P[i + 1] - P[i + 1 - w]) / w : NaN;
    return o;
  }
  function rollMin(x, w) {
    var n = x.length, o = new Float64Array(n), dq = new Int32Array(n), h = 0, t = 0;
    for (var i = 0; i < n; i++) {
      while (t > h && x[dq[t - 1]] >= x[i]) t--;
      dq[t++] = i;
      if (dq[h] <= i - w) h++;
      o[i] = i >= w - 1 ? x[dq[h]] : NaN;
    }
    return o;
  }
  function rollMax(x, w) {
    var n = x.length, o = new Float64Array(n), dq = new Int32Array(n), h = 0, t = 0;
    for (var i = 0; i < n; i++) {
      while (t > h && x[dq[t - 1]] <= x[i]) t--;
      dq[t++] = i;
      if (dq[h] <= i - w) h++;
      o[i] = i >= w - 1 ? x[dq[h]] : NaN;
    }
    return o;
  }
  function rollStd(x, w, minPts) { // 會跳過開頭的 NaN；至少要 minPts 點
    var n = x.length, o = new Float64Array(n).fill(NaN), s = 0, s2 = 0, c = 0;
    for (var i = 0; i < n; i++) {
      if (x[i] === x[i]) { s += x[i]; s2 += x[i] * x[i]; c++; }
      var j = i - w; if (j >= 0 && x[j] === x[j]) { s -= x[j]; s2 -= x[j] * x[j]; c--; }
      if (c >= minPts) { var m = s / c; o[i] = Math.sqrt(Math.max(0, s2 / c - m * m)); }
    }
    return o;
  }
  function rollReg(x, w) { // 最近 w 點做線性回歸：slope（每點）、now（回歸線在現在的值）。同 Prometheus 的 deriv / predict_linear
    var n = x.length, slope = new Float64Array(n).fill(NaN), now = new Float64Array(n).fill(NaN);
    var P = prefix(x), Q = new Float64Array(n + 1), i;
    for (i = 0; i < n; i++) Q[i + 1] = Q[i] + i * x[i];
    var St = -w * (w - 1) / 2, Stt = (w - 1) * w * (2 * w - 1) / 6, den = w * Stt - St * St;
    for (i = w - 1; i < n; i++) {
      var Sy = P[i + 1] - P[i + 1 - w], Sty = (Q[i + 1] - Q[i + 1 - w]) - i * Sy;
      var b = (w * Sty - St * Sy) / den;
      slope[i] = b; now[i] = (Sy - b * St) / w;
    }
    return { slope: slope, now: now };
  }

  /* 同一條線、同樣的算法，連著算時只算一次（一組規則裡常有兩條用同一個平均）。只記最後一條線；拿到的陣列不可以改 */
  var memoX = null, memoV = {};
  function once(x, key, fn) { if (memoX !== x) { memoX = x; memoV = {}; } return memoV[key] || (memoV[key] = fn()); }
  function avgOf(x, w) { return once(x, 'avg' + w, function () { return rollAvg(x, w); }); }
  function normalOf(sc, x, w, base) { return once(x, 'base' + w + base + sc.step, function () { return baseline(sc, avgOf(x, w), base); }); }

  var BASES = [['d1', '昨天同時段'], ['w1', '上週同一天'], ['med3', '昨天、上週、上上週，取中間值']];
  function baseline(sc, a, base) { // a 是滾動平均。回傳「平常」那條線；歷史不夠的地方是 NaN
    var n = a.length, o = new Float64Array(n).fill(NaN), d1 = wpts(sc, 1440), w1 = wpts(sc, 10080), w2 = wpts(sc, 20160), i;
    if (base === 'w1') { for (i = w1; i < n; i++) o[i] = a[i - w1]; }
    else if (base === 'med3') { for (i = w2; i < n; i++) { var u = a[i - d1], v = a[i - w1], w = a[i - w2]; o[i] = Math.max(Math.min(u, v), Math.min(Math.max(u, v), w)); } }
    else { for (i = d1; i < n; i++) o[i] = a[i - d1]; }
    return o;
  }
  function baseExpr(M, win, base) { // 「平常」那條線的 PromQL
    function off(d) { return 'avg_over_time(' + M + '[' + win + 'm] offset ' + d + ')'; }
    if (base === 'w1') return off('7d');
    if (base === 'med3') return 'quantile without (ref) (0.5,\n      label_replace(' + off('1d') + ', "ref", "d1", "", "")\n   or label_replace(' + off('7d') + ', "ref", "d7", "", "")\n   or label_replace(' + off('14d') + ', "ref", "d14", "", ""))';
    return off('1d');
  }

  /* ---------- 2) 偵測手法。每個回傳「條件成立」的 0/1 陣列，for 另外套 ---------- */
  var METHODS = {
    static: {
      name: 'Strategy 1 固定門檻', idea: '數字超過一條線就叫。線放在極限上，就是保底；放低一點，會早一點叫。',
      params: [{ k: 'thr', label: '門檻', min: 0, max: 1, step: 0.01, rel: 'limit' }, { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 60, step: 1 }],
      fn: function (sc, p, x) { var c = new Uint8Array(x.length); for (var i = 0; i < x.length; i++) c[i] = x[i] > p.thr ? 1 : 0; return c; },
      promql: function (p, M) { return M + ' > ' + p.thr; }
    },
    slope: {
      name: 'Strategy 3 看走勢', idea: '看最近一段時間是不是一直往上走。走得夠久就叫，不管現在數字多小。',
      params: [{ k: 'winMin', label: '看最近幾分鐘', min: 5, max: 240, step: 5 }, { k: 'perHour', label: '每小時至少漲多少', min: 0, max: 1, step: 0.005, rel: 'limit' }, { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 120, step: 5 }],
      fn: function (sc, p, x) {
        var r = rollReg(x, Math.max(2, wpts(sc, p.winMin))), c = new Uint8Array(x.length), perPt = p.perHour * sc.step / 3600;
        for (var i = 0; i < x.length; i++) c[i] = r.slope[i] > perPt ? 1 : 0; return c;
      },
      promql: function (p, M) { return 'deriv(' + M + '[' + p.winMin + 'm]) * 3600 > ' + p.perHour; }
    },
    predict: {
      name: '線性預測', idea: '照現在的走勢畫一條直線，算幾小時後會不會撞到極限。會，就先叫。',
      params: [{ k: 'winMin', label: '用最近幾分鐘算走勢', min: 10, max: 720, step: 10 }, { k: 'aheadMin', label: '往後看幾分鐘', min: 30, max: 2880, step: 30 }, { k: 'limit', label: '會撞到的極限', min: 0.5, max: 1.2, step: 0.01, rel: 'limit' }, { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 120, step: 5 }],
      fn: function (sc, p, x) {
        var r = rollReg(x, Math.max(2, wpts(sc, p.winMin))), c = new Uint8Array(x.length), ah = p.aheadMin * 60 / sc.step;
        for (var i = 0; i < x.length; i++) c[i] = r.now[i] + r.slope[i] * ah > p.limit ? 1 : 0; return c;
      },
      promql: function (p, M) { return 'predict_linear(' + M + '[' + p.winMin + 'm], ' + (p.aheadMin * 60) + ') > ' + p.limit; }
    },
    burn: {
      name: 'Burn rate 雙視窗', idea: '看「壞的比例」燒掉額度的速度。長視窗確認不是瞬間，短視窗確認現在還在壞。',
      ratio: true,
      params: [{ k: 'longMin', label: '長視窗（分）', min: 15, max: 360, step: 15 }, { k: 'shortMin', label: '短視窗（分）', min: 1, max: 30, step: 1 }, { k: 'factor', label: '燒幾倍速就叫', min: 1, max: 10, step: 0.25 }, { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 30, step: 1 }],
      fn: function (sc, p, x) {
        var a = rollAvg(x, wpts(sc, p.longMin)), b = rollAvg(x, wpts(sc, p.shortMin)), c = new Uint8Array(x.length), lim = p.factor * (p.budget || 0.05);
        for (var i = 0; i < x.length; i++) c[i] = (a[i] > lim && b[i] > lim) ? 1 : 0; return c;
      },
      promql: function (p, M, opt) {
        var le = (opt && opt.le) || '15', lim = +(p.factor * (p.budget || 0.05)).toFixed(4);
        function bad(w) { return '(1 - sum(rate(' + M + '_bucket{le="' + le + '"}[' + w + 'm])) / sum(rate(' + M + '_count[' + w + 'm])))'; }
        return bad(p.longMin) + ' > ' + lim + '\n  and\n' + bad(p.shortMin) + ' > ' + lim;
      }
    },
    ratio_base: {
      name: 'Strategy 2 偏離常態', idea: '拿這一刻的數字，跟平常同一個時間比。比平常高出一個倍數、而且撐住，就叫。「平常」可以是昨天、上週同一天，或三次取中間值。取中間值最穩：其中一次怪怪的，不會把基準帶歪。',
      params: [{ k: 'base', label: '跟誰比', options: BASES }, { k: 'winMin', label: '平均幾分鐘', min: 5, max: 120, step: 5 }, { k: 'ratio', label: '高出幾倍', min: 1.05, max: 3, step: 0.05 }, { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 180, step: 5 }, { k: 'keepMin', label: '叫了之後至少維持幾分鐘', min: 0, max: 1440, step: 60 }],
      fn: function (sc, p, x) {
        var w = wpts(sc, p.winMin), a = avgOf(x, w), b = normalOf(sc, x, w, p.base), c = new Uint8Array(x.length);
        for (var i = 0; i < x.length; i++) c[i] = (b[i] > 0 && a[i] / b[i] > p.ratio) ? 1 : 0; return c;
      },
      promql: function (p, M) { return 'avg_over_time(' + M + '[' + p.winMin + 'm])\n  / ' + baseExpr(M, p.winMin, p.base) + '\n  > ' + p.ratio; }
    },
    spc: {
      name: 'SPC 連續點規則', idea: '管制圖的做法。中心線是昨天同時段，σ 由資料自己算。連續 N 點都高過中心線 kσ 就叫，不用自己猜門檻。',
      params: [{ k: 'pointMin', label: '每點平均幾分鐘', min: 5, max: 30, step: 5 }, { k: 'nPoints', label: '連續幾點', min: 2, max: 12, step: 1 }, { k: 'k', label: '高出幾個 σ', min: 0, max: 4, step: 0.25 }],
      fn: function (sc, p, x) {
        var n = x.length, w = wpts(sc, p.pointMin), off = wpts(sc, p.offsetMin || 1440), a = rollAvg(x, w);
        var r = new Float64Array(n).fill(NaN), i;
        for (i = off; i < n; i++) r[i] = a[i] - a[i - off];
        var sg = rollStd(r, wpts(sc, p.sigmaWinMin || 1440), wpts(sc, 360)), above = new Uint8Array(n), c = new Uint8Array(n);
        for (i = 0; i < n; i++) above[i] = (sg[i] === sg[i] && r[i] > p.k * sg[i]) ? 1 : 0;
        for (i = (p.nPoints - 1) * w; i < n; i++) {
          var ok = 1; for (var q = 0; q < p.nPoints; q++) if (!above[i - q * w]) { ok = 0; break; }
          c[i] = ok;
        }
        return c;
      },
      promql: function (p, M) {
        return '# 先用 recording rule 存兩條線\n#   resid = avg_over_time(' + M + '[' + p.pointMin + 'm]) - avg_over_time(' + M + '[' + p.pointMin + 'm] offset 1d)\n#   sigma = stddev_over_time(resid[1d])\nmin_over_time((resid > bool ' + p.k + ' * sigma)[' + (p.pointMin * p.nPoints) + 'm:' + p.pointMin + 'm]) == 1';
      }
    },
    floor_rise: {
      name: 'Strategy 4 看谷底', idea: '忽上忽下的時候不看峰，看谷。這一段的最低點比上一段的最低點高出一截，就是真的在堆。',
      params: [{ k: 'winMin', label: '每段幾分鐘', min: 30, max: 360, step: 10 }, { k: 'rise', label: '谷底高出多少', min: 0, max: 0.5, step: 0.01, rel: 'limit' }, { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 60, step: 5 }],
      fn: function (sc, p, x) {
        var w = wpts(sc, p.winMin), m = once(x, 'min' + w, function () { return rollMin(x, w); }), c = new Uint8Array(x.length);
        for (var i = 2 * w - 1; i < x.length; i++) c[i] = m[i] - m[i - w] > p.rise ? 1 : 0; return c;
      },
      promql: function (p, M) { return 'min_over_time(' + M + '[' + p.winMin + 'm])\n  - min_over_time(' + M + '[' + p.winMin + 'm] offset ' + p.winMin + 'm) > ' + p.rise; }
    }
  };

  function applyFor(cond, f) { // Prometheus 的 for：條件連續成立滿 f 個間隔才 firing
    var n = cond.length, o = new Uint8Array(n), run = 0;
    for (var i = 0; i < n; i++) { run = cond[i] ? run + 1 : 0; o[i] = run >= f + 1 ? 1 : 0; }
    return o;
  }
  function keepFiring(firing, k) { // Prometheus 的 keep_firing_for：條件不成立之後，告警再維持一段時間。在門檻附近一下叫一下不叫的，會併成一次
    var n = firing.length, o = new Uint8Array(n), left = 0;
    for (var i = 0; i < n; i++) { if (firing[i]) { o[i] = 1; left = k; } else if (left > 0) { o[i] = 1; left--; } }
    return o;
  }
  function evalRule(sc, rule) {
    var m = METHODS[rule.method], x = sc.series[rule.series || (m.ratio ? 'bad15' : 'main')];
    if (!x) return new Uint8Array(sc.n);
    var cond = m.fn(sc, rule.params, x);
    var firing = applyFor(cond, Math.round((rule.params.forMin || 0) * 60 / sc.step));
    return rule.params.keepMin ? keepFiring(firing, Math.round(rule.params.keepMin * 60 / sc.step)) : firing;
  }
  /* Strategy 8 分級：規則可以寫 tier: 'notify'（通知），沒寫就是叫人（page）。
   * evalRules 只看叫人的規則，所以底線、分數、預算、過關線都只看叫人層。通知層用 evalTier 另外算。 */
  function tierOf(rule) { return rule.tier === 'notify' ? 'notify' : 'page'; }
  function ofTier(rules, tier) { return rules.filter(function (r) { return tierOf(r) === tier; }); }
  function orInto(o, f) { for (var i = 0; i < f.length; i++) o[i] |= f[i]; }
  function evalTier(sc, rules, tier) { // 同一層的多條規則：任一條叫就算叫
    var list = ofTier(rules, tier), o = list.length ? evalRule(sc, list[0]) : new Uint8Array(sc.n);
    for (var k = 1; k < list.length; k++) orInto(o, evalRule(sc, list[k]));
    return o;
  }
  function evalRules(sc, rules) { return evalTier(sc, rules, 'page'); }

  /* ---------- 3) 計分 ---------- */
  var MERGE_MIN = 30, TAIL_MIN = 60;
  function episodes(sc, firing) { // 連續 firing 算一次；中間斷不到 30 分鐘的併成同一次
    var eps = [], gap = wpts(sc, MERGE_MIN), i = 0, n = firing.length;
    while (i < n) {
      if (!firing[i]) { i++; continue; }
      var s = i; while (i < n && firing[i]) i++;
      if (eps.length && s - eps[eps.length - 1].end <= gap) eps[eps.length - 1].end = i;
      else eps.push({ start: s, end: i });
    }
    return eps;
  }
  function isJump(r) { return r.kind === 'jump'; } // 直接跳起來的：使用者馬上有感，沒有「提早」可言，改看幾分鐘內叫
  function score(sc, firing) {
    var from = sc.scoreFrom || 0, tail = wpts(sc, TAIL_MIN), mins = sc.step / 60;
    var eps = episodes(sc, firing).filter(function (e) { return e.end > from; }); // 基準期裡的告警不算分
    eps.forEach(function (e) { e.kind = 'fa'; });
    var res = sc.incidents.map(function (inc, idx) {
      var first = null, last = null;
      eps.forEach(function (e) {
        if (e.start >= inc.onset && e.start <= inc.end + tail) { e.kind = 'hit'; e.inc = idx; if (!first) first = e; last = e; }
      });
      var lead = first && inc.impact >= 0 ? (inc.impact - first.start) * mins : null;
      var detect = first ? (first.start - inc.onset) * mins : null; // 從開始到第一次叫，幾分鐘
      return { idx: idx, kind: inc.kind, caught: !!first, lead: lead, detect: detect,
        early: isJump(inc) ? detect !== null && detect <= TARGET.jumpAlertMin : lead !== null && lead >= TARGET.minLead,
        runway: inc.impact >= 0 ? (inc.impact - inc.onset) * mins : null,
        reset: last ? Math.max(0, (last.end - inc.end) * mins) : null }; // 解除時間：事故結束後，告警還亮多久
    });
    var fa = eps.filter(function (e) { return e.kind === 'fa'; }).length;
    var leads = res.filter(function (r) { return r.caught && !isJump(r); }).map(function (r) { return r.lead; }).sort(function (a, b) { return a - b; });
    var nEarly = res.filter(function (r) { return r.early; }).length, nMiss = res.filter(function (r) { return !r.caught; }).length;
    var missLead = res.some(function (r) { return !r.caught && !isJump(r); });
    return { episodes: eps, incidents: res, n: res.length, early: nEarly, late: res.length - nEarly - nMiss, miss: nMiss,
      minLead: missLead ? -Infinity : (leads.length ? leads[0] : null), medLead: leads.length ? leads[Math.floor((leads.length - 1) / 2)] : null,
      fa: fa, days: (sc.n - from) * sc.step / 86400 };
  }
  /* 叫人層照 score 算；有通知規則的，多一個 notice。兩層各自計分，一件事故只要有一層提早就算「提早通知」 */
  function scoreRules(sc, rules) {
    var s = score(sc, evalRules(sc, rules)); if (!ofTier(rules, 'notify').length) return s;
    var q = score(sc, evalTier(sc, rules, 'notify'));
    s.notice = { n: s.n, early: s.incidents.filter(function (r, i) { return r.early || q.incidents[i].early; }).length, fa: q.fa, days: s.days, episodes: q.episodes };
    return s;
  }
  // 提早抓到：第一次叫至少早使用者有感 minLead 分鐘。這是留給值班的人反應的時間。更晚的（到事故結束後 TAIL_MIN 分鐘）算晚叫，不算漏。從開始到有感不到 minLead 分鐘的，一定不可能提早
  // 誤報預算 faPer14d：每種模式每 14 天最多幾次，最差的模式算。2026-12-26 由使用者決定是 2 次（之前暫訂 1 次；optimizer/ 和 experiments/ 是用 1 次跑的）
  // 定義：超過極限 limitHoldMin 分鐘以上才算事故，不到的是尖峰，不該叫。直接跳起來的，要在 jumpAlertMin 分鐘內叫
  var TARGET = { catchAll: true, minLead: 15, faPer14d: 2, resetMin: 30, limitHoldMin: 10, jumpAlertMin: 15 };
  function wilsonLo(k, n) { // 題數有限，分數有誤差。這是 95% 把握的下限（Wilson 區間）
    if (!n) return null; var z = 1.96, p = k / n, d = 1 + z * z / n;
    return Math.max(0, (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d);
  }
  function pct(sorted, p) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))] : null; }
  var LEAD_BINS = [0, TARGET.minLead, 60, 240]; // 提早多久的分布：晚了或沒抓到、不到 minLead、minLead–60 分、1–4 小時、超過 4 小時
  function aggregate(scores) { // 把很多組 14 天的分數加總
    var n = 0, early = 0, late = 0, miss = 0, fa = 0, days = 0, leads = [], resets = [], bins = [0, 0, 0, 0, 0], detects = [], missLead = 0, never = 0;
    scores.forEach(function (s) {
      n += s.n; early += s.early; late += s.late; miss += s.miss; fa += s.fa; days += s.days;
      s.incidents.forEach(function (r) {
        if (r.caught && r.reset !== null && r.reset !== undefined) resets.push(r.reset);
        if (isJump(r)) { detects.push(r.caught ? r.detect : Infinity); return; } // 不算進提早量
        if (r.runway === null || r.runway < TARGET.minLead) never++; // 從開始到有感太短，再快也不可能提早
        if (r.caught) leads.push(r.lead); else missLead++;
        var b = 0; if (r.caught && r.lead > 0) { b = 1; LEAD_BINS.forEach(function (edge, i) { if (i && r.lead >= edge) b = i + 1; }); }
        bins[b]++;
      });
    });
    [leads, resets, detects].forEach(function (v) { v.sort(function (a, b) { return a - b; }); });
    var a = { n: n, early: early, late: late, miss: miss, fa: fa, days: days,
      faPer14d: days ? fa / days * 14 : 0,
      minLead: missLead ? -Infinity : (leads.length ? leads[0] : null),
      medLead: leads.length ? leads[Math.floor((leads.length - 1) / 2)] : null };
    // 業界看告警的四個指標：抓到率、準確率、發現時間（這裡量「比使用者早多久」）、解除時間
    a.hits = n - miss; a.alerts = a.hits + fa; a.precision = a.alerts ? a.hits / a.alerts : null;
    a.caught = a.hits; a.caughtRate = n ? a.hits / n : null; a.passCaught = n > 0 && miss === 0; // 底線：有叫到，晚叫的也算
    a.recall = n ? early / n : null; a.recallLo = wilsonLo(early, n); a.neverEarly = never; a.maxEarly = n - never; a.maxRecall = n ? a.maxEarly / n : null; // 這批題目最多能到多少
    a.p10Lead = missLead ? -Infinity : pct(leads, 0.1); a.medReset = pct(resets, 0.5); a.p90Reset = pct(resets, 0.9); a.bins = bins;
    a.nJump = detects.length; a.medDetect = detects.length ? detects[Math.floor((detects.length - 1) / 2)] : null; a.maxDetect = detects.length ? detects[detects.length - 1] : null; // 沒叫的算 Infinity
    a.passReset = a.p90Reset !== null && a.p90Reset <= TARGET.resetMin;
    a.passCatch = n > 0 && early === n; a.passLead = a.passCatch && (a.nJump === n || a.minLead >= TARGET.minLead); a.passFa = a.faPer14d <= TARGET.faPer14d;
    a.pass = a.passCatch && a.passFa; // 提早時間是優化目標，不擋過關
    // 通知層：另外報告，不影響上面任何一個欄位。沒有通知規則的是 null。只算有通知規則的那幾組資料
    var q = scores.filter(function (s) { return s.notice; }).map(function (s) { return s.notice; }), add = function (k) { return q.reduce(function (t, x) { return t + x[k]; }, 0); };
    a.notice = q.length ? { n: add('n'), early: add('early'), rate: add('n') ? add('early') / add('n') : null, fa: add('fa'), days: add('days'), per14d: add('fa') / add('days') * 14 } : null;
    return a;
  }

  /* ---------- 4) 分資料型態，再給一個總成績 ----------
   * 七種資料型態：從基準出發，一次只改一件事。頁面、judge.js --regimes 都用這一份。opt 就是 simulate 的 opt。
   * 要加一種型態，加一列就好；要換總成績的算法，改 overall 就好。 */
  var REGIMES = [
    { id: 'base', name: '基準', what: '平常水位 1 倍，白天高、晚上低，一般雜訊', opt: { profile: 'daily' } },
    { id: 'level085', name: '平常水位低 15%', what: '平常水位 0.85 倍', opt: { profile: 'daily', level: 0.85 } },
    { id: 'level115', name: '平常水位高 15%', what: '平常水位 1.15 倍', opt: { profile: 'daily', level: 1.15 } },
    { id: 'level130', name: '平常水位高 30%', what: '平常水位 1.3 倍', opt: { profile: 'daily', level: 1.3 } },
    { id: 'flat', name: '流量很平', what: '24 小時都在跑，日夜差很小', opt: { profile: 'flat' } },
    { id: 'weekend', name: '週末流量少', what: '週末流量只有平日七成', opt: { profile: 'weekend' } },
    { id: 'noisy', name: '雜訊 3 倍', what: '每分鐘的上下跳動放大 3 倍', opt: { profile: 'daily', noise: 3 } }
  ];
  function crossed(sc) { // 不在事故裡，數字卻超過極限撐了 limitHoldMin 分鐘：照定義這已經是事故，不再是誘餌
    var x = sc.series.main, hold = wpts(sc, TARGET.limitHoldMin), tail = wpts(sc, TAIL_MIN), run = 0;
    function inside(i) { return sc.incidents.some(function (c) { return i >= c.onset && i <= c.end + tail; }); }
    for (var i = sc.scoreFrom || 0; i < x.length; i++) { run = x[i] > sc.limit ? run + 1 : 0; if (run > hold && !inside(i)) return true; }
    return false;
  }
  /* 一組規則在一種資料型態的成績，照同一套順序：底線 → 主要分數和誤報預算 → 過關線 → 平手時。
   * must：慢變事故的 score；jump：跳高題的 score；quiet：[{ metric, name, scores, over }]，每一種模式一組，誤報看最差的一組。over[i] = 第 i 組資料照定義已經是事故 */
  function regimeRow(regime, must, jump, quiet) {
    function worst(get) { var w = null; quiet.forEach(function (q) { var v = get(q); if (v !== null && (!w || v > w.v)) w = { v: v, metric: q.metric, name: q.name }; }); return w; }
    function per14(l) { var a = l.length ? aggregate(l) : null; return a && a.faPer14d; }
    var a = aggregate(must), j = jump.length ? aggregate(jump) : null, nt = quiet.map(function (q) { return { metric: q.metric, name: q.name, n: aggregate(q.scores).notice }; }).filter(function (q) { return q.n; });
    var r = { regime: regime, n: a.n, caught: a.caught, caughtRate: a.caughtRate, early: a.early, recall: a.recall, recallLo: a.recallLo, maxRecall: a.maxRecall, neverEarly: a.neverEarly,
      p90Reset: a.p90Reset, p10Lead: a.p10Lead, minLead: a.minLead, nJump: j ? j.n : 0, jumpOk: j ? j.early : 0, maxDetect: j ? j.maxDetect : null,
      fa: worst(function (q) { return per14(q.scores); }),
      over: quiet.reduce(function (t, q) { return t + q.over.filter(Boolean).length; }, 0), // 幾組資料照定義已經是事故。照樣算進 fa；faClean 是拿掉它們之後的數字，只供對照
      faClean: worst(function (q) { return per14(q.scores.filter(function (_, i) { return !q.over[i]; })); }) };
    r.passFa = r.fa.v <= TARGET.faPer14d;
    r.fails = [!a.passCaught && 'M0', !r.passFa && 'M2', !a.passReset && 'M3', j && !j.passCatch && 'M4'].filter(Boolean); // 編號和報告一樣。沒有跳高題就不判 M4
    r.pass = !r.fails.length;
    r.notice = a.notice && { n: a.notice.n, early: a.notice.early, rate: a.notice.rate, worst: nt.reduce(function (w, q) { return !w || q.n.per14d > w.v ? { v: q.n.per14d, metric: q.metric, name: q.name } : w; }, null) };
    return r;
  }
  /* 總成績 = 每一條線都取最差的資料型態；全部合格才合格。平均只當參考。規則只寫在這裡 */
  function overall(rows) {
    function pick(get, low) { // low：越低越差。一樣差的，取排在前面的
      var w = null, same = true;
      rows.forEach(function (r) { var v = get(r); if (v === null || v === undefined) return; if (!w) w = { v: v, row: r }; else if (v !== w.v) { same = false; if (low ? v < w.v : v > w.v) w = { v: v, row: r }; } });
      if (w) w.same = same; return w;
    }
    function mean(get) { return rows.reduce(function (t, r) { return t + get(r); }, 0) / rows.length; }
    var nt = rows.every(function (r) { return r.notice; });
    return { rows: rows, pass: rows.every(function (r) { return r.pass; }), nPass: rows.filter(function (r) { return r.pass; }).length, passFa: rows.every(function (r) { return r.passFa; }),
      fails: ['M0', 'M2', 'M3', 'M4'].filter(function (m) { return rows.some(function (r) { return r.fails.indexOf(m) >= 0; }); }),
      caught: pick(function (r) { return r.caughtRate; }, true), main: pick(function (r) { return r.recall; }, true), fa: pick(function (r) { return r.fa.v; }), reset: pick(function (r) { return r.p90Reset; }),
      jump: pick(function (r) { return r.maxDetect; }), lead: pick(function (r) { return r.p10Lead; }, true), minLead: pick(function (r) { return r.minLead; }, true),
      mean: { recall: mean(function (r) { return r.recall; }), fa: mean(function (r) { return r.fa.v; }), reset: mean(function (r) { return r.p90Reset; }) }, // 參考用，不進結論
      notice: nt ? { rate: pick(function (r) { return r.notice.rate; }, true), worst: pick(function (r) { return r.notice.worst.v; }) } : null };
  }

  return { REGIMES: REGIMES, crossed: crossed, regimeRow: regimeRow, overall: overall, DAY: DAY, N: N, HIST: HIST, STEP: STEP, T0: T0, BASES: BASES, SCENARIOS: SCENARIOS, SC_BY_ID: SC_BY_ID, METHODS: METHODS, TARGET: TARGET, MERGE_MIN: MERGE_MIN, TAIL_MIN: TAIL_MIN, wilsonLo: wilsonLo,
    simulate: simulate, evalRule: evalRule, evalRules: evalRules, evalTier: evalTier, tierOf: tierOf, ofTier: ofTier, scoreRules: scoreRules, applyFor: applyFor, episodes: episodes, score: score, aggregate: aggregate,
    util: { baseline: baseline, baseExpr: baseExpr, wpts: wpts, prefix: prefix, rollAvg: rollAvg, rollMin: rollMin, rollMax: rollMax, rollStd: rollStd, rollReg: rollReg, mk: mk } };
});
