/* 收到通知的那一端：照 Alertmanager 的規則一分鐘一分鐘模擬。
 * 一組（group）從第一條告警開始：等 group_wait（30 秒）送第一則，時間進位成 1 分鐘；之後每 group_interval（5 分鐘）看一次，「有沒送過的告警正在叫」才再送一則。
 * 送過的名單只在送出時更新，所以同一條告警在組還開著的時候熄了又亮，不會再送。整組都熄了，組就結束，名單清空。超過 repeat_interval（4 小時）沒送、而且還在叫，重送一則。
 * 兩種收法：each 每一則都響；open 只有開新的一組才響（有些呼叫系統會把同一組併成一張單，後面的更新不響）。 */
'use strict';
const G = require('./gen.js'), D = require('./detect.js'), { HIST, N, TAIL } = D, WAIT = 1, EVERY = 5, REPEAT = 240, fs = require('fs'), path = require('path');
const runs = a => { const o = []; for (let i = HIST; i < N;) { if (!a[i]) { i++; continue; } const s = i; while (i < N && a[i]) i++; o.push([s, i]); } return o; };
function simulate(alerts, keyOf) { // alerts：[{ id, site, sym, iv: [[s, e], …] }]。回傳每一則：{ t, open, news: [告警…], repeat }
  const gs = {}; alerts.forEach(a => { if (a.iv.length) (gs[keyOf(a)] = gs[keyOf(a)] || []).push(a); }); const out = [];
  Object.values(gs).forEach(list => { const starts = list.flatMap(a => a.iv.map(x => x[0])).sort((a, b) => a - b); let p = 0, t; const on = (a, m) => a.iv.some(x => x[0] <= m && x[1] > m);
    while (p < starts.length) { const t0 = starts[p]; let logged = new Set(), last = -1, first = true; for (t = t0; t < N; t += EVERY) { const f = list.filter(a => on(a, Math.min(t, N - 1))); const news = f.filter(a => !logged.has(a)); if (!f.length) break; if (news.length) { out.push({ t: t + WAIT, open: first, news }); logged = new Set(f); last = t; first = false; } else if (t - last >= REPEAT) { out.push({ t: t + WAIT, open: false, news: [], repeat: true }); last = t; } } while (p < starts.length && starts[p] <= t) p++; } });
  return out.sort((a, b) => a.t - b.t);
}
const K = { '不併：每條告警、每個站點各一則': a => a.id + '|' + a.site, '同一個站點的併成一組': a => a.sym + '|' + a.site, '同一種症狀的全部併成一組': a => a.sym };
/* keep_firing_for 30 分鐘：熄了之後再亮 30 分鐘。只會讓告警亮更久，不會少叫 */
const keep = l => l.map(a => { const o = []; a.iv.forEach(([s, e]) => { const k = o.length; e = Math.min(N, e + 30); if (k && s <= o[k - 1][1]) o[k - 1][1] = Math.max(o[k - 1][1], e); else o.push([s, e]); }); return Object.assign({}, a, { iv: o }); });
/* 一個世界：每一種併法、兩種收法，每件事故第一次「點名到出事的站點」是什麼時候 */
function alertsOf(w, away, tier) { const m = w.metric, vs = w.x.map(x => D.view(x)), out = [], page = []; vs.forEach((v, i) => { D.PAGE[m].forEach((r, k) => { const f = D.fire(v, r); page.push(f); out.push({ id: 'R' + k, site: i, sym: m, iv: runs(f) }); }); });
  const pp = D.peersOf(vs); const ex = vs.map((v, i) => ({ id: 'away', site: i, sym: m, iv: runs(D.awayFire(v, D.awayZ(v, { w: away.w, p: pp(i, away.w) }), away)) }));
  const p5 = pp(0, 5), L = 0.7 * w.limit, n = D.PAGE[m].length, tr = vs.map((v, i) => { const s = v.avg(5), a = D.or(page.slice(i * n, i * n + n)), o = new Uint8Array(N); for (let t = 0; t < N; t++) o[t] = a[t] && !(p5[t] > 1.1 && s[t] < L && w.x[i][t] < L) ? 1 : 0; return { id: 'tier', site: i, sym: m, iv: runs(o) }; });
  return { base: out, ex, tr }; }
function judge(w, notes, mode) { const evs = w.events.filter(e => e.impact >= 0 && !e.past); let extra = 0; const used = new Set(); const res = evs.map(e => { let first = null; notes.forEach((x, q) => { if (mode === 'open' && !x.open) return; if (x.news.some(a => { const c = e.inc[a.site]; return c && x.t >= c.onset && x.t <= c.end + TAIL; })) { used.add(q); if (first === null) first = x.t; } }); const lit = first === null; return { lead: lit ? null : e.impact - first }; });
  const rings = notes.filter(x => mode === 'each' || x.open).length; return { res, rings }; }
module.exports = { simulate, alertsOf, judge, K, runs };
if (require.main === module) { const [name, metric, sd] = process.argv.slice(2), [a, b] = sd.split('-').map(Number), away = JSON.parse(fs.readFileSync(path.join(__dirname, 'params.json'), 'utf8')).away[metric], rows = [];
  const SC = [{ scen: 'normal', str: 0 }, { scen: 'busy', str: 0 }, { scen: 'busy', str: 1 }, { scen: 'busy', str: 2 }, { scen: 'overlap', str: 0 }, { scen: 'overlap', str: 1 }, { scen: 'all', str: 1 }, { scen: 'busyinc', scope: 'one', place: 1, str: 1, bl: 1 }];
  ['together', 'own'].forEach(coupling => { for (let seed = a; seed <= b; seed++) SC.forEach(s => { const w = G.world(Object.assign({ metric, K: 6, coupling, seed }, s)), A = alertsOf(w, away), row = { coupling, seed, scen: s.scen, str: s.str, over: w.over.some(Boolean) ? 1 : 0, c: {} };
    const put = (k, list, key) => { const n = simulate(list, key); ['each', 'open'].forEach(mode => { const j = judge(w, n, mode); row.c[k + '｜' + mode] = [j.rings, j.res.map(x => x.lead)]; }); };
    Object.entries(K).forEach(([k, f]) => put(k, A.base, f)); const g = K['同一種症狀的全部併成一組']; put('全部併成一組，「跟別的站點不一樣」也放同一組', A.base.concat(A.ex), g); put('全部併成一組，「跟別的站點不一樣」另外一組', A.base.concat(A.ex.map(x => Object.assign({}, x, { sym: 'away' }))), g); const kp = keep(A.base); put('熄了再亮 30 分鐘，不併', kp, K['不併：每條告警、每個站點各一則']); put('熄了再亮 30 分鐘＋同一個站點的併成一組', kp, K['同一個站點的併成一組']); put('熄了再亮 30 分鐘＋全部併成一組', kp, g); put('分級（七成）＋同一個站點的併成一組', A.tr, K['同一個站點的併成一組']); put('分級（七成）＋全部併成一組', A.tr, g);
    row.raw = w.events.filter(e => e.impact >= 0 && !e.past).map(e => { let f = Infinity; A.base.forEach(x => { const c = e.inc[x.site]; if (c) x.iv.forEach(v => { if (v[0] >= c.onset && v[0] <= c.end + TAIL) f = Math.min(f, v[0]); }); }); return f === Infinity ? null : e.impact - f; }); rows.push(row); }); });
  fs.writeFileSync(path.join(__dirname, 'cache', name + '.json'), JSON.stringify({ metric, rows })); console.log(name, rows.length); }
