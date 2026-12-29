#!/usr/bin/env node
/* 「各策略評比（模擬）」的資料。從 experiments/allstrategies/ 存好的結果檔整理成 site/strategy-results.js。
 * 另外算兩組頁面文字要用的數字（pages），約幾秒：基準情境不含 Latency 的提前偵測；對抗測試、回測示範的誤報。規則或種子變了，--check 就不會過。
 * 用法：node tools/export_strategy_results.js           重算、寫檔
 *       node tools/export_strategy_results.js --check   重算，和現在的檔逐字比；不一樣就回傳 1
 * 數字讀 results-read-check.json（驗收）、results-read-final.json（最後一批）、picks.json（挑了哪些設定）。
 * PromQL 驗過沒有，讀 backtest/check-promql.json 和 backtest/strategies.js 的家族清單。
 * 句子讀 QUICK.md（「答案」那一段、「可以說」的清單），只把「現行規則」換成「基線規則」，其他一字不改。
 * 算法和 QUICK.md 一樣：提前、漏報取七種資料情境最差的；誤報是網站的算法（事故資料的空檔、干擾案例，取最差的一種）。
 */
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'experiments', 'allstrategies'), OUT = path.join(ROOT, 'site', 'strategy-results.js');
const E = require('../site/engine.js'), load = f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')), need = (x, what) => { if (!x) throw new Error('找不到：' + what); return x; };
const P = load('picks.json'), SETS = [load('results-read-check.json'), load('results-read-final.json')], TUNE = load('results-read-tuning.json'), LEVEL = 3;
const METRICS = [['queue', 'Queue'], ['memory', 'Memory'], ['cpu', 'CPU'], ['latency', 'Latency']];
const FAMS = { static: 'Strategy 1 靜態門檻', ratio_base: 'Strategy 2 偏離基線（倍數）', ratio_nojump: 'Strategy 2 偏離基線（倍數），含突波濾除', sigma_nojump: 'Strategy 2 偏離基線（sigma），含突波濾除', slope: 'Strategy 3 趨勢斜率', floor_rise: 'Strategy 4 低點上移', ratio_height: 'Strategy 5+7 偏離基線＋絕對高度', burn: 'Strategy 6 長短視窗', multiwin: 'Strategy 6 長短視窗，跟基線比', predict: '線性預測', spc: '連續點規則', gradual: '漸進升高（含突波濾除）', cusum: '累積和（CUSUM）', ewma: '指數加權平均（EWMA）', sustained: '持續高於分位數線' };
const mx = a => Math.max(...a), mn = a => Math.min(...a), sum = a => a.reduce((x, y) => x + y, 0), r2 = x => Math.round(x * 1e6) / 1e6;
const rowOf = (m, id) => SETS.map(s => need(s.metrics[m].rows.find(r => r.ids.includes(id)), m + ' ' + id));

