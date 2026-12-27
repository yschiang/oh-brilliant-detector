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
    name: '漸進升高（排除瞬跳）',
    idea: '數字高過正常上限，而且最近幾分鐘內沒有「一分鐘就跳好幾成」的瞬跳。慢慢爬上來的才叫，瞬間跳上去的突波不叫。',
    params: [
      { k: 'thr', label: '正常上限', min: 0, max: 1, step: 0.01, rel: 'limit' },
      { k: 'jump', label: '一分鐘跳幾倍算瞬跳', min: 1.1, max: 3, step: 0.05 },
      { k: 'lookMin', label: '回頭看幾分鐘有沒有瞬跳', min: 5, max: 30, step: 1 },
      { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 30, step: 1 }
    ],
    defaults: function (meta) { return { thr: Math.round(meta.limit * 0.63), jump: 1.5, lookMin: 15, forMin: 2 }; },
    sentence: function (p, sc) { return '高過 ' + p.thr + ' ' + sc.meta.unit + '，而且最近 ' + p.lookMin + ' 分鐘沒有瞬間跳高' + (p.forMin ? '，撐 ' + p.forMin + ' 分鐘' : '') + '就叫'; },
    fn: function (sc, p, x) {
      var ok = jumpGate(sc, x, p.lookMin, p.jump), c = new Uint8Array(x.length);
      for (var i = 0; i < x.length; i++) c[i] = (x[i] > p.thr && ok[i]) ? 1 : 0;
      return c;
    },
    promql: function (p, M) { return M + ' > ' + p.thr + '\n  and\nmax_over_time((' + M + ' / (' + M + ' offset 1m))[' + p.lookMin + 'm:1m]) < ' + p.jump; }
  };
  // 合併版：把「跟昨天同時段比」和「排除瞬跳」接在一起。不用手訂門檻，for 也可以很短
  E.METHODS.ratio_nojump = {
    name: 'Strategy 2 偏離常態，用倍數量（瞬間跳高的不算）',
    idea: '跟平常同一個時間比，高出一個倍數；而且最近一段時間沒有瞬間跳高。門檻不用手訂。',
    params: [
      { k: 'base', label: '跟誰比', options: E.BASES },
      { k: 'winMin', label: '平均幾分鐘', min: 1, max: 30, step: 1 },
      { k: 'ratio', label: '高出幾倍', min: 1.05, max: 3, step: 0.05 },
      { k: 'jump', label: '一分鐘跳幾倍算瞬跳', min: 1.1, max: 3, step: 0.05 },
      { k: 'lookMin', label: '回頭看幾分鐘有沒有瞬跳', min: 5, max: 60, step: 1 },
      { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 30, step: 1 }
    ],
    defaults: function () { return { base: 'med3', winMin: 5, ratio: 1.3, jump: 1.5, lookMin: 15, forMin: 2 }; },
    sentence: function (p) { return '比' + (p.base === 'med3' ? '平常' : p.base === 'w1' ? '上週同一天' : '昨天同時段') + '高出 ' + Math.round((p.ratio - 1) * 100) + '%，而且最近 ' + p.lookMin + ' 分鐘沒有瞬間跳高' + (p.forMin ? '，撐 ' + p.forMin + ' 分鐘' : '') + '就叫'; },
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
    name: 'Strategy 2 偏離常態，用 sigma 量（瞬間跳高的不算）',
    idea: 'sigma＝這條線平常自己抖多大（用最近 3 天算）。高出好幾個 sigma、沒有瞬間跳高，就叫。',
    params: [
      { k: 'base', label: '跟誰比', options: E.BASES },
      { k: 'winMin', label: '平均幾分鐘', min: 1, max: 30, step: 1 },
      { k: 'sigma', label: '高出幾個 sigma', min: 1, max: 10, step: 0.25 },
      { k: 'jump', label: '一分鐘跳幾倍算瞬跳', min: 1.1, max: 3, step: 0.05 },
      { k: 'lookMin', label: '回頭看幾分鐘有沒有瞬跳', min: 5, max: 60, step: 1 },
      { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 30, step: 1 }
    ],
    defaults: function () { return { base: 'med3', winMin: 3, sigma: 4.5, jump: 1.4, lookMin: 30, forMin: 0 }; },
    sentence: function (p) { return '比' + (p.base === 'med3' ? '平常' : p.base === 'w1' ? '上週同一天' : '昨天同時段') + '高出 ' + p.sigma + ' 個 sigma（這條線平常自己抖多大），而且最近 ' + p.lookMin + ' 分鐘沒有瞬間跳高' + (p.forMin ? '，撐 ' + p.forMin + ' 分鐘' : '') + '就叫'; },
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
    name: 'Strategy 5+7 偏離加高度＋撐住與解除',
    idea: '兩件事同時成立、而且撐住才叫：比平常高出一個倍數，數字也高過一條線。叫了之後，要掉到更低的一條線才解除，不會在線附近一直重叫。',
    params: [
      { k: 'base', label: '跟誰比', options: E.BASES },
      { k: 'winMin', label: '平均幾分鐘', min: 1, max: 60, step: 1 },
      { k: 'ratio', label: '高出幾倍', min: 1.05, max: 3, step: 0.01 },
      { k: 'height', label: '同時要高過多少', min: 0, max: 1, step: 0.01, rel: 'limit' },
      { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 120, step: 5 },
      { k: 'clear', label: '掉到平常幾倍以下才解除', min: 1, max: 3, step: 0.01 }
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
    promql: function (p, M, opt) { // ALERTS 是 Prometheus 自己記的「現在哪些告警在叫」。opt.alert 要和告警名稱一樣
      var r = recName(p, M);
      return '(\n' + r + ' > ' + p.ratio + '\n  and\navg_over_time(' + M + '[' + p.winMin + 'm]) > ' + p.height + '\n)\nor\n(\n' + r + ' > ' + p.clear +
        '\n  and ignoring (alertname, alertstate, severity)\nALERTS{alertname="' + ((opt && opt.alert) || 'RatioHeight') + '", alertstate="firing"}\n)';
    }
  };
})(typeof module === 'object' && module.exports ? require('./engine.js') : self.Engine);
