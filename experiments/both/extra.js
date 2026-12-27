/* 報告列的點，考完成績之後再看：盲點、碰巧、記憶、缺口。這裡什麼都不挑。
 * 盲點用 L.score 一件一件算，和 sweep.js 的 bit 是兩條路；兩邊不一樣就停下來。 */
'use strict';
const L = require('./lib.js'), { E, RG, HIST } = L, { gappy, gapView, episodes } = require('./gaps.js'), DAY = 1440;
const med = l => { const s = l.slice().sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; }, pct = (l, p) => { const s = l.slice().sort((a, b) => a - b); return s.length ? s[Math.round(p * (s.length - 1))] : null; };
const PRE = { queue_steady: '一直堆：', queue_zigzag: '忽上忽下：' };

function breakdown(m, rows, setName, readout, names) {
  const { seeds, rt } = L.SETS[setName], out = rows.map(() => ({ cells: {}, luck: 0, lit: 0, resets: RG.map(() => []) }));
  const put = (o, key, ri, inc) => { const c = o[key] = o[key] || { n: 0, caught: 0, early: 0, byRegime: RG.map(() => 0), leads: [] }; c.n++; if (inc.caught) c.caught++; if (inc.early) { c.early++; c.byRegime[ri]++; } const x = inc.kind === 'jump' ? inc.detect : inc.lead; if (inc.caught && x !== null) c.leads.push(x); };
  RG.forEach((regime, ri) => { const opt = Object.assign({ lite: true }, regime.opt);
    L.SCENARIOS[m].forEach(id => seeds.forEach(s => { const sc = E.simulate(id, s, opt), v = L.view(sc), tv = L.view(L.twinOf(id, s, regime));
      rows.forEach((r, i) => { const q = L.score(sc, L.fireSet(v, r.rules)); out[i].lit += q.lit; q.incidents.forEach(c => { put(out[i].cells, (PRE[id] || '') + c.kind, ri, c); if (c.caught) out[i].resets[ri].push(c.reset); });
        const t = L.fireSet(tv, r.rules); sc.incidents.forEach(c => { if (c.impact >= 0 && t.some((a, z) => z % 2 === 0 && a >= c.onset && a <= c.impact - E.TARGET.minLead)) out[i].luck++; }); }); }));
    L.attackSet(m, rt, regime).forEach(d => { const v = L.view(d.sc); rows.forEach((r, i) => L.score(d.sc, L.fireSet(v, r.rules)).incidents.forEach(c => put(out[i].cells, d.attack, ri, c))); });
  });
  out.forEach((o, i) => { Object.values(o.cells).forEach(c => { c.lead = med(c.leads); delete c.leads; }); o.reset = { p90: o.resets.map(l => pct(l, 0.9)), max: o.resets.map(l => Math.max(...l)) }; delete o.resets;
    const a = JSON.stringify(names.map(k => o.cells[k].byRegime)), b = JSON.stringify(readout[rows[i].id].cells); if (a !== b) throw new Error(`兩條路算的盲點表不一樣 ${m} ${setName} ${rows[i].id}`); });
  return out;
}

