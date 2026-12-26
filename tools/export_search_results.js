/* 把自動搜尋的結果（optimizer/results-*.json、frontier-*.json）整理成頁面用的小檔 site/search-results.js。
 * 用法：node tools/export_search_results.js
 * 同樣的輸入，輸出一定一樣：不寫時間、不寫路徑。
 *
 * 結論代碼 verdict 的規則：
 *   no     做不到：調參資料上，合格的是 0 組（合格 = 全部叫到、誤報在預算內、解除和跳高過關；提早抓到率是分數，不擋）
 *   barely 勉強：有合格的，但選中的那組驗收不合格，或合格的不到 5%
 *   yes    做得到：其他
 * 衝突的線 conflict：只有做不到才算。兩條線各自都有組合過，但沒有一組同時過。
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'site', 'search-results.js');
const METRICS = [['memory', 'Memory'], ['latency', 'Latency'], ['cpu', 'CPU'], ['queue', 'Queue']]; // 頁面上的順序
const PROBES = ['queue', 'cpu'], BARELY_SHARE = 0.05;

const read = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'optimizer', 'results-' + name + '.json'), 'utf8'));
const sayAll = require('./rule_text.js');
const say = (rules) => sayAll(rules.slice(1)); // 第一條是保底，每一組都有，不寫
const round = (v) => Math.round(v * 100) / 100;
const five = (m) => ({ M0: [m.M0.caught, m.M0.n], M1: [m.M1.early, m.M1.n, m.M1.max], M2: round(m.M2.worst), M3: m.M3.worst, M4: m.M4, M5: m.M5.p10, fails: m.fails });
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
  probes[id] = Object.assign(summary(j), { needsStatic: ok.length > 0 && ok.every((k) => k.split('+').includes('static')) }); // 合格的是不是都有那條較低的固定門檻
});
/* 取捨曲線（optimizer/frontier-*.json）：頁面要用的欄位，寫成短陣列省空間，順序寫在 fields。
 * front：提早抓到對誤報。reset：誤報對解除（只有 CPU），只留提早抓到不少於 need 次的。max：最多能提早抓到幾次。refs：人工版、固定門檻、搜尋選中。cloud：其他組，抽樣。 */
const r6 = (v) => typeof v === 'string' ? v : Math.round(v * 1e6) / 1e6; // 有漏抓的提早時間是 '-Infinity'，照抄。 // 留六位，頁面再進位時才不會差一
const FIELDS = ['early', 'caught', 'fa', 'reset', 'lead', 'f1', 'f2'], CLOUD = ['early', 'fa', 'reset'];
function curve(id) {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'optimizer', 'frontier-' + id + '.json'), 'utf8')), row = (x, f) => f.map((k) => r6(x[k]));
  const pt = (p) => ({ params: p.params, rules: p.nRules, tuning: row(p.tuning, FIELDS), acceptance: row(p.acceptance, FIELDS) }), R = j.references;
  return { id, evaluated: j.evaluated, n: { tuning: j.points[0].tuning.n, acceptance: j.points[0].acceptance.n }, max: { tuning: j.points[0].tuning.max, acceptance: j.points[0].acceptance.max }, need: j.resetEarly, front: j.points.map(pt), reset: j.resetPoints && j.resetPoints.map(pt),
    refs: { hand: pt(R.hand), baseline: pt(R.baseline), search: pt(R.search) }, cloud: j.cloud.map((x) => row(x, CLOUD)) };
}
const frontier = { fields: FIELDS, cloudFields: CLOUD, metrics: ['queue', 'memory', 'cpu', 'latency'].map(curve) };
const add = (f) => metrics.reduce((s, m) => s + f(m), 0);
const out = { totals: { evaluated: add((m) => m.evaluated), seconds: round(add((m) => m.seconds)) }, metrics, probes };
fs.writeFileSync(OUT, '/* 由 tools/export_search_results.js 產生，不要手改。M0–M5 和評量報告同一套編號；M0 是 [有叫到, 事故]，M1 是 [提早抓到, 事故, 最多能到]；M5 是最慢一成的提早分鐘數，負的是晚。 */\nwindow.SEARCH = ' + JSON.stringify(out, null, 1) + ';\nwindow.SEARCH.frontier = ' + JSON.stringify(frontier) + ';\n');
console.log(metrics.map((m) => m.name + ' ' + m.verdict + ' ' + m.feasible + '/' + m.evaluated + ' ' + JSON.stringify(m.conflict)).join('\n') + '\n合計 ' + out.totals.evaluated + ' 組，' + out.totals.seconds + ' 秒');
