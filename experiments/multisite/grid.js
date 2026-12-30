/* 調參的格子：每一條線 × 每一個組合，記「第一次叫比有感早幾分鐘」和「誤報幾次」。之後挑參數、換參數考別批資料，都只是查表。
 * 格子是 experiments/both（Latency）和 experiments/tradeoff（CPU、Queue）的縮小版，刪了什麼寫在 REPORT.md。
 * 用法：node grid.js <名字> <metric> <K> <種子起-迄> <full|mix|extra> <med3|w1> */
'use strict';
const fs = require('fs'), path = require('path'), G = require('./gen.js'), D = require('./detect.js'), { LIST } = require('./sweepworlds.js'), { AWAY0 } = require('./options.js'), { HIST, N, TAIL } = D, DAY = 1440, GAP = 30;
const cross = (...ls) => ls.reduce((a, l) => a.flatMap(x => l.map(y => x.concat([y]))), [[]]);
const S = (method, dims, fixed) => cross(...Object.entries(dims).map(([k, l]) => l.map(v => [k, v]))).map(p => ({ method, params: Object.assign({}, fixed, Object.fromEntries(p)) })).filter(r => !(r.params.clear >= r.params.ratio));
const M3 = { base: 'med3' };
const PARTS = {
  latency: [S('ratio_nojump', { winMin: [1, 3], ratio: [1.2, 1.3, 1.4, 1.6], forMin: [5, 10, 20, 45] }, { base: 'med3', jump: 1.5, lookMin: 15 }), S('sigma_nojump', { winMin: [1, 3], sigma: [3, 3.5, 4, 4.5, 5, 6, 8], forMin: [0, 2, 5, 10] }, { base: 'med3', jump: 1.4, lookMin: 30 })],
  queue: [S('static', { thr: [3500, 4000, 4600] }, { forMin: 0 }), S('ratio_base', { ratio: [2, 3, 4, 6], forMin: [45, 90, 120] }, { base: 'med3', winMin: 5 }), S('floor_rise', { winMin: [45, 60, 90, 120], rise: [250, 400, 800, 1200] }, { forMin: 10 })],
  cpu: [S('ratio_height', { winMin: [10, 20, 30], ratio: [1.05, 1.08, 1.12, 1.2], height: [65, 70, 75, 80], forMin: [5, 15, 30], clear: [1.02, 1.06, 1.1] }, M3)]
};
const COMBOS = {}, key = r => r.method + JSON.stringify(Object.keys(r.params).sort().map(k => [k, r.params[k]]));
Object.entries(PARTS).forEach(([m, ps]) => { COMBOS[m] = cross(...ps.map(p => p.map((_, i) => i))); });
const rulesOf = (m, c) => COMBOS[m][c].map((i, q) => PARTS[m][q][i]);
const CURRENT = {}; Object.keys(PARTS).forEach(m => { const now = D.PAGE[m].slice(1).map(key).join(); CURRENT[m] = COMBOS[m].findIndex((_, c) => rulesOf(m, c).map(key).join() === now); if (CURRENT[m] < 0) throw new Error('新做法不在格子裡 ' + m); });
/* 「多加一條」的格子：away = 跟別站不一樣；own = 同一種量法、同一組門檻，只跟自己平常比（對照：換成別的規則，是不是一樣好） */
const EXTRA = cross([3, 4, 5, 6, 8, 11, 15], [0, 2, 5, 10, 20, 45]).map(([h, forMin]) => ({ h, forMin }));

function union(a, b) { if (!a.length) return b; if (!b.length) return a; const o = []; let i = 0, j = 0, k = 0; while (i < a.length || j < b.length) { let s, e; if (j >= b.length || (i < a.length && a[i] <= b[j])) { s = a[i]; e = a[i + 1]; i += 2; } else { s = b[j]; e = b[j + 1]; j += 2; } if (k && s - o[k - 1] <= GAP) { if (e > o[k - 1]) o[k - 1] = e; } else { o[k++] = s; o[k++] = e; } } return o; }
const NONE = -32000; // 沒叫
function scoreInto(iv, incs, end, lead, off, stride, fa, fo) { let n = 0; for (let q = 0; q < incs.length; q++) lead[off + q * stride] = NONE; for (let z = 0; z < iv.length; z += 2) { const a = iv[z]; if (a >= end) break; let hit = false; for (let q = 0; q < incs.length; q++) { const c = incs[q]; if (a >= c.onset && a <= c.end + TAIL) { hit = true; if (c.impact >= 0 && lead[off + q * stride] === NONE) lead[off + q * stride] = c.impact - a; } } if (!hit) n++; } fa[fo] = Math.min(255, n); }

