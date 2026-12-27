#!/usr/bin/env node
/* 做 sim-table.js：每一個候選規則在模擬裡的成績，跟著工具一起走。
 * 用法：node backtest/build-sim-table.js          從實驗的結果檔重做一次
 * 來源：experiments/tradeoff/results-candidates-*.json（不進版控，要先跑那個實驗才有）、experiments/silence-tradeoff/results-frontier.json
 * 內容只有：每種指標的候選參數（格子，照順序展開就是候選）；每種資料型態提早幾件、共幾件；每 14 天誤報幾次；從頭到尾沒叫的有幾件（missed：只記有漏的，[第幾個候選, 漏幾件, …]）。
 */
'use strict';
const fs = require('fs'), path = require('path'), B = require('./core.js'), ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'sim-table.js');
const load = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const source = k => `experiments/tradeoff/results-candidates-${k}.json`;

function build() {
  const kinds = {};
  Object.keys(B.GRID).forEach(k => { const j = load(source(k)), ix = n => { const i = j['欄位'].indexOf(n); if (i < 0) throw new Error(`${k}：來源檔沒有「${n}」這一欄`); return i; }, parts = B.GRID[k].map(p => ({ method: p.method, dims: p.dims })), keys = B.combosOf(parts), e = ix('提早抓到（七種）'), f = ix('誤報（七種）'), r = ix('規則（不含保底）'), m = ix('漏抓（七種）');
    if (keys.length !== j.candidates.length || j.candidates.some((c, i) => JSON.stringify(c[r]) !== JSON.stringify(keys[i]))) throw new Error(k + '：來源檔的候選和 core.js 的格子對不起來');
    const col = c => Object.fromEntries(j['型態'].map((id, q) => [id, j.candidates.map(v => v[c][q])])); const missed = Object.fromEntries(j['型態'].map((id, q) => [id, [].concat(...j.candidates.map((v, i) => v[m][q] ? [i, v[m][q]] : []))])); kinds[k] = { n: B.SIM_N[k], parts, early: col(e), fa: col(f), missed }; });
  const S = load('experiments/silence-tradeoff/results-frontier.json');
  return { kinds, volume: { n: 960, rows: S.lines['all|fa'].line.map(c => [c.rule.t, c.rule.l, c.ok, +c.fa.toFixed(3)]) } };
}
const text = t => `/* 模擬成績表。由 backtest/build-sim-table.js 產生，不要手改。Node 用 require，瀏覽器用 <script>（window.BacktestSim）。全部是模擬資料。 */
(function (root, data) { if (typeof module === 'object' && module.exports) module.exports = data; else root.BacktestSim = data; })(typeof self !== 'undefined' ? self : this,
{"kinds":{${Object.keys(t.kinds).map(k => { const q = t.kinds[k], cols = o => '{' + Object.keys(o).map(r => `\n${JSON.stringify(r)}:${JSON.stringify(o[r])}`).join(',') + '}'; return `\n"${k}":{"n":${q.n},"parts":${JSON.stringify(q.parts)},\n"early":${cols(q.early)},\n"fa":${cols(q.fa)},\n"missed":${cols(q.missed)}}`; }).join(',')}},
"volume":${JSON.stringify(t.volume)}});
`;
module.exports = { build, text, source };
if (require.main === module) {
  const miss = Object.keys(B.GRID).filter(k => !fs.existsSync(path.join(ROOT, source(k)))); if (miss.length) { console.error('缺來源檔：' + miss.map(source).join('、') + '。先跑 node experiments/tradeoff/run.js --all。原本的 sim-table.js 沒有動。'); process.exit(1); }
  const s = text(build()); fs.writeFileSync(OUT, s); console.log(`寫好了 backtest/sim-table.js：${(Buffer.byteLength(s) / 1e6).toFixed(2)} MB`);
}
