/* 委員會新增的手法。瀏覽器和 Node 共用。 */
(function (E) {
  'use strict';
  var U = E.util;
  function jumpGate(sc, x, lookMin, jump) { // 最近 lookMin 分鐘內，有沒有「一個間隔就跳 jump 倍」的瞬跳。回傳 1 = 沒有瞬跳
    var n = x.length, jr = new Float64Array(n), ok = new Uint8Array(n), i;
    for (i = 1; i < n; i++) jr[i] = x[i - 1] > 0 ? x[i] / x[i - 1] : 0;
    var mx = U.rollMax(jr, U.wpts(sc, lookMin));
    for (i = 0; i < n; i++) ok[i] = mx[i] < jump ? 1 : 0;
    return ok;
  }
  // 方案 A（Fable）提出：高過一條線，而且是慢慢爬上來的
  E.METHODS.gradual = {
    name: '漸進升高（含突波濾除）',
    idea: '超過門檻，且回看視窗內沒有突波，才告警。',
    params: [
      { k: 'thr', label: '門檻', min: 0, max: 1, step: 0.01, rel: 'limit' },
      { k: 'jump', label: '突波濾除：倍數門檻', min: 1.1, max: 3, step: 0.05 },
      { k: 'lookMin', label: '突波濾除：回看視窗（分鐘）', min: 5, max: 30, step: 1 },
      { k: 'forMin', label: '持續時間（分鐘）', min: 0, max: 30, step: 1 }
    ],
    defaults: function (meta) { return { thr: Math.round(meta.limit * 0.63), jump: 1.5, lookMin: 15, forMin: 2 }; },
    sentence: function (p, sc) { return '超過 ' + p.thr + ' ' + sc.meta.unit + '，而且最近 ' + p.lookMin + ' 分鐘沒有突波' + (p.forMin ? '，持續 ' + p.forMin + ' 分鐘' : '') + '就告警'; },
    fn: function (sc, p, x) {
      var ok = jumpGate(sc, x, p.lookMin, p.jump), c = new Uint8Array(x.length);
      for (var i = 0; i < x.length; i++) c[i] = (x[i] > p.thr && ok[i]) ? 1 : 0;
      return c;
    },
    promql: function (p, M) { return M + ' > ' + p.thr + '\n  and\nmax_over_time((' + M + ' / (' + M + ' offset 1m))[' + p.lookMin + 'm:1m]) < ' + p.jump; }
  };
  // 合併版：把「跟昨天同時段比」和「排除瞬跳」接在一起。不用手訂門檻，for 也可以很短
  E.METHODS.ratio_nojump = {
    name: 'Strategy 2 偏離基線（倍數），含突波濾除',
    idea: '超過基線指定倍數，且回看視窗內沒有突波（spike），才告警。',
    params: [
      { k: 'base', label: '基線取法', options: E.BASES },
      { k: 'winMin', label: '平均視窗（分鐘）', min: 1, max: 30, step: 1 },
      { k: 'ratio', label: '相對基線倍數', min: 1.05, max: 3, step: 0.05 },
      { k: 'jump', label: '突波濾除：倍數門檻', min: 1.1, max: 3, step: 0.05 },
      { k: 'lookMin', label: '突波濾除：回看視窗（分鐘）', min: 5, max: 60, step: 1 },
      { k: 'forMin', label: '持續時間（分鐘）', min: 0, max: 30, step: 1 }
    ],
    defaults: function () { return { base: 'med3', winMin: 5, ratio: 1.3, jump: 1.5, lookMin: 15, forMin: 2 }; },
    sentence: function (p) { return '高於' + (p.base === 'med3' ? '基線' : p.base === 'w1' ? '前 7 天同時段' : '前 1 天同時段') + ' ' + Math.round((p.ratio - 1) * 100) + '%，而且最近 ' + p.lookMin + ' 分鐘沒有突波' + (p.forMin ? '，持續 ' + p.forMin + ' 分鐘' : '') + '就告警'; },
    fn: function (sc, p, x) {
      var a = U.rollAvg(x, U.wpts(sc, p.winMin)), b = U.baseline(sc, a, p.base), ok = jumpGate(sc, x, p.lookMin, p.jump), c = new Uint8Array(x.length);
      for (var i = 0; i < x.length; i++) c[i] = (b[i] > 0 && a[i] / b[i] > p.ratio && ok[i]) ? 1 : 0;
      return c;
    },
    promql: function (p, M) {
      return 'avg_over_time(' + M + '[' + p.winMin + 'm])\n  / ' + U.baseExpr(M, p.winMin, p.base) + '\n  > ' + p.ratio + '\n  and\n' + noJumpQl(p, M);
    }
  };
  function noJumpQl(p, M) { return 'max_over_time((' + M + ' / (' + M + ' offset 1m))[' + (p.lookMin > 1 ? p.lookMin - 1 + 'm' : '') + '30s:1m]) < ' + p.jump; } // [14m30s:1m] 剛好 15 點；寫 [15m:1m] 會變 16 點
  /* Strategy 2 的另一種量法：不看幾倍，看高出幾個 sigma。實驗在 experiments/both/（G3）。
   * sigma = 這條線平常自己抖多大：最近 3 天「和平常的差」的絕對值，取中位數，乘 1.4826。有值的不到 360 分鐘就不算，規則不叫 */
  var SIGMA = { days: 3, minPts: 360, k: 1.4826 };
  function rollMedAbs(d, span, minPts) { // 最近 span 點絕對值的中位數，跳過 NaN。先把全部的值排好名次，視窗往前滑一格只動兩個計數（Fenwick 樹），不用每分鐘重排
    var n = d.length, o = new Float64Array(n).fill(NaN), ix = new Int32Array(n), m = 0, i;
    for (i = 0; i < n; i++) if (d[i] === d[i]) ix[m++] = i;
    if (!m) return o;
    var v = new Float64Array(m), rank = new Int32Array(n), tree = new Int32Array(m + 1), top = 1, c = 0, j;
    for (j = 0; j < m; j++) v[j] = Math.abs(d[ix[j]]);
    v.sort(); while (top * 2 <= m) top *= 2;
    for (j = 0; j < m; j++) { var x = Math.abs(d[ix[j]]), lo = 0, hi = m - 1; while (lo < hi) { var q = (lo + hi) >> 1; if (v[q] < x) lo = q + 1; else hi = q; } rank[ix[j]] = lo + 1; }
    function put(r, add) { for (; r <= m; r += r & -r) tree[r] += add; }
    function kth(k) { var p = 0; for (var b = top; b; b >>= 1) if (p + b <= m && tree[p + b] < k) { p += b; k -= tree[p]; } return v[p]; } // 第 k 小，k 從 1 開始
    for (i = ix[0]; i < n; i++) {
      if (rank[i]) { put(rank[i], 1); c++; }
      if (i >= span && rank[i - span]) { put(rank[i - span], -1); c--; }
      if (c >= minPts) { var h = (c + 1) >> 1; o[i] = c % 2 ? kth(h) : (kth(h) + kth(h + 1)) / 2; }
    }
    return o;
  }
  var zMemo = new WeakMap(); // 每條線留最近一次算好的：拉「高出幾個 sigma」這類拉桿時，不用重算 3 天的中位數
  function sigmaOf(sc, x, p) { // 回傳 { z 現在高出幾個 sigma, sigma }，算不出來是 NaN。sc.skip[i] = 1：這一分鐘不拿來算 sigma（回測遇到缺資料用）
    var key = p.winMin + '|' + p.base + '|' + sc.step, m = zMemo.get(x); if (m && m.key === key && m.skip === sc.skip) return m;
    var n = x.length, a = U.rollAvg(x, U.wpts(sc, p.winMin)), b = U.baseline(sc, a, p.base), d = new Float64Array(n), z = new Float64Array(n), i;
    for (i = 0; i < n; i++) { d[i] = a[i] - b[i]; if (Math.abs(d[i]) < 1e-9 * Math.abs(b[i])) d[i] = 0; z[i] = sc.skip && sc.skip[i] ? NaN : d[i]; } // 一模一樣的兩個平均，相減會剩小數誤差，當成 0
    var s = rollMedAbs(z, U.wpts(sc, SIGMA.days * 1440), U.wpts(sc, SIGMA.minPts));
    for (i = 0; i < n; i++) { s[i] *= SIGMA.k; z[i] = d[i] / s[i]; }
    zMemo.set(x, m = { key: key, skip: sc.skip, z: z, sigma: s }); return m;
  }
  E.METHODS.sigma_nojump = {
    name: 'Strategy 2 偏離基線（sigma），含突波濾除',
    idea: 'sigma 是指標近 3 天偏離基線的正常波動幅度。偏離超過指定的 sigma 數，且沒有突波（spike），才告警。',
    params: [
      { k: 'base', label: '基線取法', options: E.BASES },
      { k: 'winMin', label: '平均視窗（分鐘）', min: 1, max: 30, step: 1 },
      { k: 'sigma', label: '偏離基線的 sigma 數', min: 1, max: 10, step: 0.25 },
      { k: 'jump', label: '突波濾除：倍數門檻', min: 1.1, max: 3, step: 0.05 },
      { k: 'lookMin', label: '突波濾除：回看視窗（分鐘）', min: 5, max: 60, step: 1 },
      { k: 'forMin', label: '持續時間（分鐘）', min: 0, max: 30, step: 1 }
    ],
    defaults: function () { return { base: 'med3', winMin: 3, sigma: 4.5, jump: 1.4, lookMin: 30, forMin: 0 }; },
    sentence: function (p) { return '高於' + (p.base === 'med3' ? '基線' : p.base === 'w1' ? '前 7 天同時段' : '前 1 天同時段') + ' ' + p.sigma + ' 個 sigma（波動幅度），而且最近 ' + p.lookMin + ' 分鐘沒有突波' + (p.forMin ? '，持續 ' + p.forMin + ' 分鐘' : '') + '就告警'; },
    fn: function (sc, p, x) {
      var z = sigmaOf(sc, x, p).z, ok = jumpGate(sc, x, p.lookMin, p.jump), c = new Uint8Array(x.length), h = p.sigma + 1e-9;
      for (var i = 0; i < x.length; i++) c[i] = (z[i] > h && ok[i]) ? 1 : 0;
      return c;
    },
    records: function (p, M) { // 三條線先算好、存起來，順序不能換
      var r = sigmaNames(p, M), a = 'avg_over_time(' + M + '[' + p.winMin + 'm])', w = '[' + (SIGMA.days * 24 - 1) + 'h59m30s]'; // 71h59m30s：每分鐘一點，剛好 4,320 點
      return [{ record: r.normal, expr: U.baseExpr(M, p.winMin, p.base) }, { record: r.abs, expr: 'abs(' + a + ' - ' + r.normal + ')' },
        { record: r.sigma, expr: SIGMA.k + ' * quantile_over_time(0.5, ' + r.abs + w + ')\n  and count_over_time(' + r.abs + w + ') >= ' + SIGMA.minPts }];
    },
    promql: function (p, M) { var r = sigmaNames(p, M); return '(avg_over_time(' + M + '[' + p.winMin + 'm]) - ' + r.normal + ')\n  / ' + r.sigma + '\n  > ' + p.sigma + '\n  and\n' + noJumpQl(p, M); }
  };
  function sigmaNames(p, M) { var h = M.split(/[_:]/)[0], t = (p.base === 'med3' ? '' : '_' + p.base) + ':' + p.winMin + 'm'; return { normal: h + ':normal' + t, abs: h + ':above_normal_abs' + t, sigma: h + ':sigma' + t }; }
  E.SIGMA = SIGMA; E.util.sigmaOf = sigmaOf;
  // Strategy 5+7：比平常高，而且高過一條線，才叫；叫了之後，倍數掉到另一條更低的線才解除（解除不看高度）。實驗在 experiments/strategies/
  function recName(p, M) { return M.split(/[_:]/)[0] + ':ratio_to_normal' + (p.base === 'med3' ? '' : '_' + p.base) + ':' + p.winMin + 'm'; }
  E.METHODS.ratio_height = {
    name: 'Strategy 5+7 偏離基線＋絕對高度',
    idea: '同時超過基線倍數和絕對高度，並持續一段時間才告警；低於解除倍數才解除，避免在門檻附近反覆告警。',
    params: [
      { k: 'base', label: '基線取法', options: E.BASES },
      { k: 'winMin', label: '平均視窗（分鐘）', min: 1, max: 60, step: 1 },
      { k: 'ratio', label: '相對基線倍數', min: 1.05, max: 3, step: 0.01 },
      { k: 'height', label: '絕對高度', min: 0, max: 1, step: 0.01, rel: 'limit' },
      { k: 'forMin', label: '持續時間（分鐘）', min: 0, max: 120, step: 5 },
      { k: 'clear', label: '解除倍數', min: 1, max: 3, step: 0.01 }
    ],
    defaults: function (meta) { return { base: 'med3', winMin: 10, ratio: 1.15, height: Math.round(meta.limit * 0.8), forMin: 15, clear: 1.06 }; },
    fn: function (sc, p, x) { // 條件 =（倍數和高度都過）或（上一分鐘正在叫，而且還高過解除的線）。外面照常套 for
      var a = U.rollAvg(x, U.wpts(sc, p.winMin)), b = U.baseline(sc, a, p.base), c = new Uint8Array(x.length), f = Math.round((p.forMin || 0) * 60 / sc.step), run = 0;
      for (var i = 0; i < x.length; i++) {
        var q = b[i] > 0 ? a[i] / b[i] : NaN; // 沒有歷史就沒有倍數，不叫
        if ((q > p.ratio && a[i] > p.height) || (run > f && q > p.clear)) { c[i] = 1; run++; } else run = 0; // run > f：上一分鐘正在叫
      }
      return c;
    },
    records: function (p, M) { return [{ record: recName(p, M), expr: 'avg_over_time(' + M + '[' + p.winMin + 'm])\n  / ' + U.baseExpr(M, p.winMin, p.base) }]; }, // 倍數先算好、存起來
    promql: function (p, M, opt) { // ALERTS 是 Prometheus 自己記的「現在哪些告警在叫」。opt.alert 要和告警名稱一樣；opt.severity（回測工具會給）要和自己的 severity 一樣，才不會讀到別的檔的告警
      var r = recName(p, M);
      return '(\n' + r + ' > ' + p.ratio + '\n  and\navg_over_time(' + M + '[' + p.winMin + 'm]) > ' + p.height + '\n)\nor\n(\n' + r + ' > ' + p.clear +
        '\n  and ignoring (alertname, alertstate, severity)\nALERTS{alertname="' + ((opt && opt.alert) || 'RatioHeight') + '", alertstate="firing"' + (opt && opt.severity ? ', severity="' + opt.severity + '"' : '') + '}\n)';
    }
  };
  /* ---------- 只給回測工具用的手法（2026-12-29）。都沒有 defaults，所以「參數調校」的清單不會出現 ----------
   * 條件和 experiments/allstrategies 一樣（backtest/check-families.js 逐一對帳）；PromQL 用 promtool 或真的 Prometheus 逐分鐘比過（backtest/check-promql.js）。
   * 從 sc.scoreFrom（可以評估的第一分鐘）開始累積。sc.skip[i] = 1：這一分鐘缺資料，不累積；缺超過 14 分鐘就從頭累積（和下面 PromQL 的 [15m] 一樣）。 */
  var LAST = { x: null, skip: null, m: {} }; // 同一條線的中間結果，只留最後一條線的
  function keep(sc, x, key, fn) { if (LAST.x !== x || LAST.skip !== sc.skip || LAST.from !== sc.scoreFrom) LAST = { x: x, skip: sc.skip, from: sc.scoreFrom, m: {} }; return LAST.m[key] || (LAST.m[key] = fn()); }
  function avgK(sc, x, w) { return keep(sc, x, 'a' + w, function () { return U.rollAvg(x, U.wpts(sc, w)); }); }
  function ratioK(sc, x, w, base) { return keep(sc, x, 'r' + w + base, function () { var a = avgK(sc, x, w), b = U.baseline(sc, a, base), o = new Float64Array(x.length); for (var i = 0; i < x.length; i++) o[i] = b[i] > 0 ? a[i] / b[i] : NaN; return o; }); }
  function gateK(sc, x, look, jump) { return keep(sc, x, 'g' + look + '|' + jump, function () { return jumpGate(sc, x, look, jump); }); }
  function andGate(sc, x, p, c) { if (p.jump) { var ok = gateK(sc, x, p.lookMin, p.jump); for (var i = 0; i < c.length; i++) c[i] &= ok[i]; } return c; }
  function devK(sc, x, p) { // 偏離：倍數 − 1，或高出幾個 sigma。算不出來、sigma 是 0 的，是 NaN
    return keep(sc, x, 'd' + p.unit + p.winMin + p.base, function () { var n = x.length, o = new Float64Array(n).fill(NaN), i;
      if (p.unit === 'ratio') { var r = ratioK(sc, x, p.winMin, p.base); for (i = 0; i < n; i++) o[i] = r[i] - 1; }
      else { var q = sigmaOf(sc, x, { winMin: p.winMin, base: p.base }); for (i = 0; i < n; i++) if (q.sigma[i] > 0) o[i] = q.z[i]; }
      return o; });
  }
  function accLine(sc, x, p, step, key) { return keep(sc, x, 'l' + key + p.unit + p.winMin + p.base, function () { var y = devK(sc, x, p), n = x.length, o = new Float64Array(n), s = 0, off = 0; for (var i = sc.scoreFrom || 0; i < n; i++) { if (sc.skip && sc.skip[i]) { off++; o[i] = s; continue; } if (off > 14) s = 0; off = 0; o[i] = s = step(s, y[i] === y[i] ? y[i] : 0); } return o; }); }
  function overH(sc, x, p, s) { var c = new Uint8Array(x.length), h = p.h + 1e-9; for (var i = 0; i < x.length; i++) c[i] = s[i] > h ? 1 : 0; return andGate(sc, x, p, c); }
  function r6(v) { return +v.toFixed(6); }
  function tag(v) { return String(v).replace(/\./g, '_'); }
  function head(M) { return M.split(/[_:]/)[0]; }
  function win(m) { return m > 1 ? (m - 1) + 'm30s' : '30s'; } // 存好的線剛好每分鐘一點，這樣寫剛好 m 點
  function devRecords(p, M) { // 偏離那條線要先存哪幾條。最後一條就是它
    if (p.unit === 'ratio') { var n = recName(p, M); return E.METHODS.ratio_height.records(p, M).concat({ record: head(M) + ':deviation' + (p.base === 'med3' ? '' : '_' + p.base) + ':' + p.winMin + 'm', expr: n + ' - 1' }); }
    var r = sigmaNames(p, M); return E.METHODS.sigma_nojump.records(p, M).concat({ record: head(M) + ':sigmas_above_normal' + (p.base === 'med3' ? '' : '_' + p.base) + ':' + p.winMin + 'm', expr: '(avg_over_time(' + M + '[' + p.winMin + 'm]) - ' + r.normal + ')\n  / (' + r.sigma + ' > 0)' });
  }
  function withGate(p, M, e) { return p.jump ? e + '\n  and\n' + noJumpQl(p, M) : e; }
  function lastOf(records) { return records[records.length - 1].record; }
  var P_BASE = { k: 'base', label: '基線取法', options: E.BASES }, P_FOR = { k: 'forMin', label: '持續時間（分鐘）' }, P_JUMP = [{ k: 'jump', label: '突波濾除：倍數門檻' }, { k: 'lookMin', label: '突波濾除：回看視窗（分鐘）' }], ACC = [P_BASE, { k: 'unit', label: '偏離的單位' }, { k: 'winMin', label: '平均視窗（分鐘）' }];

  E.METHODS.ewma = {
    name: '指數加權平均（EWMA）', idea: '把偏離基線的程度做指數加權平均，越近的分鐘權重越大；平均超過門檻才告警。', skips: true,
    params: ACC.concat([{ k: 'a', label: '最新一分鐘的權重' }, { k: 'h', label: '門檻' }], P_JUMP, P_FOR),
    fn: function (sc, p, x) { var a = p.a, b = 1 - a; return overH(sc, x, p, accLine(sc, x, p, function (s, y) { return a * y + b * s; }, 'e' + a)); },
    records: function (p, M) { var d = devRecords(p, M), y = lastOf(d), n = head(M) + ':ewma_' + p.unit + (p.base === 'med3' ? '' : '_' + p.base) + '_a' + tag(p.a) + ':' + p.winMin + 'm'; return d.concat({ record: n, expr: p.a + ' * ' + y + '\n  + ' + r6(1 - p.a) + ' * last_over_time(' + n + '[15m] offset 1m)\nor\n' + p.a + ' * ' + y }); },
    promql: function (p, M) { return withGate(p, M, lastOf(this.records(p, M)) + ' > ' + p.h); }
  };
  E.METHODS.cusum = {
    name: '累積和（CUSUM）', idea: '每分鐘把偏離基線超出容許量的部分累加起來，低於容許量就往下扣；累積超過門檻才告警。', skips: true,
    params: ACC.concat([{ k: 'k', label: '每分鐘容許的偏離' }, { k: 'h', label: '門檻' }, { k: 'top', label: '封頂（門檻的幾倍）' }], P_JUMP, P_FOR),
    fn: function (sc, p, x) { var k = p.k, lim = p.top ? p.top * p.h : Infinity; return overH(sc, x, p, accLine(sc, x, p, function (s, y) { s += y - k; return s < 0 ? 0 : s > lim ? lim : s; }, 'c' + k + '|' + lim)); },
    records: function (p, M) { var d = devRecords(p, M), y = lastOf(d), n = head(M) + ':cusum_' + p.unit + (p.base === 'med3' ? '' : '_' + p.base) + '_k' + tag(p.k) + (p.top ? '_max' + tag(r6(p.top * p.h)) : '') + ':' + p.winMin + 'm', top = function (e) { return p.top ? 'clamp_max(' + e + ', ' + r6(p.top * p.h) + ')' : e; };
      return d.concat({ record: n, expr: top('clamp_min(last_over_time(' + n + '[15m] offset 1m) + ' + y + ' - ' + p.k + ', 0)') + '\nor\n' + top('clamp_min(' + y + ' - ' + p.k + ', 0)') }); },
    promql: function (p, M) { return withGate(p, M, lastOf(this.records(p, M)) + ' > ' + p.h); }
  };
  E.METHODS.ratio_two = {
    name: 'Strategy 6 長短視窗，跟基線比', idea: '長視窗和短視窗的平均，都要超過各自基線的指定倍數才告警。長的排除瞬間，短的確認還在發生。',
    params: [P_BASE, { k: 'longMin', label: '長視窗（分鐘）' }, { k: 'shortMin', label: '短視窗（分鐘）' }, { k: 'ratio', label: '相對基線倍數' }].concat(P_JUMP, P_FOR),
    fn: function (sc, p, x) { var a = ratioK(sc, x, p.longMin, p.base), b = ratioK(sc, x, p.shortMin, p.base), c = new Uint8Array(x.length); for (var i = 0; i < x.length; i++) c[i] = a[i] > p.ratio && b[i] > p.ratio ? 1 : 0; return andGate(sc, x, p, c); },
    records: function (p, M) { return [p.longMin, p.shortMin].reduce(function (l, w) { return l.concat(E.METHODS.ratio_height.records({ base: p.base, winMin: w }, M)); }, []); },
    promql: function (p, M) { return withGate(p, M, recName({ base: p.base, winMin: p.longMin }, M) + ' > ' + p.ratio + '\n  and\n' + recName({ base: p.base, winMin: p.shortMin }, M) + ' > ' + p.ratio); }
  };
  /* 分位數線：過去 14 天（往前挪 1 小時）每分鐘的平均，排在第幾 %。至少要有一半的分鐘。內插和 quantile_over_time 一樣 */
  var LINE = { days: 14, offMin: 60, qs: [0.75, 0.9, 0.95, 0.99, 0.999] };
  function quantLines(sc, x, w) {
    return keep(sc, x, 'q' + w, function () {
      var n = x.length, span = LINE.days * 1440, off = LINE.offMin, a = avgK(sc, x, w), out = LINE.qs.map(function () { return new Float64Array(n).fill(NaN); }), from = sc.scoreFrom || 0, ids = [], i, z;
      for (i = 0; i < n; i++) if (a[i] === a[i] && !(sc.skip && sc.skip[i])) ids.push(i); if (!ids.length) return out;
      var srt = Float64Array.from(ids, function (j) { return a[j]; }).sort(), m = 0; for (i = 0; i < srt.length; i++) if (!i || srt[i] !== srt[m - 1]) srt[m++] = srt[i];
      var rank = new Int32Array(n), tree = new Int32Array(m + 1), top = 1, c = 0; while (top * 2 <= m) top *= 2;
      ids.forEach(function (j) { var lo = 0, hi = m - 1, v = a[j]; while (lo < hi) { var h = (lo + hi) >> 1; if (srt[h] < v) lo = h + 1; else hi = h; } rank[j] = lo + 1; });
      function put(r, s) { for (; r <= m; r += r & -r) tree[r] += s; }
      function kth(k) { var p = 0; for (var b = top; b; b >>= 1) if (p + b <= m && tree[p + b] < k) { p += b; k -= tree[p]; } return srt[p]; }
      for (i = 0; i + off < n; i++) { if (rank[i]) { put(rank[i], 1); c++; } var j = i - span; if (j >= 0 && rank[j]) { put(rank[j], -1); c--; } var t = i + off; if (t < from || c < span / 2) continue;
        for (z = 0; z < LINE.qs.length; z++) { var h = LINE.qs[z] * (c - 1), lo = Math.floor(h + 1e-9), g = h - lo, A = kth(lo + 1); out[z][t] = g > 1e-9 ? A + (kth(lo + 2) - A) * g : A; } }
      return out;
    });
  }
  E.METHODS.sustained = {
    name: '持續高於分位數線', idea: '門檻是過去 14 天的分位數乘上倍數。最近 N 分鐘裡，有 M 分鐘高過它才告警。', skips: true,
    params: [{ k: 'winMin', label: '平均視窗（分鐘）' }, { k: 'q', label: '分位數' }, { k: 'ratio', label: '倍數' }, { k: 'm', label: '至少幾分鐘' }, { k: 'n', label: '最近幾分鐘' }],
    fn: function (sc, p, x) { var a = avgK(sc, x, p.winMin), l = quantLines(sc, x, p.winMin)[LINE.qs.indexOf(p.q)], n = x.length, b = new Uint8Array(n), c = new Uint8Array(n), k = 0, from = sc.scoreFrom || 0; for (var i = from; i < n; i++) { b[i] = !(sc.skip && sc.skip[i]) && a[i] > p.ratio * l[i] * (1 + 1e-9) ? 1 : 0; k += b[i]; if (i - p.n >= from) k -= b[i - p.n]; c[i] = k >= p.m ? 1 : 0; } return c; },
    records: function (p, M) { var h = head(M), w = ':' + p.winMin + 'm', a = h + ':avg' + w, l = h + ':q' + tag(p.q) + '_14d' + w, r = '[' + (LINE.days - 1) + 'd23h59m30s] offset ' + LINE.offMin + 'm';
      return [{ record: a, expr: 'avg_over_time(' + M + '[' + p.winMin + 'm])' }, { record: l, expr: 'quantile_over_time(' + p.q + ', ' + a + r + ')\n  and count_over_time(' + a + r + ') >= ' + LINE.days * 720 }, { record: h + ':above_q' + tag(p.q) + '_x' + tag(p.ratio) + w, expr: a + ' > bool ' + p.ratio + ' * ' + l }]; },
    promql: function (p, M) { return 'sum_over_time(' + lastOf(this.records(p, M)) + '[' + win(p.n) + ']) >= ' + p.m; }
  };
  /* 引擎已經有、但 PromQL 不能直接貼進規則檔的三種，補上可以直接用的寫法。條件和引擎一樣 */
  E.METHODS.avg_two = { // 引擎的 burn 看「壞的比例」；這一種看指標本身
    name: 'Strategy 6 長短視窗', idea: '長視窗和短視窗的平均都超過同一個門檻才告警。', params: [{ k: 'longMin', label: '長視窗（分鐘）' }, { k: 'shortMin', label: '短視窗（分鐘）' }, { k: 'thr', label: '門檻', rel: 'limit' }, P_FOR],
    fn: function (sc, p, x) { return E.METHODS.burn.fn(sc, { longMin: p.longMin, shortMin: p.shortMin, factor: 1, budget: p.thr }, x); },
    promql: function (p, M) { return 'avg_over_time(' + M + '[' + p.longMin + 'm]) > ' + p.thr + '\n  and\navg_over_time(' + M + '[' + p.shortMin + 'm]) > ' + p.thr; }
  };
  E.METHODS.spc_points = {
    name: '連續點規則', idea: '每隔幾分鐘取一點，連續幾點都比前 1 天或前 7 天同時段高出幾個標準差才告警。', params: E.METHODS.spc.params.concat([{ k: 'offsetMin', label: '跟多久以前比（分鐘）' }, P_FOR]),
    fn: function (sc, p, x) { return E.METHODS.spc.fn(sc, p, x); },
    records: function (p, M) { var h = head(M), w = ':' + p.pointMin + 'm', d = p.offsetMin / 1440 + 'd', r = h + ':diff_' + d + w, a = 'avg_over_time(' + M + '[' + p.pointMin + 'm]', s = r + '[23h59m30s]'; return [{ record: r, expr: a + ') - ' + a + ' offset ' + d + ')' }, { record: h + ':above_diff_' + d + '_k' + tag(p.k) + w, expr: '(' + r + ' > bool ' + p.k + ' * stddev_over_time(' + s + '))\n  and count_over_time(' + s + ') >= 360' }]; },
    promql: function (p, M) { var r = lastOf(this.records(p, M)), l = []; for (var q = 0; q < p.nPoints; q++) l.push(r + (q ? ' offset ' + q * p.pointMin + 'm' : '') + ' == 1'); return l.join('\n  and\n'); }
  };
  E.METHODS.predict.exactQl = function (p, M) { return 'predict_linear(' + M + '[' + p.winMin + 'm], ' + (p.aheadMin * 60 - 30) + ') > ' + p.limit; }; // predict_linear 從評估的時刻往後推；引擎從最後一個取樣點推。每分鐘取一點，平均早半分鐘，所以少推 30 秒
  E.METHODS.gradual.exactQl = function (p, M) { return M + ' > ' + p.thr + '\n  and\n' + noJumpQl(p, M); }; // 回測工具用這個：剛好看 lookMin 分鐘。上面的 promql 會多看一分鐘
})(typeof module === 'object' && module.exports ? require('./engine.js') : self.Engine);
