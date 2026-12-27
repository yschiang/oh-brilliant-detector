#!/usr/bin/env node
/* 誤報和提早抓到的取捨。
 * 用法：node experiments/tradeoff/run.js --all      全部：先 --tune，再 --read
 *       node experiments/tradeoff/run.js --tune     只用調參資料：試整個格子、畫取捨線、挑出報告要列的點，寫 results-frontier-*.json 和 results-candidates-*.json
 *       node experiments/tradeoff/run.js --read     讀 results-frontier-*.json 裡已經定好的點，考三批資料，寫 results-readout-*.json
 *       node experiments/tradeoff/run.js --check    對帳
 *       node experiments/tradeoff/run.js --tables   從結果檔印出報告的表；加 --write 就寫進 REPORT.md 的標記之間
 */
'use strict';
const fs = require('fs'), path = require('path'), { fork, execFileSync } = require('child_process'), L = require('./lib.js'), { E, RG, GROUPS } = L;
const args = process.argv.slice(2), NAMES = Object.keys(GROUPS), SETN = Object.keys(L.SETS), r3 = v => typeof v === 'number' && isFinite(v) ? +v.toFixed(3) : v;
const inf = (k, v) => v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v, unInf = (k, v) => v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v;
const file = n => path.join(__dirname, n), save = (n, o) => fs.writeFileSync(file(n), JSON.stringify(o, inf, 1) + '\n'), load = n => JSON.parse(fs.readFileSync(file(n), 'utf8'), unInf); // 不寫時間，重跑內容一樣
const cmp = (a, b) => a === b ? 0 : a > b ? 1 : -1, sum = l => l.reduce((a, b) => a + b, 0);

/* 每一種型態留這幾個數字。通知層：early = 提早通知（叫人或通知有一層提早），fa = 沒事時的通知次數；合格是叫人層的事，不判 */
const cell = (r, notify) => ({ n: r.n, missed: notify ? 0 : r.n - r.caught, early: notify ? r.notice.early : r.early, fa: notify ? r.noteClean.v : r.faClean.v, at: notify ? r.noteClean.name : r.faClean.v ? r.faClean.name : '', reset: r.p90Reset, jump: r.maxDetect, lead: r.p10Lead, lit: r.lit, over: r.over, fails: notify ? [] : r.fails });
const total = cs => ({ n: sum(cs.map(c => c.n)), early: sum(cs.map(c => c.early)), worstEarly: Math.min(...cs.map(c => c.early)), nEach: cs[0].n, fa: Math.max(...cs.map(c => c.fa)), faBase: cs[0].fa, missed: sum(cs.map(c => c.missed)), lit: sum(cs.map(c => c.lit)), nPass: cs.filter(c => !c.fails.length).length, reset: Math.max(...cs.map(c => c.reset)), jump: cs[0].jump === null ? null : Math.max(...cs.map(c => c.jump)), lead: Math.min(...cs.map(c => c.lead)) });

/* ---------- 試整個格子（只用調參資料） ---------- */
function sweep(name) {
  const sp = L.space(name), { seeds, rt } = L.SETS.tuning, cells = sp.combos.map(() => []);
  RG.forEach(regime => {
    const ds = L.buildSet(sp.g.metric, seeds, rt, regime), qs = L.groups(ds), base = [], parts = ds.map(d => { const v = L.view(d.sc), P = sp.pageRules && L.score(d.sc, sp.pageRules.map(r => L.fire(v, r)).reduce(L.union, [])); base.push({ page: P, iv: sp.fixed.map(r => L.fire(v, r)).reduce(L.union, []) }); const o = sp.opts.map(l => l.map(x => L.fire(v, x.rule))); d.sc.series = null; return o; });
    sp.combos.forEach((c, k) => { const sc = ds.map((d, i) => { let iv = base[i].iv; for (let q = 0; q < c.length; q++) iv = L.union(iv, parts[i][q][c[q]]); const s = L.score(d.sc, iv); return base[i].page ? L.withNotice(base[i].page, s) : s; }); cells[k].push(cell(L.rowOf(regime, ds, sc, qs), sp.g.notify)); });
  });
  return { sp, cands: sp.combos.map((c, k) => ({ k, combo: c, cells: cells[k], t: total(cells[k]), steps: sp.steps(c) })) };
}
/* ---------- 取捨線 ----------
 * 候選 = 七種型態都合格的；一組都沒有，就用合格最多種的。
 * 在線上 = 沒有別的候選「誤報不比它多、提早抓到不比它少，而且至少一樣更好」。誤報用最差的型態，提早抓到用七種加起來。
 * 兩樣都一樣的只留一個：最差型態的提早抓到多 → 最慢一成早得多 → 離現在的設定近 → 格子裡排前面 */
