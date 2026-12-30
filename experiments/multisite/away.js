/* 多加一條「這一站點跟別的站點不一樣」：在調參那一批挑門檻。對照：同一種量法、同一組門檻，但只跟自己平常比。
 * 代價＝比新做法多叫幾次（六個站點合計，每 14 天，normal 和 busy）。node away.js [字首] ；--write 把挑好的寫進 params.json */
'use strict';
const fs = require('fs'), path = require('path'), M = require('./tune.js'), { T, quietQ, LEAD } = M, { EXTRA } = T;
function table(m, pre) { const t = T.loadT(pre + 'x_' + m), X = t.X, cur = 0, res = [];
  for (let a = 0; a < 2; a++) EXTRA.forEach((p, e) => { const g = {}; let alone = 0, n = 0; t.inc.forEach((q, i) => { if (q.site >= t.K) return; n++; const L = t.xl[i][a * X + e], b = t.leads[i][cur]; if (L >= LEAD) alone++; if (L >= LEAD && !(b >= LEAD)) g[q.scope] = (g[q.scope] || 0) + 1; }); let fa = 0, nq = 0; t.qu.forEach((q, i) => { if (q.site >= t.K || !quietQ(q)) return; nq++; fa += t.xf[i][a * X + e] - t.fas[i][cur]; }); res.push({ kind: a ? 'own' : 'away', ...p, gain: Object.values(g).reduce((x, y) => x + y, 0), by: g, alone, n, fa: +(fa / nq * t.K).toFixed(2) }); }); return res; }
/* 挑：加的誤報不超過 cap，裡面挑多抓最多的，一樣多挑誤報少的，再挑門檻高的 */
const choose = (l, kind, cap) => l.filter(x => x.kind === kind && x.fa <= cap).sort((a, b) => b.gain - a.gain || a.fa - b.fa || b.h - a.h || b.forMin - a.forMin)[0];
module.exports = { table, choose };
if (require.main === module) { const pre = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 't', out = { away: {}, table: {} }, A = require('./options.js').AWAY0;
  ['latency', 'queue', 'cpu'].forEach(m => { const l = table(m, pre); console.log('==', m, 'n', l[0].n); [1, 3, 10].forEach(cap => ['away', 'own'].forEach(k => console.log('cap', cap, k, JSON.stringify(choose(l, k, cap))))); const c = choose(l, 'away', 3); out.away[m] = Object.assign({}, A[m], { h: c.h, forMin: c.forMin }); out.table[m] = l; });
  if (process.argv.includes('--write')) fs.writeFileSync(path.join(__dirname, 'params.json'), JSON.stringify({ note: '只看調參那一批（7001–7012）挑的：多叫不超過每 14 天 3 次（六個站點合計），多抓最多的', away: out.away }, null, 1)); fs.writeFileSync(path.join(__dirname, 'results-away-' + pre + '.json'), JSON.stringify(out.table)); }
