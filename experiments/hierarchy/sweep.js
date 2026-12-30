/* 跑一批世界，把每一條線第一次叫的時間存下來。要比哪幾種組合，讀的時候再組（view.js）。
 * node sweep.js <名字> <metric> <形狀> <種子> [情境組：main|quick|busyinc|jitter|drift|quiet…] [選項 JSON] */
'use strict';
const { save, seedsOf } = require('./env.js'), A = require('./analyse.js'), G = A.G, { HIST, N, LEAD } = A, S3 = [0, 1, 2];
const SETS = {
  quiet: [{ scen: 'normal' }].concat(S3.map(str => ({ scen: 'busy', str })), [{ scen: 'holiday' }]),
  events: S3.flatMap(str => ['small', 'typical', 'large'].map(size => ({ scen: 'one', size, str })).concat(['mid', 'twomid', 'top', 'all'].map(scen => ({ scen, str })))),
  drift: S3.flatMap(str => ['mid', 'all'].map(scope => ({ scen: 'drift', scope, str }))),
  jitter: [120, 240].flatMap(jitter => S3.map(str => ({ scen: 'all', str, jitter }))),
  busyinc: S3.flatMap(str => [{ scen: 'busyinc', scope: 'one', size: 'typical', str, bl: 1 }, { scen: 'busyinc', scope: 'one', size: 'small', str, bl: 1 }, { scen: 'busyinc', scope: 'mid', str, bl: 1 }]),
  shift: S3.flatMap(str => ['small', 'typical', 'large'].map(size => ({ scen: 'shift', size, str })))
};
SETS.main = [].concat(SETS.quiet, SETS.events, SETS.drift, SETS.jitter, SETS.busyinc, SETS.shift);
SETS.quick = [{ scen: 'normal' }, { scen: 'busy', str: 1 }, { scen: 'busy', str: 2 }].concat(SETS.events, SETS.drift);
SETS.short = [].concat([{ scen: 'normal' }, { scen: 'busy', str: 1 }], SETS.events, SETS.drift);
const LEAF = ['P', 'N', 'S', 'W1', 'W2'], MID = ['A', 'X', 'T', 'S', 'W']; // W1 同儕＝兄弟，W2 同儕＝全部 36 個，中間層的 W 同儕＝12 個中間單位
/* 碰巧要算的組合：最細的一層用哪些、中間層用哪些 */
const COMBO = { L: [['P'], []], MA: [[], ['A']], MX: [[], ['X']], MT: [[], ['T']], LA: [['P'], ['A']], LX: [['P'], ['X']], LT: [['P'], ['T']], LS: [['P', 'S'], []], LmS: [['P'], ['S']], S: [['S'], []], mS: [[], ['S']], LW1: [['P', 'W1'], []], LW2: [['P', 'W2'], []], LmW: [['P'], ['W']], N: [['N'], []] };
function withAway(an, metric, wl, wm) { const S = an.b.S, vs = an.leaf.map(l => l.view), sib = A.away(vs, metric, S.mids.map(m => m.leaves), wl), fleet = A.away(vs, metric, [S.leaves.map((_, i) => i)], wl), mv = an.mid.map(m => m.view), mw = A.away(mv, metric, [mv.map((_, i) => i)], wm);
  return { b: an.b, T: an.T, xs: an.xs, leaf: an.leaf.map((l, i) => Object.assign({}, l, { W1: sib[i], W2: fleet[i] })), mid: an.mid.map((m, i) => Object.assign({}, m, { W: mw[i] })) }; }
