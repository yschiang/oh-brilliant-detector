/* 報告列的點，考完成績之後再看四件事：盲點、碰巧、記憶、缺口。這裡什麼都不挑。 */
'use strict';
const L = require('./lib.js'), { E, RG, HIST } = L, { gappy, episodes } = require('./gaps.js'), RT = E.REDTEAM, DAY = 1440, sum = l => l.reduce((a, b) => a + b, 0);
const med = l => { const s = l.slice().sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; }, pct = (l, p) => { const s = l.slice().sort((a, b) => a - b); return s.length ? s[Math.round(p * (s.length - 1))] : null; };
const HOME = { latency: ['drift', 'jump'], cpu: ['step'], queue: ['rush', 'zigzag'] };

/* 盲點和碰巧。事故題走引擎原本的 E.scoreRules，同時跟快的計分比 */
function breakdown(m, rows, setName) {
  const { seeds, rt } = L.SETS[setName], out = rows.map(() => ({ kinds: {}, attacks: {}, luck: 0, resets: [] })); let engine = 0;
  const put = (o, key, ri, inc) => { const c = o[key] = o[key] || { n: 0, caught: 0, early: 0, byRegime: RG.map(() => 0), nEach: 0, leads: [] }; c.n++; if (ri === 0) c.nEach++; if (inc.caught) c.caught++; if (inc.early) { c.early++; c.byRegime[ri]++; } if (inc.caught && inc.lead !== null) c.leads.push(inc.lead); };
  RG.forEach((regime, ri) => { const opt = Object.assign({ lite: true }, regime.opt);
    L.SCENARIOS[m].forEach(id => seeds.forEach(s => { const sc = E.simulate(id, s, opt), v = L.view(sc), tw = L.twinOf(id, s, regime), tv = L.view(tw);
      rows.forEach((r, i) => { const q = L.score(sc, L.fireSet(v, r.rules)); if (ri % 3 === 0 && s % 5 === 0) { const e = E.scoreRules(sc, r.rules); engine++; if (e.early !== q.early || e.miss !== q.miss || e.fa !== q.fa) throw new Error('跟引擎不一樣：' + r.id); }
        q.incidents.forEach(c => { put(out[i].kinds, (L.SCENARIOS[m].length > 1 ? (id === 'queue_steady' ? '一直堆：' : '忽上忽下：') : '') + c.kind, ri, c); if (c.caught) out[i].resets.push(c.reset); });
        const t = L.fireSet(tv, r.rules); sc.incidents.forEach(c => { if (c.impact >= 0 && t.some((a, z) => z % 2 === 0 && a >= c.onset && a <= c.impact - E.TARGET.minLead)) out[i].luck++; }); }); }));
    HOME[m].forEach(mid => { const M = RT.MEMBERS.find(x => x.id === mid); for (let lv = 0; lv < 3; lv++) rt.forEach(s => { const sc = RT.build(M, lv, s, M.home, opt)[0], v = L.view(sc); rows.forEach((r, i) => L.score(sc, L.fireSet(v, r.rules)).incidents.forEach(c => put(out[i].attacks, M.name + '｜' + M.levels[lv], ri, c))); }); });
  });
  out.forEach(o => { [o.kinds, o.attacks].forEach(g => Object.values(g).forEach(c => { c.lead = med(c.leads); delete c.leads; })); o.reset = { median: med(o.resets), p90: pct(o.resets, 0.9), max: Math.max(...o.resets) }; delete o.resets; });
  return { rows: out, engine };
}

/* 誤報換三種數法：照規定數；兩小時內重叫的算同一次；沒事卻亮著幾小時。都是每 14 天、最差的模式、最差的型態 */
function quiet(m, rows, setName) {
  const { seeds, rt } = L.SETS[setName], out = rows.map(() => ({ fa: 0, fa2h: 0, hours: 0, at: '' }));
  RG.forEach(regime => { const G = new Map(); L.buildSet(m, seeds, rt, regime).forEach(d => { if (!d.quiet || d.over) return; const k = d.sc.id + d.quiet; if (!G.has(k)) G.set(k, { name: d.quiet, n: 0, r: rows.map(() => [0, 0, 0]) }); const g = G.get(k), v = L.view(d.sc); g.n++;
      rows.forEach((r, i) => { const iv = L.fireSet(v, r.rules); let last = -1e9; for (let z = 0; z < iv.length; z += 2) { const s = iv[z], e = iv[z + 1]; if (e <= HIST || d.sc.incidents.some(c => s >= c.onset && s <= c.end + L.TAIL)) continue; g.r[i][0]++; if (s - last > L.AGAIN) g.r[i][1]++; last = e; g.r[i][2] += (e - s) / 60; } }); });
    G.forEach(g => g.r.forEach((c, i) => { const o = out[i], q = c.map(x => x / g.n); if (q[0] > o.fa) { o.fa = q[0]; o.at = regime.name + '：' + g.name; } o.fa2h = Math.max(o.fa2h, q[1]); o.hours = Math.max(o.hours, q[2]); })); });
  return out;
}

