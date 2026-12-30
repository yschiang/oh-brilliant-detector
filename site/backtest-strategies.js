/* 由 tools/sync_backtest.js 從 backtest/strategies.js 複製來的，不要手改。 */
/* 各種策略的比較表、三級告警上限的候選。Node 和瀏覽器共用，不連網路、不讀檔案。core.js、multi.js 算完以後呼叫這裡（opts.strategies）。
 *
 * 每一組候選 = 靜態門檻保底（你給的界限、持續 10 分鐘）＋ 一種或兩種策略。候選和它們的模擬成績在 sim-table.js 的 strategies，來源是 experiments/allstrategies。
 * 進得了一級，要全部符合：這份資料的告警，每個單位平均在上限以內、最多的那個單位在上限的 3 倍以內；模擬誤報（一般資料、干擾案例兩個取高的，三批種子取最高的），每個單位平均在上限以內、最差的情境在上限的 3 倍以內；三批種子都沒有漏報、解除不慢。
 * 單位像的每一種情境、三批種子（調校、驗收、最後一批），都比基線規則多，而且都超過雜訊範圍，才會列出來。不然就是「維持基線規則」。
 * 排序看：調校種子提前偵測幾件 → 這份資料上告警幾次 → 模擬誤報幾次 → 規則幾條。真實事故只列出來，不拿來排，也不拿來篩。
 * 列出來的是可以影子上線比較的候選，不是建議採用。這裡不會上線任何東西。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'), require('./multi.js'));
  else root.BacktestStrategies = factory(root.Backtest, root.BacktestMulti);
})(typeof self !== 'undefined' ? self : this, function (B, M) {
  'use strict';
  const plain = p => p, no = '需要另一種資料（超過門檻的比例）';
  /* id 照 experiments/allstrategies。to：實驗的參數 → 工具的手法和參數。skip：這個指標用不到 */
  const FAMILIES = [
    { id: 'static', name: '較低的靜態門檻（Strategy 1）', method: 'static', to: plain },
    { id: 'ratio_base', name: '偏離基線，倍數（Strategy 2）', method: 'ratio_base', to: plain },
    { id: 'ratio_nojump', name: '偏離基線，倍數，含突波濾除（Strategy 2）', method: 'ratio_nojump', to: plain },
    { id: 'sigma_nojump', name: '偏離基線，sigma，含突波濾除（Strategy 2）', method: 'sigma_nojump', to: plain },
    { id: 'slope', name: '趨勢斜率（Strategy 3）', method: 'slope', to: plain },
    { id: 'floor_rise', name: '低點上移（Strategy 4）', method: 'floor_rise', to: plain },
    { id: 'ratio_height', name: '偏離基線＋絕對高度（Strategy 5+7）', method: 'ratio_height', to: plain },
    { id: 'burn', name: '長短視窗（Strategy 6）', method: 'avg_two', skip: { latency: no }, to: p => ({ longMin: p.longMin, shortMin: p.shortMin, thr: +(p.factor * p.budget).toFixed(4), forMin: p.forMin }) },
    { id: 'multiwin', name: '長短視窗，跟基線比（Strategy 6）', method: 'ratio_two', to: ({ div, ...p }) => Object.assign(p, { shortMin: p.longMin / div }) },
    { id: 'predict', name: '線性預測', method: 'predict', to: plain },
    { id: 'spc', name: '連續點規則', method: 'spc_points', to: plain },
    { id: 'gradual', name: '漸進升高，門檻＋突波濾除', method: 'gradual', to: plain },
    { id: 'cusum', name: '累積和（CUSUM）', method: 'cusum', to: p => Object.assign({ base: 'med3' }, p) },
    { id: 'ewma', name: '指數加權平均（EWMA）', method: 'ewma', to: p => Object.assign({ base: 'med3' }, p) },
    { id: 'sustained', name: '持續高於分位數線', method: 'sustained', to: plain }
  ], BY = Object.fromEntries(FAMILIES.map(f => [f.id, f]));
  const toRule = (id, p) => ({ method: BY[id].method, params: BY[id].to(Object.assign({}, p)) });


  const { DAY, fail, jumpClosed, GATE, chanceOf, outside, netRule, f1 } = B.parts, sum = a => a.reduce((p, q) => p + q, 0), tidy = v => Math.round(v * 1e6) / 1e6, given = v => v !== undefined && v !== null && v !== '', num = v => Number.isInteger(v) ? String(v) : f1(v);
  const TIERS = [['T1', '保守', 'conservative'], ['T2', '平衡', 'balanced'], ['T3', '積極', 'aggressive']], BUDGETS = [1, 3, 7], FEW = 10, QUIET = 0.1, WORST = 3; // FEW：真實事故少於這個數，證據很弱；QUIET：每單位每 14 天不到這個數，叫「幾乎不告警」；WORST：告警最多的那個單位、模擬誤報最差的情境，不能超過上限的幾倍（這個倍數沒有用真實資料驗證過）
  const { SHADOW, SHADOWHEAD } = B.parts, KEEP = '**「沒有更好的候選，基線規則不變」說的不是你們現在線上的告警。**基線規則＝本專案的這組規則；這一級只比「基線規則」和其他候選。要和線上的比，看每一件事故的那張表，有靜態門檻（現行設定）的前置時間。', LEFT = '尚未驗證，未列入', TITLE = '三級告警上限：可以影子上線比較的候選（不是建議採用）';
  /* 基線規則不變的那一級怎麼寫：寫比較的結果，不寫成要人做什麼。差太遠、版本不同的沒有真的比，不能說「沒有更好的」 */
  const keepWord = t => t.reason === 'far' || t.reason === 'version' ? '無法和候選比較' : '沒有更好的候選', KEPT = '基線規則不變', worstOf = (r, unit) => r.worst > 1e-9 ? `${r.worstUnit} ${f1(r.worst)}${unit || ''}` : `每個單位都是 0${unit || ''}`;
  function budgetsOf(v) { if (!given(v)) return BUDGETS.slice(); const l = (Array.isArray(v) ? v : String(v).split(/[,，、\s]+/).filter(Boolean)).map(Number); if (l.length !== 3 || l.some(x => !(x >= 0) || !isFinite(x)) || l[0] > l[1] || l[1] > l[2]) fail('告警上限（--budgets）要是三個數字，由小到大，例如 1,3,7。意思是每 14 天最多告警幾次：保守、平衡、積極。'); return l; }

  /* 候選：{ f 家族（一個或兩個）, rules 不含保底，門檻照模擬的界限；其他每一項是七種資料情境各一個數字：
   *   e、ec、ef 調校、驗收、最後一批的提前件數（後兩個存的是「比調校多幾件」）；m 漏報；fo、fd 一般資料、干擾案例的誤報（調校種子）；fm 三批種子裡最高的誤報（一位小數，進位）；slow 告警解除慢；x 驗收、最後一批：1 有漏報、2 解除慢、3 兩個都有 } */
  const DENSE = ['e', 'ec', 'ef', 'fo', 'fd', 'fm'];
  /* 一長串數字壓成字串，檔案小很多：d 是出現過的數字，s 裡每一個（或每兩個）字是「第幾個」。沒有用到 " 和 \\ */
  const ABC = Array.from({ length: 91 }, (_, i) => String.fromCharCode(i + 35)).filter(c => c !== '\\').join(''), AT = Object.fromEntries([...ABC].map((c, i) => [c, i]));
  function pack(l) { const d = [...new Set(l)].sort((a, b) => a - b), ix = new Map(d.map((v, i) => [v, i])), one = d.length <= ABC.length; return { d, s: l.map(v => { const i = ix.get(v); return one ? ABC[i] : ABC[Math.floor(i / ABC.length)] + ABC[i % ABC.length]; }).join('') }; }
  function unpack(q) { if (Array.isArray(q)) return q; const o = [], w = q.d.length <= ABC.length ? 1 : 2; for (let i = 0; i < q.s.length; i += w) o.push(q.d[w === 1 ? AT[q.s[i]] : AT[q.s[i]] * ABC.length + AT[q.s[i + 1]]]); return o; }
  function candidatesOf(t) { // t = sim-table.js 的 strategies.kinds[種類]。標成沒驗證過的家族不會出現在這裡
    if (t.list) return t.list; const G = 7, list = []; FAMILIES.forEach(f => { const q = t.families[f.id]; if (!q || q.left) return; const n = q.v.length, col = {}, m = new Map(); DENSE.forEach(k => { col[k] = unpack(q[k]); }); const slow = new Set(q.slow); for (let i = 0; i < q.m.length; i += 2) m.set(q.m[i], q.m[i + 1]); const x = new Map(); for (let i = 0; i < q.x.length; i += 2) x.set(q.x[i], q.x[i + 1]);
      for (let i = 0; i < n; i++) { const p = {}; q.keys.forEach((k, z) => { if (q.v[i][z] !== null) p[k] = q.v[i][z]; }); const at = i * G, a = Array.from({ length: G }, (_, g) => at + g), c = { f: [f.id], rules: [{ method: f.method, params: p }], m: a.map(j => m.get(j) || 0), slow: a.map(j => slow.has(j)), x: a.map(j => x.get(j) || 0) }; DENSE.forEach(k => { c[k] = col[k].slice(at, at + G); }); list.push(c); } });
    const out = f => { const q = t.families[f]; return !q || q.left; }; t.combos.forEach(c => { if (!c.f.some(out)) list.push(c); }); Object.defineProperty(t, 'list', { value: list, enumerable: false, configurable: true }); return list;
  }
  /* 照「用到哪一條中間結果」分組：同一個基線、同一個平均視窗、同樣要 sigma 的排在一起，那條 3 天的中位數就只算一次 */
  const groupOf = r => { const p = r.params; return (p.unit === 'z' || p.sigma !== undefined ? 'z' : r.method === 'ratio_base' || r.method === 'ratio_nojump' || r.method === 'ratio_height' ? 'r' : p.unit === 'ratio' ? 'u' : r.method) + '|' + [p.base, p.winMin || p.longMin || p.pointMin, p.offsetMin].join('|'); };
  const LASTDAY = { d1: DAY, w1: 7 * DAY, med3: 14 * DAY };
  function fit(E, kind, rule, limit, base) { const r = B.fitRules(E, [rule], kind, limit, base)[0]; if (r.params.offsetMin > LASTDAY[base]) r.params.offsetMin = DAY; return r; }

  /* 一組規則在這份資料上的累計：每個單位的告警次數（加總、最多的單位）、每一件事故的結果。一件事故牽涉好幾個單位時，取最好的一個 */
  function Tally(nC, nJ) {
    const mk = A => Array.from({ length: nJ }, () => new A(nC)), S = { fa: new Float64Array(nC), hi: new Float64Array(nC).fill(-1), who: new Int32Array(nC), early: mk(Uint8Array), caught: mk(Uint8Array), lit: mk(Uint8Array), hazard: mk(Float64Array) };
    return { S, add(i, u, v, z, nOut, cx, no, rate) { S.fa[i] += v; if (v > S.hi[i]) { S.hi[i] = v; S.who[i] = u; } for (let q = 0; q < no.length; q++) { const j = no[q], f = z.first[q]; S.hazard[j][i] += nOut * rate[q]; if (f >= 0) { S.caught[j][i] = 1; if (cx.incidents[q].impact >= 0 && cx.incidents[q].impact - f >= cx.minLead) S.early[j][i] = 1; } else if (z.lit[q]) S.lit[j][i] = 1; } } };
  }

  /* units：[{ code, cx, limit, base, regime: { id, distance }, now: { name, real, ev } }]。o：{ kind, table, merged 這個種類的基線規則, budgets, nos 事故編號, multi } */
  function* run(E, units, o) {
    const T = o.table && o.table.kinds[o.kind]; if (!T) return null; const budgets = budgetsOf(o.budgets), regs = o.table.regimes, gap = E.MERGE_MIN, simLimit = E.SC_BY_ID[B.SCENARIO[o.kind]].limit, adoptedT = o.merged.filter(r => E.tierOf(r) === 'page'), cands = candidatesOf(T), J = o.nos, nU = units.length;
    /* 同一條規則只算一次 */
    const uniq = [], ix = new Map(), idOf = r => { const k = B.parts.ruleKey(r); let i = ix.get(k); if (i === undefined) { ix.set(k, i = uniq.length); uniq.push(r); } return i; }, sets = cands.map(c => c.rules.map(idOf)).concat([adoptedT.slice(1).map(idOf)]), nC = sets.length, A = nC - 1; // 最後一組 = 基線規則（第一條是保底，和候選一樣另外加）
    const main = Tally(nC, J.length), nowT = Tally(1, J.length), plainNet = E.tierOf(adoptedT[0]) === 'page' && adoptedT[0].method === 'static' && adoptedT[0].params.thr === simLimit; if (!plainNet) sets[A] = adoptedT.map(idOf);
    const group = uniq.map(groupOf), order = uniq.map((_, i) => i).sort((a, b) => group[a] < group[b] ? -1 : group[a] > group[b] ? 1 : uniq[a].method < uniq[b].method ? -1 : uniq[a].method > uniq[b].method ? 1 : a - b);
    const total = uniq.length * nU; let done = 0;
    for (let ui = 0; ui < nU; ui++) {
      const u = units[ui], cx = u.cx, no = cx.incidents.map(c => J.indexOf(c.no)), rate = cx.incidents.map(c => { const q = chanceOf(cx, 1, c); return q && cx.outMin ? q.windowMin / cx.outMin : 0; }), k14 = 14 / cx.scoreDays, count = (t, i, iv) => { const z = B.fast(cx, iv); t.add(i, ui, z.fa * k14, z, no.length ? outside(cx, iv) : 0, cx, no, rate); };
      let ivs = cx.ivs.get('strategies'); if (!ivs) { ivs = new Array(uniq.length); let last = null; for (const i of order) { const r = uniq[i]; if (last !== null && group[i] !== last) tidyUp(cx); last = group[i]; ivs[i] = M.quick(cx, fit(E, o.kind, r, u.limit, u.base)); if (++done % 8 === 0) yield ['strat', done, total]; } tidyUp(cx); if (nU === 1) cx.ivs.set('strategies', ivs); } else done += uniq.length;
      const net = M.quick(cx, netRule(E, u.limit));
      for (let i = 0; i < nC; i++) { let iv = i === A && !plainNet ? [] : net; const l = sets[i]; for (let q = 0; q < l.length; q++) iv = B.union(iv, ivs[l[q]], gap); count(main, i, iv); if (i % 256 === 255) yield ['strat', done, total]; }
      if (u.now) count(nowT, 0, u.now.ev.iv); tidyUp(cx);
    }
    /* 模擬：每個單位看自己最像的那一種，取平均。漏報是加總 */
    const w = {}; units.forEach(u => { const g = regs.indexOf(u.regime.id); w[g] = (w[g] || 0) + 1; }); const R = Object.entries(w).map(([g, k]) => [+g, k]), avg = f => tidy(sum(R.map(([g, k]) => f(g) * k)) / nU), sim = q => q ? { n: T.n, early: avg(g => q.e[g]), check: avg(g => q.e[g] + q.ec[g]), final: avg(g => q.e[g] + q.ef[g]), per14d: avg(g => Math.max(q.fo[g], q.fd[g])), ordinary: avg(g => q.fo[g]), decoy: avg(g => q.fd[g]), top: avg(g => q.fm[g]), ...R.reduce((z, [g, k]) => q.fm[g] > z.worst ? { worst: q.fm[g], worstIn: E.REGIMES.find(y => y.id === regs[g]).name, worstUnits: k } : z, { worst: -1 }), missed: sum(R.map(([g]) => q.m[g])), slow: R.some(([g]) => q.slow[g]), missed2: R.some(([g]) => q.x[g] & 1), slow2: R.some(([g]) => q.x[g] & 2), withNotify: q.withNotify ? avg(g => q.withNotify[g]) : null } : null;
    const adoptedKnown = JSON.stringify(adoptedT.map(r => [r.method, r.params])) === JSON.stringify(T.adopted.rules.map(r => [r.method, r.params])), at = (l, i) => sum(l.map(q => q[i])), luck = h => sum(h.map(x => 1 - Math.exp(-x)));
    const row = ({ S }, i, q) => { const early = at(S.early, i), caught = at(S.caught, i), lit = J.filter((_, j) => S.lit[j][i] && !S.caught[j][i]).length, total = tidy(S.fa[i]), worst = tidy(S.hi[i]); return { i, total, per: tidy(S.fa[i] / nU), worst, worstUnit: units[S.who[i]].code || null, heavy: nU > 1 && worst >= 2 - 1e-9 && worst * 2 > total + 1e-9, early, caught, lit, silent: J.length - caught - lit, luck: tidy(luck(S.hazard.map(h => h[i]))), sim: sim(q) }; }, rows = cands.map((c, i) => row(main, i, c)), adopted = row(main, A, adoptedKnown ? T.adopted : null), a = adopted.sim;
    const show = (rules, limit, base) => rules.map(r => fit(E, o.kind, r, limit, base)), base0 = ['med3', 'w1', 'd1'].find(b => units.some(u => u.base === b)), limit0 = o.multi ? simLimit : units[0].limit, shutOf = rules => { const l = units.map(u => jumpClosed(u.cx, show(rules, u.limit, u.base), u.shut || (u.shut = new Map()))).filter(Boolean); return l.length ? { units: l.filter(g => g.share >= GATE.weak).length, most: tidy(Math.max(...l.map(g => g.share))) } : null; };
    const EPS = 1e-9, simple = r => cands[r.i].rules.length, better = (p, q) => q.sim.early - p.sim.early || p.per - q.per || p.sim.per14d - q.sim.per14d || simple(p) - simple(q) || p.i - q.i, first = l => l.reduce((b, r) => !b || better(r, b) < 0 ? r : b, null), misses = r => !!(r.sim.missed || r.sim.missed2), slows = r => !!(r.sim.slow || r.sim.slow2), clean = rows.filter(r => !misses(r) && !slows(r));
    const overBy = (r, lim) => ({ data: r.per > lim + EPS, worst: nU > 1 && r.worst > lim * WORST + EPS, sim: !!r.sim && r.sim.top > lim + EPS, simWorst: !!r.sim && nU > 1 && r.sim.worst > lim * WORST + EPS }), within = (r, lim) => !Object.values(overBy(r, lim)).some(Boolean);
    const margin = o.table.margin, Q0 = T.adopted, lead = (r, g) => { const q = cands[r.i], d = q.e[g] - Q0.e[g]; return Math.min(d, d + q.ec[g] - Q0.ec[g], d + q.ef[g] - Q0.ef[g]); }, ahead = r => ['early', 'check', 'final'].every(k => r.sim[k] - a[k] > margin + EPS), beats = r => !!a && R.every(([g]) => lead(r, g) > margin + EPS); // 每一種情境、三批種子，都要多超過雜訊範圍。看平均不夠：有的情境可能根本沒有比較多
    const full = (r, more) => { const c = cands[r.i], t = [netRule(E, simLimit)].concat(c.rules); return Object.assign({ families: c.f.slice(), names: c.f.map(f => BY[f].name), rules: show(t, limit0, base0) }, r, { i: undefined, shut: shutOf(c.rules) }, more, { template: t }); };
    const remarks = (r, budget) => [r.per < QUIET && !r.caught ? '幾乎不告警' : '', r.per > budgets[2] + EPS ? '告警過多' : '', (t => t !== '模擬誤報超出' ? t : r.sim.top > budget + EPS ? `${t}（三批裡最高 ${f1(r.sim.top)} 次）` : `${t}（最差的情境 ${f1(r.sim.worst)} 次）`)(overText(overBy(r, budget))), r.heavy ? `一半以上的告警在 ${r.worstUnit}` : '', r.shut && r.shut.units ? '突波濾除啟動比例高' + (nU > 1 ? `（${r.shut.units} 個單位）` : '') : '', simFlags(r, o.kind), r.lit ? `更早已在告警 ${r.lit} 件` : ''].filter(Boolean);
    /* 1. 每個家族一列。代表 = 進得了平衡那一級、模擬裡沒有漏報、解除不慢、提前偵測最高的；沒有，就拿這份資料上告警最少的。解除慢的、有漏報的，除非整個家族都是，不然不當代表 */
    const fams = FAMILIES.map((f, k) => { const code = 'F' + (k + 1), q = T.families[f.id]; if (!q || q.left) return { code, family: f.id, name: f.name, left: (q && q.left) || LEFT }; const mine = rows.filter(r => cands[r.i].f.length === 1 && cands[r.i].f[0] === f.id), ok = mine.filter(r => !misses(r) && !slows(r)), pool = [ok, mine.filter(r => !slows(r)), mine.filter(r => !misses(r)), mine].find(l => l.length), inB = ok.filter(r => within(r, budgets[1])), pick = inB.length ? first(inB) : pool.reduce((b, r) => !b || r.per < b.per || (r.per === b.per && better(r, b) < 0) ? r : b, null), z = full(pick, { code, family: f.id, name: f.name, tried: mine.length, within: inB.length }); z.remarks = remarks(z, budgets[1]); return z; });
    const refs = [Object.assign({ code: null, id: 'adopted', name: '基線規則', rules: show(adoptedT, limit0, base0), shut: shutOf(adoptedT), template: adoptedT }, adopted, { i: undefined })]; if (units.every(u => u.now)) { const real = units[0].now.real; refs.push(Object.assign({ code: null, id: 'now', name: units[0].now.name, real, rules: o.multi ? null : units[0].now.ev.rules, shut: null }, row(nowT, 0, real || !T.control ? null : T.control), { i: undefined })); } refs.forEach(r => { r.remarks = remarks(r, budgets[1]); });
    /* 2. 三級。太不像模擬、沒有一組符合、三批種子沒有都多超過雜訊範圍：維持基線規則 */
    const far = units.filter(u => u.regime.distance > 1).length, tooFar = far * 2 > nU, asPage = a && a.withNotify !== null, vs = (r, k) => `${num(r.sim[k])} 對 ${num(a[k])}`, seen3 = r => `候選對基線，調校 ${vs(r, 'early')}、驗收 ${vs(r, 'check')}、最後一批 ${vs(r, 'final')}，共 ${T.n} 件`;
    const tiers = TIERS.map(([code, name, file], k) => {
      const lim = budgets[k], pool = clean.filter(r => within(r, lim)), win = tooFar ? [] : pool.filter(beats), keep = !win.length, top = first(keep ? pool : win), best = top && !tooFar ? full(top) : null, tied = best ? (keep ? pool : win).filter(r => r.sim.early === top.sim.early) : [], out = { code, name, file, budget: lim, tried: pool.length, keep, best, gain: best && a ? tidy(best.sim.early - a.early) : null, tied: tied.length, tiedFamilies: new Set(tied.map(r => cands[r.i].f.join('+'))).size, adoptedOver: overBy(adopted, lim), noticed: null }, l = [], ids = [], put = (id, t) => { ids.push(id); l.push(t); }; let reason = null;
      const nm = () => `「${best.names.join('」＋「')}」`;
      if (tooFar) put(reason = 'far', `${nU > 1 ? `有 ${far} 個單位（超過一半）` : '這份資料'}和每一種模擬資料都差太遠，不依模擬排名`);
      else if (!best) put(reason = 'none', '沒有一組全部符合：這份資料的告警和模擬誤報都在上限以內，三批模擬種子都沒有漏報、解除不慢');
      else if (!a) put(reason = 'version', '基線規則和模擬時用的不是同一版，不能比');
      else if (keep) put(reason = out.gain <= EPS ? 'same' : out.gain <= margin + EPS ? 'noise' : !ahead(top) ? 'seeds' : 'regimes', out.gain <= EPS ? `上限內沒有比基線規則多的。模擬最高的是${nm()}：${seen3(best)}` : out.gain <= margin + EPS ? `上限內模擬最高的是${nm()}，差距沒有超過雜訊範圍（${margin} 件）：${seen3(best)}` : !ahead(top) ? `上限內模擬最高的是${nm()}，但不是三批種子都多超過 ${margin} 件：${seen3(best)}` : `上限內模擬最高的是${nm()}，但不是每一種情境都多超過 ${margin} 件：${R.filter(([g]) => lead(top, g) <= margin + EPS).map(([g, k]) => `「${E.REGIMES.find(q => q.id === regs[g]).name}」（${k} 個單位）三批裡最少的只多 ${num(tidy(lead(top, g)))} 件`).join('、')}`);
      else { const missedReal = J.filter((_, j) => main.S.caught[j][A] && !main.S.caught[j][top.i] && !main.S.lit[j][top.i]).length; if (asPage) out.noticed = tidy(Math.max(0, out.gain - (T.n - a.withNotify)));
        if (missedReal) put('silent', `有 ${missedReal} 件真實事故，基線規則有告警，這一組完全沒有`); if (out.noticed) put('ask', o.multi ? '要你決定：這些事故要不要 page。模擬的基線規則裡，有 notify 規則會通知這些事故；好幾個單位時寫出的 rules.yml 只有 page 規則，沒有 notify，照這份檔上線就不會有這個通知' : '要你決定：這些事故要不要從 notify 改成 page');
        put('gain', `模擬裡 page 多提前 ${num(out.gain)} 件（${num(a.early)} → ${num(best.sim.early)}／${T.n}）` + (!out.noticed ? '' : out.noticed >= out.gain - 1e-6 ? o.multi ? '，這些在模擬的基線規則裡都會 notify' : '，這些基線規則都已經會 notify' : `，其中至少 ${num(out.noticed)} 件${o.multi ? '在模擬的基線規則裡會 notify' : '基線規則已經會 notify'}`));
        put('cost', `代價：這份資料的告警 ${f1(adopted.per)} → ${f1(best.per)} 次，模擬誤報（一般資料和干擾案例兩個取高的）${f1(a.per14d)} → ${f1(best.sim.per14d)} 次（每 14 天${nU > 1 ? '、每個單位平均' : ''}）`);
        put('top', `三批裡最高的模擬誤報 ${f1(best.sim.top)} 次${nU > 1 ? `（每個單位平均），最差的情境 ${f1(best.sim.worst)} 次，${best.sim.worstUnits} 個單位（「${best.sim.worstIn}」）` : ''}`); put('split', `模擬誤報分開看：一般資料 ${f1(a.ordinary)} → ${f1(best.sim.ordinary)} 次，干擾案例 ${f1(a.decoy)} → ${f1(best.sim.decoy)} 次`); if (nU > 1) put('worst', `告警最多的單位：${worstOf(adopted, ' 次')} → ${worstOf(best, ' 次')}`);
        put('seeds', `另外兩批種子：驗收 ${num(a.check)} → ${num(best.sim.check)}，最後一批 ${num(a.final)} → ${num(best.sim.final)}`); if (out.tied > 1) put('tied', `提前件數同分的有 ${out.tied.toLocaleString('en-US')} 組（${out.tiedFamilies} 種策略），這裡放的是這份資料上告警最少的；再同分，看模擬誤報、規則條數`); }
      const ov = out.adoptedOver, over = [ov.data ? `這份資料平均 ${f1(adopted.per)} 次，上限 ${+lim} 次` : '', ov.worst ? `最多的單位 ${f1(adopted.worst)} 次，上限 ${lim * WORST} 次` : '', ov.sim ? `模擬誤報最差 ${f1(a.top)} 次，上限 ${+lim} 次` : '', ov.simWorst ? `模擬誤報最差的情境 ${f1(a.worst)} 次，上限 ${lim * WORST} 次` : ''].filter(Boolean); if (over.length) put('over', `基線規則本身超過：${over.join('；')}`);
      Object.defineProperty(out, 'parts', { value: l.map((t, i) => [ids[i], t]), enumerable: false }); Object.defineProperty(out, 'reason', { value: reason, enumerable: false }); // 只給網頁排版用：同一段話拆開。不會寫進 result.json
      out.why = l.join('。'); return out; });
    fams.forEach(f => { if (f.left) return; const other = tiers.filter(t => !t.keep && t.best.families.includes(f.family) && !(t.best.families.length === 1 && JSON.stringify(t.best.template) === JSON.stringify(f.template))).map(t => t.code); if (other.length) f.remarks.push(`另一組設定列在下面的候選（${other.join('、')}）`); });
    /* 3. 可靠度提醒：固定的幾句 */
    const minDays = Math.min(...units.map(u => u.cx.n / DAY)), news = tiers.filter(t => !t.keep), hot = [refs[0]].concat(news.map(t => t.best)).filter(r => r.shut && r.shut.units), remind = [];
    if (far) remind.push(['far', `${nU > 1 ? `有 ${far} 個單位` : '這份資料'}和七種模擬資料都差超過 1 格，「模擬裡」的數字只能當粗略的參考。`]);
    if (units.some(u => u.base !== 'med3')) remind.push(['days', `${nU > 1 ? '有單位的' : ''}資料只有 ${Math.floor(minDays + 1e-9)} 天，不到 21 天。基線只能跟一個同時段比，告警次數和模擬都會有偏差。`]);
    if (J.length < FEW) remind.push(['few', !J.length ? '沒有事故紀錄。真的事故引起的告警也會算進次數，所以每一種策略的次數都會偏高，也看不到有沒有偵測到。' : `真實事故只有 ${J.length} 件，不到 ${FEW} 件。「真實」那幾欄是很弱的證據。`]);
    if (hot.length) remind.push(['gate', `突波濾除啟動的時間占 70% 以上：${hot.map(r => r.id === 'adopted' ? '基線規則' : r.names.join('＋')).filter((v, i, l) => l.indexOf(v) === i).join('、')}${nU > 1 ? '（至少一個單位）' : ''}。告警少，不代表偵測得到。`]);
    if (news.length) remind.push(['new', '候選的策略還沒有在真實資料上跑過。先影子上線，對照真的工單。']);
    if (o.merged.some(r => E.tierOf(r) === 'notify') && news.length) remind.push(['notify', '這裡只比 page。基線規則另外有 notify 規則，模擬裡 page 沒有提前偵測到的快速堆積，notify 有通知。' + (o.multi ? '好幾個單位時寫出的 rules.yml 只有 page 規則，沒有 notify，照這份檔上線就不會有這個通知。' : '')]);
    const st = { kind: o.kind, units: nU, budgets, worstFactor: WORST, margin: { incidents: margin, of: T.n, rate: tidy(margin / T.n) }, tried: cands.length, n: J.length, regimes: R.map(([g, k]) => [E.REGIMES.find(q => q.id === regs[g]).name, k]), approx: units.some(u => u.base !== 'med3'), reminders: remind.map(q => ({ id: q[0], text: q[1] })), refs, families: fams, tiers, note: '候選不是建議採用。' + SHADOW };
    refs.concat(fams, tiers.map(t => t.best)).filter(Boolean).forEach(r => { if (r.template) Object.defineProperty(r, 'template', { value: r.template, enumerable: false }); });
    const find = id => { const c = String(id).toUpperCase(), t = tiers.find(q => q.code === c), f = fams.find(q => q.code === c && !q.left); if (t) return { name: `候選（${t.name}）` + (t.keep ? '：' + KEPT : ''), current: t.keep, template: t.keep ? null : t.best.template }; return f ? { name: `${f.code} ${f.name}`, template: f.template } : null; }, inner = { find, codes: tiers.map(t => t.code).concat(fams.filter(f => !f.left).map(f => f.code)), rulesAt: (t, limit, base) => show(t, limit, base), limit0, multi: !!o.multi, remarksOf: t => remarksOf(t.keep ? refs[0] : t.best, t, st), headOf: t => fileHead(t, !!o.multi) };
    Object.keys(inner).forEach(k => Object.defineProperty(st, k, { value: inner[k], enumerable: false })); return st;
  }
  const tidyUp = cx => { cx.memo = Object.fromEntries(Object.entries(cx.memo).filter(([k]) => /^(ok|skip)/.test(k))); cx.lanes = null; };

  /* 一條序列：core.js 的 analyseGen 呼叫。好幾個單位：multi.js 的 gen 呼叫 */
  function* one(E, cx, o) { return yield* run(E, [{ cx, limit: cx.limit, base: cx.basis.base, regime: o.regime, now: o.now }], { kind: o.kind, table: o.table, merged: o.merged, budgets: o.budgets, nos: cx.incidents.map(c => c.no).sort((a, b) => a - b) }); }
  function* many(E, res, o) { return yield* run(E, res.units.map(u => ({ code: u.code, cx: u.res.cx, limit: u.limit, base: u.res.cx.basis.base, regime: u.res.regime.closest, now: u.now && { name: u.now.name, real: !!u.now.real, ev: u.now.ev } })), { kind: res.kind, table: o.table, merged: res.merged, budgets: o.budgets, nos: res.levelRows[0].rows[0].incidents.map(q => q.no), multi: true }); }

  /* ================= 印出來 ================= */
  /* 回傳一塊一塊的，格式和 core.js 的 report 一樣。o.inside：給自己看，門檻是原本的數字；不寫就是可攜出的，門檻寫成界限的幾成 */
  function blocks(st, o) {
    const many = st.units > 1 || st.multi, inside = !!o.inside, out = [], say = r => !r.rules ? r.real ? '每個單位各自的現行設定' : '照每個單位的界限換算的對照組門檻' : r.rules.map(q => B.sayRule(q, inside && !st.multi ? undefined : { pctOf: st.limit0 })).join('；或 '), T = (name, head, rows, picks) => ({ table: name, head, rows, picks });
    const simCell = q => !q ? '—' : `${st.approx ? '約 ' : ''}${Math.round(q.early / q.n * 100)}%（${num(q.early)}/${q.n}）`, faCell = q => q ? `${f1(q.per14d)}（一般 ${f1(q.ordinary)}／干擾 ${f1(q.decoy)}）` : '—', per = r => [f1(r.per)].concat(many ? [f1(r.total), r.worst > 1e-9 ? `${f1(r.worst)}（${r.worstUnit}）` : '0.0（都是 0）'] : []), real = r => [st.n ? `${r.early}／${r.caught - r.early}／${r.lit}／${r.silent}` : '—', st.n ? f1(r.luck) : '—'];
    const A = many ? ['無事故紀錄的告警，每 14 天，每個單位平均', '同左，全部單位加總', '同左，最多的單位'] : ['無事故紀錄的告警，每 14 天'], RH = [`真實事故${st.n ? `（共 ${st.n} 件）` : ''}：提前／有告警但不算提前／更早已在告警／未告警`, '真實：隨機命中（chance）件數'], dash = k => Array(k).fill('—'), FA = '模擬裡誤報，每 14 天' + (many ? '，每個單位平均' : '');
    const line = r => [r.code || '—', (r.code ? '' : '**') + r.name + (r.code ? '' : '**')].concat(r.left ? [...dash(1 + A.length + 3 + 2), r.left] : [say(r), ...per(r), simCell(r.sim), r.sim ? String(r.sim.missed) : '—', faCell(r.sim), ...real(r), r.remarks.join('、') || '—']);
    const all = st.refs.concat(st.families), B1 = st.budgets[1]; out.push({ h: '各策略在這份資料上的結果', level: 3, id: 'strat' }, T('strat', ['代號', '策略', '規則'].concat(A, ['模擬裡提前偵測率', '模擬裡漏報（件）', FA], RH, ['備註']), all.map(line), st.multi ? undefined : all.map(r => r.left || !r.code ? r.id === 'adopted' ? 'current' : r.id === 'now' ? 'baseline' : null : r.code)));
    out.push({ p: `這份資料上告警比基線規則少的候選（這張表或「候選規則集」裡的，有的是 0.0），三級表也可能沒有列：要三批模擬種子都多提前超過 ${st.margin.incidents} 件才列。這份資料的次數只用來看有沒有超過上限、同分時誰先。`, why: true });
    out.push({ list: [`每一種策略試了好幾組參數（共 ${st.tried.toLocaleString('en-US')} 組，含兩種策略疊加的），都加上靜態門檻保底（界限、持續 10 分鐘）。每一列只放一組當代表：這份資料平均 ${+B1} 次以內${many ? `、最多的單位 ${+B1 * st.worstFactor} 次以內` : ''}、模擬誤報也 ${+B1} 次以內${many ? `（每個單位平均，最差的情境 ${+B1 * st.worstFactor} 次以內）` : ''}、三批模擬種子都沒有漏報、解除不慢的裡面，模擬裡提前偵測最多的。沒有一組符合的，放這份資料上告警最少的，備註寫超出哪一個：「超出預算」是這份資料的告警超出，「模擬誤報超出」是只有模擬誤報超出。`, `「模擬裡」：${many ? '每個單位看自己最像的那一種模擬資料，再取平均' : '最像的那一種模擬資料'}（${st.regimes.map(([r, k]) => `「${r}」${many ? ` ${k} 個` : ''}`).join('、')}）。候選是從很多組裡挑出來的，這一欄會偏樂觀。差 ${st.margin.incidents} 件以內（共 ${st.margin.of} 件，${(st.margin.rate * 100).toFixed(1)}%）是雜訊，不能拿來排名次。`,
      '「模擬裡誤報」：一般＝事故以外的時間和完全正常的資料，干擾＝干擾案例裡最差的一種。前面的數字是兩個取高的。這三個數字是調校種子的；上限看的是三批種子裡最高的，所以會比這裡高一點。「漏報（件）」也是調校種子的，另外兩批有漏報會寫在備註。' + (many ? `它是每個單位平均、模擬中最差的狀況；基線規則在這份資料上，${st.units} 個單位合計是 ${f1(st.refs[0].total)} 次，每個單位平均 ${f1(st.refs[0].per)} 次。` : ''), '真實事故的四個數字加起來是全部。「更早已在告警」：開始回看之前就在告警，一直到發現，不是漏報，但也不知道是不是真的更早偵測到。真實事故只列出來當證據，不拿來挑，也不拿來排。提前的件數和隨機命中差不多，就等於沒有證據。', '這張表用的模擬資料和「候選規則集」那張不是同一批，所以基線規則的數字會差幾件。', '線性預測、漸進升高、連續點規則：工具寫出來的 PromQL 是修正過的，和「參數調校」頁面顯示的寫法不一樣。基線規則用到的都一樣。', '這張表沒有說哪一種策略比較好，也沒有比過線上的負擔。', 'F1 到 F15 是策略的代號，不是某一組固定的設定。換了資料、加了事故紀錄，同一個代號挑出來的設定可能不同。兩次結果要比，看「規則」那一欄寫的字，不要只看代號。'] });
    out.push({ h: TITLE, level: 3, id: 'suggest' }, { p: KEEP }); if (st.reminders.length) out.push({ list: st.reminders.map(r => `**${r.text}**`), remind: true });
    out.push(T('suggest', ['代號', '級別', '候選', '規則'].concat(A, ['模擬裡提前偵測率', FA], RH, ['原因', '備註']), st.tiers.map(t => { const r = t.keep ? st.refs[0] : t.best, b = +t.budget; return [t.code, `${t.name}（這份資料${many ? '每個單位' : ''}平均 ≤ ${b} 次${many ? `、最多的單位 ≤ ${b * st.worstFactor} 次` : ''}，模擬誤報${many ? '每個單位平均' : '也'} ≤ ${b} 次${many ? `、最差的情境 ≤ ${b * st.worstFactor} 次` : ''}）`, t.keep ? `**${keepWord(t)}**，${KEPT}` : r.names.join('＋'), t.keep ? '（見上表的基線規則）' : say(r), ...per(r), simCell(r.sim), faCell(r.sim), ...real(r), t.why + '。', remarksOf(r, t, st).join('、') || '—']; }), st.multi ? undefined : st.tiers.map(t => t.code)));
    out.push({ list: [`怎麼挑：先看符不符合。這份資料的告警${many ? `（每個單位平均）在上限以內，最多的那個單位在上限的 ${st.worstFactor} 倍以內（這個倍數沒有驗證過）` : '在上限以內'}；模擬誤報${many ? `（每個單位平均）在上限以內，最差的情境也在上限的 ${st.worstFactor} 倍以內` : '在上限以內'}，一般資料和干擾案例兩個取高的，三批種子取最高的；三批種子都沒有漏報；解除最慢的 10% 不超過 30 分鐘。`, '候選在另外兩批種子有漏報就不列；這包含「告警在事故開始前就亮著」這種計分上的漏報，所以這個條件偏嚴。', `再和基線規則比：三批模擬種子（調校、驗收、最後一批）都要多提前超過 ${st.margin.incidents} 件${many ? '，而且單位像的每一種情境都要，不是看平均' : ''}，才列出來。只看調校那一批不夠：從兩千組裡挑最高的，多幾件可能只是運氣。驗收和最後一批現在也拿來當關卡了（提前件數、漏報、解除慢、誤報都看），所以不再是沒看過的證據。`, '剩下的裡面，取調校種子提前偵測最多的；一樣多，取這份資料上告警少的，再取模擬誤報少的，最後取規則少的。', '沒有一組符合，或這份資料和每一種模擬都差太遠，就寫「沒有更好的候選」或「無法和候選比較」，基線規則不變。', '「這份資料的告警」都是指無事故紀錄的告警，對應到事故的不算在內。', '在同一份資料上挑、同一份資料上算，告警次數會偏樂觀。', o.page ? '想看某一列的 PromQL：點那一列，或在下面的選單選代號。' : '要規則檔：加 --expr，會多寫 rules-conservative.yml、rules-balanced.yml、rules-aggressive.yml（留在本機；設定檔有好幾條序列時，檔名後面多 -1、-2）。要細看某一列：加 --pick 代號，例如 --pick T2，規則另外寫在 rules-pick.yml，rules.yml 不變。上限用 --budgets 改。'].concat(o.page ? ['這一頁的上限固定是每 14 天 1、3、7 次。要改，用命令列的 --budgets。'] : []) }, { p: '**' + SHADOW + '**' });
    return out.map(b => Object.defineProperty(b, 'strategies', { value: true, enumerable: false }));
  }
  /* 只給 Latency 的基線規則：這一件查過了，見 experiments/allstrategies/QUICK.md（驗收種子 11113 的第二件事故，七種情境有六種）。候選沒有一組一組查過，不能套用 */
  const LATENCYMISS = '驗收那批有 1 件記成漏報，是計分效果：告警在事故開始前 1 到 2 分鐘就亮著，一直亮到事故結束（見全策略搜尋報告）';
  /* 超出上限的是哪一個。這份資料沒超過、只有模擬誤報超過的，分開寫 */
  const overText = v => v.data || v.worst ? '超出預算' : v.sim || v.simWorst ? '模擬誤報超出' : '', simFlags = (r, kind) => !r.sim ? '' : [r.sim.missed ? '模擬中有漏報' : r.sim.missed2 ? r.id === 'adopted' && kind === 'latency' ? LATENCYMISS : '另外兩批種子有漏報' : '', r.sim.slow || r.sim.slow2 ? '模擬中解除慢' : ''].filter(Boolean).join('、');
  const remarksOf = (r, t, st) => [t.keep ? overText(t.adoptedOver) : '', r.heavy ? `一半以上的告警在 ${r.worstUnit}` : '', r.shut && r.shut.units ? '突波濾除啟動比例高' : '', simFlags(r, st.kind), r.lit ? `更早已在告警 ${r.lit} 件` : ''].filter(Boolean);
  /* 可攜出的資料版：門檻寫成界限的幾成 */
  function strip(st) { const say = l => l ? l.map(q => B.sayRule(q, { pctOf: st.limit0 })) : null, r = q => q && Object.assign({}, q, { rules: say(q.rules) }); return Object.assign({}, st, { refs: st.refs.map(r), families: st.families.map(q => q.left ? q : r(q)), tiers: st.tiers.map(t => Object.assign({}, t, { best: r(t.best) })) }); }
  /* 規則檔預設只記錄：severity 寫 shadow，不是 page。tag 讓每個檔的名字都不一樣，可以和現行規則一起載入 */
  const fileHead = (t, many) => `# 候選（${t.name}，每 14 天：這份資料${many ? '每個單位' : ''}平均最多 ${+t.budget} 次、模擬誤報${many ? '每個單位平均' : '也'}最多 ${+t.budget} 次${many ? `，最多的單位、最差的情境最多 ${+t.budget * WORST} 次` : ''}）：${t.keep ? KEPT : t.best.names.join('＋')}\n${SHADOWHEAD}`, tagOf = t => t.file[0].toUpperCase() + t.file.slice(1);

  return { FAMILIES, BY, toRule, groupOf, tidyUp, TIERS, BUDGETS, WORST, FEW, SHADOW, LEFT, TITLE, budgetsOf, keepWord, KEPT, worstOf, DENSE, pack, unpack, candidatesOf, one, many, blocks, strip, fileHead, tagOf };
});
