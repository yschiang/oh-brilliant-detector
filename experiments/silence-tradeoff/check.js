/* 對帳。(a) 上次報告的設定，用這裡的計分重算，要等於上次存的數字；(b) 快的計分要等於引擎；(c) 上次的 --check 還會過，而且資料夾外面沒動到。 */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process');
const X = require('./lib.js'), { S, L, E, PROFILES, ATT, QUIET } = X, ROOT = path.join(__dirname, '../..'), OLD_DIR = path.join(ROOT, 'experiments/silence');
const unInf = (k, v) => v === 'Infinity' ? Infinity : v, old = n => JSON.parse(fs.readFileSync(path.join(OLD_DIR, n), 'utf8'), unInf), near = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);
const hashes = () => fs.readdirSync(OLD_DIR).sort().map(f => f + crypto.createHash('sha256').update(fs.readFileSync(path.join(OLD_DIR, f))).digest('hex')).join('\n');
/* 引擎那條慢路：每分鐘一格的告警，不用區間。計時自己數連續 0 筆；比平常低用引擎的 rollAvg、baseline、applyFor */
function slowFiring(d, r) {
  const o = new Uint8Array(L.N);
  if (r.t) { const D = r.t.D ? L.flatD(r.t.D) : L.suggestD(d.stats, r.t); let run = 0; for (let i = d.from; i < d.to; i++) { run = d.x[i] ? 0 : run + 1; if (run > D[Math.floor(i / 60) % 168]) o[i] = 1; } }
  if (r.l) { const sc = L.engineSc(d), avg = E.util.rollAvg(sc.series.main, r.l.W).map(v => Math.round(v * r.l.W)), b = E.util.baseline(sc, avg, r.l.base), c = new Uint8Array(L.N); for (let i = d.from; i < L.N; i++) c[i] = b[i] >= L.MIN_COUNT && avg[i] / b[i] < r.l.r ? 1 : 0; E.applyFor(c, r.l.F).forEach((v, i) => { if (v) o[i] = 1; }); }
  return o;
}
module.exports = ({ SEEDS, OLD, load, save }) => {
  const out = {}, bad = []; let n = 0, miss = 0; const eq = (what, a, b) => { n++; if (!near(a, b)) { miss++; if (bad.length < 20) bad.push([what, a, b]); } }, done = k => { out[k] = { compared: n, mismatched: miss }; n = miss = 0; };
  const R = L.mk(20261228), pick = a => a[R.int(0, a.length - 1)], DS = {}, data = s => DS[s] || (DS[s] = X.build(SEEDS[s]));
  // 0. 資料和上次的產生器一模一樣
  const mine = data('tuning'), theirs = S.buildMain(SEEDS.tuning); eq('組數', mine.length, theirs.length); mine.forEach((d, i) => { eq('資料 ' + i, Buffer.compare(Buffer.from(d.x), Buffer.from(theirs[i].x)), 0); eq('標註 ' + i, JSON.stringify(d.incidents), JSON.stringify(theirs[i].incidents)); }); done('資料和上次一樣');
  // a. 上次存的數字
  const M = old('results-main.json'), C = old('results-confirm.json'), cmp = (tag, m, o) => { // m = 這裡算的，o = 上次的 { joint, by, cells }
    [['ok', 'ok'], ['n', 'n'], ['fa', 'fa'], ['faH', 'faNH'], ['reset', 'reset'], ['med', 'med'], ['p90', 'p90']].forEach(([a, b]) => eq(tag + ' ' + b, m[a], o.joint[b]));
    PROFILES.forEach((pf, p) => { eq(tag + ' ok ' + pf, m.byType[p], o.by[pf].ok); eq(tag + ' fa ' + pf, m.faType[p], o.by[pf].fa); eq(tag + ' faNH ' + pf, m.faHType[p], o.by[pf].faNH); eq(tag + ' reset ' + pf, m.resetBy[p], o.by[pf].reset); ATT.forEach((a, A) => [0, 1, 2].forEach(v => eq(`${tag} ${a}|${v}|${pf}`, m.cell[A][v][p], o.cells[`${a}|${v}|${pf}`].ok))); eq(tag + ' 臨時維修 ' + pf, m.surprise.by[p], o.cells['surprise|0|' + pf].ok); eq(tag + ' 正常 ' + pf, +m.faNormal[p].toFixed(3), o.cells['normal|0|' + pf].fa); }); };
  const NAME = { '選中的靜音計時': 'D3（只管歸零）+假日表' }, inMain = Object.keys(OLD).filter(k => !k.startsWith('建議')), done2 = [];
  inMain.forEach(k => { const o = M.picks[NAME[k] || k]; eq(k + ' 規則一樣', JSON.stringify(o.rule), JSON.stringify(OLD[k])); ['tuning', 'acceptance'].forEach(s => cmp(k + '@' + s, X.readout(data(s), OLD[k]), o[s])); }); done('(a) 上次選的設定，調參和驗收，對 results-main.json');
  Object.keys(C.rules).forEach(k => { const m = X.readout(data('confirm'), C.rules[k].rule); cmp(k + '@confirm', m, C.rules[k].all); const z = X.readout(data('confirm').filter(d => d.quiet || d.member === 'zero'), C.rules[k].rule), o = C.rules[k].zeroOnly.joint; [['ok', 'ok'], ['n', 'n'], ['fa', 'fa'], ['faH', 'faNH'], ['reset', 'reset'], ['med', 'med'], ['p90', 'p90']].forEach(([a, b]) => eq(k + ' 只考歸零 ' + b, z[a], o[b])); }); done('(a) 上次加驗的四組，對 results-confirm.json');
  Object.keys(OLD).forEach(k => ['tuning', 'acceptance', 'confirm'].forEach(s => cmp(k + '@' + s + ' 重算', X.readout(data(s), OLD[k]), S.readout(data(s), OLD[k])))); done('(a) 上次沒存的組合，叫上次的程式重算');
  // b. 快的計分對引擎：隨機資料 × 隨機規則（含放寬的格子），加上報告的每一列
  const F = load('results-frontier.json'), sp = X.space(F.grid), report = [...new Map(Object.values(F.lines).flatMap(l => l.line.filter(p => l.report.includes(p.c)).map(p => [JSON.stringify(p.rule), p.rule]))).values()].concat(Object.values(OLD));
  const engine = (d, r) => { const [a, b] = X.ivs(d, d.stats, r), f = X.fast(a, b, d.incidents), e = E.score(L.engineSc(d), slowFiring(d, r)), t = d.pf + '|' + d.member + '|' + d.lv + '|' + d.seed + ' ' + S.show(r); eq(t + ' 誤報', f.fa, e.fa); d.incidents.forEach((c, k) => { const y = e.incidents[k], hit = f.first[k] >= 0; eq(t + ' 叫到', hit, y.caught); eq(t + ' 及時', hit && f.first[k] <= c.clock + X.DEADLINE, y.early); if (hit && y.caught) { eq(t + ' 反應', f.first[k] - c.onset, y.detect); eq(t + ' 解除', Math.max(0, f.last[k] - c.end), y.reset); } }); };
  const pool = mine.concat(data('acceptance'), data('confirm')); for (let j = 0; j < 1500; j++) { const u = R.r(); engine(pick(pool), { t: u < 0.7 ? pick(sp.timers) : u < 0.75 ? pick(sp.hands) : null, l: u < 0.4 || u >= 0.75 ? pick(sp.lows) : null }); } done('(b) 快的計分對引擎，1,500 組隨機');
  report.forEach(r => { for (let j = 0; j < 40; j++) engine(pick(pool), r); }); done('(b) 快的計分對引擎，報告每一列 × 40 組資料');
  // b2. 搜尋時的總表：線上每一點、隨機 60 個候選，都用上次的程式重算
  Object.entries(F.lines).forEach(([k, l]) => { if (k.startsWith('all')) return; l.line.forEach(p => { const m = S.readout(mine, p.rule).joint; [['ok', m.ok], ['fa', m.fa], ['faH', m.faNH], ['med', m.med], ['p90', m.p90]].forEach(([q, v]) => eq(k + ' ' + S.show(p.rule) + ' ' + q, p[q] === X.NOT ? Infinity : p[q], v)); eq(k + ' 過 S3', m.reset !== null && m.reset <= X.RESET_MAX, true); }); }); done('(b) 線上每一點，叫上次的程式重算（調參）');
  const big = path.join(__dirname, 'results-candidates-all.json'); if (fs.existsSync(big)) { const rows = fs.readFileSync(big, 'utf8').trim().split('\n').slice(1); for (let j = 0; j < 60; j++) { const [c, ok, fa, faH, pass] = JSON.parse(pick(rows)), m = S.readout(mine, X.ruleOf(sp, c)).joint; eq('候選 ' + c, ok, m.ok); eq('候選 ' + c, fa, +m.fa.toFixed(3)); eq('候選 ' + c, faH, +m.faNH.toFixed(3)); eq('候選 ' + c, !!pass, m.reset !== null && m.reset <= X.RESET_MAX); } done('(b) 隨機 60 個候選，叫上次的程式重算'); } else console.log('沒有 results-candidates-all.json，跳過隨機候選（先跑 --tune 就有）');
  // c. 上次的對帳還會過，外面沒動到
  const h = hashes(), p = spawnSync('node', ['experiments/silence/run.js', '--check'], { cwd: ROOT, encoding: 'utf8' }); eq('上次的 --check', p.status, 0); eq('上次的檔案沒變', hashes() === h, true);
  const g = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n').filter(x => x && !x.includes('experiments/silence-tradeoff/')); eq('資料夾外面有變動', g.join(';'), ''); done('(c) 上次的 --check 和 git 狀態');
  out.samples = bad; save('results-check.json', out); console.table(Object.fromEntries(Object.entries(out).filter(([k]) => k !== 'samples'))); const tot = Object.values(out).reduce((s, x) => s + (x.mismatched || 0), 0); console.log('不一致：' + tot); if (tot) { console.log(bad); process.exitCode = 1; }
};
