#!/usr/bin/env node
/* 裁判：拿一份規則檔，在很多組模擬的 14 天上打分數。
 * 用法：node judge.js <rules.json> [--seeds 1-5] [--level 1.15] [--profile daily|flat|weekend] [--verbose]
 * 每組資料 28 天：前 14 天是基準期，後 14 天才有事故、才打分數。
 * rules.json：{ "<scenario id>": [ {"method":"predict","params":{...},"series":"main"}, ... ], ... }
 *   同一個 scenario 多條規則 = 任一條叫就算叫。
 * extra.js（選用）：module.exports = { methods: { 名稱: { name, idea, fn(sc,p,x)->Uint8Array, promql(p,M)->string } } }
 */
const path = require('path'), fs = require('fs');
const E = require('./site/engine.js'); require('./site/extra.js');
const args = process.argv.slice(2);
const file = args[0];
function opt(k, d) { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; }
const extra = opt('--extra', null), seedArg = opt('--seeds', '1-5'), verbose = args.includes('--verbose'), level = +opt('--level', '1'), profile = opt('--profile', 'daily');
if (extra) Object.assign(E.METHODS, require(path.resolve(extra)).methods);
const [a, b] = seedArg.split('-').map(Number), seeds = [];
for (let s = a; s <= (b || a); s++) seeds.push(s);
const rules = JSON.parse(fs.readFileSync(file, 'utf8'));
const fmt = v => v === null ? '—' : v === -Infinity ? '漏抓' : Math.round(v) + '分';
let all = [], out = [];
for (const meta of E.SCENARIOS) {
  const rs = rules[meta.id]; if (!rs) continue;
  const scores = seeds.map(seed => { const sc = E.simulate(meta.id, seed, { level, profile }); const s = E.score(sc, E.evalRules(sc, rs)); s.seed = seed; return s; });
  const ag = E.aggregate(scores); all = all.concat(scores);
  out.push({ pattern: meta.id, 事故: ag.n, 提早抓到: ag.early, 太晚: ag.late, 漏抓: ag.miss, 最慢提早: fmt(ag.minLead), 中位提早: fmt(ag.medLead),
    '誤報/14天': ag.faPer14d.toFixed(2), 達標: ag.pass ? 'PASS' : 'FAIL(' + [!ag.passCatch && '抓到率', ag.passCatch && !ag.passLead && '提早量', !ag.passFa && '誤報'].filter(Boolean).join('+') + ')' });
  if (verbose) scores.forEach(s => console.log(meta.id, 'seed', s.seed, s.incidents.map(r => r.kind + ':' + (r.caught ? Math.round(r.lead) : 'miss') + '/' + Math.round(r.runway)).join('  '), 'fa=' + s.fa));
}
console.table(out);
const ag = E.aggregate(all);
console.log(`合計 ${seeds.length} 組 × 14 天：事故 ${ag.n}，提早抓到 ${ag.early}（${(ag.early / ag.n * 100).toFixed(1)}%），太晚 ${ag.late}，漏抓 ${ag.miss}，最慢提早 ${fmt(ag.minLead)}，中位提早 ${fmt(ag.medLead)}，誤報 ${ag.fa} 次`);
console.log('目標：抓到率 100%、最慢也提早 >= ' + E.TARGET.minLead + ' 分鐘、每個 pattern 誤報 <= ' + E.TARGET.faPer14d + ' 次/14 天');