function frontier(cands, y = 'early', y2 = 'worstEarly') {
  const nPass = Math.max(...cands.map(c => c.t.nPass)), pool = cands.filter(c => c.t.nPass === nPass).sort((a, b) => cmp(a.t.fa, b.t.fa) || cmp(b.t[y], a.t[y]) || cmp(b.t[y2], a.t[y2]) || cmp(b.t.lead, a.t.lead) || a.steps - b.steps || a.k - b.k);
  const line = []; pool.forEach(c => { if (!line.length || c.t[y] > line[line.length - 1].t[y]) line.push(c); });
  line.forEach(c => { c.tied = pool.filter(x => x.t.fa === c.t.fa && x.t[y] === c.t[y]).length; }); return { nPass, pool, line }; // 由誤報少到誤報多
}
/* 挑最多 8 個點：兩端、離現在最近的，再一個一個加「離已選的點最遠」的。距離在圖上量：橫軸 log(1+誤報)、縱軸提早抓到，各自縮放到 0–1 */
function thin(line, cur, most = 8, y = 'early') {
  const X = c => Math.log1p(c.t.fa), xs = line.map(X), ys = line.map(c => c.t[y]), sx = Math.max(...xs) - Math.min(...xs) || 1, sy = Math.max(...ys) - Math.min(...ys) || 1, d = (a, b) => Math.hypot((X(a) - X(b)) / sx, (a.t[y] - b.t[y]) / sy);
  const near = line.slice().sort((a, b) => d(a, cur) - d(b, cur))[0], pick = new Set([line[0], line[line.length - 1], near]);
  while (pick.size < Math.min(most, line.length)) pick.add(line.filter(c => !pick.has(c)).map(c => [Math.min(...[...pick].map(p => d(p, c))), c]).sort((a, b) => b[0] - a[0])[0][1]);
  return { rows: line.filter(c => pick.has(c)), near };
}
/* 只給 Latency：拿掉「雜訊 3 倍」，用其他六種型態再畫一次線。現在的設定只在那一種不合格，這樣才比得出它在平常的資料上站在哪裡 */
const CALM = RG.map((r, i) => i).filter(i => RG[i].id !== 'noisy'), calm = cs => total(CALM.map(i => cs[i]));
function calmLine(cands, cur) {
  const cs = cands.map(c => Object.assign({}, c, { t: calm(c.cells) })), now = cs[cur], { nPass, pool, line } = frontier(cs), { rows } = thin(line, now, 5), a = line.find(c => c.t.early >= now.t.early), b = [...line].reverse().find(c => c.t.fa <= now.t.fa);
  return { of: 6, poolPass: nPass, pool: pool.length, line, rows, now: now.t, saferSameEarly: a ? a.k : null, moreSameFa: b ? b.k : null, onLine: line.some(c => c.t.fa === now.t.fa && c.t.early === now.t.early) };
}
function tune(name) {
  const { sp, cands } = sweep(name), { nPass, pool, line } = frontier(cands), cur = cands[sp.current], { rows, near } = thin(line, cur), slim = c => ({ k: c.k, rules: sp.rules(c.combo), total: c.t, cells: c.cells, tied: c.tied, steps: c.steps });
  const count = {}; if (nPass < 7) pool.forEach(c => c.cells.forEach((x, i) => { if (x.fails.length) { const k = RG[i].name + '：' + x.fails.join('+'); count[k] = (count[k] || 0) + 1; } }));
  const dims = sp.g.parts.map(p => Object.assign({ method: p.method }, p.dims, p.fixed)), edges = {}; // 線上的點有幾個踩在格子的邊上
  line.forEach(c => c.combo.forEach((k, i) => sp.opts[i][k].at.forEach((a, d) => { const nm = Object.keys(sp.g.parts[i].dims)[d], len = sp.g.parts[i].dims[nm].length, e = edges[sp.g.parts[i].method + '.' + nm] = edges[sp.g.parts[i].method + '.' + nm] || { low: 0, high: 0 }; if (!a) e.low++; if (a === len - 1) e.high++; })));
  let extra = null; if (name === 'latency') { const q = calmLine(cands, sp.current); extra = Object.assign({}, q, { line: q.line.map(slim), rows: undefined, report: q.rows.map(c => c.k) }); }
  // 第二條線：縱軸改成「最差的那一種型態提早抓到幾件」。網站的總成績看的是這個。Latency 的點也考三批，其他組只存調參結果
  const W = frontier(cands, 'worstEarly', 'early').line.map(c => Object.assign({}, c)), wr = thin(W, cur, 6, 'worstEarly').rows.map(c => c.k); frontier(cands);
  const L1 = [...line].reverse(), sameEarly = line.find(c => c.t.early >= cur.t.early), sameFa = L1.find(c => c.t.fa <= cur.t.fa), on = line.some(c => c.t.fa === cur.t.fa && c.t.early === cur.t.early) && cur.t.nPass === nPass;
  save(`results-frontier-${name}.json`, { group: name, title: sp.g.title, grid: dims, tried: cands.length, passCounts: [0, 1, 2, 3, 4, 5, 6, 7].map(n => cands.filter(c => c.t.nPass === n).length), poolPass: nPass, pool: pool.length, blockedBy: count, line: line.map(slim), report: rows.map(c => c.k), nearest: near.k, edges, calm: extra || undefined, worst: { line: W.map(slim), report: wr },
    current: Object.assign(slim(cur), { onLine: on, saferSameEarly: sameEarly ? sameEarly.k : null, moreSameFa: sameFa ? sameFa.k : null }) });
  const P = sp.combos; fs.writeFileSync(file(`results-candidates-${name}.json`), '{\n"欄位": ' + JSON.stringify(['規則（不含保底）', '合格幾種', '提早抓到（七種）', '漏抓（七種）', '誤報（七種）', '解除最慢一成（七種）', '跳高最慢（取最差）', '最慢一成提早（七種）', '一開始就亮著（七種）']) + ',\n"型態": ' + JSON.stringify(RG.map(r => r.id)) + ',\n"candidates": [\n' + cands.map(c => JSON.stringify([c.combo.map((k, i) => Object.keys(sp.g.parts[i].dims).map(d => sp.opts[i][k].rule.params[d])), c.t.nPass, c.cells.map(x => x.early), c.cells.map(x => x.missed), c.cells.map(x => r3(x.fa)), c.cells.map(x => x.reset), c.t.jump, c.cells.map(x => x.lead), c.cells.map(x => x.lit)], inf)).join(',\n') + '\n]\n}\n');
}

