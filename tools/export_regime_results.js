#!/usr/bin/env node
/* 先算好「分資料型態」的成績，存成 site/regime-results.js。網站一打開就用它，不用等。約 12 秒。
 * 用法：node tools/export_regime_results.js           重算、寫檔
 *       node tools/export_regime_results.js --check   重算，和現在的檔逐字比；不一樣就回傳 1
 * 改了 rules/merged.json、rules/baseline-static.json、site/engine.js、site/extra.js、site/redteam.js 或種子之後，都要重跑。
 * 同樣的輸入，輸出一定一樣：不寫時間、不寫路徑。
 */
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'site', 'regime-results.js');
const E = require('../site/engine.js'); require('../site/extra.js'); require('../site/redteam.js');
global.window = {}; require('../site/rules.js'); // 種子只寫在 site/rules.js
const json = f => JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', f), 'utf8')), RT = E.REDTEAM, seeds = window.EVAL_SEEDS, rts = window.REDTEAM_SEEDS;
const teams = { merged: json('merged.json'), baseline: json('baseline-static.json') }, key = RT.regimeKey(teams, seeds, rts);
if (key !== RT.regimeKey({ merged: window.RULESETS.merged.rules, baseline: window.RULESETS.baseline.rules }, seeds, rts)) { console.error('✗ site/rules.js 和 rules/*.json 的規則不一樣。先改成一樣，再重跑'); process.exit(1); }
const job = RT.regimeJob(teams, seeds, rts); while (job.step());
const text = '/* 由 tools/export_regime_results.js 產生，不要手改。key 是規則、種子、型態清單的指紋；對不起來，頁面就現場算 */\nwindow.REGIME_RESULTS = { key: "' + key + '", data: ' + RT.regimePack(job) + ' };\n';
if (process.argv.includes('--check')) {
  const same = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === text;
  console.log(same ? '✓ site/regime-results.js 和重算的一字不差' : '✗ site/regime-results.js 過期了。重跑 node tools/export_regime_results.js'); process.exitCode = same ? 0 : 1;
} else { fs.writeFileSync(OUT, text); console.log('寫好 site/regime-results.js，' + text.length + ' 字，key ' + key); }