const over = (x, lim) => { let r = 0; for (let t = HIST; t < N; t++) { r = x[t] > lim ? r + 1 : 0; if (r > 10) return 1; } return 0; };
function runSet({ metric, shape, seeds, list, opt = {}, log }) { const rows = [], t0 = Date.now(), useAway = !opt.noAway;
  for (const coup of opt.coup || ['close', 'loose']) for (const seed of seeds) { let q = A.quiet(metric, shape, coup, seed, opt); if (useAway) q = withAway(q, metric); const cum = { leaf: q.leaf.map(l => Object.fromEntries(LEAF.filter(k => l[k]).map(k => [k, A.starts(l[k])]))), mid: q.mid.map(l => Object.fromEntries(MID.filter(k => l[k]).map(k => [k, A.starts(l[k])]))) };
    list.forEach(sp => { const useA = useAway && ['normal', 'busy', 'one', 'mid', 'twomid', 'top', 'all'].includes(sp.scen) && !sp.jitter, row = Object.assign({ coup, seed }, sp), pure = sp.scen === 'normal', w = pure ? null : G.world(q.b, sp); let a = pure ? q : A.analyse(q, w), nq = q;
      const ev = w && w.events.length, aff = ev ? [...new Set(w.events.flatMap(e => e.leaves))] : null, affM = ev ? [...new Set(w.events.flatMap(e => e.mids))] : null; if (useA && !pure) a = withAway(a, metric, aff, affM);
      if (sp.scen === 'busyinc') { const tw = G.world(q.b, Object.assign({ noEvent: true }, sp)); nq = A.analyse(q, tw); }
      if (!ev) { row.leaf = a.leaf.map(l => Object.fromEntries(LEAF.filter(k => l[k]).map(k => [k, A.count(l[k])]))); row.mid = a.mid.map(l => Object.fromEntries(MID.filter(k => l[k]).map(k => [k, A.count(l[k])]))); row.over = a.xs.map(x => over(x, G.LIMIT[metric]));
        if (sp.scen === 'shift') { const { leaf, at } = w.shift; const z = arr => { const iv = A.D.eps(arr); let n = 0, m = 0; for (let k = 0; k < iv.length; k += 2) if (iv[k + 1] > at) { n++; m += iv[k + 1] - Math.max(at, iv[k]); } return [n, m]; }; row.shift = { leaf: z(a.leaf[leaf].P), note: a.leaf[leaf].N ? z(a.leaf[leaf].N) : null, mid: z(a.mid[q.b.S.leaves[leaf].mid].A) }; delete row.leaf; delete row.mid; }
        else { row.lab = []; a.leaf.forEach((l, i) => { const iv = A.D.eps(l.P); for (let k = 0; k < iv.length; k += 2) if (iv[k] >= HIST && row.lab.length < 80) row.lab.push(A.label(a, i, iv[k])); }); } rows.push(row); return; }
      row.ev = w.events.filter(e => !e.past).map(e => { const o = { scope: e.scope, kind: e.kind, str: e.str, pair: e.pair, on: e.onset, im: e.impact, end: e.end };
        o.leaf = e.leaves.map(i => { const c = e.inc[i], f = {}; LEAF.forEach(k => { if (a.leaf[i][k]) f[k] = A.firsts(a.leaf[i][k], nq.leaf[i][k], c.onset, c.end); }); return { i, on: c.onset, im: c.impact, end: c.end, cl: c.climbAt, to: c.touch, f }; });
        o.mid = e.mids.map(m => { const cs = q.b.S.mids[m].leaves.filter(i => e.inc[i]).map(i => e.inc[i]), hit = cs.filter(c => c.impact >= 0).map(c => c.impact), on = Math.min(...cs.map(c => c.onset)), end = Math.max(...cs.map(c => c.end)), f = {}; MID.forEach(k => { if (a.mid[m][k]) f[k] = A.firsts(a.mid[m][k], nq.mid[m][k], on, end); }); return { m, on, end, im: hit.length ? Math.min(...hit) : -1, f }; });
        if (e.impact >= 0) { const has = L => L.every(k => !k.startsWith('W') || useA), len = e.impact - LEAD - e.onset, src = (z, L, M) => e.leaves.flatMap(i => L.map(k => z.leaf[i][k]).filter(Boolean)).concat(e.mids.flatMap(m => M.map(k => z.mid[m][k]).filter(Boolean))); o.ch = {};
          Object.entries(COMBO).forEach(([k, [L, M]]) => { if (!has(L) || !has(M)) return; if (sp.scen === 'busyinc') { const s = src(nq, L, M); if (s.length) o.ch[k] = s.some(arr => { const iv = A.D.eps(arr); for (let z = 0; z < iv.length; z += 2) if (iv[z] >= e.onset && iv[z] <= e.impact - LEAD) return true; return false; }) ? 1 : 0; } else { const c = src(cum, L, M); if (c.length) o.ch[k] = +A.chance(c, len).toFixed(4); } });
          if (e.drift) { const c = src(cum, ['P'], []), cl = Math.min(...Object.values(e.inc).map(x => x.climbAt)) - e.onset; o.ch12 = Object.fromEntries(Object.entries(COMBO).map(([k, [L, M]]) => { const s = src(cum, L, M); return [k, s.length ? +A.chance(s, cl).toFixed(4) : null]; })); } }
        let best = null; e.leaves.forEach((i, z) => { const t = o.leaf[z].f.P[0]; if (t !== null && (!best || t < best[1])) best = [i, t]; }); if (best) { o.lab = [0, 15].map(d => A.label(a, best[0], Math.min(N - 1, best[1] + d))); o.first = best; } return o; });
      rows.push(row); }); if (log) console.log(metric, shape, coup, seed, ((Date.now() - t0) / 1000).toFixed(0) + 's'); }
  return { metric, shape, seeds, opt, rows }; }
module.exports = { SETS, COMBO, runSet, withAway, over };
if (require.main === module) { const [name, metric, shape, sd, set, opt] = process.argv.slice(2); save(name, runSet({ metric, shape, seeds: seedsOf(sd), list: set.split(',').flatMap(s => SETS[s]), opt: opt ? JSON.parse(opt) : {}, log: true })); }