/* ---------- 讀三批資料。點已經定好，這裡不挑。走引擎原本的 scoreRules，再跟區間計分比 ---------- */
function readout(name) {
  const F = load(`results-frontier-${name}.json`), g = GROUPS[name], cur = F.current, rows = F.report.map(k => F.line.find(c => c.k === k)), list = rows.map(c => ({ k: c.k, rules: c.rules })); if (!F.report.includes(cur.k)) list.push({ k: cur.k, rules: cur.rules });
  if (F.calm) F.calm.report.forEach(k => { if (!list.some(x => x.k === k)) list.push({ k, calmOnly: true, rules: F.calm.line.find(c => c.k === k).rules }); });
  if (name === 'latency') F.worst.report.forEach(k => { if (!list.some(x => x.k === k)) list.push({ k, worstOnly: true, rules: F.worst.line.find(c => c.k === k).rules }); });
  const out = { group: name, rows: list.map(x => Object.assign({}, x)), refs: {} }, page = g.notify ? L.tier(L.merged.queue_steady, 'page') : null; let same = 0;
  if (!g.notify) list.push({ ref: 'netOnly', rules: [L.NET(g.metric)] }, { ref: 'baseline', rules: L.baseline[L.SCENARIOS[g.metric][0]] }); else list.push({ ref: 'pageOnly', rules: [] });
  SETN.forEach(set => { const { seeds, rt } = L.SETS[set], cells = list.map(() => []);
    RG.forEach(regime => { const ds = L.buildSet(g.metric, seeds, rt, regime), sc = list.map(() => []), en = list.map(() => []), luck = list.map(() => 0);
      ds.forEach(d => { const v = L.view(d.sc), iv = rs => rs.map(r => L.fire(v, r)).reduce(L.union, []), P = page && L.score(d.sc, iv(page));
        let tw = null, tv = null, pageTw = null; if (d.must) { tw = L.twinOf(d.sc.id, d.sc.seed, regime); tv = L.view(tw); pageTw = page ? page.map(r => L.fire(tv, r)).reduce(L.union, []) : []; }
        list.forEach((x, i) => { const s = L.score(d.sc, iv(x.rules)); sc[i].push(P ? L.withNotice(P, s) : s);
          const e = E.scoreRules(d.sc, page ? page.concat(x.rules.map(r => Object.assign({ tier: 'notify' }, r))) : x.rules); if (page && !e.notice) e.notice = { n: e.n, early: e.early, fa: 0, days: e.days, episodes: [] }; e.lit = 0; (page ? e.notice.episodes : e.episodes).forEach(q => d.sc.incidents.forEach(c => { if (q.start < c.onset && q.end > c.onset) e.lit++; })); en[i].push(e);
          if (tv) { const t = [x.rules.map(r => L.fire(tv, r)).reduce(L.union, []), pageTw]; d.sc.incidents.forEach(c => { if (c.impact >= 0 && t.some(q => q.some((a, z) => z % 2 === 0 && a >= c.onset && a <= c.impact - E.TARGET.minLead))) luck[i]++; }); } });
      });
      const qs = L.groups(ds); list.forEach((x, i) => { const a = cell(L.rowOf(regime, ds, sc[i], qs), g.notify), b = cell(L.rowOf(regime, ds, en[i], qs), g.notify); if (JSON.stringify(a, inf) !== JSON.stringify(b, inf)) throw new Error(`${name} ${set} ${regime.id} 第 ${i} 組：區間計分和 Engine.scoreRules 不一樣\n${JSON.stringify(a)}\n${JSON.stringify(b)}`); same++; a.luck = luck[i]; if (g.notify) a.alone = sum(en[i].map((e, q) => ds[q].must ? L.score(ds[q].sc, e.notice.episodes.flatMap(z => [z.start, z.end])).early : 0)); cells[i].push(a); });
    });
    list.forEach((x, i) => { const t = Object.assign(total(cells[i]), { luck: sum(cells[i].map(c => c.luck)) }); if (g.notify) t.alone = sum(cells[i].map(c => c.alone)); const y = { total: t, cells: cells[i] }; if (F.calm) y.calm = Object.assign(calm(cells[i]), { luck: sum(CALM.map(q => cells[i][q].luck)) }); if (x.ref) (out.refs[x.ref] = out.refs[x.ref] || { rules: x.rules })[set] = y; else { out.rows[i][set] = y; if (set === 'tuning') { const f = (x.k === cur.k ? cur : F.line.concat(F.calm ? F.calm.line : [], F.worst.line).find(c => c.k === x.k)); if (JSON.stringify(f.cells, inf) !== JSON.stringify(cells[i].map(({ luck, alone, ...c }) => c), inf)) throw new Error(name + '：調參資料重算和取捨線存的不一樣'); } } });
  });
  out.engineComparisons = same; save(`results-readout-${name}.json`, out);
}

