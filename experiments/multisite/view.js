/* 把 cache 裡的列加總成格子 */
'use strict';
const L = 15, PL = ['小站', '中站', '大站'], ST = ['弱', '中', '強'];
const cellName = r => r.scen === 'one' ? '只有' + PL[r.place] : r.scen === 'two' ? '兩站' : r.scen === 'all' ? '全部' : r.scen;
function tally(rows, k, f = () => true) { const o = { n: 0, max: 0, caught: 0, early: 0, any: 0, anyEarly: 0, lit: 0, luck: 0, luckAny: 0, sn: 0, sc: 0, se: 0, leads: [] }; rows.forEach(r => r.r[k].ev.forEach((e, i) => { if (!f(r, i)) return; o.n++; o.max += e[6]; if (e[0] !== null) o.caught++; if (e[0] !== null && e[0] >= L) o.early++; if (e[1] !== null) o.any++; if (e[1] !== null && e[1] >= L) o.anyEarly++; o.lit += e[2]; o.sn += e[3]; o.sc += e[4]; o.se += e[5]; if (e[0] !== null) o.leads.push(e[0]); if (r.luck) { if (r.luck[k][i] === 2) o.luck++; if (r.luck[k][i]) o.luckAny++; } })); o.leads.sort((a, b) => a - b); o.med = o.leads.length ? o.leads[(o.leads.length - 1) >> 1] : null; return o; }
/* 誤報：每 14 天、全部的站加起來幾次。有任何一站照定義已經是事故的世界，整個拿掉 */
function quiet(rows, k) { const q = rows.filter(r => !r.over.some(Boolean)), n = q.length || 1, s = f => q.reduce((t, r) => t + f(r.r[k]), 0) / n; return { n: q.length, dropped: rows.length - q.length, page: s(x => x.fa.page), note: s(x => x.fa.note), gp: s(x => x.grouped.page), gn: s(x => x.grouped.note) }; }
function lost(rows, k, ref = 'a', any) { const o = {}; rows.forEach(r => r.r[ref].ev.forEach((e, i) => { const x = any ? 1 : 0, b = r.r[k].ev[i]; if (e[x] !== null && b[x] === null) { const c = cellName(r) + '·' + ST[r.str]; o[c] = (o[c] || 0) + 1; } })); return o; }
module.exports = { tally, quiet, lost, cellName, PL, ST };
