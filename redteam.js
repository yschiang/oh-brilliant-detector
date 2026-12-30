#!/usr/bin/env node
/* 紅隊對防守隊。每個紅隊隊員（一招 × 三個強度）考每一個防守隊（一份規則檔）。
 * 用法：node redteam.js [--seeds 301-308] [--teams baseline-static,plan-a-fable,plan-b-opus,merged]
 *       --budget 1：訂一個誤報預算（每 14 天幾次），誘餌和正常也判過不過。預設不訂：誤報只列次數；optimize.js 對帳時用它
 * 過關：好抓和普通的攻擊全部叫到，晚叫也算（直接跳起來的，要在 TARGET.jumpAlertMin 分鐘內）。誘餌和正常資料只列誤報幾次，不擋過關（有給 --budget 才判）。
 * 規則檔有分兩層的，表和過關只看叫人層；通知層最後另外印一行。
 * 分數：提早抓到幾次，也就是至少早 TARGET.minLead 分鐘叫（直接跳起來的，看有沒有及時）。不擋過關。刁鑽的只量極限。
 */
const fs = require('fs'), path = require('path');
const E = require('./site/engine.js'); require('./site/extra.js'); require('./site/redteam.js');
const args = process.argv.slice(2);
function opt(k, d) { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; }
const [a, b] = opt('--seeds', '301-308').split('-').map(Number), seeds = []; for (let s = a; s <= (b || a); s++) seeds.push(s);
const teams = opt('--teams', 'baseline-static,plan-a-fable,plan-b-opus,merged').split(',');
const RT = E.REDTEAM, rules = {}; const budget = opt('--budget', null); if (budget !== null) RT.GOAL.quietFaPer14d = +budget; teams.forEach(t => rules[t] = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules', t + '.json'), 'utf8')));
const lead = v => v === null ? '—' : v === -Infinity ? '漏報' : v <= 0 ? '落後 ' + Math.round(-v) + '分' : v >= 90 ? (v / 60).toFixed(1) + '時' : Math.round(v) + '分';
const mins = v => v === Infinity ? '未告警' : Math.round(v) + '分';
const cells = {}; teams.forEach(t => cells[t] = {});
const rows = [];
for (const m of RT.MEMBERS) for (let lv = 0; lv < 3; lv++) {
  const row = { 類型: { attack: '事故', decoy: '干擾', normal: '正常' }[m.type], 手法: m.name, 強度: m.type === 'normal' ? m.levels[lv] : RT.LEVEL_NAMES[lv] + '（' + m.levels[lv] + '）' };
  for (const t of teams) {
    const c = RT.fight(m, lv, seeds, rules[t]); (cells[t][m.id] = cells[t][m.id] || [])[lv] = c;
    row[t] = (c.pass === null ? '' : c.pass ? '✓ ' : '✗ ') + (m.type === 'attack' ? '偵測到 ' + c.caught + '/' + c.n + ' 及時 ' + c.early + '/' + c.n + (c.nJump ? ' ' + E.TARGET.jumpAlertMin + '分內告警 中位' + mins(c.medDetect) + ' 最慢' + mins(c.maxDetect) : ' 最慢' + lead(c.minLead)) + (c.fa ? ' 誤報 ' + c.fa.toFixed(1) : '') : '誤報 ' + c.fa.toFixed(1));
  }
  rows.push(row);
}
console.table(rows);
console.log('\n各規則集的總評估結果（' + seeds.length + ' 組資料）。及時 = 至少比使用者受影響早 ' + E.TARGET.minLead + ' 分鐘；突升的 = ' + E.TARGET.jumpAlertMin + ' 分鐘內告警');
console.table(teams.map(t => { const s = RT.teamScore(cells[t]); return { 規則集: t, '容易+中等 有偵測到': s.mustCaught + '/' + s.must, '其中及時偵測': s.mustEarly + '/' + s.must + '（' + (s.mustEarly / s.must * 100).toFixed(1) + '%，理論最高 ' + (s.mustMax / s.must * 100).toFixed(1) + '%）', '困難 及時偵測': s.hardEarly + '/' + s.hard, ...(budget === null ? {} : { '干擾和正常 在預算內': s.quietOk + '/' + s.quiet + ' 個案例' }), '誤報/14天，最差的測試案例': s.worst.v.toFixed(2) + '（' + s.worst.name + '）', '誤報合計/14天': s.fa.toFixed(1), 合格: s.pass ? 'PASS' : 'FAIL' }; }));
teams.forEach(t => { const q = RT.teamScore(cells[t]).notice; if (q) console.log(`${t} 的 notify 層（Strategy 8 分級，另外計算，不影響合格）：提前 notify ${(q.early / q.n * 100).toFixed(1)}%（${q.early}/${q.n}），非事故時的 notify 次數：最差 ${q.worst.toFixed(2)} 次/14 天（${q.where}），平均 ${(q.fa / q.days * 14).toFixed(2)} 次`); });
{ const over = RT.teamScore(cells[teams[0]]).over; if (over) console.log(`有 ${over} 組「非事故」的資料，超過界限持續了 ${E.TARGET.limitHoldMin} 分鐘以上，照定義是事故，不算進誤報`); }