/* 「起伏一次、有恢復」和兩種事故，照抄 experiments/cusum/extra.js。c 是引擎給的把手，k 是開始的時間，回傳結束的時間。起伏自己不會超過極限 */
const SWING = {
  latency: (c, k, on) => { for (let q = 1; q <= 180; q++, k++) if (on) c.f[k] = 1 + 0.9 * (q <= 90 ? q / 90 : (180 - q) / 90); return k; },
  cpu: (c, k, on) => { for (let q = 1; q <= 180; q++, k++) if (on) c.extra[k] += 18 * Math.min(1, q / 30, (180 - q) / 30); return k; },
  queue: (c, k, on) => { for (let j = 0; j < 5; j++) { for (let q = 1; q <= 36; q++, k++) if (on) c.extra[k] = 3000 * q / 36; for (let q = 23; q >= 0; q--, k++) if (on) c.extra[k] = 3000 * q / 24; } return k; }
};
const INC = {
  latency: [['慢，8 小時飄完', (c, k) => { for (let q = 1; q <= 480; q++) c.f[k++] = 1 + 2.5 * q / 480; for (let q = 0; q < 60; q++) c.f[k++] = 3.5; return k; }], ['快，45 分鐘衝上去', (c, k) => { for (let q = 1; q <= 45; q++) c.f[k++] = 1 + 3 * q / 45; for (let q = 0; q < 60; q++) c.f[k++] = 4; return k; }]],
  cpu: [['慢慢爬，每小時 1.6', (c, k) => { let l = 0; while (l < 36) { l += 1.6 / 60; c.extra[k++] = l; } for (let q = 0; q < 1440; q++) c.extra[k++] = l; return k; }], ['先跳 18 再爬', (c, k) => { let l = 18; while (l < 36) { l += 0.65 / 60; c.extra[k++] = l; } for (let q = 0; q < 1440; q++) c.extra[k++] = l; return k; }]],
  queue: [['慢，每小時多 700', 700], ['快，90 分鐘堆滿', 3070]].map(([n, rph]) => [n, (c, k) => { let l = 0; while (l < 5800) { l += rph / 60; c.extra[k++] = l; } for (let q = 0; q < 20; q++) c.extra[k++] = l; while (l > 0) { l -= 100; c.extra[k++] = Math.max(0, l); } return k; }])
};
const SIMID = { latency: 'latency', cpu: 'cpu', queue: 'queue_zigzag' }, UP = [0.08, 0.2, 0.4], LV = (m, c, k, up) => { const a = m === 'latency' ? c.f : c.mult; for (; k < E.N; k++) a[k] *= 1 + up; };
const litAt = (iv, t) => iv.some((a, z) => z % 2 === 0 && a < t && iv[z + 1] > t);
function memory(m, rows) { // 調參的 20 個種子，基準型態
  const seeds = L.SETS.tuning.seeds, sim = (s, plan) => E.simulate(SIMID[m], s, { lite: true, plan }), swing = [], shift = [];
  [60, 180, 360, 720].forEach(gap => INC[m].forEach(([kind, inc]) => { const o = { gapH: gap / 60, kind, n: 0, rows: rows.map(() => ({ early: 0, control: 0, lit: 0, caught: 0 })) };
    seeds.forEach(s => { [true, false].forEach(on => { const sc = sim(s, c => { const k = SWING[m](c, HIST + 3 * DAY + c.R.int(0, DAY - 1), on) + gap, end = inc(c, k); c.incs.push({ onset: k, end, kind }); }), v = L.view(sc); if (sc.incidents[0].impact < 0) throw new Error('事故沒有影響使用者：' + kind); if (on) o.n++;
      rows.forEach((r, i) => { const iv = L.fireSet(v, r.rules), q = L.score(sc, iv); if (on) { o.rows[i].early += q.early; o.rows[i].caught += q.n - q.miss; if (litAt(iv, sc.incidents[0].onset)) o.rows[i].lit++; } else o.rows[i].control += q.early; }); }); }); swing.push(o); }));
  UP.forEach(up => { const at = c => HIST + 3 * DAY + c.R.int(0, DAY - 1), o = { up, n: 0, rows: rows.map(() => ({ ever: 0, firstMin: [], litMin: [], episodes: [], after7: 0 })), incidents: INC[m].map(([kind]) => ({ kind, n: 0, rows: rows.map(() => ({ lit: 0, litNew: 0, litEarly: 0, early: 0, caught: 0, control: 0 })) })) };
    seeds.forEach(s => { let t = 0; const sc = sim(s, c => { t = at(c); LV(m, c, t, up); }), v = L.view(sc); o.n++;
      rows.forEach((r, i) => { const iv = L.fireSet(v, r.rules), a = o.rows[i]; let lit = 0, n = 0, first = null, last = 0; for (let z = 0; z < iv.length; z += 2) if (iv[z + 1] > t) { const b = Math.max(t, iv[z]); lit += iv[z + 1] - b; n++; last = iv[z + 1]; if (first === null) first = b - t; } if (n) a.ever++; a.litMin.push(lit); a.episodes.push(n); if (first !== null) a.firstMin.push(first); if (last > t + 7 * DAY + 120) a.after7++; });
      INC[m].forEach(([kind, inc], j) => [true, false].forEach(on => { const sc2 = sim(s, c => { const k = at(c), q = k + DAY, end = inc(c, q); if (on) LV(m, c, k, up); c.incs.push({ onset: q, end, kind }); }), v2 = L.view(sc2), q = o.incidents[j]; if (on) q.n++;
        rows.forEach((r, i) => { const iv = L.fireSet(v2, r.rules), z = L.score(sc2, iv), a = q.rows[i]; if (!on) { a.control += z.early; return; } a.early += z.early; a.caught += z.n - z.miss; if (litAt(iv, sc2.incidents[0].onset)) { a.lit++; a.litNew += z.n - z.miss; a.litEarly += z.early; } }); })); });
    o.rows.forEach(a => { a.litHours = +(med(a.litMin) / 60).toFixed(1); a.litHoursMax = +(Math.max(...a.litMin) / 60).toFixed(1); a.episodes = med(a.episodes); a.firstMin = med(a.firstMin); delete a.litMin; }); shift.push(o); });
  return { swing, shift };
}

