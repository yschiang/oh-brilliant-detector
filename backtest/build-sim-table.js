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
 * strategies（2026-12-29 加的）：experiments/allstrategies 的 15 種策略，每種指標每個家族最多 200 組，加上那個實驗封存的疊加組合。每一組都含靜態門檻保底。
 *   三批種子的成績在 family-seeds.json。只收「對過帳」的家族：check-families.json（成績和實驗一樣）和 check-promql.json（PromQL 逐分鐘一樣）兩份都沒有不一致，才放進來；沒過的只留名字和原因。
 *   只重做這一塊：node backtest/build-sim-table.js --strategies（其他照舊，一個字都不動）
 */
'use strict';
const fs = require('fs'), path = require('path'), B = require('./core.js'), ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'sim-table.js');
const J = JSON.stringify, load = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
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
/* 各種策略 */
const MARGIN = 3; // 雜訊範圍：差 3 件以內不算差別。來自 experiments/allstrategies 的獨立覆核（40 到 100 件事故裡差 3 件左右，換一批種子就會反過來）
const X = f => load('experiments/allstrategies/' + f), keyOf = l => l.map(B.parts.ruleKey).sort().join('|'), ruleOf = (S, id, q, r) => S.toRule(id, Object.fromEntries(q.params.map((k, z) => [k, r[z]]).filter(z => z[1] !== null)));
/* 每種指標要算的每一組，順序固定：每個家族的候選 → 封存的組合（保底＋一種、保底＋兩種，和單獨的重複就不要）→ 基線規則（page）→ 對照組。rules 都不含保底；後兩種照原樣 */
function listOf(m) {
  const S = require('./strategies.js'), C = X('candidates.json').metrics[m], P = X('picks.json').metrics[m], out = [], seen = new Set();
  S.FAMILIES.forEach(f => { const q = C.families[f.id]; if (!q || (f.skip && f.skip[m])) return; q.rows.forEach((r, i) => { const rules = [ruleOf(S, f.id, q, r)]; seen.add(keyOf(rules)); out.push({ id: f.id + '/' + i, f: [f.id], rules, old: r.slice(q.params.length + 4) }); }); });
  ['quiet', 'strict'].forEach(z => ['plus1', 'plus2'].forEach(c => P.modes[z].combos[c].picks.forEach(k => { if (!k) return; const f = k.parts.map(x => x.fam); if (f.some(id => S.BY[id].skip && S.BY[id].skip[m])) return; const rules = k.rules.slice(1).map((x, i) => S.toRule(f[i], x.params)), id = keyOf(rules); if (seen.has(id)) return; seen.add(id); out.push({ id: [z, c, k.tag].join('/'), combo: true, f, rules }); })));
  ['adopted', 'control'].forEach(w => out.push({ id: w, whole: true, rules: P[w].rules.map(k => ({ method: k.method, params: k.params })) })); return out;
}
/* 成績來自 family-seeds.json（check-families.js 用工具自己的那一條路重算的）：調校、驗收、最後一批三批種子。
 * ec、ef：驗收、最後一批的提前件數，寫成「減掉調校的」。fo、fd：調校種子的誤報，一般資料、干擾案例。fm：三批種子裡最高的誤報（兩種取高的，一位小數，進位）。x：驗收、最後一批有漏報（1）、解除慢（2）。完整的數字看 family-seeds.json */
