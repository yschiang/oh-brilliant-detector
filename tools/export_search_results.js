/* 把自動搜尋的結果（optimizer/results-*.json）整理成頁面用的小檔 site/search-results.js。
 * 用法：node tools/export_search_results.js
 * 同樣的輸入，輸出一定一樣：不寫時間、不寫路徑。
 *
 * 結論代碼 verdict 的規則：
 *   no     做不到：調參資料上，四條過關線全過的是 0 組
 *   barely 勉強：有全過的，但選中的那組驗收沒過，或全過的不到 5%
 *   yes    做得到：其他
 * 衝突的線 conflict：只有做不到才算。兩條線各自都有組合過，但沒有一組同時過。
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'site', 'search-results.js');
const METRICS = [['memory', 'Memory'], ['latency', 'Latency'], ['cpu', 'CPU'], ['queue', 'Queue']]; // 頁面上的順序
const PROBES = ['queue', 'cpu'], BARELY_SHARE = 0.05;

const read = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'optimizer', 'results-' + name + '.json'), 'utf8'));
const hold = (p) => (p.forMin ? '、撐 ' + p.forMin + ' 分' : '') + (p.keepMin ? '、至少亮 ' + p.keepMin + ' 分' : '');
const SAY = { // 名稱和頁面上「規則判斷」那一站用的一樣
  static: (p) => '固定門檻 ' + p.thr + hold(p),
  ratio_base: (p) => '比平常 ' + p.ratio + ' 倍' + hold(p),
  ratio_nojump: (p) => '比平常 ' + p.ratio + ' 倍' + hold(p) + '、排除 ' + p.lookMin + ' 分內瞬跳 ' + p.jump + ' 倍',
  slope: (p) => '看走勢 每小時漲 ' + p.perHour + hold(p),
  floor_rise: (p) => '看谷底 ' + p.winMin + ' 分抬高 ' + p.rise + hold(p)
};
const say = (rules) => rules.slice(1).map((r) => { // 第一條是保底，每一組都有，不寫
  if (!SAY[r.method]) throw new Error('沒有這個手法的說法：' + r.method);
  return SAY[r.method](r.params);
});
const round = (v) => Math.round(v * 100) / 100;
const five = (m) => ({ M1: [m.M1.early, m.M1.n], M2: round(m.M2.worst), M3: m.M3.worst, M4: m.M4, M5: m.M5.p10, fails: m.fails });
const side = (c) => ({ rules: say(c.rules), tuning: five(c.tuning.metrics), acceptance: five(c.acceptance.metrics) });
function verdict(j) {
  if (!j.feasibleOnTuning) return 'no';
  return j.chosen.acceptance.metrics.fails.length || j.feasibleOnTuning / j.evaluated < BARELY_SHARE ? 'barely' : 'yes';
}
function conflict(j) {
  if (j.feasibleOnTuning) return [];
  const c = j.conflicts;
  return Object.keys(c.pairPass).map((k) => k.split('+')).filter((p) => !c.pairPass[p.join('+')] && c.pass[p[0]] && c.pass[p[1]]);
}
function summary(j) {
  return { space: j.spaceSize, evaluated: j.evaluated, feasible: j.feasibleOnTuning, seconds: j.runtimeSec.total, datasets: j.datasets,
    verdict: verdict(j), conflict: conflict(j), chosen: side(j.chosen) };
}

const metrics = METRICS.map(([id, name]) => { const j = read(id); return Object.assign({ id, name }, summary(j), { hand: side(j.handTuned) }); });
const probes = {};
PROBES.forEach((id) => {
  const j = read(id + '.probe'), ok = Object.keys(j.feasibleByTypes).filter((k) => j.feasibleByTypes[k].feasible > 0);
  probes[id] = Object.assign(summary(j), { needsStatic: ok.length > 0 && ok.every((k) => k.split('+').includes('static')) }); // 全過的是不是都有那條較低的固定門檻
});
const add = (f) => metrics.reduce((s, m) => s + f(m), 0);
const out = { totals: { evaluated: add((m) => m.evaluated), seconds: round(add((m) => m.seconds)) }, metrics, probes };
fs.writeFileSync(OUT, '/* 由 tools/export_search_results.js 產生，不要手改。M1–M5 和評量報告同一套編號；M5 是最慢一成的提早分鐘數，負的是晚。 */\nwindow.SEARCH = ' + JSON.stringify(out, null, 1) + ';\n');
console.log(metrics.map((m) => m.name + ' ' + m.verdict + ' ' + m.feasible + '/' + m.evaluated + ' ' + JSON.stringify(m.conflict)).join('\n') + '\n合計 ' + out.totals.evaluated + ' 組，' + out.totals.seconds + ' 秒');
