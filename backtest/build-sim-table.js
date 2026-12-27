#!/usr/bin/env node
/* 做 sim-table.js：每一個候選規則在模擬裡的成績，跟著工具一起走。
 * 用法：node backtest/build-sim-table.js          從實驗的結果檔重做一次
 * 來源：CPU、Memory、Queue 用 experiments/tradeoff/results-candidates-*.json（不進版控，要先跑那個實驗才有）；貼地用 experiments/silence-tradeoff/results-frontier.json；
 *   Latency 用 experiments/both 的程式和調參資料現場算（約半分鐘）。那個實驗的大檔只存整體漏幾件，沒有分型態，而且只存精算過的，所以不能直接抄；selftest 會拿它對帳
 * Latency 怎麼縮：experiments/both 有 1,286 萬種組合，這裡只留 96 × 48 = 4,608 種（其中倍數 1.4、撐 45 或 60 分鐘的 12 條，那邊沒有試過，是為了格子整齊補的）。
 *   倍數那條：留取捨線和「每一項都不差」那條線上常出現的值。1.2 倍瞬跳配一超過就叫的那幾組不留：它們在驗收資料上漏過事故（B6、B7、B8）
 *   sigma 那條：線上都在 4 到 5.5，兩頭各放寬一格（3 和 7）；瞬跳 1.4、1.7，撐 0、2 分鐘
 *   代價：誤報 3 次以內，最多比整個格子的線少抓 4 件（共 420 件）；3 到 5 次那一段少 2 到 6 件
 * 內容只有：每種指標的候選參數（格子，照順序展開就是候選）；每種資料型態提早幾件、共幾件；每 14 天誤報幾次；從頭到尾沒叫的有幾件（missed：只記有漏的，[第幾個候選, 漏幾件, …]）。
 */
'use strict';
const fs = require('fs'), path = require('path'), B = require('./core.js'), ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'sim-table.js');
const load = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const source = k => k === 'latency' ? 'experiments/both/lib.js' : `experiments/tradeoff/results-candidates-${k}.json`;
const toBoth = r => r.method === 'sigma_nojump' ? { method: 'sigma_above', params: { win: r.params.winMin, h: r.params.sigma, forMin: r.params.forMin, jump: r.params.jump, look: r.params.lookMin } } : r; // 這裡的寫法 → 實驗的寫法
function latency() { // 每一種型態跑一次，才分得出漏在哪一種
  const L = require('../experiments/both/lib.js'), S = require('../experiments/both/sweep.js'), k = 'latency', parts = B.GRID[k].map(p => ({ method: p.method, dims: p.dims })), side = i => B.combosOf([parts[i]]).map(([v]) => toBoth({ method: parts[i].method, params: Object.assign({}, B.GRID[k][i].fixed, Object.fromEntries(Object.keys(parts[i].dims).map((d, q) => [d, v[q]]))) })), A = side(0).map(r => [r]), M = side(1), pairs = [].concat(...A.map((_, a) => M.map((_, b) => [a, b])));
  const o = { n: B.SIM_N[k], parts, early: {}, fa: {}, missed: {} };
  L.RG.forEach((g, ri) => { const T = S.run(k, L.SETS.tuning, { A, B: M }, pairs, [g]), st = pairs.map((_, c) => S.stat(T, c)); o.early[g.id] = st.map(s => s.earlyBy[ri]); o.fa[g.id] = st.map(s => +s.faBy[ri].toFixed(3)); o.missed[g.id] = [].concat(...st.map((s, i) => s.missed ? [i, s.missed] : [])); });
  return o;
}

function build() {
  const kinds = {};
  Object.keys(B.GRID).forEach(k => { if (k === 'latency') { kinds[k] = latency(); return; } const j = load(source(k)), ix = n => { const i = j['欄位'].indexOf(n); if (i < 0) throw new Error(`${k}：來源檔沒有「${n}」這一欄`); return i; }, parts = B.GRID[k].map(p => ({ method: p.method, dims: p.dims })), keys = B.combosOf(parts), e = ix('提早抓到（七種）'), f = ix('誤報（七種）'), r = ix('規則（不含保底）'), m = ix('漏抓（七種）');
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
module.exports = { build, text, source, toBoth };
if (require.main === module) {
  const miss = Object.keys(B.GRID).filter(k => !fs.existsSync(path.join(ROOT, source(k)))); if (miss.length) { console.error('缺來源檔：' + miss.map(source).join('、') + '。先跑 node experiments/tradeoff/run.js --all。原本的 sim-table.js 沒有動。'); process.exit(1); }
  const s = text(build()); fs.writeFileSync(OUT, s); console.log(`寫好了 backtest/sim-table.js：${(Buffer.byteLength(s) / 1e6).toFixed(2)} MB`);
}