function strategies(fams, ql, seeds) {
  const S = require('./strategies.js'), read = X('results-read-tuning.json'), regs = X('candidates.json').regimes, r2 = v => +v.toFixed(2), up1 = v => Math.ceil(v * 10 - 1e-6) / 10, G = 7; fams = fams || load('backtest/check-families.json'); ql = ql || load('backtest/check-promql.json'); seeds = seeds || load('backtest/family-seeds.json');
  const why = (id, m) => { const f = S.BY[id], a = (fams.families[id] || {})[m], q = ql.families[id] || []; return f.skip && f.skip[m] ? f.skip[m] + '，未列入' : !a || !a.n || a.early || a.missed || a.fa || a.decoy || !q.length || q.some(x => x.mismatched !== 0 || !x.firing) || !ql.syntax[m] || !ql.syntax[m].ok || ql.syntax[m].clash ? S.LEFT : null; }, kinds = {};
  Object.keys(B.GRID).forEach(m => { const list = listOf(m), D = seeds.kinds[m], T = D.sets.tuning, K = D.sets.check, F = D.sets.final, out = { n: read.metrics[m].rows[0] && X('candidates.json').metrics[m].n, families: {}, combos: [] }, gs = Array.from({ length: G }, (_, g) => g);
    if (J(D.ids) !== J(list.map(c => c.id))) throw new Error(m + '：family-seeds.json 的候選和來源對不起來，重跑 check-families.js');
    const one = i => { const pick = (Z, k) => gs.map(g => Z[g][k][i]), e = pick(T, 'e'), o = { e, ec: pick(K, 'e').map((v, g) => v - e[g]), ef: pick(F, 'e').map((v, g) => v - e[g]), m: pick(T, 'm'), fo: pick(T, 'o').map(r2), fd: pick(T, 'd').map(r2), fm: gs.map(g => up1(Math.max(...[T, K, F].map(Z => Math.max(Z[g].o[i], Z[g].d[i]))))), slow: gs.map(g => T[g].slow.includes(i)), x: gs.map(g => (K[g].m[i] || F[g].m[i] ? 1 : 0) + (K[g].slow.includes(i) || F[g].slow.includes(i) ? 2 : 0)) }; return o; };
    S.FAMILIES.forEach(f => { const no = why(f.id, m), mine = list.map((c, i) => [c, i]).filter(([c]) => !c.combo && !c.whole && c.f[0] === f.id); if (no || !mine.length) { out.families[f.id] = { left: no || S.LEFT }; return; } const keys = [...new Set([].concat(...mine.map(([c]) => Object.keys(c.rules[0].params))))], o = { keys, v: [], e: [], ec: [], ef: [], fo: [], fd: [], fm: [], m: [], slow: [], x: [] };
      mine.forEach(([c, i], z) => { o.v.push(keys.map(k => c.rules[0].params[k] === undefined ? null : c.rules[0].params[k])); const r = one(i); S.DENSE.forEach(k => o[k].push(...r[k])); r.x.forEach((v, g) => v && o.x.push(z * G + g, v)); r.m.forEach((v, g) => v && o.m.push(z * G + g, v)); r.slow.forEach((v, g) => v && o.slow.push(z * G + g)); }); S.DENSE.forEach(k => { o[k] = S.pack(o[k]); }); out.families[f.id] = o; });
    list.forEach((c, i) => { if (c.combo && !c.f.some(id => out.families[id].left)) out.combos.push(Object.assign({ f: c.f, rules: c.rules }, one(i))); if (c.whole) out[c.id] = Object.assign({ rules: c.rules }, one(i)); });
    const nt = read.metrics[m].rows.find(q => q.ids.includes('notify')); if (nt) out.adopted.withNotify = nt.e.map((v, g) => Math.max(v, out.adopted.e[g])); kinds[m] = out; }); // withNotify：page 或 notify 有一個提前就算。兩邊取多的，是保守的算法；現在的 Queue 是 100/100，剛好就是精確值
  return { note: '全部是模擬。來源 experiments/allstrategies 的候選，三批種子各算一次。每一組都含靜態門檻保底（界限、持續 10 分鐘）。e 調校種子提前幾件，ec、ef 驗收和最後一批比調校多幾件；m 漏報；fo 一般資料（事故空檔、完全正常）、fd 干擾案例，每 14 天誤報幾次；fm 三批種子裡最高的誤報，一位小數、進位；x 驗收或最後一批有漏報（1）、解除慢（2）；slow 告警解除最慢的 10% 超過 30 分鐘；withNotify 基線規則連 notify 也算提前幾件。順序照 regimes。長串的數字用 strategies.js 的 pack 壓過', regimes: regs, margin: MARGIN, kinds };
}
const textOf = s => `"strategies":{"note":${JSON.stringify(s.note)},"regimes":${JSON.stringify(s.regimes)},"margin":${s.margin},"kinds":{${Object.keys(s.kinds).map(k => { const q = s.kinds[k]; return `\n"${k}":{"n":${q.n},"adopted":${JSON.stringify(q.adopted)},"control":${JSON.stringify(q.control)},"families":{${Object.keys(q.families).map(f => `\n"${f}":${JSON.stringify(q.families[f])}`).join(',')}},\n"combos":${JSON.stringify(q.combos)}}`; }).join(',')}}}`;
const text = t => `/* 模擬成績表。由 backtest/build-sim-table.js 產生，不要手改。Node 用 require，瀏覽器用 <script>（window.BacktestSim）。全部是模擬資料。 */
(function (root, data) { if (typeof module === 'object' && module.exports) module.exports = data; else root.BacktestSim = data; })(typeof self !== 'undefined' ? self : this,
{"kinds":{${Object.keys(t.kinds).map(k => { const q = t.kinds[k], cols = o => '{' + Object.keys(o).map(r => `\n${JSON.stringify(r)}:${JSON.stringify(o[r])}`).join(',') + '}'; return `\n"${k}":{"n":${q.n},"parts":${JSON.stringify(q.parts)},\n"early":${cols(q.early)},\n"fa":${cols(q.fa)},\n"missed":${cols(q.missed)}}`; }).join(',')}},
"volume":${JSON.stringify(t.volume)}${t.strategies ? ',\n' + textOf(t.strategies) : ''}});
`;
module.exports = { build, text, source, toBoth, strategies, textOf, listOf };
if (require.main === module && process.argv.includes('--strategies')) { // 只換 strategies：前面的一個字都不動
  const old = fs.readFileSync(OUT, 'utf8'), at = old.indexOf(',\n"strategies":'), head = at < 0 ? old.slice(0, old.lastIndexOf('});')) : old.slice(0, at), s = head + ',\n' + textOf(strategies()) + '});\n'; fs.writeFileSync(OUT, s); console.log(`換好了 strategies：${(Buffer.byteLength(old) / 1e6).toFixed(2)} → ${(Buffer.byteLength(s) / 1e6).toFixed(2)} MB`);
} else if (require.main === module) {
  const miss = Object.keys(B.GRID).filter(k => !fs.existsSync(path.join(ROOT, source(k)))); if (miss.length) { console.error('缺來源檔：' + miss.map(source).join('、') + '。先跑 node experiments/tradeoff/run.js --all。原本的 sim-table.js 沒有動。'); process.exit(1); }
  const s = text(Object.assign(build(), { strategies: strategies() })); fs.writeFileSync(OUT, s); console.log(`寫好了 backtest/sim-table.js：${(Buffer.byteLength(s) / 1e6).toFixed(2)} MB`);
}
