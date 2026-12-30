#!/usr/bin/env node
/* 「貼地／沒聲音」：誤報和及時抓到，怎麼換？
 * 用法：node experiments/silence-tradeoff/run.js --all      畫線（--tune）、讀四批資料（--read）、補一張只看調參的對照（--swap）
 *       node experiments/silence-tradeoff/run.js --check    對帳
 *       node experiments/silence-tradeoff/run.js --tables [--write]   從結果檔印表；--write 寫進 REPORT.md
 * 種子：調參 5001–5012（畫線只用這批）、驗收 6101–6112、加驗 6201–6212（這兩批以前都看過）、新資料 6301–6312。
 */
'use strict';
const fs = require('fs'), path = require('path'), { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const X = require('./lib.js'), { S, L, E, PROFILES, NOT } = X, args = process.argv.slice(2), range = (a, n) => Array.from({ length: n }, (_, i) => a + i);
const SEEDS = { tuning: range(5001, 12), acceptance: range(6101, 12), confirm: range(6201, 12), fresh: range(6301, 12) };
const inf = (k, v) => v === Infinity ? 'Infinity' : v, unInf = (k, v) => v === 'Infinity' ? Infinity : v, file = n => path.join(__dirname, n), save = (n, o, ind = 1) => fs.writeFileSync(file(n), JSON.stringify(o, inf, ind) + '\n'), load = n => JSON.parse(fs.readFileSync(file(n), 'utf8'), unInf);
const MAX_ROUNDS = 5, ts = r => JSON.stringify(r);

/* 上次的設定：對照用，不是候選 */
const OLD = {
  'D1 10 分': { t: { D: 10 }, l: null }, 'D1 30 分': { t: { D: 30 }, l: null }, D2: { t: { bucket: 'global', k: 1.25, dMin: 10 }, l: null }, D3: { t: { bucket: 'how', k: 3, dMin: 10 }, l: null },
  '選中的靜音計時': { t: { bucket: 'mix', k: 1.5, dMin: 30 }, l: null }, '建議的靜音計時': { t: { bucket: 'mix', k: 2, dMin: 10 }, l: null },
  D4: { t: null, l: { base: 'med3', W: 45, r: 0.5, F: 20 } }, 'D4+假日表': { t: null, l: { base: 'med3', W: 15, r: 0.55, F: 30 } },
  D5: { t: { bucket: 'global', k: 1.25, dMin: 10 }, l: { base: 'med3', W: 45, r: 0.5, F: 20 } }, 'D5+假日表': { t: { bucket: 'hod', k: 2, dMin: 10 }, l: { base: 'med3', W: 15, r: 0.55, F: 30 } }, '建議的組合': { t: { bucket: 'mix', k: 2, dMin: 10 }, l: { base: 'med3', W: 15, r: 0.5, F: 30 } } };
const EXTRA = ['建議的靜音計時', 'D4', 'D5', 'D4+假日表', 'D5+假日表']; // 報告裡的對照列

if (!isMainThread) { const { pf, grid, seeds, out } = workerData; X.sweepType(pf, seeds, grid, out); parentPort.postMessage('ok'); }

async function sweep(grid) { // 五種型態分給兩個核心
  const C = X.count(X.space(grid)), nInc = SEEDS.tuning.length * 16, mk = (T, n) => new T(new SharedArrayBuffer(n * T.BYTES_PER_ELEMENT)), per = PROFILES.map(() => ({ ok: mk(Uint8Array, C * 8), fa: mk(Uint16Array, C * 13), reset: mk(Uint16Array, C), det: mk(Uint16Array, C * nInc) })), todo = PROFILES.map((_, i) => i);
  const go = async () => { while (todo.length) { const i = todo.pop(); await new Promise((res, rej) => { const w = new Worker(__filename, { workerData: { pf: PROFILES[i], grid, seeds: SEEDS.tuning, out: per[i] }, resourceLimits: { maxOldGenerationSizeMb: 3000 } }); w.on('error', rej); w.on('exit', c => c ? rej(new Error('worker ' + c)) : res()); }); } };
  await Promise.all([go(), go()]); return { C, nInc, per };
}
function lines(grid, R) {
  const sp = X.space(grid), J = X.joinAll(R.C, SEEDS.tuning, R.per), nRules = c => { const r = X.ruleOf(sp, c); return !!r.t + !!r.l; }, buf = new Uint16Array(R.nInc * PROFILES.length), memo = new Map();
  const speed = c => { if (!memo.has(c)) { R.per.forEach((p, i) => buf.set(p.det.subarray(c * R.nInc, (c + 1) * R.nInc), i * R.nInc)); const s = buf.slice().sort(); memo.set(c, [s[Math.round(0.5 * (s.length - 1))], s[Math.round(0.9 * (s.length - 1))]]); } return memo.get(c); };
  const ids = Object.fromEntries(Object.keys(X.FAM).map(f => [f, []])), tried = {}; for (let c = 1; c < R.C; c++) { const f = X.famOf(X.ruleOf(sp, c)); tried[f] = (tried[f] || 0) + 1; if (J.pass[c]) ids[f].push(c); }
  const out = {}; ids.all = Object.values(ids).flat();
  Object.keys(ids).forEach(f => ['fa', 'faH'].forEach(v => { const line = X.frontier(ids[f], J.ok, J[v], speed, nRules); out[f + '|' + v] = { line: line.map(p => ({ c: p.c, ties: p.ties, rule: X.ruleOf(sp, p.c), fam: X.famOf(X.ruleOf(sp, p.c)), ok: J.ok[p.c], fa: J.fa[p.c], faH: J.faH[p.c], med: speed(p.c)[0], p90: speed(p.c)[1] })), report: X.thinLine(line, J[v], J.ok, 8) }; }));
  return { sp, J, out, tried, passed: Object.fromEntries(Object.entries(ids).map(([k, a]) => [k, a.length])) };
}
/* 線上的點踩到格子的邊，就往外放一階。回傳新格子和放了什麼；沒得放就回傳 null */
function widen(grid, out) {
  const g = JSON.parse(JSON.stringify(grid)), moves = [], stuck = [];
  Object.keys(X.LADDER).forEach(p => { const v = grid[p], lo = Math.min(...v), hi = Math.max(...v), who = side => Object.keys(out).filter(k => X.OF[p].some(f => k.startsWith(f)) && out[k].line.some(q => (p === 'D' || !(q.rule.t && q.rule.t.D)) && ((q.rule.t || {})[p] === side || (q.rule.l || {})[p] === side)));
    [[lo, a => a.filter(x => x < lo).sort((a, b) => b - a)[0], '往小'], [hi, a => a.filter(x => x > hi).sort((a, b) => a - b)[0], '往大']].forEach(([side, next, dir]) => { const w = who(side); if (!w.length) return; const add = next(X.LADDER[p]); if (add === undefined) stuck.push({ p, side, dir, lines: w }); else { g[p] = g[p].concat(add).sort((a, b) => a - b); moves.push({ p, add, dir, lines: w }); } }); });
  return { grid: moves.length ? g : null, moves, stuck };
}
async function tune() {
  let grid = X.BASE_GRID; const rounds = [];
  for (let k = 0; ; k++) {
    const t = Date.now(), R = await sweep(grid), F = lines(grid, R), w = widen(grid, F.out); rounds.push({ candidates: R.C - 1, moves: w.moves, stuck: w.stuck }); console.log(`第 ${k + 1} 輪：${R.C - 1} 組，${((Date.now() - t) / 1000).toFixed(0)} 秒；要放寬 ${w.moves.map(m => m.p + m.add).join('、') || '無'}；到底了 ${w.stuck.map(m => m.p + '=' + m.side).join('、') || '無'}`);
    if (k + 1 < MAX_ROUNDS && w.grid) { grid = w.grid; continue; }
    const best = {}; X.ATT.forEach((a, A) => [0, 1].forEach(v => PROFILES.forEach((pf, p) => { let b = 0, bc = -1; for (let c = 1; c < R.C; c++) { if (!F.J.pass[c]) continue; const k = R.per[p].ok[c * 8 + A * 2 + v]; if (k > b || (k === b && b && F.J.fa[c] < F.J.fa[bc])) { b = k; bc = c; } } best[a + '|' + v + '|' + pf] = { best: b, fa: bc < 0 ? null : F.J.fa[bc], rule: bc < 0 ? null : X.ruleOf(F.sp, bc) }; }))); // 每一格，過 S3 的候選裡最多抓到幾件，一樣多取誤報少的（每格自己挑，不是同一組）
    save('results-frontier.json', { seeds: SEEDS.tuning, grid, baseGrid: X.BASE_GRID, rounds, tried: F.tried, passedS3: F.passed, bestPerCell: best, lines: F.out });
    fs.writeFileSync(file('results-candidates-all.json'), JSON.stringify({ columns: ['編號', '及時抓到（960）', '誤報', '誤報（有假日表）', '過 S3'], grid, rows: '逐行' }) + '\n' + Array.from({ length: R.C - 1 }, (_, i) => `[${i + 1},${F.J.ok[i + 1]},${+F.J.fa[i + 1].toFixed(3)},${+F.J.faH[i + 1].toFixed(3)},${F.J.pass[i + 1]}]`).join('\n') + '\n');
    return;
  }
}


/* 讀存好的點。這裡不挑任何東西 */
function read(sets) {
  const F = load('results-frontier.json'), rules = new Map(); Object.keys(F.lines).forEach(k => F.lines[k].report.forEach(c => { const r = F.lines[k].line.find(p => p.c === c).rule; rules.set(ts(r), r); })); Object.values(OLD).forEach(r => rules.set(ts(r), r));
  const rows = [...rules.values()].map(rule => ({ rule, fam: X.famOf(rule) }));
  Object.keys(SEEDS).filter(s => !sets || sets.includes(s)).forEach(s => { const ds = X.build(SEEDS[s]); rows.forEach(r => { r[s] = X.readout(ds, r.rule); }); });
  save('results-readout.json', { seeds: SEEDS, quiet: X.QUIET, attacks: X.ATT, profiles: PROFILES, old: OLD, extra: EXTRA, rows }, 0);
}

/* 事後補的說明：合5–合7 那條 5 分鐘的靜音計時換成 10 分鐘會怎樣。只算調參，不讀後三批，也不改線上的點 */
function swapTimer() {
  const ds = X.build(SEEDS.tuning), t = m => ({ bucket: 'mix', k: 2, dMin: m }), out = []; [['5', 45, 0.5, 20], ['6', 30, 0.6, 30], ['7', 30, 0.65, 30]].forEach(([n, W, r, F]) => [null, t(10), t(5)].forEach(tm => { const rule = { t: tm, l: { base: 'med3', W, r, F } }, m = X.readout(ds, rule); out.push({ pair: n, rule, ok: m.ok, fa: m.fa, faH: m.faH, faType: m.faType, med: m.med, zero: m.detAttack[0][1], reset: m.reset }); }));
  save('results-swap-tuning.json', out);
}

const only = () => { const a = args.find(x => x.startsWith('--sets=')); return a ? a.slice(7).split(',') : null; }; // 除錯用：--read --sets=tuning。正式跑不加

async function main() {
  const t0 = Date.now(), lap = async (n, f) => { const t = Date.now(); await f(); console.log(`${n} ${((Date.now() - t) / 1000).toFixed(1)} 秒`); };
  if (args.includes('--all') || args.includes('--tune')) await lap('畫線', tune);
  if (args.includes('--all') || args.includes('--read')) await lap('讀資料', () => read(only()));
  if (args.includes('--all') || args.includes('--swap')) await lap('換計時（只有調參）', swapTimer);
  if (args.includes('--check')) await lap('對帳', () => require('./check.js')({ SEEDS, OLD, load, save }));
  if (args.includes('--tables')) require('./tables.js')(args.includes('--write'));
  if (!args.length) { console.error('用法：run.js --all | --tune | --read | --swap | --check | --tables [--write]'); process.exitCode = 2; } else console.log(`總時間 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
}
if (isMainThread) main();
