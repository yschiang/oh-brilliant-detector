/* 每一個世界要比的做法。回傳 { 名字: 來源清單 } 和每分鐘的叫聲（給「只加不減」的檢查用） */
'use strict';
const D = require('./detect.js'), { PAGE, NOTE, N, HIST } = D;
const NEAR = [0.6, 0.7, 0.8], SHARED = 1.1; // 大家一起動 = 其他站的倍數中間值超過 1.1
/* 第一次的「跟別站不一樣」規則。正式的由調參那一批挑（params.json） */
const AWAY0 = { latency: { w: 3, h: 4, forMin: 2, jump: 1.4, look: 30 }, queue: { w: 5, h: 6, forMin: 20 }, cpu: { w: 30, h: 5, forMin: 10 } };
const PF = require('path').join(__dirname, 'params.json'), COMB = require('fs').existsSync(PF) ? JSON.parse(require('fs').readFileSync(PF, 'utf8')).comb : null;
const src = (site, a, tier) => ({ site, iv: D.eps(a), tier: tier || 'page' });

function options(w, want, away) {
  const m = w.metric, K = w.K, lim = w.limit, P = PAGE[m], Q = NOTE[m], aw = away || AWAY0[m], out = {}, min = {}, has = k => !want || want.includes(k), viol = {};
  const vs = w.x.map(x => D.view(x)), peers = D.peersOf(vs), page = vs.map(v => D.fireAll(v, P)), note = vs.map(v => Q.length ? D.fireAll(v, Q) : null);
  const base = page.map((a, i) => src(i, a)), notes = Q.length ? note.map((a, i) => src(i, a, 'note')) : []; out.a = base.concat(notes);
  const both = {}; ['W', 'X'].forEach(h => { if (!has('b' + h) && !has('c' + h)) return; const v = D.view(D.comb(w, h === 'X' ? 'max' : 'avg')), l = [src('all', D.fireAll(v, P))].concat(Q.length ? [src('all', D.fireAll(v, Q), 'note')] : []); out['b' + h] = l; out['c' + h] = out.a.concat(l); });
  /* 合在一起的線，換成它自己調過的參數（params.json 的 comb）。W 依流量加權，H 真的併在一起算的 p95 */
  [['H', 'hist'], ['W', 'avg']].forEach(([h, how]) => { const T = COMB && COMB[m] && COMB[m][h]; if (m !== 'latency' || !(has('b' + h + 't') || has('c' + h + 't') || (h === 'H' && has('bH')))) return; const v = D.view(D.comb(w, how)); if (h === 'H') out.bH = [src('all', D.fireAll(v, P))]; if (T) { out['b' + h + 't'] = [src('all', D.fireAll(v, [P[0]].concat(T)))]; out['c' + h + 't'] = out.a.concat(out['b' + h + 't']); } });
  if (has('A')) { out.A = []; vs.forEach((v, i) => { const u = D.view(w.x[i], 'med3', ww => peers(i, ww)); const fa = D.fireAll(u, P); (min.A = min.A || []).push(fa); out.A.push(src(i, fa)); if (Q.length) out.A.push(src(i, D.fireAll(u, Q), 'note')); }); }
  if (has('A2')) { out.A2 = []; vs.forEach((v, i) => { const p = peers(i, 5), r = v.ratio(5), net = D.fire(v, P[0]), go = a => { const o = new Uint8Array(N); for (let t = 0; t < N; t++) o[t] = a[t] && r[t] / p[t] > SHARED ? 1 : 0; return o; }; out.A2.push(src(i, D.or([net, go(page[i])]))); if (Q.length) out.A2.push(src(i, go(note[i]), 'note')); }); }
  const awayOf = views => { const pp = D.peersOf(views); return views.map((v, i) => D.awayFire(v, D.awayZ(v, { w: aw.w, p: pp(i, aw.w) }), aw)); };
  let extra = null; const ex = () => extra || (extra = awayOf(vs));
  if (has('B')) out.B = out.a.concat(ex().map((a, i) => src(i, a)));
  if (has('Bn')) out.Bn = out.a.concat(ex().map((a, i) => src(i, a, 'note')));
  if (has('Bo')) out.Bo = ex().map((a, i) => src(i, a)); // 只有新加的那一條
  NEAR.forEach(near => { const k = 'T' + near * 100; if (!has(k)) return; const l = [], hot = []; page.forEach((a, i) => { const p = peers(i, 5), s = vs[i].avg(5), hi = new Uint8Array(N), lo = new Uint8Array(N); let bad = 0; for (let t = 0; t < N; t++) if (a[t]) { if (p[t] > SHARED && s[t] < near * lim && w.x[i][t] < near * lim) lo[t] = 1; else hi[t] = 1; if (!(hi[t] || lo[t]) || (w.x[i][t] >= near * lim && !hi[t])) bad++; } viol[k] = (viol[k] || 0) + bad; (min[k] = min[k] || []).push({ hi, lo }); l.push(src(i, hi), src(i, D.or([lo].concat(Q.length ? [note[i]] : [])), 'note')); }); out[k] = l; if (has('B' + k) && near === 0.7) out['B' + k] = l.concat(ex().map((a, i) => src(i, a))); });
  /* 平常從哪裡來：w1 只看上週；w1B 再加「跟別站不一樣」；w1P 上週 × 同儕倍數；m2P 昨天、上週、上週×同儕，取中間 */
  if (has('w1') || has('w1B')) { const u = w.x.map(x => D.view(x, 'w1')), a = u.map((v, i) => src(i, D.fireAll(v, P))).concat(Q.length ? u.map((v, i) => src(i, D.fireAll(v, Q), 'note')) : []); out.w1 = a; if (has('w1B')) out.w1B = a.concat(awayOf(u).map((q, i) => src(i, q))); }
  [['w1P', 'w1'], ['m2P', 'med2p']].forEach(([k, b]) => { if (!has(k)) return; const u0 = w.x.map(x => D.view(x, 'w1')), pp = D.peersOf(u0); out[k] = []; w.x.forEach((x, i) => { const u = D.view(x, b, ww => pp(i, ww)); out[k].push(src(i, D.fireAll(u, P))); if (Q.length) out[k].push(src(i, D.fireAll(u, Q), 'note')); }); });
  ['max2', 'mean2'].forEach(b => { if (!has(b)) return; out[b] = []; w.x.forEach((x, i) => { const u = D.view(x, b); out[b].push(src(i, D.fireAll(u, P))); if (Q.length) out[b].push(src(i, D.fireAll(u, Q), 'note')); }); }); // 不靠同儕，只用昨天和上週：取大的、取平均
  if (has('abs') && m === 'queue') out.abs = w.x.map((x, i) => src(i, D.fireAll(vs[i], P.map(r => { const p = Object.assign({}, r.params); ['thr', 'rise'].forEach(z => { if (p[z]) p[z] /= w.vol[i]; }); return { method: r.method, params: p }; })))); // 數字照抄、沒有跟著每一站的極限換算
  /* 標籤：這一站開始叫的那一刻，寫「大家一起」還是「只有這一站」 */
  const label = base.map((s, i) => { const p = peers(i, 5), o = []; for (let q = 0; q < s.iv.length; q += 2) o.push([s.iv[q], p[s.iv[q]] > SHARED ? 1 : 0]); return o; });
  return { out, min, viol, label, page, vs, ex: has('B') ? ex() : null };
}
module.exports = { D, options, AWAY0, NEAR, SHARED };