/* 三種指標的「起伏一次、有恢復」和兩種事故。c 是引擎給的把手，k 是開始的時間，回傳結束的時間。都不會自己超過極限 */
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
function memory(m, rows) {
  const seeds = L.SETS.tuning.seeds, sim = (s, plan) => E.simulate(SIMID[m], s, { lite: true, plan }), swing = [], shift = [];
  [60, 180, 360, 720].forEach(gap => INC[m].forEach(([kind, inc]) => { const o = { gapH: gap / 60, kind, n: 0, rows: rows.map(() => ({ early: 0, control: 0, lit: 0, caught: 0 })) };
    seeds.forEach(s => { [true, false].forEach(on => { const sc = sim(s, c => { let k = SWING[m](c, HIST + 3 * DAY + c.R.int(0, DAY - 1), on) + gap; const onset = k, end = inc(c, k); c.incs.push({ onset, end, kind }); }), v = L.view(sc); if (sc.incidents[0].impact < 0) throw new Error('事故沒有影響使用者：' + kind); if (on) o.n++;
      rows.forEach((r, i) => { const iv = L.fireSet(v, r.rules), q = L.score(sc, iv); if (on) { o.rows[i].early += q.early; o.rows[i].caught += q.n - q.miss; if (litAt(iv, sc.incidents[0].onset)) o.rows[i].lit++; } else o.rows[i].control += q.early; }); }); }); swing.push(o); }));
  UP.forEach(up => { const at = c => HIST + 3 * DAY + c.R.int(0, DAY - 1), o = { up, n: 0, rows: rows.map(() => ({ ever: 0, firstMin: [], litMin: [], episodes: [], after7: 0 })), incidents: INC[m].map(([kind]) => ({ kind, n: 0, rows: rows.map(() => ({ lit: 0, litNew: 0, litEarly: 0, early: 0, caught: 0, control: 0 })) })) };
    seeds.forEach(s => { let t = 0; const sc = sim(s, c => { t = at(c); LV(m, c, t, up); }), v = L.view(sc); o.n++;
      rows.forEach((r, i) => { const iv = L.fireSet(v, r.rules), a = o.rows[i]; let lit = 0, n = 0, first = null, last = 0; for (let z = 0; z < iv.length; z += 2) if (iv[z + 1] > t) { const b = Math.max(t, iv[z]); lit += iv[z + 1] - b; n++; last = iv[z + 1]; if (first === null) first = b - t; } if (n) a.ever++; a.litMin.push(lit); a.episodes.push(n); if (first !== null) a.firstMin.push(first); if (last > t + 7 * DAY + 120) a.after7++; });
      INC[m].forEach(([kind, inc], j) => [true, false].forEach(on => { const sc2 = sim(s, c => { const k = at(c), q = k + DAY; const end = inc(c, q); if (on) LV(m, c, k, up); c.incs.push({ onset: q, end, kind }); }), v2 = L.view(sc2), q = o.incidents[j]; if (on) q.n++;
        rows.forEach((r, i) => { const iv = L.fireSet(v2, r.rules), z = L.score(sc2, iv), a = q.rows[i]; if (!on) { a.control += z.early; return; } a.early += z.early; a.caught += z.n - z.miss; if (litAt(iv, sc2.incidents[0].onset)) { a.lit++; a.litNew += z.n - z.miss; a.litEarly += z.early; } }); })); });
    o.rows.forEach(a => { a.litHours = +(med(a.litMin) / 60).toFixed(1); a.litHoursMax = +(Math.max(...a.litMin) / 60).toFixed(1); a.episodes = med(a.episodes); a.firstMin = med(a.firstMin); delete a.litMin; }); shift.push(o); });
  return { swing, shift };
}

