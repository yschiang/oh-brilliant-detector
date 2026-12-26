#!/usr/bin/env node
/* 裁判：拿一份規則檔，在很多組模擬的 14 天上打分數。
 * 用法：node judge.js <rules.json> [--seeds 1-5] [--level 1.15] [--profile daily|flat|weekend] [--verbose]
 * 提早抓到 = 第一次叫至少早使用者有感 TARGET.minLead 分鐘；更晚的算「太晚」（晚叫），到事故結束後 60 分鐘都算有叫到。
 * 分資料型態：node judge.js <rules.json> --regimes [--seeds 101-120] [--rt-seeds 301-308]。七種型態各考一次，再給總成績（最差的那一種）。這時不看 --level、--profile
 * 合格只看有叫到、解除時間、跳高。誤報沒有過關線，只列次數（每 14 天，最差的模式算）；提早抓到率一樣時，誤報少的排前面。
 *   --regimes 時，照定義已經是事故的「沒事」資料不算進誤報。加 --fa-all 就連它們也算（舊算法，experiments/sigma 對帳用）
 * 每組資料 28 天：前 14 天是基準期，後 14 天才有事故、才打分數。
 * 規則可以寫 "tier": "notify"（通知，Strategy 8 分級）。上面的表和結論只看叫人的規則；通知層最後另外印一行，不影響結論。
 * rules.json：{ "<scenario id>": [ {"method":"predict","params":{...},"series":"main"}, ... ], ... }
 *   同一個 scenario 多條規則 = 任一條叫就算叫。
 * extra.js（選用）：module.exports = { methods: { 名稱: { name, idea, fn(sc,p,x)->Uint8Array, promql(p,M)->string } } }
 */
