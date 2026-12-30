'use strict'; // node picks.js：只看調參種子的成績，挑出要考的點，寫進 picks.json。之後不再改
const fs = require('fs'), path = require('path'), L = require('./lib.js'), R = require('./rules.js'), G = require('./grid.js'), M = require('./matrix.js');
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
function choose() {
  const E1 = load('results-candidates-err.json'), Z1 = load('results-candidates-zero.json'), MT = load('results-matrix-tuning.json').rows, out = { err: [], zero: [], limit: {} };
  const table = (D, f) => { const by = {}; Object.entries(D.rows).forEach(([k, c]) => { const r = D.rules[k]; (by[r.form] = by[r.form] || []).push({ k, r, t: G.sum(c, f) }); }); return by; }, tidy = k => !k[4].includes('~');
  const errT = table(E1, tidy), add = (l, id, name, p, x) => { if (p) l.push(Object.assign({ id, name, rules: p.r.rules, tuned: p.t }, x || {})); };
  // 平常就有：每一種形式兩點。a = 誤報 1 次以下最好的，b = 4 次以下最好的（只看整齊版。難題只拿來考，不拿來挑）
  out.err.push({ id: 'base', name: '固定門檻：過去最高的 1.2 倍', rules: [M.HM] }, { id: 'asis', name: '新做法的 Latency 規則，參數不動', rules: R.fit(L.merged.latency, 'latency', null) });
  const names = { cr: '數量，幾倍', cs: '數量，幾個 sigma', wq: '數量，比歷史高點', rr: '比例，幾倍', rs: '比例，幾個 sigma', sq: '比例，比歷史高點', fs: '比例，固定的線', 'cs+rs': '數量或比例，都用 sigma', 'wq+rs': '數量比歷史高點，或比例用 sigma', 'wq+cs': '數量，歷史高點或 sigma', 'wq+sq': '數量或比例，都比歷史高點' };
  Object.keys(names).forEach(f => [['a', 1], ['b', 4]].forEach(([s, cap]) => add(out.err, f + '-' + s, names[f], G.pick(errT[f], cap))));
  out.err.forEach(p => { if (['wq+sq-a', 'cs+rs-a', 'asis', 'base', 'wq-a'].includes(p.id)) p.mid = true; if (/^(wq|sq|cs|rs|wq\+sq|cs\+rs|wq\+rs|wq\+cs)-/.test(p.id)) p.prom = true; if (p.id === 'wq+sq-a') p.show = true; });
  const zT = table(Z1, tidy), zA = table(Z1), noQ = zT.me.filter(r => !r.r.rules[0].params.Q), z = out.zero;
  z.push({ id: 'zbase', name: '固定門檻：過去最高的 1.2 倍', rules: [M.HM] }, { id: 'zasis', name: '新做法的 Latency 規則，參數不動', rules: R.fit(L.merged.latency, 'latency', null) }, { id: 'zratio', name: '新做法的 Memory 規則（幾倍），參數不動', rules: R.fit(L.merged.memory, 'memory', null) });
  add(z, 'sum', '一段時間的總數，比歷史高點', G.pick(zT.wq, 1)); add(z, 'sumH', '一段時間的總數，連難題一起挑', G.pick(zA.wq, 2)); add(z, 'min', '有錯的分鐘數，固定幾分鐘', G.pick(noQ, 1)); add(z, 'minQ', '有錯的分鐘數，也要超過歷史高點', G.pick(zT.me.filter(r => r.r.rules[0].params.Q), 1)); add(z, 'share', '錯誤 ÷ 請求，比歷史高點', G.pick(zT.sq, 1)); add(z, 'sum+min', '總數或分鐘數，任一條', G.pick(zT['wq+me'], 1)); add(z, 'sum+minH', '總數或分鐘數，連難題一起挑', G.pick(zA['wq+me'], 2)); add(z, 'min+share', '分鐘數或比例，連難題一起挑', G.pick(zA['me+sq'], 2));
  { const m = z.find(p => p.id === 'min').rules, s = z.find(p => p.id === 'sum').rules; z.push({ id: 'fixmin+sum', name: '固定幾分鐘，或總數比歷史高點', rules: m.concat(s), mid: true }); }
  z.forEach(p => { p.prom = !/^z/.test(p.id); if (p.id === 'fixmin+sum') p.show = true; });
  // 有極限的三種：現在的做法、照形狀套、同樣形式重調、任何形式重調
  const FORMS = { disk: ['ratio'], conns: ['height'], lag: ['line', 'ratio', 'valley', 'line+ratio', 'line+valley', 'ratio+valley', 'line+ratio+valley'] }, HOME = { disk: 'memory', conns: 'cpu', lag: 'queue' };
  Object.keys(FORMS).forEach(k => { const D = load(`results-candidates-${k}.json`), by = table(D), S = M.sets(k), cap = G.sum(MT[k]['asis:' + HOME[k]]).faWorst, own = [{ k: 'asis', r: { rules: S['asis:' + HOME[k]] }, t: G.sum(MT[k]['asis:' + HOME[k]]) }], same = FORMS[k].flatMap(f => by[f]).concat(own), any = Object.values(by).flat().concat(own), l = out.limit[k] = [{ id: 'base', name: '現在的做法', rules: S.baseline }, { id: 'asis', name: '照形狀套，參數不動', rules: S['asis:' + HOME[k]] }];
    add(l, 'same', '同樣形式重調，誤報不比照套多', G.pick(same, cap)); add(l, 'sameMax', '同樣形式重調，提早最多', G.pick(same, 1e9)); add(l, 'any', '任何形式重調，誤報不比照套多', G.pick(any, cap)); add(l, 'anyMax', '任何形式重調，提早最多', G.pick(any, 1e9)); });
  const f = id => out.err.find(p => p.id === id).rules; out.mix = { big: f('wq+sq-a'), small: z.find(p => p.id === 'fixmin+sum').rules }; return out;
}
module.exports = { choose };
if (require.main === module) { const P = choose(); fs.writeFileSync(path.join(__dirname, 'picks.json'), JSON.stringify(P, null, 1)); const s = l => l.forEach(p => console.log(p.id.padEnd(11), p.rules.map(R.keyOf).join(' | '), p.tuned ? `${p.tuned.early}/${p.tuned.n} 漏${p.tuned.miss} 誤報${p.tuned.faWorst} ${p.tuned.where} 平均${p.tuned.faMean}` : '')); s(P.err); s(P.zero); Object.entries(P.limit).forEach(([k, l]) => { console.log('#', k); s(l); }); }
