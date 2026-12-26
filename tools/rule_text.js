/* 規則參數的中文短句。optimize.js --frontier 和 export_search_results.js 共用，兩邊寫法才會一樣。 */
'use strict';
const hold = (p) => (p.forMin ? '、撐 ' + p.forMin + ' 分' : '') + (p.keepMin ? '、至少亮 ' + p.keepMin + ' 分' : '');
const SAY = { // 搜尋實驗用的舊說法（Strategy 命名之前），已經寫進結果檔，不改
  static: (p) => '固定門檻 ' + p.thr + hold(p),
  ratio_base: (p) => '比平常 ' + p.ratio + ' 倍' + hold(p),
  ratio_nojump: (p) => '比平常 ' + p.ratio + ' 倍' + hold(p) + '、排除 ' + p.lookMin + ' 分內瞬跳 ' + p.jump + ' 倍',
  slope: (p) => '看走勢 每小時漲 ' + p.perHour + hold(p),
  floor_rise: (p) => '看谷底 ' + p.winMin + ' 分抬高 ' + p.rise + hold(p)
};
module.exports = (rules) => rules.map((r) => {
  if (!SAY[r.method]) throw new Error('沒有這個手法的說法：' + r.method);
  return SAY[r.method](r.params);
});
