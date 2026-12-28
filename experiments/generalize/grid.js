/* 格子：很多條規則一起考，每一格（比例|題目|強度|型態）加總。只看調參種子才拿來挑。 */
'use strict';
const L = require('./lib.js'), R = require('./rules.js'), { E, HIST } = L;
const cross = o => Object.entries(o).reduce((l, [k, vs]) => l.flatMap(p => vs.map(v => Object.assign({}, p, { [k]: v }))), [{}]);
const mk = (method, o) => cross(o).map(params => ({ method, params }));
const W = [1, 10, 30], F = [0, 10, 20, 30];
/* 單條 S 和兩條一起 P（任一條叫就叫）。P 只用每一種形式裡比較合理的那幾組去配，不然太多 */
const GRID = {
  err: () => { const S = {
    cr: mk('cr', { W, r: [1.3, 1.5, 1.75, 2, 2.5, 3], F }), cs: mk('cs', { W, h: [3, 3.5, 4, 4.5, 5, 6, 8], F }),
    rr: mk('rr', { W, r: [1.3, 1.5, 1.75, 2, 2.5, 3], F }), rs: mk('rs', { W, h: [3, 3.5, 4, 4.5, 5, 6, 8], F }),
    fs: mk('fs', { W: [10], thr: [0.015, 0.02, 0.03, 0.05, 0.12, 0.15, 0.2, 0.3], F: [5, 15] }),
    wq: mk('wq', { W: [10, 30, 60], Q: [0.999, 1], k: [1, 1.2, 1.5], m: [5], F: [0, 10, 20] }).concat(mk('wq', { W: [10, 30, 60], Q: [0.99], k: [1, 1.2], m: [5], F: [20] })),
    sq: mk('sq', { W: [10, 30, 60], Q: [0.999, 1], k: [1, 1.2, 1.5], m: [5], F: [0, 10, 20] }) }; const sg = r => r.params.W > 1 && [3.5, 4, 5].includes(r.params.h) && r.params.F, q = r => r.params.W < 60 && r.params.Q > 0.99 && r.params.k === 1;
    return { S, P: { 'cs+rs': [S.cs.filter(sg), S.rs.filter(sg)], 'wq+rs': [S.wq.filter(q), S.rs.filter(sg)], 'wq+cs': [S.wq.filter(q), S.cs.filter(sg)], 'wq+sq': [S.wq.filter(q), S.sq.filter(q)] } }; },
  zero: () => { const fw = r => !r.params.F || r.params.F === r.params.W, S = { // for = 視窗長：一分鐘的爆量剛好過不了
    cr: mk('cr', { W, r: [2, 5], F: [0, 5, 10] }), cs: mk('cs', { W, h: [4.5, 10], F: [0, 5, 10] }),
    wq: mk('wq', { W: [5, 10, 30, 60], Q: [0.99, 0.999, 1], k: [1, 1.5, 2], m: [3, 5, 8, 12], F: [0, 5, 10] }).filter(fw), sq: mk('sq', { W: [5, 10, 30, 60], Q: [0.99, 0.999, 1], k: [1, 1.5, 2], m: [3, 5, 8, 12], F: [0, 5, 10] }).filter(fw),
    me: mk('me', { W: [10, 15, 30, 60, 120], n: [2, 3, 4, 5, 6, 8, 10, 15], Q: [0, 0.999, 1], F: [0] }) }; const q = r => [10, 30].includes(r.params.W) && r.params.Q > 0.99 && r.params.k < 2 && r.params.m > 3 && !r.params.F, e = r => r.params.W >= 30 && r.params.n >= 4 && r.params.n < 15 && r.params.Q !== 0.999;
    return { S, P: { 'wq+me': [S.wq.filter(q), S.me.filter(e)], 'me+sq': [S.me.filter(e), S.sq.filter(q)], 'wq+sq': [S.wq.filter(q), S.sq.filter(q)] } }; }
};
const cellOf = d => [d.share || '', d.role, d.type, d.lv, d.regime.id + (d.b.story && d.b.story !== 'tidy' ? '~' + d.b.story : '')].join('|');
class Tally { // 每條規則 × 每一格：[事故數, 提早, 漏, 碰巧, 誤報, 組數]
  constructor() { this.m = new Map(); }
  add(rule, d, iv, bgIv) { const k = rule + '\t' + cellOf(d); let c = this.m.get(k); if (!c) this.m.set(k, c = [0, 0, 0, 0, 0, 0]); if (d.over) return; const s = R.score(d.sc, iv); c[4] += s.fa; c[5]++; d.sc.incidents.forEach((q, i) => { if (q.impact < 0) return; c[0]++; if (s.first[i] < 0) c[2]++; else if (q.impact - q.onset - s.first[i] >= 15) c[1]++; if (bgIv) c[3] += R.chance(bgIv, q, q.impact); }); }
  rows() { const o = {}; this.m.forEach((c, k) => { const [r, cell] = k.split('\t'); (o[r] = o[r] || {})[cell] = c; }); return o; }
}
/* 一條規則的總表。filter 只看哪幾格 */
function sum(cells, filter) {
  const t = { n: 0, early: 0, miss: 0, luck: 0, faWorst: 0, where: null, faMean: 0, surge: 0 }; let g = 0, gs = 0, s = 0, ss = 0;
  Object.entries(cells).forEach(([k, c]) => { if (filter && !filter(k.split('|'))) return; const [, role] = k.split('|'); if (role === 'trouble') { t.n += c[0]; t.early += c[1]; t.miss += c[2]; t.luck += c[3]; } else if (role === 'surge') { s += c[4]; ss += c[5]; } else if (c[5]) { g += c[4]; gs += c[5]; const v = c[4] / c[5]; if (v > t.faWorst) { t.faWorst = v; t.where = k; } } });
  t.faMean = gs ? g / gs : 0; t.surge = ss ? s / ss : null; t.luck = +t.luck.toFixed(2); t.faWorst = +t.faWorst.toFixed(3); t.faMean = +t.faMean.toFixed(3); return t;
}
/* 挑：誤報（最差的格子）不超過 cap 的裡面，漏最少 → 提早最多 → 誤報少 → 誤報平均少 */
const better = (a, b) => a.miss - b.miss || b.early - a.early || a.faWorst - b.faWorst || a.faMean - b.faMean;
const pick = (list, cap) => list.filter(r => r.t.faWorst <= cap).sort((a, b) => better(a.t, b.t))[0];
module.exports = { GRID, Tally, sum, pick, cellOf, mk, cross };