const path = require('path'), fs = require('fs');
const E = require('./site/engine.js'); require('./site/extra.js');
const args = process.argv.slice(2);
const file = args[0];
function opt(k, d) { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; }
const extra = opt('--extra', null), regimes = args.includes('--regimes'), seedArg = opt('--seeds', regimes ? '101-120' : '1-5'), verbose = args.includes('--verbose'), level = +opt('--level', '1'), profile = opt('--profile', 'daily');
if (extra) Object.assign(E.METHODS, require(path.resolve(extra)).methods);
const [a, b] = seedArg.split('-').map(Number), seeds = [];
for (let s = a; s <= (b || a); s++) seeds.push(s);
const rules = JSON.parse(fs.readFileSync(file, 'utf8'));
const fmt = v => v === null ? '—' : v === -Infinity ? '漏抓' : Math.round(v) + '分';
const bad = a => [!a.passCaught && '漏抓', !a.passReset && '解除時間'].filter(Boolean); // 跟頁面同一條規則；跳高反應時間要看紅隊題
if (regimes) { byRegime(); process.exit(0); }
function byRegime() { // 型態的清單和「總成績取最差的」都在 engine.js（REGIMES、overall），頁面用同一份
  require('./site/redteam.js');
  const [c, d] = opt('--rt-seeds', '301-308').split('-').map(Number), rts = []; for (let s = c; s <= (d || c); s++) rts.push(s);
  const job = E.REDTEAM.regimeJob({ t: rules }, seeds, rts); while (job.step());
  const all = args.includes('--fa-all'); if (all) job.rows.t.forEach(r => { r.faClean = r.fa; });
  const rows = job.rows.t, o = E.overall(rows), p = v => (v * 100).toFixed(1) + '%', NAME = { M0: '漏抓', M3: '解除時間', M4: '跳高' }, where = w => w.metric + '：' + w.name;
  const lead = v => v === -Infinity ? '漏抓' : v === Infinity ? '沒叫' : Math.round(v) + '分', word = r => r.pass ? 'PASS' : 'FAIL(' + r.fails.map(f => NAME[f]).join('+') + ')';
  console.log(`${file}：分資料型態。事故題種子 ${seeds[0]}-${seeds[seeds.length - 1]}，跳高、誘餌、正常題種子 ${rts[0]}-${rts[rts.length - 1]}`);
  console.table(rows.map(r => ({ 資料型態: r.regime.name, 有叫到: r.caught + '/' + r.n, 提早抓到: `${r.early}/${r.n}（${p(r.recall)}）`, '誤報/14天': r.faClean.v.toFixed(2), 誤報最差的模式: r.faClean.v ? where(r.faClean) : '—', '解除(最慢一成)': lead(r.p90Reset), '跳高(最慢)': lead(r.maxDetect), 最慢一成提早: lead(r.p10Lead), 合格: word(r) }))
    .concat([{ 資料型態: '總成績（最差的型態）', 有叫到: p(o.caught.v), 提早抓到: p(o.main.v), '誤報/14天': o.faClean.v.toFixed(2), 誤報最差的模式: o.faClean.v ? where(o.faClean.row.faClean) : '—', '解除(最慢一成)': lead(o.reset.v), '跳高(最慢)': lead(o.jump.v), 最慢一成提早: lead(o.lead.v), 合格: word(o) },
      { 資料型態: '平均（參考）', 有叫到: '', 提早抓到: p(o.mean.recall), '誤報/14天': o.mean.faClean.toFixed(2), 誤報最差的模式: '', '解除(最慢一成)': lead(o.mean.reset), '跳高(最慢)': '', 最慢一成提早: '', 合格: o.nPass + '/' + rows.length + ' 種合格' }]));
  const at = x => x.same ? '每一種都一樣' : x.row.regime.name;
  console.log(`總成績：${o.pass ? '合格' : '不合格（' + o.fails.map(f => NAME[f]).join('、') + '）'}。主要分數 ${p(o.main.v)}（最差在：${at(o.main)}）；誤報每 14 天 ${o.faClean.v.toFixed(2)} 次（最差在：${at(o.faClean)}；只列次數，不判合不合格）。提早抓到平均 ${p(o.mean.recall)}，只當參考`);
  const odd = rows.filter(r => r.over);
  if (odd.length) console.log(`有幾組「沒事」的資料，數字超過極限撐了 ${E.TARGET.limitHoldMin} 分鐘以上，照定義是事故：${odd.map(r => `${r.regime.name} ${r.over} 組`).join('、')}。${all ? '上表照樣算誤報（--fa-all）' : '上表沒有算進誤報'}`);
  if (o.notice) { console.log('通知層（另外算，不影響總成績）'); console.table(rows.map(r => ({ 資料型態: r.regime.name, 提早通知: `${r.notice.early}/${r.notice.n}（${p(r.notice.rate)}）`, '沒事時通知/14天，最差': r.notice.worst.v.toFixed(2), 最差的模式: where(r.notice.worst) }))); }
}
let all = [], out = [], tags = [];
for (const meta of E.SCENARIOS) {
  const rs = rules[meta.id]; if (!rs) continue;
  const scores = seeds.map(seed => { const sc = E.simulate(meta.id, seed, { level, profile }); const s = E.scoreRules(sc, rs); s.seed = seed; return s; });
  const ag = E.aggregate(scores); all = all.concat(scores);
  tags.push(ag); // 前七欄的順序不要動：optimize.js --check 照位置讀
  out.push({ pattern: meta.id, 事故: ag.n, 提早抓到: ag.early, 太晚: ag.late, 漏抓: ag.miss, 最慢提早: fmt(ag.minLead), 中位提早: fmt(ag.medLead),
    '誤報/14天': ag.faPer14d.toFixed(2), '解除(最慢一成)': fmt(ag.p90Reset), 有叫到: ag.caught + '/' + ag.n, 合格: bad(ag).length ? 'FAIL(' + bad(ag).join('+') + ')' : 'PASS' });
  if (verbose) scores.forEach(s => console.log(meta.id, 'seed', s.seed, s.incidents.map(r => r.kind + ':' + (r.caught ? Math.round(r.lead) : 'miss') + '/' + Math.round(r.runway)).join('  '), 'fa=' + s.fa));
}
console.table(out);
const ag = E.aggregate(all);
console.log(`合計 ${seeds.length} 組 × 14 天：事故 ${ag.n}，提早抓到 ${ag.early}（${(ag.early / ag.n * 100).toFixed(1)}%），太晚 ${ag.late}，漏抓 ${ag.miss}，最慢提早 ${fmt(ag.minLead)}，中位提早 ${fmt(ag.medLead)}，誤報 ${ag.fa} 次`);
const worst = Math.max(...tags.map(t => t.faPer14d));
const fails = [!ag.passCaught && '漏抓', !ag.passReset && '解除時間'].filter(Boolean); // 解除時間看全部加總
console.log(`主要分數：提早抓到率（至少早 ${E.TARGET.minLead} 分鐘）${(ag.recall * 100).toFixed(1)}%（95% 下限 ${(ag.recallLo * 100).toFixed(1)}%${ag.neverEarly ? `；最多能到 ${(ag.maxRecall * 100).toFixed(1)}%，有 ${ag.neverEarly} 次從開始到有感不到 ${E.TARGET.minLead} 分鐘` : ''}）；誤報每 14 天 ${worst.toFixed(2)} 次（最差的模式；只列次數，不判合不合格）`);
console.log(`結論：${fails.length ? '不合格（' + fails.join('、') + '）' : '合格'}。底線：有叫到率 ${(ag.caughtRate * 100).toFixed(1)}%。過關線：解除時間最慢一成 ${fmt(ag.p90Reset)}（<= ${E.TARGET.resetMin} 分）；跳高反應時間不在這份資料裡，用 redteam.js 考。平手時：最慢一成提早 ${fmt(ag.p10Lead)}`);
const nt = tags.map((t, i) => t.notice && Object.assign({ where: E.SC_BY_ID[out[i].pattern].short }, t.notice)).filter(Boolean).sort((x, y) => y.per14d - x.per14d);
if (nt.length) console.log(`通知層（Strategy 8 分級，另外算，不影響結論）：提早通知率 ${(ag.notice.rate * 100).toFixed(1)}%（${ag.notice.early}/${ag.notice.n}，叫人或通知至少早 ${E.TARGET.minLead} 分鐘；只算有通知規則的模式），沒事時的通知次數：最差 ${nt[0].per14d.toFixed(2)} 次/14 天（${nt[0].where}），平均 ${ag.notice.per14d.toFixed(2)} 次`);