/* 缺口：（一）剛好在第一次叫之前結束的缺口（缺口後有一分鐘正常，再來才是原本該叫的那一分鐘），會晚幾分鐘、少提早幾件；整組規則一次、每一部分自己一次。（二）平均 4 小時斷一次，長度 1、3、10 分鐘隨機 */
const PART = r => r.method === 'sigma_above' ? 'sigma' : r.method === 'static' ? '固定線' : r.method === 'floor_rise' ? '谷底' : '倍數';
function gaps(m, rows) { // 調參的前 10 個種子；基準和雜訊 3 倍兩種型態
  const seeds = L.SETS.tuning.seeds.slice(0, 10), out = {};
  ['base', 'noisy'].forEach(rid => { const regime = RG.find(g => g.id === rid), res = out[rid] = rows.map(r => ({ parts: [{ name: '整組', rules: r.rules }].concat(r.rules.length > 2 ? r.rules.slice(1).map(q => ({ name: PART(q), rules: [q] })) : []).map(p => Object.assign(p, { before: {} })), ambient: { n: 0, early: 0, earlyNoGap: 0, fa: 0, faNoGap: 0 } })), cache = {};
    L.SCENARIOS[m].forEach(id => seeds.forEach(s => { const sc = E.simulate(id, s, Object.assign({ lite: true }, regime.opt)), none = gapView(sc, new Uint8Array(E.N)), v = L.view(sc), R = L.U.mk(s * 131 + 7), amb = new Uint8Array(E.N); for (let i = 0; i < E.N; i++) if (R.r() < 1 / 240) { const len = [1, 3, 10][R.int(0, 2)]; for (let q = 0; q < len && i + q < E.N; q++) amb[i + q] = 1; i += len; }
      const ambV = gapView(sc, amb), views = {};
      res.forEach((o, i) => { o.parts.forEach((p, pi) => { const b = L.score(sc, episodes(gappy(sc, p.rules, null, none))), f = L.score(sc, L.fireSet(v, p.rules)); if (JSON.stringify(b.incidents) !== JSON.stringify(f.incidents)) throw new Error('沒有缺口時兩種算法不一樣 ' + rows[i].id);
          const at = b.incidents.map((c, k) => c.caught ? sc.incidents[k].onset + c.detect : null); [1, 3, 10].forEach(len => { const B = p.before[len] = p.before[len] || { delay: [], lostEarly: 0, lost: 0, early: 0 }, vk = at.join() + '|' + len; let gv = views[vk]; if (!gv) { const miss = new Uint8Array(E.N); at.forEach(t => { if (t !== null) for (let q = 0; q < len; q++) miss[t - 2 - q] = 1; }); gv = views[vk] = gapView(sc, miss); }
            const g = L.score(sc, episodes(gappy(sc, p.rules, null, gv))); b.incidents.forEach((c, k) => { if (!c.caught) return; const d = g.incidents[k]; if (!d.caught) B.lost++; else B.delay.push(d.detect - c.detect); if (c.early) { B.early++; if (!d.early) B.lostEarly++; } }); });
          if (!pi) { const a = L.score(sc, episodes(gappy(sc, p.rules, null, ambV))), A = o.ambient; A.n += a.n; A.early += a.early; A.fa += a.fa; A.earlyNoGap += b.early; A.faNoGap += b.fa; } }); }); }));
    res.forEach(o => o.parts.forEach(p => { delete p.rules; Object.values(p.before).forEach(B => { B.n = B.delay.length + B.lost; B.median = med(B.delay); B.max = B.delay.length ? Math.max(...B.delay) : null; delete B.delay; }); })); });
  return out;
}
function extra(m, names) {
  const { load, save, file, reportRows, isBoth } = require('./run.js'), F = load(`results-frontier-${m}.json`), R = load(`results-readout-${m}.json`), rows = reportRows(F).map(r => Object.assign(r, { rules: [L.NET(m)].concat(r.rules) })), n = `results-extra-${m}.json`, out = require('fs').existsSync(file(n)) ? load(n) : { metric: m, breakdown: {} };
  out.ids = rows.map(r => r.id); names.forEach(s => { out.breakdown[s] = breakdown(m, rows, s, R.sets[s], F.cells); });
  if (names.includes('tuning')) { const g = rows.filter(r => isBoth(r.id) || r.id === F.current); out.memory = memory(m, rows); out.gapIds = g.map(r => r.id); out.gaps = gaps(m, g); } save(n, out);
}
module.exports = { extra, breakdown, memory, gaps };
