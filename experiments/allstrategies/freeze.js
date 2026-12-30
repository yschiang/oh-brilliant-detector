/* 第四步：封存。寫下 picks.json、candidates.json 的雜湊和時間。之後 lib.js 才准產生驗收、最後一批的資料；檔案一改就擋。已經封存過就拒絕再寫 */
'use strict';
const fs = require('fs'), L = require('./lib.js'); if (fs.existsSync(L.P('frozen.json'))) { console.error('已經封存過了'); process.exit(1); }
const P = L.load('picks.json'), files = Object.fromEntries(L.FROZEN_FILES.map(f => [f, L.sha(fs.readFileSync(L.P(f)))])), code = Object.fromEntries(['lib.js', 'sweep.js', 'pick.js', 'candidates.js', 'read.js', 'sens.js', 'audit.js'].map(f => [f, L.sha(fs.readFileSync(L.P(f)))])), picks = {};
for (const m in P.metrics) for (const z in P.metrics[m].modes) { const M = P.metrics[m].modes[z]; for (const f in M.fams) M.fams[f].picks.forEach((q, i) => { picks[[m, z, f, P.levels[i]].join('/')] = q ? L.sha(L.full(q.rule)).slice(0, 16) : 'none'; }); for (const c in M.combos) M.combos[c].picks.forEach(q => { if (q) picks[[m, z, c, q.tag].join('/')] = L.sha(q.rules.map(L.full).join(' || ')).slice(0, 16); }); }
fs.writeFileSync(L.P('frozen.json'), JSON.stringify({ when: new Date().toISOString(), note: '封存時，驗收（11101–11120、11401–11408）和最後一批（11201–11220、11501–11508）都還沒有產生過', files, code, picks }, null, 1)); console.log('封存', new Date().toISOString());