/* 缺口：（一）剛好在第一次叫之前 1 分鐘結束的缺口，會晚幾分鐘、少抓幾件；（二）正在叫的時候斷一下，會熄幾分鐘；（三）平均 4 小時斷一次，長度 1、3、10 分鐘隨機 */
const HOWS = [{ win: 'avg', ewma: 'keep' }, { win: 'sum', ewma: 'plain' }];
function gaps(m, rows) {
  const seeds = L.SETS.tuning.seeds.slice(0, 10), none = new Uint8Array(E.N), out = rows.map(() => HOWS.map(() => ({ before: {}, during: {}, ambient: { early: 0, earlyNoGap: 0, fa: 0, faNoGap: 0, n: 0 } }))); let same = 0;
  const each = (r, f) => HOWS.forEach((h, j) => { const p = (r.rules.find(q => q.method === 'accum') || { params: {} }).params; if (j && !p.form) return; f(h, j); });
  L.SCENARIOS[m].forEach(id => seeds.forEach(s => { const sc = E.simulate(id, s, { lite: true }), v = L.view(sc), R = L.U.mk(s * 131 + 7), amb = new Uint8Array(E.N); for (let i = 0; i < E.N; i++) if (R.r() < 1 / 240) { const len = [1, 3, 10][R.int(0, 2)]; for (let q = 0; q < len && i + q < E.N; q++) amb[i + q] = 1; i += len; }
    rows.forEach((r, i) => { const base = L.fireSet(v, r.rules), b = L.score(sc, base), at = b.incidents.map((c, k) => c.caught ? sc.incidents[k].onset + c.detect : null);
      each(r, (h, j) => { const o = out[i][j], raw0 = gappy(sc, r.rules, none, h); if (episodes(raw0).filter((_, z) => 1).join() !== base.join()) { // 開頭幾分鐘沒有值的處理不同，只比事故期
          const c = L.score(sc, episodes(raw0)); if (c.early !== b.early || c.miss !== b.miss) throw new Error('沒有缺口時兩種算法不一樣 ' + r.id); } same++;
        [1, 3, 10].forEach(len => { const miss = new Uint8Array(E.N), mid = new Uint8Array(E.N); at.forEach(t => { if (t === null) return; for (let q = 0; q < len; q++) { miss[t - 2 - q] = 1; mid[t + 10 + q] = 1; } });
          const g = L.score(sc, episodes(gappy(sc, r.rules, miss, h))), B = o.before[len] = o.before[len] || { delay: [], lostEarly: 0, lost: 0, n: 0 }; b.incidents.forEach((c, k) => { if (!c.caught) return; const d = g.incidents[k]; B.n++; if (!d.caught) B.lost++; else B.delay.push(d.detect - c.detect); if (c.early && !d.early) B.lostEarly++; });
          const on = gappy(sc, r.rules, mid, h), D = o.during[len] = o.during[len] || { off: [] }; at.forEach(t => { if (t === null) return; let off = 0; for (let q = t + 10; q < t + 70; q++) if (raw0[q] && !on[q]) off++; D.off.push(off); }); });
        const a = L.score(sc, episodes(gappy(sc, r.rules, amb, h))), A = o.ambient; A.n += a.n; A.early += a.early; A.fa += a.fa; A.earlyNoGap += b.early; A.faNoGap += b.fa; }); }); }));
  out.forEach(l => l.forEach(o => { Object.values(o.before).forEach(B => { B.median = med(B.delay); B.p90 = pct(B.delay, 0.9); B.max = Math.max(...B.delay); delete B.delay; }); Object.values(o.during).forEach(D => { D.median = med(D.off); D.max = Math.max(...D.off); delete D.off; }); }));
  return { hows: HOWS, rows: out.map(l => l.filter(o => o.ambient.n)), same };
}
const reportIds = F => [...new Set([...F.lines.cand.report, ...F.lines.cand.reportWorst, ...F.lines.family.report, ...F.lines.family.reportWorst, F.current, ...F.lines.hold.report])];
function extra(m) {
  const { load, save, SETN } = require('./run.js'), F = load(`results-frontier-${m}.json`), rows = reportIds(F).map(id => ({ id, rules: F.points[id].rules })), out = { metric: m, ids: rows.map(r => r.id), breakdown: {}, quiet: {} };
  SETN.forEach(s => { out.breakdown[s] = breakdown(m, rows, s); out.quiet[s] = quiet(m, rows, s); }); out.memory = memory(m, rows); out.gaps = gaps(m, rows); save(`results-extra-${m}.json`, out);
}
module.exports = { extra, reportIds, breakdown, quiet, memory, gaps };
