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
    name: '比平常高，而且是慢慢爬上來的',
    idea: '跟平常同一個時間比，高出一個倍數；而且最近幾分鐘沒有瞬間跳高。門檻不用手訂，也不用等很久才叫。',
    params: [
      { k: 'base', label: '跟誰比', options: E.BASES },
      { k: 'winMin', label: '平均幾分鐘', min: 1, max: 30, step: 1 },
      { k: 'ratio', label: '高出幾倍', min: 1.05, max: 3, step: 0.05 },
      { k: 'jump', label: '一分鐘跳幾倍算瞬跳', min: 1.1, max: 3, step: 0.05 },
      { k: 'lookMin', label: '回頭看幾分鐘有沒有瞬跳', min: 5, max: 30, step: 1 },
      { k: 'forMin', label: '持續幾分鐘才叫', min: 0, max: 30, step: 1 }
    ],
    defaults: function () { return { base: 'med3', winMin: 5, ratio: 1.3, jump: 1.5, lookMin: 15, forMin: 2 }; },
    sentence: function (p) { return '比' + (p.base === 'med3' ? '平常（昨天、上週、上上週取中間值）' : p.base === 'w1' ? '上週同一天' : '昨天同時段') + '高出 ' + Math.round((p.ratio - 1) * 100) + '%，而且最近 ' + p.lookMin + ' 分鐘沒有瞬間跳高' + (p.forMin ? '，撐 ' + p.forMin + ' 分鐘' : '') + '就叫'; },
    fn: function (sc, p, x) {
      var a = U.rollAvg(x, U.wpts(sc, p.winMin)), b = U.baseline(sc, a, p.base), ok = jumpGate(sc, x, p.lookMin, p.jump), c = new Uint8Array(x.length);
      for (var i = 0; i < x.length; i++) c[i] = (b[i] > 0 && a[i] / b[i] > p.ratio && ok[i]) ? 1 : 0;
      return c;
    },
    promql: function (p, M) {
      return 'avg_over_time(' + M + '[' + p.winMin + 'm])\n  / ' + U.baseExpr(M, p.winMin, p.base) + '\n  > ' + p.ratio + '\n  and\nmax_over_time((' + M + ' / (' + M + ' offset 1m))[' + p.lookMin + 'm:1m]) < ' + p.jump;
    }
  };
})(typeof module === 'object' && module.exports ? require('./engine.js') : self.Engine);