/* ---------- 對帳 ---------- */
function check() {
  const out = {}, eq = (k, a, b, fired) => { const c = out[k] = out[k] || { comparisons: 0, mismatched: 0, withAlert: 0 }; c.comparisons++; if (fired) c.withAlert++; if (a !== b && ++c.mismatched < 4) console.log('  不一樣：', k, String(a).slice(0, 300), String(b).slice(0, 300)); }, A = L.SETS.acceptance, shown = [];
  [['merged.json', L.merged], ['baseline-static.json', L.baseline]].forEach(([f, rules]) => {
    const txt = execFileSync('node', ['judge.js', 'rules/' + f.replace('merged.json', 'merged-2026-12-26.json'), '--regimes'], { cwd: L.ROOT, encoding: 'utf8' }).split('\n'), job = E.REDTEAM.regimeJob({ t: rules }, A.seeds, A.rt); while (job.step());
    RG.forEach((regime, i) => { const ds = [], sc = [];
      Object.keys(L.SCENARIOS).forEach(m => L.buildSet(m, A.seeds, A.rt, regime).forEach(d => { const v = L.view(d.sc), go = t => L.score(d.sc, L.tier(rules[d.sc.id], t).map(r => L.fire(v, r)).reduce(L.union, [])), p = go('page'); sc.push(L.tier(rules[d.sc.id], 'notify').length ? L.withNotice(p, go('notify')) : p); ds.push(d); d.sc = { id: d.sc.id }; }));
      const r = L.rowOf(regime, ds, sc), lines = txt.filter(l => l.includes(`'${regime.name}'`)).map(l => l.split('│').map(x => x.trim().replace(/'/g, ''))), j = lines[0], me = [`${r.caught}/${r.n}`, `${r.early}/${r.n}`, r.faClean.v.toFixed(2)], jd = [j[3], j[4].split('（')[0], j[5]]; shown.push({ rules: f, regime: regime.id, mine: me, judge: jd });
      ['有叫到', '提早抓到', '誤報'].forEach((n, k) => eq('a1 跟 judge.js --regimes 印出來的一樣：' + n, me[k], jd[k], true));
      if (r.notice) { eq('a1 跟 judge.js --regimes 印出來的一樣：提早通知', `${r.notice.early}/${r.notice.n}`, lines[1][3].split('（')[0], true); eq('a1 跟 judge.js --regimes 印出來的一樣：通知次數', r.notice.worst.v.toFixed(2), lines[1][4], true); }
      const e = job.rows.t[i], pick = x => JSON.stringify([x.n, x.caught, x.early, x.faClean.v, x.fa.v, x.over, x.p90Reset, x.p10Lead, x.minLead, x.maxDetect, x.jumpOk, x.fails, x.notice && [x.notice.early, x.notice.worst.v]], inf); eq('a2 跟引擎 regimeJob 的整列一樣（多比解除、跳高、最慢一成、合格、通知）', pick(r), pick(e), true); }); });
  const R = E.util.mk(20261226), any = a => a[R.int(0, a.length - 1)], slim = z => JSON.stringify([z.n, z.early, z.miss, z.late, z.fa, z.days, z.incidents.map(i => [i.kind, i.caught, i.lead, i.detect, i.early, i.runway, i.reset])]), flat = e => JSON.stringify(e.flatMap(x => [x.start, x.end]));
  NAMES.forEach(name => { const sp = L.space(name); RG.forEach(regime => { const ds = L.buildSet(sp.g.metric, [1, 2, 3], [401, 402], regime);
    for (let k = 0; k < 40; k++) { const d = any(ds), v = L.view(d.sc), rs = sp.rules(any(sp.combos)), iv = rs.map(r => L.fire(v, r)).reduce(L.union, []), z = E.score(d.sc, E.evalRules(d.sc, rs)), s = L.score(d.sc, iv); eq('b 區間計分 = Engine.score（抽樣）', slim(s), slim(z), iv.length > 0);
      let lit = 0; z.episodes.forEach(e => d.sc.incidents.forEach(c => { if (e.start < c.onset && e.end > c.onset) lit++; })); eq('b2 「一開始就亮著」= 從引擎的告警段數出來的', s.lit, lit, lit > 0);
      rs.forEach(r => { const q = L.fire(v, r); eq('c 規則的快算法 = 引擎的手法：' + r.method, JSON.stringify(q), flat(E.episodes(d.sc, E.evalRule(d.sc, r))), q.length > 0); }); } }); });
  save('results-check.json', { regimes: shown, checks: out }); Object.entries(out).forEach(([k, c]) => console.log(`${c.mismatched ? '✗' : '✓'} ${k}：比 ${c.comparisons} 次，不一致 ${c.mismatched}（有叫的 ${c.withAlert} 次）`));
  if (Object.values(out).some(c => c.mismatched)) process.exitCode = 1;
}

/* ---------- 入口：兩個核心，一組一個行程 ---------- */
const t0 = Date.now(), sec = () => ((Date.now() - t0) / 1000).toFixed(1);
function pool(what, then) { const jobs = ['cpu', 'latency', 'queue', 'notify', 'memory']; let idle = 0; const next = () => { const m = jobs.shift(); if (m) fork(__filename, ['--one', what, m]).on('exit', c => { if (c) process.exitCode = 1; next(); }); else if (++idle === 2) { console.log(`${what}：到這裡 ${sec()} 秒`); if (!process.exitCode && then) then(); } }; next(); next(); }
if (args[0] === '--one') { (args[1] === 'tune' ? tune : readout)(args[2]); console.log(' ', args[1], args[2], sec(), '秒'); }
else if (args.includes('--check')) { check(); console.log(`對帳時間 ${sec()} 秒`); }
else if (args.includes('--all')) pool('tune', () => pool('read'));
else if (args.includes('--tune')) pool('tune');
else if (args.includes('--read')) pool('read');
else if (args.includes('--tables')) require('./tables.js')(args.includes('--write'));
else { console.error('用法：node experiments/tradeoff/run.js --all | --tune | --read | --check | --tables [--write]'); process.exit(2); }