/* 組合的編號和報告一樣：照這個順序走，同一組規則只算一次 */
function combo(m, k) {
  const seen = [], out = [];
  ['quiet', 'strict'].forEach(z => ['plus1', 'plus2'].forEach(c => P.metrics[m].modes[z].combos[c].picks.forEach(q => { if (!q) return; const id = [z, c, q.tag].join('/'), key = need(TUNE.metrics[m].rows.find(r => r.ids.includes(id)), id).ids[0]; if (!seen.includes(key)) { seen.push(key); out.push({ id, q }); } })));
  return need(out[k - 1], m + ' 第 ' + k + ' 組');
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/* PromQL 驗過沒有：讀 backtest/check-promql.json（逐分鐘比，不一樣的分鐘數要是 0）。工具有沒有列入：讀 backtest/strategies.js 的家族清單 */
const PQ = JSON.parse(fs.readFileSync(path.join(ROOT, 'backtest', 'check-promql.json'), 'utf8')).families, TOOL = require('../backtest/strategies.js').BY;
const proven = f => !!PQ[f] && PQ[f].length > 0 && PQ[f].every(x => x.minutes > 0 && x.mismatched === 0);
const status = (m, f) => !TOOL[f] ? { left: '未列入回測工具' } : TOOL[f].skip && TOOL[f].skip[m] ? { left: '未列入回測工具：' + TOOL[f].skip[m] } : proven(f) ? {} : { unproven: 1 };
/* 新資料上有漏報的，是哪一種。結果檔只有件數，看不出是哪一件，所以照獨立覆核（final2-review.md 的 Should fix 1）寫在這裡：
 * scoring 計分效果：驗收種子 11113 的第二件，告警在事故開始前就響，一直響到結束。
 * real 真的漏報，整件沒有告警：Queue 是驗收種子 11103 的快速堆積（雜訊 3 倍）；Latency 低點上移是 4 → 1 件。
 * 件數和這裡寫的不一樣，或多了沒有看過的，就停下來 */
const MISSED = { queue: { ratio_base: ['real', 1, 0] }, latency: { adopted: ['scoring', 1, 0], L5: ['scoring', 1, 0], ewma: ['scoring', 1, 0], gradual: ['scoring', 1, 0], floor_rise: ['real', 4, 1] }, cpu: { control: [null, 18, 13] } }; // CPU 對照組：覆核沒有分類，不加註
function kindOfMiss(m, key, miss) { const q = (MISSED[m] || {})[key]; if (!same(miss, q ? q.slice(1) : [0, 0])) throw new Error('漏報和覆核看過的不一樣：' + [m, key, miss]); return q && q[0] ? { [q[0]]: 1 } : {}; }

function read(m, id) {
  const R = rowOf(m, id), st = R.map(r => [sum(r.st.map(x => x[0])), sum(r.st.map(x => x[1]))]), reset = R.map(r => mx(r.r90.map(x => x === null ? 0 : x)));
  const o = { base: R.map(r => r.e[0]), worst: R.map(r => mn(r.e)), miss: R.map(r => mx(r.m)), fa: R.map(r => r2(mx(r.f.concat(r.d)))), reset, step: st };
  if (reset.some(x => x > E.TARGET.resetMin)) o.badReset = 1;
  if (st.some(x => x[0] < x[1])) o.badStep = 1;
  return o;
}
// 報告裡的「現行規則」就是本專案的基線規則。頁面上改寫成「基線規則」，免得讀成線上現在的告警；其他字不改
const quick = fs.readFileSync(path.join(DIR, 'QUICK.md'), 'utf8').replace(/現行規則/g, '基線規則'), answer = need(quick.match(/^把每一種策略都搜尋過.*$/m), '答案那一段')[0];
const can = quick.split('**不能說**')[0].match(/^\d+\. 「.*」$/gm).map(s => s.replace(/^\d+\. 「|」$/g, '')), say = head => need(can.find(s => s.startsWith(head)), '可以說：' + head);

const counts = METRICS.flatMap(([m]) => Object.keys(FAMS).map(f => P.metrics[m].modes.quiet.fams[f].count)), range = a => [mn(a), mx(a)];
const data = { families: Object.keys(FAMS).length, settings: range(counts), level: LEVEL, resetMin: E.TARGET.resetMin, answer, overall: say('把範圍放大'),
  noise: +need(quick.match(/^差 (\d+) 件以內當成一樣/m), '雜訊的件數')[1], preAlert: need(quick.match(/告警在事故開始前 (\d+ 到 \d+) 分鐘就響了/), '提早幾分鐘就響')[1],
  seeds: { tuning: range(TUNE.seeds.seeds), check: range(SETS[0].seeds.seeds), final: range(SETS[1].seeds.seeds) },
  metrics: METRICS.map(([m, name]) => {
    const rows = [], add = (group, label, id, key, more) => { const o = id ? read(m, id) : { none: 1 }; rows.push(Object.assign({ group, label }, o, id ? kindOfMiss(m, key, o.miss) : null, more)); };
    add('sets', '基線規則（只算 page）', 'adopted', 'adopted', m === 'latency' ? { stepScoring: 1 } : null); if (m === 'queue') add('sets', '基線規則（notify 也算）', 'asPage', 'asPage'); add('sets', '靜態門檻（對照組）', 'control', 'control');
    const c = { queue: ['Q4', 4, 'gradual'], latency: ['L5', 5, 'ewma'] }[m];
    if (c) { const q = combo(m, c[1]); if (!same(q.q.parts.map(p => p.fam), [c[2]])) throw new Error(c[0] + ' 的組成變了'); add('cand', c[0] + '：保底＋' + FAMS[c[2]], q.id, c[0]); }
    Object.keys(FAMS).forEach(f => { const q = P.metrics[m].modes.strict.fams[f].picks.find(x => x && x.level === LEVEL); if (!q) return add('alone', FAMS[f]);
      const o = read(m, `strict/${f}/${LEVEL}`); add('alone', FAMS[f], `strict/${f}/${LEVEL}`, f, Object.assign(o.fa.some(x => x > LEVEL + 1e-9) ? { over: 1 } : {}, status(m, f))); });
    return { id: m, name, n: P.metrics[m].n, say: say(name + '：'), rows };
  }) };
/* 頁面文字用的數字，不手抄。
 * base：基準情境，每一組規則 { 全部 [提前, 件數], 不含 Latency [提前, 件數] }，和 regime-results.js 的基準那一列同一批資料。
 * redteam：對抗測試最差的案例，和「對抗測試」頁同一個算法。demo：回測示範（Latency、雜訊 3 倍）的模擬誤報，讀 backtest/sim-table.js（三批種子裡最高的） */
function pages() {
  require('../site/extra.js'); require('../site/redteam.js'); global.window = {}; require('../site/rules.js');
  const RT = E.REDTEAM, W = global.window, teams = { merged: W.RULESETS.merged.rules, baseline: W.RULESETS.baseline.rules }, base = {}, cells = {};
  Object.keys(teams).forEach(t => { const all = [0, 0], rest = [0, 0]; E.SCENARIOS.forEach(m => W.EVAL_SEEDS.forEach(s => { const q = E.scoreRules(E.simulate(m.id, s, {}), teams[t][m.id]); [all].concat(m.id === 'latency' ? [] : [rest]).forEach(o => { o[0] += q.early; o[1] += q.n; }); })); base[t] = { all, rest }; });
  RT.MEMBERS.forEach(m => { cells[m.id] = [0, 1, 2].map(lv => RT.fightAll(m, lv, W.REDTEAM_SEEDS, { merged: teams.merged }).merged); });
  const T = require('../backtest/sim-table.js').strategies;
  return { base, redteam: r2(RT.teamScore(cells).worst.v), demo: need(T.kinds.latency.adopted.fm, 'Latency 基線規則的 fm')[T.regimes.indexOf('noisy')] };
}
data.pages = pages();
const text = '/* 由 tools/export_strategy_results.js 產生，不要手改。每一對數字是 [驗收, 最後一批]；全部是模擬。\n * base 提前（基準情境）、worst 提前（最差情境）、miss 漏報、fa 誤報／14 天（網站的算法）、reset 解除（分鐘，最慢 10%）、step 突升 [15 分鐘內告警, 全部]\n * noise 差幾件以內視為雜訊；preAlert 現行 Latency 那一件，告警比事故開始早幾分鐘\n * over 新資料的誤報超過 level；badReset、badStep 不合格；unproven PromQL 尚未驗證；left 沒有列入回測工具的原因；scoring 漏報是計分效果；stepScoring 突升沒過是計分效果；real 真的漏報；none 調校時沒有符合的設定\n * pages 頁面文字用的數字：base 基準情境的提前偵測 [件數, 全部]，all 四個指標、rest 不含 Latency；redteam、demo 對抗測試和回測示範的誤報／14 天 */\nwindow.STRATEGY_RESULTS = ' + JSON.stringify(data).replace(/\{"(id|group)":/g, '\n{"$1":') + ';\n';
if (process.argv.includes('--check')) {
  const ok = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === text;
  console.log(ok ? '✓ site/strategy-results.js 和重算的一字不差' : '✗ site/strategy-results.js 過期了。重跑 node tools/export_strategy_results.js'); process.exitCode = ok ? 0 : 1;
} else { fs.writeFileSync(OUT, text); console.log('寫好 site/strategy-results.js，' + text.length + ' 字'); }
