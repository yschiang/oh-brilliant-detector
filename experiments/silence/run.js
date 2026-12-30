#!/usr/bin/env node
/* 「沒聲音」實驗：交易量安靜下來，抓不抓得到？多久沒聲音要叫，能不能從歷史自己算？
 * 用法：node experiments/silence/run.js --check    對帳：流量型態、手法、計分都和 site/engine.js 比
 *       node experiments/silence/run.js --all      全部重跑，等於下面五個依序跑
 *       node experiments/silence/run.js --main     問題 1：搜尋規則，選完才產生驗收資料
 *       node experiments/silence/run.js --hand     問題 2：自動建議的 D 對手訂的 D（要先有 results-main.json）
 *       node experiments/silence/run.js --plans    問題 3：14 天對 28 天（同上）
 *       node experiments/silence/run.js --suit     問題 4：哪種指標不適合（同上）
 *       node experiments/silence/run.js --confirm  加驗：建議組用第三批資料再驗一次
 * 種子：調參 5001–5012，驗收 6101–6112，14/28 天的系統 7001–7006、它們的驗收 8111 起，適不適合 9101–9108，加驗 6201–6212，對帳 9501 起。和 README、REPORT 用過的都不重疊。
 * 6001–6012 是第一輪的驗收，看過之後改了一次設計（多加「有假日表」的靜音計時），所以作廢換新。
 */
'use strict';
const fs = require('fs'), path = require('path');
const S = require('./search.js'), { L, GRID } = S, { E, PROFILES, MEMBERS, N, HIST, DAY, WEEK } = L;
const args = process.argv.slice(2), range = (a, n) => Array.from({ length: n }, (_, i) => a + i);
const SEEDS = { tuning: range(5001, 12), acceptance: range(6101, 12) }, T = S.TIMERS(GRID), W = S.LOWS(GRID);
const inf = (k, v) => v === Infinity ? 'Infinity' : v;
const save = (name, o) => fs.writeFileSync(path.join(__dirname, name), JSON.stringify(o, inf, name === 'results-main.json' ? 0 : 1) + '\n'); // 不寫時間，重跑兩次檔案要一模一樣
const load = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'), (k, v) => v === 'Infinity' ? Infinity : v);
const txt = m => `S1 ${m.ok}/${m.n}  S2 ${m.fa.toFixed(2)}（不算假日 ${m.faNH.toFixed(2)}）${m.faWhere}  S3 ${m.reset === null ? '—' : m.reset}  S4 ${m.med}/${m.p90}  ${m.fails.join('+') || '全過'}`;
const slim = r => ({ joint: r.joint, by: r.by, cells: r.cells });
const only = (ds, members) => ds.filter(d => d.quiet || members.includes(d.member)); // 只考某幾種攻擊，誘餌照算

