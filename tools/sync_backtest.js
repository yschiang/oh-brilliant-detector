#!/usr/bin/env node
/* 網站只發布 site/ 這一層，所以回測的核心和模擬成績表要放一份進去。只從 backtest/ 複製，不要手改 site/ 裡的。
 * 用法：node tools/sync_backtest.js           複製
 *       node tools/sync_backtest.js --check   只比對；不一樣就回傳 1
 * 改了 backtest/core.js、backtest/multi.js、backtest/strategies.js 或 backtest/sim-table.js 之後要重跑。
 */
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..'), at = f => path.join(ROOT, f);
const FILES = [['backtest/core.js', 'site/backtest-core.js'], ['backtest/multi.js', 'site/backtest-multi.js'], ['backtest/strategies.js', 'site/backtest-strategies.js'], ['backtest/sim-table.js', 'site/sim-table.js']];
const want = from => `/* 由 tools/sync_backtest.js 從 ${from} 複製來的，不要手改。 */\n` + fs.readFileSync(at(from), 'utf8');
if (process.argv.includes('--check')) {
  const old = FILES.filter(([from, to]) => !fs.existsSync(at(to)) || fs.readFileSync(at(to), 'utf8') !== want(from));
  console.log(old.length ? '✗ 和 backtest/ 不一樣：' + old.map(f => f[1]).join('、') + '。重跑 node tools/sync_backtest.js' : '✓ ' + FILES.map(f => f[1]).join('、') + ' 和 backtest/ 一樣'); process.exitCode = old.length ? 1 : 0;
} else FILES.forEach(([from, to]) => { fs.writeFileSync(at(to), want(from)); console.log(`寫好 ${to}`); });
