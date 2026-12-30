/* 「請求很少、中間層用同一批請求算 p95」，新的種子。兩組參數一起考：平滑的雜訊上挑的（params.json）、在這種資料上挑的（params-few.json）。
 * 為了一次跑完，借用 sweep.js 的欄位：最細 S＝平滑挑的慢的、W1＝這裡挑的慢的；中間層 T＝平滑挑的、W＝這裡挑的、S＝平滑挑的慢的、X＝這裡挑的慢的（不是最高的孩子）
 * node poolsweep.js <名字> <種子> */
'use strict';
const fs = require('fs'), path = require('path'), { save, seedsOf } = require('./env.js'), A = require('./analyse.js'), D = A.D, S = require('./sweep.js'), T = JSON.parse(fs.readFileSync(path.join(__dirname, 'params-few-trace.json'), 'utf8'));
const NET = D.PAGE.latency.filter(r => r.method === 'static'), F = { mid: NET.concat(T.T[0].c), slowLeaf: [T.slowleaf[0].r], slowMid: [T.slowmid[0].r] }, leafOf = A.leafOf, midOf = A.midOf;
A.leafOf = (x, m, b) => { const o = leafOf(x, m, b); o.W1 = D.fireAll(o.view, F.slowLeaf); return o; }; A.midOf = (s, m, b) => { const o = midOf(s, m, b); o.W = D.fireAll(o.view, F.mid); o.X = D.fireAll(o.view, F.slowMid); return o; };
require('./pool.js').on();
if (require.main === module) { const [name, sd] = process.argv.slice(2), r = S.runSet({ metric: 'latency', shape: 'main', seeds: seedsOf(sd), list: S.SETS.short, opt: { noAway: true, few: true }, log: true }); save(name, Object.assign(r, { few: F })); }