/* ---------- 問題 1 ---------- */
function main() {
  const t0 = Date.now(), tune = S.buildMain(SEEDS.tuning), C = S.searchAll(tune, T, W);
  const FAM = { D2: c => c.l < 0 && T[c.t].bucket === 'global', D3: c => c.l < 0 && T[c.t].bucket !== 'global', D4: c => c.t < 0, D5: c => c.t >= 0 && c.l >= 0 };
  const rule = c => ({ t: c.t < 0 ? null : T[c.t], l: c.l < 0 ? null : W[c.l] }), picks = {}, space = {};
  const nbs = (c, map, pick) => S.neighbours(c, T, W).map(k => map.get(k)).filter(Boolean).map(x => { const m = pick(x.m); return { rule: S.show(rule(x)), ok: m.ok, n: m.n, fa: m.fa, faNH: m.faNH, reset: m.reset, med: m.med, p90: m.p90 }; });
  const all = new Map(C.map(c => [c.t + ',' + c.l, c]));
  // A. 每一類：嚴格過關的有幾組；沒有就用實用挑法（S2、S3 先過，再抓最多）；連這個都沒有，就取最接近的
  const choose = (fam, scope, nh) => { const pick = scope === 'joint' ? m => m.joint : m => m.by[scope], list = C.filter(FAM[fam]), R = S.rank(list, T, W, pick), B = S.budget(list, pick, nh);
    const how = R.feasible ? '全過' : B.length ? '實用挑法' : '最接近', c = R.feasible ? R.order[0] : B.length ? B[0] : R.order[0]; return { c, how, feasible: R.feasible, inBudget: B.length, space: list.length, top: (R.feasible ? R.order : B.length ? B : R.order).slice(0, 10) }; };
  Object.keys(FAM).forEach(f => ['joint'].concat(PROFILES).forEach(scope => [false, true].forEach(nh => {
    if (nh && (f === 'D2' || f === 'D3')) return; const r = choose(f, scope, nh), pick = scope === 'joint' ? m => m.joint : m => m.by[scope], name = f + (nh ? '+假日表' : '') + (scope === 'joint' ? '' : '@' + scope);
    picks[name] = { rule: rule(r.c), how: r.how, feasible: r.feasible, inBudget: r.inBudget, space: r.space, neighbours: nbs(r.c, all, pick), top: scope === 'joint' ? r.top.map(rule) : undefined };
  })));
  // B. 靜音計時只考它該管的事：突然歸零（和慢慢掉到零）
  const timersOnly = {}; [['zero', ['zero']], ['zero+假日表', ['zero'], true], ['zero+decay', ['zero', 'decay']], ['zero+decay+假日表', ['zero', 'decay'], true]].forEach(([k, mem, nh]) => {
    const sub = only(tune, mem), list = S.searchAll(sub, T, []), map = new Map(list.map(c => [c.t + ',-1', c]));
    timersOnly[k] = {}; ['joint'].concat(PROFILES).forEach(scope => { const raw = scope === 'joint' ? m => m.joint : m => m.by[scope], pick = nh ? m => S.noHoliday(raw(m)) : raw, R = S.rank(list, T, [], pick), c = R.order[0];
      timersOnly[k][scope] = { feasible: R.feasible, space: list.length, byBucket: Object.fromEntries(GRID.bucket.map(b => [b, list.filter(x => T[x.t].bucket === b && !pick(x.m).fails.length).length])), rule: rule(c), tuning: raw(c.m), neighbours: nbs(c, map, raw) };
      if (scope === 'joint') { timersOnly[k].grid = list.map(x => ({ rule: S.show(rule(x)), t: T[x.t], ok: x.m.joint.ok, n: x.m.joint.n, fa: x.m.joint.fa, faWhere: x.m.joint.faWhere, reset: x.m.joint.reset, med: x.m.joint.med, p90: x.m.joint.p90 })); timersOnly[k].top = R.order.slice(0, 10).map(rule); } });
  });
  picks['D3（只管歸零）'] = { rule: timersOnly.zero.joint.rule, how: timersOnly.zero.joint.feasible ? '全過（只考突然歸零）' : '最接近（只考突然歸零）', feasible: timersOnly.zero.joint.feasible, space: T.length, neighbours: timersOnly.zero.joint.neighbours };
  picks['D3（只管歸零）+假日表'] = { rule: timersOnly['zero+假日表'].joint.rule, how: timersOnly['zero+假日表'].joint.feasible ? '全過（只考突然歸零，有假日表）' : '最接近', feasible: timersOnly['zero+假日表'].joint.feasible, space: T.length, neighbours: timersOnly['zero+假日表'].joint.neighbours };
  const fixed = { D0: { t: null, l: null }, 'D1 10 分': { t: { D: 10 }, l: null }, 'D1 30 分': { t: { D: 30 }, l: null } };
  Object.keys(fixed).forEach(k => { picks[k] = { rule: fixed[k], how: '手訂' }; });
  Object.keys(FAM).forEach(f => { const a = C.filter(FAM[f]); space[f] = { n: a.length, S1: a.filter(c => !c.m.joint.fails.includes('S1')).length, S2: a.filter(c => !c.m.joint.fails.includes('S2')).length, S2noHoliday: a.filter(c => c.m.joint.faNH <= 1).length, S3: a.filter(c => !c.m.joint.fails.includes('S3')).length, 'S2+S3': a.filter(c => c.m.joint.fails.every(x => x === 'S1')).length, all: a.filter(c => !c.m.joint.fails.length).length, allNoHoliday: a.filter(c => c.m.joint.faNH <= 1 && !c.m.joint.fails.some(x => x !== 'S2')).length,
    maxS1inBudget: Math.max(-1, ...a.filter(c => !c.m.joint.fails.includes('S2') && !c.m.joint.fails.includes('S3')).map(c => c.m.joint.ok)), maxS1inBudgetNoHoliday: Math.max(-1, ...a.filter(c => c.m.joint.faNH <= 1 && !c.m.joint.fails.includes('S3')).map(c => c.m.joint.ok)),
    perProfileAllPass: Object.fromEntries(PROFILES.map(p => [p, a.filter(c => !c.m.by[p].fails.length).length])), perProfileAllPassNoHoliday: Object.fromEntries(PROFILES.map(p => [p, a.filter(c => c.m.by[p].faNH <= 1 && !c.m.by[p].fails.some(x => x !== 'S2')).length])), perProfileInBudget: Object.fromEntries(PROFILES.map(p => [p, a.filter(c => c.m.by[p].fails.every(x => x === 'S1')).length])) }; });
  const tSearch = (Date.now() - t0) / 1000;
  // ---- 到這裡已經選完。驗收資料現在才產生 ----
  const acc = S.buildMain(SEEDS.acceptance);
  Object.keys(picks).forEach(k => { const p = picks[k], scope = k.split('@')[1], f = ds => scope ? ds.filter(d => d.pf === scope) : ds; p.text = S.show(p.rule); p.tuning = slim(S.readout(f(tune), p.rule)); p.acceptance = slim(S.readout(f(acc), p.rule)); });
  Object.keys(timersOnly).forEach(k => ['joint'].concat(PROFILES).forEach(scope => { const o = timersOnly[k][scope], ds = only(acc, k.split('+')).filter(d => scope === 'joint' || d.pf === scope), r = S.readout(ds, o.rule); o.acceptance = scope === 'joint' ? r.joint : r.by[scope]; o.text = S.show(o.rule); if (scope === 'joint') { const t = S.readout(only(tune, k.split('+')), o.rule); o.tuningBy = t.by; o.acceptanceBy = r.by; } }));
  const topAcc = { 'D3': 0, 'D5+假日表': 0 }; Object.keys(topAcc).forEach(k => { topAcc[k] = picks[k].top.map(r => ({ rule: S.show(r), tuning: S.readout(tune, r).joint, acceptance: S.readout(acc, r).joint })); });
  const topZero = timersOnly['zero+假日表'].top.map(r => ({ rule: S.show(r), acceptance: S.readout(only(acc, ['zero']), r).joint }));
  const res = { seeds: SEEDS, grid: GRID, datasets: { tuning: tune.length, acceptance: acc.length, scoredInSearch: tune.filter(d => d.must || d.quiet).length }, spaceSize: C.length, space, picks, timersOnly, topAcc, topZero, flaws: flaws(tune.concat(acc)) };
  save('results-main.json', res);
  console.table(['D0', 'D1 10 分', 'D1 30 分', 'D2', 'D3', 'D3（只管歸零）', 'D3（只管歸零）+假日表', 'D4', 'D5', 'D4+假日表', 'D5+假日表'].map(k => ({ 規則: k, 設定: picks[k].text, 調參: txt(picks[k].tuning.joint), 驗收: txt(picks[k].acceptance.joint) })));
  console.log(JSON.stringify(space, null, 1)); console.log('搜尋 ' + tSearch.toFixed(1) + ' 秒');
}
function flaws(ds) { // Wu & Keogh 的四種毛病：能用數字看的部分
  const a = ds.filter(d => d.type === 'attack'), inc = a.flatMap(d => d.incidents.map(c => ({ c, d }))), pos = inc.map(({ c, d }) => (c.onset - d.from) / (d.to - d.from)), bins = [0, 0, 0, 0, 0]; pos.forEach(p => bins[Math.min(4, Math.floor(p * 5))]++);
  return { attackSets: a.length, incidents: inc.length, perSet: inc.length / a.length, abnormalShare: inc.reduce((s, { c }) => s + c.end - c.onset, 0) / a.length / (14 * DAY), positionFifths: bins, meanPosition: pos.reduce((s, p) => s + p, 0) / pos.length, lastDayShare: pos.filter(p => p > 13 / 14).length / pos.length, minutesToSeriesEnd: Math.min(...inc.map(({ c, d }) => d.to - c.end)) };
}