function build(metric, K, seeds, mode, base, log) {
  const XM = mode === 'extra', parts = XM ? D.PAGE[metric].slice(1).map(r => [r]) : PARTS[metric], combos = XM ? [parts.map(() => 0)] : COMBOS[metric], C = combos.length, X = EXTRA.length, end = base === 'w1' && mode === 'mix' ? HIST + 7 * DAY : N, scens = mode === 'mix' ? [{ scen: 'mix', str: 0 }] : LIST(K).filter(s => s.scen !== 'shift' && s.scen !== 'holiday');
  const inc = [], qu = [], leads = [], fas = [], xl = [], xf = [], t0 = Date.now(), net = D.PAGE[metric][0], jump = metric === 'latency' ? { jump: 1.4, look: 30 } : {}, w0 = AWAY0[metric].w;
  ['together', 'own'].forEach(coupling => seeds.forEach(seed => { scens.forEach(s => { const w = G.world(Object.assign({ metric, K, coupling, seed }, s)), series = w.x.map((x, i) => ({ site: i, x, incs: w.sites[i].incidents }));
      if (mode === 'full') ['avg', 'max'].forEach((h, q) => series.push({ site: K + q, x: D.comb(w, h), incs: w.events.map((e, k) => ({ onset: e.onset, end: e.end, impact: e.impact, ev: k })) }));
      const vs = series.map(q => D.view(q.x, base)), peers = D.peersOf(vs.slice(0, K)), over = w.over.some(Boolean) ? 1 : 0;
      series.forEach((q, si) => { const v = vs[si], fixed = D.eps(D.fire(v, net)), iv = parts.map(p => p.map(r => D.eps(D.fire(v, r)))), incs = q.incs.filter(c => c.onset < end), L = new Int16Array(C * Math.max(1, incs.length)), F = new Uint8Array(C); let last = null, pre = null;
        for (let c = 0; c < C; c++) { const cb = combos[c]; const head = cb.slice(0, -1).join(); if (head !== last) { last = head; pre = fixed; for (let p = 0; p < cb.length - 1; p++) pre = union(pre, iv[p][cb[p]]); } const n = cb.length - 1; scoreInto(union(pre, iv[n][cb[n]]), incs, end, L, c, C, F, c); }
        const id = { coupling, seed, scen: s.scen, str: s.str, place: s.place, site: q.site, over };
        incs.forEach((c, k) => { if (c.impact < 0) return; inc.push(Object.assign({}, id, { ev: c.ev, scope: w.events[c.ev].scope, str: w.events[c.ev].str, runway: c.impact - c.onset, t: c.onset - HIST })); leads.push(L.slice(k * C, (k + 1) * C)); });
        qu.push(id); fas.push(F);
        if (XM) { const now = D.eps(D.fireAll(v, D.PAGE[metric])), zs = [D.awayZ(v, { w: w0, p: peers(si, w0) }), v.z(w0)], XL = new Int16Array(2 * X * Math.max(1, incs.length)), XF = new Uint8Array(2 * X); zs.forEach((z, a) => EXTRA.forEach((p, e) => { const ex = D.eps(D.awayFire(v, z, Object.assign({}, p, jump))), tmp = new Uint8Array(1); scoreInto(ex, incs, end, XL, a * X + e, 2 * X, tmp, 0); const hit = iv2 => { const o = []; for (let y = 0; y < iv2.length; y += 2) if (!incs.some(c => iv2[y] >= c.onset && iv2[y] <= c.end + TAIL)) o.push(iv2[y], iv2[y + 1]); return o; }; XF[a * X + e] = union(hit(now), hit(ex)).length / 2; }));
          incs.forEach((c, k) => { if (c.impact >= 0) xl.push(XL.slice(k * 2 * X, (k + 1) * 2 * X)); }); xf.push(XF); } }); });
    if (log) console.log(metric, K, mode, base, coupling, seed, ((Date.now() - t0) / 1000).toFixed(0) + 's'); }));
  return { metric, K, seeds, mode, base, C, X, inc, qu, leads, fas, xl, xf };
}
const p = n => path.join(__dirname, 'cache', n);
function saveT(name, t) { fs.mkdirSync(p(''), { recursive: true }); fs.writeFileSync(p(name + '.meta.json'), JSON.stringify({ metric: t.metric, K: t.K, seeds: t.seeds, mode: t.mode, base: t.base, C: t.C, X: t.X, inc: t.inc, qu: t.qu })); const raw = (l) => Buffer.concat(l.map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength))); [['leads', t.leads], ['fas', t.fas], ['xl', t.xl], ['xf', t.xf]].forEach(([k, l]) => fs.writeFileSync(p(name + '.' + k), raw(l))); }
function loadT(name) { const t = JSON.parse(fs.readFileSync(p(name + '.meta.json'), 'utf8')), rd = (k, T, w) => { const b = fs.readFileSync(p(name + '.' + k)), a = new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), o = []; for (let i = 0; i < a.length; i += w) o.push(a.subarray(i, i + w)); return o; }; t.leads = rd('leads', Int16Array, t.C); t.fas = rd('fas', Uint8Array, t.C); if (t.mode === 'extra') { t.xl = rd('xl', Int16Array, 2 * t.X); t.xf = rd('xf', Uint8Array, 2 * t.X); } return t; }
module.exports = { union, PARTS, COMBOS, CURRENT, EXTRA, NONE, rulesOf, build, saveT, loadT, key };
if (require.main === module) { const [name, metric, K, sd, mode, base] = process.argv.slice(2), [a, b] = sd.split('-').map(Number), seeds = []; for (let s = a; s <= b; s++) seeds.push(s); saveT(name, build(metric, +K, seeds, mode, base, true)); }
