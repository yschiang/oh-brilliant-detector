'use strict'; // node grid.js <err|err2|zero> <第幾份/共幾份>：格子，只用調參種子。→ results-grid-<kind>-<份>.json
const X = require('./lib.js'), { L, R, FROM, N } = X;
const NS = [10, 15, 20, 30, 45, 60], RT = [0.6, 0.7, 0.8, 0.9, 1];
const LINES = { err: [0.5, 0.75, 0.9, 0.95].map(z => ({ line: 'q', z })).concat([10, 30].flatMap(B => [1.2, 1.35, 1.5, 1.75, 2].map(z => ({ line: 't', z, B })))).concat([0.9, 0.95, 0.99, 0.999].map(z => ({ line: 'f', z }))),
  zero: X.QS.zero.map(z => ({ line: 'q', z })).concat([30, 120].flatMap(B => [1.5, 2, 4].map(z => ({ line: 't', z, B })))).concat([0, 0.1, 0.25, 0.5, 1].map(z => ({ line: 'f', z }))) };
/* 照原本的想法那幾組（上面）全部過不了誤報的上限，所以多給它機會：分位數再乘倍數、更高的分位數、更大的倍數、兩條線都要過、更長的 N */
const MORE = [0.5, 0.75, 0.9, 0.95].flatMap(z => [1.2, 1.5, 2].map(k => ({ line: 'q', z, k }))).concat([0.98, 0.99].flatMap(z => [1, 1.2].map(k => ({ line: 'q', z, k }))), [10, 30].flatMap(B => [2.5, 3].map(z => ({ line: 't', z, B }))), [0.75, 0.9, 0.95].flatMap(z => [1.2, 1.35, 1.5, 1.75, 2].map(y => ({ line: 'b', z, y, B: 30 }))));
LINES.err2 = MORE;
const AS = { err: [1, 3, 5], zero: [1, 3, 5, 10, 15, 30] };
const ms = (kind, n) => [...new Set(RT.map(r => Math.ceil(r * n - 1e-9)).concat(kind === 'zero' ? [3, 4, 5, 6, 8, 10, 15, 20].filter(m => m < n) : []))].sort((a, b) => a - b);
const params = (kind, k0 = kind.slice(0, 4).replace(/2$/, '')) => LINES[kind].flatMap(l => AS[k0].flatMap(A => NS.flatMap(n => ms(k0, n).map(m => Object.assign({ A }, l, { N: n, m })))));
const ruleN = p => ({ method: 'mn', params: Object.assign({ src: 'n' }, p) }), ruleS = p => ({ method: 'mn', params: Object.assign({ src: 's' }, p) });
const load0 = f => JSON.parse(require('fs').readFileSync(require('path').join(X.GEN, f), 'utf8')), Fo = load0('picks-follow.json'), P0 = load0('picks.json');
const OLD = { err: { S: Fo.find(p => p.id === 'S30').rules, H: Fo.find(p => p.id === 'H30').rules }, zero: { H: P0.zero.find(p => p.id === 'sum').rules, K: P0.zero.find(p => p.id === 'min').rules } };
function rulesOf(form, p, kind) { const e = [ruleN(p), ruleS(p)]; return form === 'n' ? [e[0]] : form === 's' ? [e[1]] : form === 'e' ? e : form[0] === 'n' ? [e[0]].concat(OLD[kind][form[1]]) : e.concat(OLD[kind][form[1]]); }
module.exports = { LINES, AS, params, rulesOf, OLD, ruleN, ruleS };
if (require.main === module) {
  const [gk, part] = process.argv.slice(2), kind = gk.replace(/2$/, ''), [a, b] = part.split('/').map(Number), seeds = X.SETS.tuning.filter((_, i) => i % b === a), PS = params(gk), old = OLD[kind];
  const forms = kind === 'err' ? ['n', 's', 'e', 'eS', 'eH'] : ['n', 'e', 'nH', 'nK'], hard = {}, tidy = {}; const blank = () => forms.map(() => PS.map(() => ({ n: 0, e: [0, 0, 0], miss: 0, fa: {}, sg: [0, 0] }))); const T = { tidy: blank(), hard: blank() }; const t0 = Date.now(); let k = 0;
  const add = (acc, d, iv, cell) => { const s = R.score(d.sc, iv); if (d.role === 'trouble') { const c = d.sc.incidents[0], f = s.first[0]; acc.n++; if (f < 0) acc.miss++; else [60, 30, 20].forEach((t, z) => { acc.e[z] += X.early(f, c, t); }); } else if (d.role === 'surge') { acc.sg[0] += s.fa; acc.sg[1]++; } else { const z = acc.fa[cell] = acc.fa[cell] || [0, 0]; z[0] += s.fa; z[1]++; } };
  const go = (it, tag) => { for (const d of it) { const cell = [d.share || '', d.type, d.lv, d.regime.id + (tag === 'hard' ? '~' + d.b.story : '')].join('|'), o = {}; Object.keys(old).forEach(q => { o[q] = R.fireAll(d, old[q]); }); let last = '', cn, cs;
    PS.forEach((p, i) => { const key = [p.A, p.line, p.z, p.k, p.y, p.B, p.N].join('|'); if (key !== last) { last = key; d.memo && Object.keys(d.memo).forEach(q => { if (q[0] === 'c' && q[1] === '|') delete d.memo[q]; }); cn = X.counts(d, Object.assign({ src: 'n' }, p)); cs = p.line === 'f' && kind === 'zero' ? null : X.counts(d, Object.assign({ src: 's' }, p)); }
      const n = R.merge(X.runsGe(cn, p.m)), s = cs ? R.merge(X.runsGe(cs, p.m)) : n, e = R.union(n, s); forms.forEach((f, z) => add(T[tag][z][i], d, f === 'n' ? n : f === 's' ? s : f === 'e' ? e : R.union(f[0] === 'n' ? n : e, o[f[1]]), cell)); });
    d.memo = null; if (++k % 50 === 0) console.log(kind, part, k, ((Date.now() - t0) / 1000).toFixed(0) + 's'); } };
  go(L.data(kind, seeds, L.RG4), 'tidy'); if (kind === 'zero') ['nightly', 'busier', 'clumpy', 'dirty'].forEach(story => go(L.data(kind, seeds, [L.RG[0]], { story }), 'hard'));
  X.save(`results-grid-${gk}-${a}.json`, { kind, seeds, forms, T }); console.log('done', k, ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