/* ---------- 問題 2：建議的 D 對手訂的 D ---------- */
function hand() {
  const M = load('results-main.json'), zeroRule = M.picks['D3（只管歸零）+假日表'].rule, Ds = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 90, 120, 150], out = { rule: S.show(zeroRule), sweep: {}, suggested: {}, history: {} };
  ['tuning', 'acceptance'].forEach(set => { const ds = only(S.buildMain(SEEDS[set]), ['zero']);
    out.sweep[set] = Ds.map(D => { const r = S.readout(ds, { t: { D } }), o = { D }; PROFILES.forEach(p => { const m = r.by[p], f = x => Math.max(...Object.keys(r.cells).filter(k => k.endsWith('|' + p) && !k.startsWith('zero') && !(x && k.startsWith('maint'))).map(k => r.cells[k].fa)); o[p] = { ok: m.ok, n: m.n, fa: f(false), faNoMaint: maintFree(ds, p, D), reset: m.reset, med: m.med, p90: m.p90 }; }); return o; });
    const r = S.readout(ds, zeroRule); out.sweep[set].push({ D: '自動', ...Object.fromEntries(PROFILES.map(p => [p, { ok: r.by[p].ok, n: r.by[p].n, fa: r.by[p].fa, faNoMaint: maintFree(ds, p, null, zeroRule), reset: r.by[p].reset, med: r.by[p].med, p90: r.by[p].p90 }])) }); });
  // 建議值本身：每個型態 × 24 個 seed
  PROFILES.forEach(pf => { const rows = SEEDS.tuning.concat(SEEDS.acceptance).map(seed => { const b = L.baseSeries(pf, seed, { sys: seed, maintMin: seed % 2 ? 0 : 120 }), st = L.quietStats(b.x, 0, HIST), D = L.suggestD(st, zeroRule.t), q = f => { const a = []; D.forEach((v, h) => { if (f(h % 24)) a.push(v); }); return L.pct(a, 0.5); };
      return { seed, maint: seed % 2 === 0, longest: st.longest, globalD: Math.max(zeroRule.t.dMin, Math.ceil(zeroRule.t.k * st.longest)), day: q(h => h >= 9 && h < 21), night: q(h => h < 6), max: Math.max(...D), atFloor: D.filter(v => v === zeroRule.t.dMin).length / 168, blind: D.filter(v => v > 60).length / 168 }; });
    out.history[pf] = rows; const g = (k, f) => { const a = rows.filter(f || (() => true)).map(r => r[k]); return { min: Math.min(...a), med: L.pct(a, 0.5), max: Math.max(...a) }; };
    out.suggested[pf] = { longestNoMaint: g('longest', r => !r.maint), longestMaint: g('longest', r => r.maint), globalNoMaint: g('globalD', r => !r.maint), globalMaint: g('globalD', r => r.maint), day: g('day'), night: g('night'), maxNoMaint: g('max', r => !r.maint), maxMaint: g('max', r => r.maint), atFloor: g('atFloor'), blindNoMaint: g('blind', r => !r.maint), blindMaint: g('blind', r => r.maint) }; });
  save('results-hand.json', out); console.log(JSON.stringify(out.suggested)); out.sweep.tuning.forEach(o => console.log(o.D, PROFILES.map(p => `${p} ${o[p].ok}/${o[p].n} ${o[p].fa.toFixed(2)}/${o[p].faNoMaint.toFixed(2)}`).join(' | ')));
}
function maintFree(ds, pf, D, rule) { const d = ds.filter(x => x.pf === pf && x.quiet && x.member !== 'maint' && !x.maintBg); return S.measure(d, S.evalOn(d, rule || { t: { D } })).by[pf].fa; } // 背景完全沒有固定維修的那一半

