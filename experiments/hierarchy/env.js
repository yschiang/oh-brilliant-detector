/* 從 _snapshot（git archive bc84d73）借用 multisite 的產生器和偵測程式。
 * 快照的檔案一個字都沒有改；gen.js 沒有輸出的幾個內部函式，用「讀進來、多接一行 exports」的方式借出來。 */
'use strict';
const fs = require('fs'), path = require('path'), Module = require('module');
const SNAP = path.join(__dirname, '_snapshot'), MS = path.join(SNAP, 'experiments/multisite');
const link = path.join(MS, '_snapshot'); if (!fs.existsSync(link)) fs.symlinkSync('../..', link); // multisite 的程式從自己的 _snapshot 讀 site/ 和 rules/
const G0 = require(path.join(MS, 'gen.js')), D = require(path.join(MS, 'detect.js'));
const inner = (() => { const f = path.join(MS, 'gen.js'), m = new Module(f, null); m.filename = f; m.paths = Module._nodeModulePaths(MS); m._compile(fs.readFileSync(f, 'utf8') + '\nmodule.exports.inner = { addQueue, addLatency, wander, CYC, weekend, pickDays, shuffle };', f); return m.exports.inner; })();
const cacheFile = n => path.join(__dirname, 'cache', n + '.json');
const save = (n, o) => { fs.mkdirSync(path.join(__dirname, 'cache'), { recursive: true }); fs.writeFileSync(cacheFile(n), JSON.stringify(o)); };
const load = n => JSON.parse(fs.readFileSync(cacheFile(n), 'utf8')), have = n => fs.existsSync(cacheFile(n));
const seedsOf = s => { const [a, b] = s.split('-').map(Number), o = []; for (let i = a; i <= (b || a); i++) o.push(i); return o; };
module.exports = { SNAP, MS, G0, D, E: G0.E, inner, save, load, have, seedsOf };
