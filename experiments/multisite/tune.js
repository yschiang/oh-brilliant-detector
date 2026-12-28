/* 從格子表挑參數、換一批資料考。這裡只查表，不重算規則。
 * 挑法（三種，都只看調參資料）：
 *   穩：沒叫的不比新做法多、誤報不比新做法多，裡面挑提早最多的；一樣多挑誤報少的，再一樣挑離新做法近的
 *   守：和「穩」一樣，但是一樣多的時候不看誤報，留在離新做法最近的
 *   衝：照比較的順序：先看沒叫的最少，再看提早最多，再看誤報最少 */
'use strict';
const T = require('./grid.js'), { COMBOS, CURRENT, NONE } = T, LEAD = 15;
/* 一群（線）加總：每一個組合的 沒叫、提早、誤報。f 選哪些線。誤報：站內站點照定義已經是事故的那一條線不算 */
function sum(t, f, fq = f) { const C = t.C, miss = new Int32Array(C), early = new Int32Array(C), fa = new Float64Array(C); let n = 0, nq = 0, max = 0; t.inc.forEach((q, i) => { if (!f(q)) return; n++; if (q.runway >= LEAD) max++; const L = t.leads[i]; for (let c = 0; c < C; c++) { if (L[c] === NONE) miss[c]++; else if (L[c] >= LEAD) early[c]++; } }); t.qu.forEach((q, i) => { if (!fq(q)) return; nq++; const F = t.fas[i]; for (let c = 0; c < C; c++) fa[c] += F[c]; }); return { n, nq, max, miss, early, fa }; }
const dist = (m, a, b) => COMBOS[m][a].reduce((s, x, i) => s + (x !== COMBOS[m][b][i]), 0);
function pick(m, s, how) { const cur = CURRENT[m]; let best = -1; const better = (a, b) => { if (b < 0) return true; if (how === 'lex' && s.miss[a] !== s.miss[b]) return s.miss[a] < s.miss[b]; if (s.early[a] !== s.early[b]) return s.early[a] > s.early[b]; const p = dist(m, a, cur), q = dist(m, b, cur); if (how === 'stay' && p !== q) return p < q; if (s.fa[a] !== s.fa[b]) return s.fa[a] < s.fa[b]; return p < q; }; for (let c = 0; c < s.miss.length; c++) { if (how !== 'lex' && (s.miss[c] > s.miss[cur] || s.fa[c] > s.fa[cur])) continue; if (better(c, best)) best = c; } return best; }
const quietQ = q => (q.scen === 'normal' || q.scen === 'busy') && !q.over, real = K => q => q.site < K;
module.exports = { T, sum, pick, dist, quietQ, real, LEAD };