/* ---------- 問題 3：14 天對 28 天 ---------- */
const PLANS = { '28 天': { normal: [0, 2 * WEEK], tune: [2 * WEEK, 3 * WEEK], check: [3 * WEEK, 4 * WEEK], base: ['d1', 'w1', 'med3'] }, '14 天': { normal: [2 * WEEK, 3 * WEEK], tune: [3 * WEEK, 4 * WEEK], check: null, base: ['d1', 'w1'] } };
const real = (pf, sys) => L.baseSeries(pf, sys, { sys, maintMin: sys % 2 ? 0 : 120 }); // 單數系統沒有固定維修，雙數有
function inject(base, win, stats, salt) { // 在這一週裡挖洞：攻擊兩個強度、誘餌三個強度，各放兩次，每次一件；完全正常一次
  const out = []; MEMBERS.forEach(m => { if (m.id === 'maint' || m.type === 'extra') return; m.levels.forEach((_, lv) => { if (m.type === 'attack' && lv === 2) return; for (let j = 0; j < (m.type === 'normal' ? 1 : 2); j++) { const d = L.build(base, m, lv, salt + j, { from: win[0], to: win[1], count: 1 }); d.stats = stats; out.push(d); } }); }); return out;
}
function plans() {
  const M = load('results-main.json'), SYS = range(7001, 6), rows = [], pool = {}, dDiff = [], main = { A: M.picks['D3（只管歸零）+假日表'].rule, B: M.picks['D5+假日表'].rule };
  PROFILES.forEach(pf => SYS.forEach(sys => {
    const base = real(pf, sys), chosen = {}, st = {};
    Object.keys(PLANS).forEach(name => {
      const P = PLANS[name], stats = st[name] = L.quietStats(base.x, ...P.normal), ds = inject(base, P.tune, stats, sys * 10), lows = S.LOWS(Object.assign({}, GRID, { base: P.base })), C = S.searchAll(ds, T, lows), pick = m => m.by[pf], ru = c => ({ t: c.t < 0 ? null : T[c.t], l: c.l < 0 ? null : lows[c.l] });
      const strict = C.filter(c => pick(c.m).faNH <= 1 && pick(c.m).reset !== null && pick(c.m).reset <= 30 && pick(c.m).ok === pick(c.m).n).length;
      const a = zeroPick(ds), b = S.budget(C.filter(c => c.l >= 0), pick, true)[0]; chosen[name] = { A: a, B: b ? ru(b) : null };
      const row = { pf, sys, plan: name, maint: sys % 2 === 0, longest: stats.longest, A: S.show(a), B: b ? S.show(ru(b)) : null, ruleB: b ? ru(b) : null, passB: strict, tuneA: S.readout(only(ds, ['zero']), a).by[pf], tuneB: b ? pick(b.m) : null };
      if (P.check) { const v = inject(base, P.check, stats, sys * 10 + 5); row.checkA = S.readout(only(v, ['zero']), a).by[pf]; row.checkB = b ? S.readout(v, ru(b)).by[pf] : null; }
      rows.push(row);
    });
    const da = L.suggestD(st['28 天'], main.A.t), db = L.suggestD(st['14 天'], main.A.t); dDiff.push({ pf, sys, maint: sys % 2 === 0, longest28: st['28 天'].longest, longest14: st['14 天'].longest, mean28: avg(da), mean14: avg(db), shorter: da.filter((v, i) => db[i] < v).length / 168, same: da.filter((v, i) => db[i] === v).length / 168, longer: da.filter((v, i) => db[i] > v).length / 168 });
    // 驗收：同一個系統（維修時段一樣）、全新的 28 天，三份。規則和 D 都凍結，不再重算
    for (let j = 1; j <= 3; j++) {
      const fresh = L.baseSeries(pf, sys + 1100 + j * 10, { sys, maintMin: sys % 2 ? 0 : 120 });
      MEMBERS.forEach(m => { if (m.id === 'maint' || m.type === 'extra') return; m.levels.forEach((_, lv) => { if (m.type === 'attack' && lv === 2) return; const d = L.build(fresh, m, lv, sys + 1100 + j * 10);
        Object.keys(PLANS).forEach(name => { d.stats = st[name]; const put = (k, r) => { const p = pool[k] = pool[k] || { ds: [], sc: [] }; p.ds.push(d); p.sc.push(L.scoreIv(d, r ? S.ivOf(d, r) : [])); };
          if (d.quiet || m.id === 'zero') { put(name + '|A 重新調', chosen[name].A); put(name + '|A 固定參數', main.A); } put(name + '|B 重新調', chosen[name].B); put(name + '|B 固定參數', main.B);
          if (name === '14 天') ['w1', 'd1'].forEach(b => put(name + '|B 固定參數，改跟 ' + b + ' 比', { t: main.B.t, l: Object.assign({}, main.B.l, { base: b }) })); }); }); });
    }
  }));
  const acceptance = {}; Object.keys(pool).forEach(k => { acceptance[k] = S.measure(pool[k].ds, pool[k].sc); const per = {}; pool[k].ds.forEach((d, i) => { const id = d.pf + '|' + (d.seed % 10); (per[id] = per[id] || { ds: [], sc: [] }).ds.push(d); per[id].sc.push(pool[k].sc[i]); }); acceptance[k].perSystem = Object.fromEntries(Object.keys(per).map(id => [id, S.measure(per[id].ds, per[id].sc).joint])); });
  const res = { plans: PLANS, systems: SYS, main: { A: S.show(main.A), B: S.show(main.B) }, rows, dDiff, acceptance };
  save('results-plans.json', res); Object.keys(acceptance).sort().forEach(k => { console.log(k, txt(acceptance[k].joint)); });
}
const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
function zeroPick(ds) { const sub = only(ds, ['zero']), C = S.searchAll(sub, T, []), pf = ds[0].pf; return { t: T[S.rank(C, T, [], m => S.noHoliday(m.by[pf])).order[0].t], l: null }; }

/* ---------- 問題 4：適不適合 ---------- */
const SUIT = { ok: 0.1, no: 0.5, zero: 0.8 }; // 盲區 = 一週裡，建議的 D 超過 60 分鐘的時間佔多少；zero = 正常時有多少分鐘是 0
const verdict = (b, z) => b > SUIT.no || z > SUIT.zero ? '不適合' : b > SUIT.ok ? '只適合部分時段' : '適合'; // zero 那條是看過 9001–9008 才加的，所以換 9101–9108 重算
function queueIdle(seed) { // 健康的 Queue：平常是 0，一天約 6 次小堆積，每次 2–10 分鐘、1–8 筆
  const R = L.mk(seed * 7919 + 401), x = new Uint8Array(N); for (let i = 0; i < N; i++) if (R.r() < 6 / DAY) { const len = R.int(2, 10), h = R.int(1, 8); for (let q = 0; q < len && i + q < N; q++) x[i + q] = h; } return { x, pf: 'daily', seed, planned: [] };
}
function flatTx(r) { return seed => { const R = L.mk(seed * 7919 + 503 + Math.round(r * 1000)), x = new Uint8Array(N); for (let i = 0; i < N; i++) x[i] = L.poisson(R, r); return { x, pf: 'daily', seed, planned: [] }; }; }
function suit() {
  const M = load('results-main.json'), rule = M.picks['D3（只管歸零）+假日表'].rule, seeds = range(9101, 8), sig = {};
  PROFILES.forEach(p => { sig['交易量：' + L.PNAME[p]] = s => L.baseSeries(p, s, {}); sig['交易量：' + L.PNAME[p] + '＋每週維修'] = s => L.baseSeries(p, s, { sys: s, maintMin: 120 }); });
  sig['Queue 數量：平常是 0'] = queueIdle; sig['Queue 數量：平常有 4 筆在排'] = flatTx(4); [1, 0.5, 0.3, 0.2, 0.15, 0.1, 0.05, 0.02].forEach(r => { sig['穩定少量：平均 ' + (r >= 1 ? '每分鐘 1 筆' : +(1 / r).toFixed(1) + ' 分鐘 1 筆')] = flatTx(r); });
  const out = { rule: S.show(rule), limits: SUIT, signals: {} };
  Object.keys(sig).forEach(name => { const rows = seeds.map(seed => {
      const b = sig[name](seed), st = L.quietStats(b.x, 0, HIST), D = L.suggestD(st, rule.t), blind = D.filter(v => v > 60).length / 168, R = L.mk(seed * 7919 + 601); let hit = 0; const tries = 40;
      for (let j = 0; j < tries; j++) { const s = R.int(HIST, N - 300), x = b.x.slice(); x.fill(0, s, s + 180); const iv = L.timerIv(x, D, HIST, N); if (iv.some((v, i) => i % 2 === 0 && v >= s && v <= s + 60)) hit++; } // 任何時間停 3 小時，60 分鐘內有沒有叫
      const fa = L.timerIv(b.x, D, HIST, N).length / 2, fa10 = L.timerIv(b.x, L.flatD(10), HIST, N).length / 2;
      return { seed, zeroShare: st.zeroShare, longest: st.longest, medD: L.pct(D, 0.5), maxD: Math.max(...D), blind, verdict: verdict(blind, st.zeroShare), hit: hit / tries, fa, naiveFa: fa10 }; });
    const g = k => ({ min: Math.min(...rows.map(r => r[k])), med: L.pct(rows.map(r => r[k]), 0.5), max: Math.max(...rows.map(r => r[k])), mean: avg(rows.map(r => r[k])) }), v = {}; rows.forEach(r => { v[r.verdict] = (v[r.verdict] || 0) + 1; });
    out.signals[name] = { rows, zeroShare: g('zeroShare'), longest: g('longest'), medD: g('medD'), blind: g('blind'), hit: g('hit'), fa: g('fa'), naiveFa: g('naiveFa'), verdicts: v }; });
  save('results-suitability.json', out);
  console.table(Object.entries(out.signals).map(([k, s]) => ({ 訊號: k, '0 的比例': (s.zeroShare.med * 100).toFixed(1) + '%', 最久安靜: s.longest.med, 'D 中位': s.medD.med, 盲區: [s.blind.min, s.blind.med, s.blind.max].map(v => (v * 100).toFixed(0)).join('/') + '%', '60 分內叫': (s.hit.mean * 100).toFixed(0) + '%', '誤報/14 天': s.fa.mean.toFixed(2), '10 分鐘規則誤報': s.naiveFa.mean.toFixed(1), 判定: JSON.stringify(s.verdicts) })));
}

/* ---------- 加驗：看過驗收才想到的建議組，用第三批沒看過的資料再驗一次 ---------- */
function confirm() {
  const M = load('results-main.json'), t = { bucket: 'mix', k: 2, dMin: 10 }, ds = S.buildMain(range(6201, 12)), out = { seeds: range(6201, 12), rules: {} };
  const R = { '選中的靜音計時': M.picks['D3（只管歸零）+假日表'].rule, '選中的組合': M.picks['D5+假日表'].rule, '建議的靜音計時': { t, l: null }, '建議的組合': { t, l: { base: 'med3', W: 15, r: 0.5, F: 30 } } };
  Object.keys(R).forEach(k => { const all = S.readout(ds, R[k]), z = S.readout(only(ds, ['zero']), R[k]); out.rules[k] = { rule: R[k], text: S.show(R[k]), all: slim(all), zeroOnly: { joint: z.joint, by: z.by } }; console.log(k, out.rules[k].text, '\n  全部', txt(all.joint), '\n  只考歸零', txt(z.joint)); });
  save('results-confirm.json', out);
}

/* ---------- 對帳 ---------- */
function check() {
  const out = {}, R = L.mk(20261227), pickOne = a => a[R.int(0, a.length - 1)];
  // 1. 流量型態：引擎同一個 seed 的 daily 減 weekend、daily 減 flat，噪音會抵銷，剩下的只跟型態有關
  let worst = 0; const noop = { plan() {} }, q = pf => E.simulate('queue_steady', 1, Object.assign({ profile: pf }, noop)).series.main, [a, b, c] = ['daily', 'weekend', 'flat'].map(q);
  for (let i = 0; i < N; i++) { const base = 400 + 150 * L.cy('daily', i); if (b[i] > 0) worst = Math.max(worst, Math.abs(a[i] - b[i] - base * (1 - L.wk('weekend', i)))); if (c[i] > 0) worst = Math.max(worst, Math.abs(a[i] - c[i] - 150 * (L.cy('daily', i) - L.cy('flat', i)))); }
  out.profiles = { maxDiff: worst, same: worst < 1e-6 };
  // 2. 計分和手法：60 組資料 × 5 條隨機規則
  const sets = []; for (let j = 0; j < 60; j++) { const pf = PROFILES[j % 5], m = MEMBERS[j % MEMBERS.length], lv = R.int(0, m.levels.length - 1), seed = 9501 + j, base = L.baseSeries(pf, seed, { sys: seed, maintMin: m.maint ? m.maint[lv] : seed % 2 ? 0 : 120 }), d = L.build(base, m, lv, seed); d.stats = L.quietStats(base.x, 0, HIST); sets.push(d); }
  let nScore = 0, badScore = 0, nTimer = 0, badTimer = 0, nLow = 0, badLow = 0, incs = 0; const samples = [], byKind = {};
  sets.forEach(d => { const sc = L.engineSc(d);
    for (let j = 0; j < 5; j++) { const r = { t: R.r() < 0.7 ? pickOne(T) : null, l: R.r() < 0.7 ? pickOne(W) : null }, iv = S.ivOf(d, r), mine = L.scoreIv(d, iv), e = E.score(sc, L.toFiring(iv)); nScore++; incs += mine.inc.length;
      const same = mine.fa === e.fa && mine.inc.every((x, k) => { const y = e.incidents[k]; return x.ok === y.early && (x.detect < Infinity) === y.caught && (!y.caught || (x.detect === y.detect && x.reset === y.reset)); }); if (!same) { badScore++; samples.push({ member: d.member, pf: d.pf, rule: S.show(r), mine, engine: { fa: e.fa, inc: e.incidents } }); }
      byKind[d.type] = (byKind[d.type] || 0) + 1; }
    // 手法：固定 D 的計時 = 引擎的固定門檻套在「負的交易量」上；比平常低 = 引擎的 rollAvg + baseline + applyFor
    const inWin = f => { const o = Uint8Array.from(f); o.fill(0, 0, d.from); return o; }, eq = (x, y) => { x = L.E.episodes(sc, x); y = L.E.episodes(sc, y); return JSON.stringify(x.map(z => [z.start, z.end])) === JSON.stringify(y.map(z => [z.start, z.end])); };
    [10, 30].forEach(D => { const x = d.x.map(v => v); x[d.from - 1] = 1; const s2 = { step: E.STEP, n: N, series: { main: Float64Array.from(x, v => -v) } }; nTimer++; if (!eq(inWin(E.evalRule(s2, { method: 'static', params: { thr: -0.5, forMin: D } })), L.toFiring(L.timerIv(x, L.flatD(D), d.from, d.to)))) badTimer++; });
    for (let j = 0; j < 3; j++) { const l = pickOne(W), avg = E.util.rollAvg(sc.series.main, l.W).map(v => Math.round(v * l.W)), b2 = E.util.baseline(sc, avg, l.base), cond = new Uint8Array(N); for (let i = d.from; i < N; i++) cond[i] = b2[i] >= L.MIN_COUNT && avg[i] / b2[i] < l.r ? 1 : 0; nLow++; if (!eq(E.applyFor(cond, l.F), L.toFiring(L.lowIv(L.lowPrep(d.x, l.W, l.base, d.from, d.to), l.r, l.F, d.from)))) badLow++; } });
  out.scorer = { datasets: sets.length, comparisons: nScore, incidentsCompared: incs, byKind, mismatched: badScore, samples }; out.timer = { comparisons: nTimer, mismatched: badTimer }; out.low = { comparisons: nLow, mismatched: badLow };
  // 3. 彙總：最慢一成的解除時間，和引擎 aggregate 比
  const at = sets.filter(d => d.type === 'attack'), rule = { t: T[0], l: null }, sc1 = S.evalOn(at, rule), agg = E.aggregate(at.map((d, i) => E.score(L.engineSc(d), L.toFiring(S.ivOf(d, rule))))), mine = L.pct(sc1.flatMap(s => s.inc.map(x => x.reset).filter(x => x !== null)), 0.9);
  out.aggregate = { p90Reset: [mine, agg.p90Reset], early: [sc1.reduce((s, x) => s + x.inc.filter(y => y.ok).length, 0), agg.early], same: mine === agg.p90Reset && sc1.reduce((s, x) => s + x.inc.filter(y => y.ok).length, 0) === agg.early };
  save('check.json', out); console.log(JSON.stringify(out, inf, 1)); if (badScore || badTimer || badLow || !out.profiles.same || !out.aggregate.same) process.exitCode = 1;
}

const RUN = { '--check': check, '--main': main, '--hand': hand, '--plans': plans, '--suit': suit, '--confirm': confirm }, t0 = Date.now(), list = args.includes('--all') ? ['--main', '--hand', '--plans', '--suit', '--confirm'] : args.filter(a => RUN[a]);
if (!list.length) { console.error('用法：node experiments/silence/run.js --check | --all | --main | --hand | --plans | --suit | --confirm'); process.exit(2); }
list.forEach(a => { const t = Date.now(); RUN[a](); console.log(a + ' ' + ((Date.now() - t) / 1000).toFixed(1) + ' 秒'); }); console.log('總時間 ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒');
