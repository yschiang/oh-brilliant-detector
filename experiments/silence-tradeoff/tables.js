/* 從結果檔產生報告的表。REPORT.md 裡 <!-- 表:名字 --> 到 <!-- /表 --> 之間都由這裡寫，不手改。--tables 會多印每一批的明細（名字帶「每批」的，不進報告） */
'use strict';
const fs = require('fs'), path = require('path'), unInf = (k, v) => v === 'Infinity' ? Infinity : v, load = n => JSON.parse(fs.readFileSync(path.join(__dirname, n), 'utf8'), unInf);
const F = load('results-frontier.json'), R = load('results-readout.json'), SETS = ['tuning', 'acceptance', 'confirm', 'fresh'], LATE = SETS.slice(1), J = JSON.stringify, sum = a => a.reduce((s, v) => s + v, 0);
const TYPE = ['每天差不多', '24 小時', '週末七成', '半夜沒量', '批次'], ATT = ['突然歸零', '慢慢掉到零', '只掉一部分', '斷斷續續'], LV = [['好抓', '普通', '刁鑽'], ['30 分', '2 時', '6 時'], ['剩 30%', '剩 50%', '剩 70%'], ['停 12 分', '停 8 分', '停 5 分']];
const BUCKET = { global: '全週一個數字', hod: '分 24 格', how: '分 168 格', mix: '24 格 + 每週例外' }, BASE = { d1: '昨天', w1: '上週' };
const say = r => [r.t && (r.t.D ? `連續 ${r.t.D} 分鐘一筆都沒有就叫` : `安靜超過平常最久的 ${r.t.k} 倍就叫，最少等 ${r.t.dMin} 分（${BUCKET[r.t.bucket]}）`), r.l && `最近 ${r.l.W} 分的量不到${r.l.base === 'med3' ? '平常' : BASE[r.l.base]}的 ${Math.round(r.l.r * 100)}%，撐 ${r.l.F} 分就叫`].filter(Boolean).join('；或') || '沒有規則';
const n2 = v => v === null ? '—' : v.toFixed(2).replace('-', '−'), mm = v => v === null ? '—' : v === Infinity ? '沒叫' : String(v), arrow = (x, f) => SETS.map(s => f(x[s])).join(' → '), table = (h, rows) => [`| ${h.join(' | ')} |`, '|' + h.map(() => '---').join('|') + '|', ...rows.map(r => `| ${r.join(' | ')} |`)].join('\n');
const find = rule => R.rows.find(r => J(r.rule) === J(rule)), fail = x => x.reset === null || x.reset > 30;

/* 編號：每一類裡，先排沒有假日表那條線（誤報少到多），再排只出現在有假日表那條線的 */
const PRE = { D1: '手', D2: '週', D3: '段', D4: '低', D5: '合' }, tag = new Map(), fam = {}, lines = {};
Object.keys(PRE).forEach(f => { fam[f] = []; ['fa', 'faH'].forEach(v => { const l = F.lines[f + '|' + v]; lines[f + '|' + v] = l.report.map(c => { const rule = l.line.find(p => p.c === c).rule, k = J(rule); if (!tag.has(k)) { fam[f].push(find(rule)); tag.set(k, PRE[f] + fam[f].length); } return find(rule); }); }); });
const OLDNAME = { '建議的靜音計時': '舊建議，靜音計時', D4: '舊 D4，比平常低', D5: '舊 D5，計時加比平常低', 'D4+假日表': '舊 D4（假日表版）', 'D5+假日表': '舊 D5（假日表版）' };
const olds = R.extra.map((k, i) => { const r = find(R.old[k]), t = tag.get(J(r.rule)); return { r, id: '舊' + (i + 1), same: t, name: OLDNAME[k] }; });
const id = r => tag.get(J(r.rule)), T = {};
const sameAll = ['fa', 'faH'].every(v => J(F.lines['D5|' + v].line.map(p => p.rule)) === J(F.lines['all|' + v].line.map(p => p.rule)));

/* 取捨線 */
const KEY = { fa: ['fa', '誤報'], faH: ['faH', '誤報'] };
const front = (rows, v) => table(['點', '規則', '及時抓到（共 960）', '誤報，最差', '誤報，平均'], rows.map(({ r, n }) => [n, say(r.rule), arrow(r, x => x.ok), arrow(r, x => n2(x[v])), arrow(r, x => n2(x[v === 'fa' ? 'faMean' : 'faHMean']))]));
const swap = (rows, v) => rows.slice(1).map((b, i) => { const a = rows[i], d = s => [b[s].ok - a[s].ok, b[s][v] - a[s][v]], [e, f] = d('tuning'); return `- ${id(a)} → ${id(b)}：多 ${n2(f)} 次誤報，多抓 ${e} 件，每多 1 次換 ${(e / f).toFixed(0)} 件。後三批：` + LATE.map(s => { const [x, y] = d(s); return `${n2(y)} 次、${String(x).replace('-', '−')} 件`; }).join('；'); }).join('\n');
Object.keys(PRE).forEach(f => ['fa', 'faH'].forEach(v => { const l = lines[f + '|' + v], nm = f + (v === 'fa' ? '-沒有假日表' : '-有假日表'); T[nm] = front(l.map(r => ({ r, n: id(r) })), v); T[nm + '-交換'] = swap(l, v); }));
T['舊-沒有假日表'] = front(olds.map(o => ({ r: o.r, n: `${o.id}${o.same ? `（= ${o.same}）` : ''}<br>${o.name}` })), 'fa'); T['舊-有假日表'] = front(olds.map(o => ({ r: o.r, n: o.id })), 'faH');

/* 每一列的細節：後三批合計 */
const QN = { lows: '半夜特別安靜', maint: '固定維修', blip: '掉到零自己好', holiday: '放假一天', normal: '完全正常' }, where = (w, v) => { if (!v) return '沒有'; const [pf, q] = w.split('|'); return TYPE[R.profiles.indexOf(pf)] + '的' + QN[q]; };
const groups = { D5: fam.D5.map(r => ({ r, n: id(r) })).concat(olds.filter(o => !o.same).map(o => ({ r: o.r, n: o.id }))), D4: fam.D4, D3: fam.D3, D2: fam.D2, D1: fam.D1 }; Object.keys(groups).forEach(f => { if (f !== 'D5') groups[f] = groups[f].map(r => ({ r, n: id(r) })); });
const late = f => r => sum(LATE.map(s => f(r[s]))), avg = f => r => sum(LATE.map(s => f(r[s]))) / 3;
const BLIND = 0.1; // 「幾乎抓不到」= 後三批合計不到一成。只是列表用的寫法，不是過關線
function blind(r, vs) { // 同一組型態的強度併在一起寫
  const o = []; let nz = 0, nn = 0;
  ATT.forEach((a, A) => { const by = new Map(); vs.forEach(v => { const ps = TYPE.map((_, p) => p).filter(p => { const k = late(x => x.cell[A][v][p])(r), n = late(x => x.nCell[A][v][p])(r); if (k === 0) nz++; else if (k <= n * BLIND) nn++; return k <= n * BLIND; }); if (ps.length) { const key = ps.join(); by.set(key, (by.get(key) || []).concat(v)); } });
    by.forEach((v, key) => { const ps = key.split(',').map(Number), ks = v.flatMap(q => ps.map(p => late(x => x.cell[A][q][p])(r))), lo = Math.min(...ks), hi = Math.max(...ks); o.push(`${a}（${v.map(q => LV[A][q]).join('、')}）：${ps.length === 5 ? '五種都是' : ps.map(p => TYPE[p]).join('、')} ${lo === hi ? lo : lo + '–' + hi}/72`); }); });
  return { text: o.join('<br>') || '沒有', nz, nn };
}
Object.entries(groups).forEach(([f, rows]) => {
  T[f + '-攻擊'] = table(['點', ...ATT.flatMap((a, A) => LV[A].map((l, v) => (v ? '' : a + '：') + l + (v === 2 ? '*' : '')))], rows.map(({ r, n }) => [n, ...ATT.flatMap((_, A) => [0, 1, 2].map(v => late(x => x.byAttack[A][v])(r)))]));
  T[f + '-型態抓到'] = table(['點', ...TYPE], rows.map(({ r, n }) => [n, ...TYPE.map((_, p) => late(x => x.byType[p])(r))]));
  T[f + '-型態誤報'] = table(['點', ...TYPE, '最差的是哪一題（新資料），沒有／有假日表'], rows.map(({ r, n }) => [n, ...TYPE.map((_, p) => `${n2(avg(x => x.faType[p])(r))}／${n2(avg(x => x.faHType[p])(r))}`), `${where(r.fresh.faWhere, r.fresh.fa)}／${where(r.fresh.faHWhere, r.fresh.faH)}`]));
  T[f + '-反應'] = table(['點', '一半的事故幾分內叫（中位）', '最慢一成', '只看突然歸零（普通），中位／最慢一成，新資料', '解除（分）'], rows.map(({ r, n }) => [n, arrow(r, x => mm(x.med)), arrow(r, x => mm(x.p90)), r.fresh.detAttack[0][1].map(mm).join('／'), arrow(r, x => (fail(x) ? '**' + mm(x.reset) + '**' : mm(x.reset)))]));
  T[f + '-盲區'] = table(['點', '好抓和普通，幾乎抓不到的格子', '刁鑽，幾乎抓不到的格子'], rows.map(({ r, n }) => [n, blind(r, [0, 1]).text, blind(r, [2]).text]));
  T[f + '-碰巧'] = table(['點', '碰巧（共 960）', '其中算進及時抓到的', '刁鑽碰巧（共 480）', '開始時早就亮著（共 1440）'], rows.map(({ r, n }) => [n, arrow(r, x => x.chance.must), arrow(r, x => x.chance.mustInCaught), arrow(r, x => x.chance.hard), arrow(r, x => x.lit.must + x.lit.hard)]));
  T[f + '-維修和正常'] = table(['點', '刁鑽抓到（共 480）', '臨時維修，60 分內叫（共 120）', '完全正常，誤報，最差型態', '完全正常，不算批次', '放假那一題，14 天共亮幾小時（新資料，五種平均）'], rows.map(({ r, n }) => [n, arrow(r, x => x.okHard), arrow(r, x => x.surprise.in60), arrow(r, x => n2(Math.max(...x.faNormal))), arrow(r, x => n2(Math.max(...x.faNormal.slice(0, 4)))), (sum(r.fresh.alarmMin.map(a => a[R.quiet.indexOf('holiday|1')])) / 5 / 60).toFixed(1)]));
  T[f + '-每批攻擊（不進報告）'] = table(['點', ...ATT.flatMap((a, A) => LV[A].map(l => a + ' ' + l))], rows.map(({ r, n }) => [n, ...ATT.flatMap((_, A) => [0, 1, 2].map(v => arrow(r, x => x.byAttack[A][v])))]));
  T[f + '-每批型態（不進報告）'] = table(['點', ...TYPE], rows.map(({ r, n }) => [n, ...TYPE.map((_, p) => `${arrow(r, x => x.byType[p])}／誤報 ${arrow(r, x => n2(x.faType[p]))}／有假日表 ${arrow(r, x => n2(x.faHType[p]))}`)]));
});

/* 後三批都被別的列贏過：每一批都兩樣不輸、至少一樣贏，而且贏的那列每一批解除都過 */
const every = [...Object.values(fam).flat().map(r => ({ r, n: id(r) })), ...olds.filter(o => !o.same).map(o => ({ r: o.r, n: o.id }))];
const beats = (a, b, v) => LATE.every(s => a[s].ok >= b[s].ok && a[s][v] <= b[s][v] + 1e-9 && (a[s].ok > b[s].ok || a[s][v] < b[s][v] - 1e-9) && !fail(a[s]));
['fa', 'faH'].forEach(v => { const own = new Set([...Object.keys(PRE).flatMap(f => lines[f + '|' + v]).map(id), ...olds.map(o => o.same || o.id)]); T[v === 'fa' ? '被贏過-沒有假日表' : '被贏過-有假日表'] = table(['被贏過', '贏它的'], every.filter(b => own.has(b.n)).map(b => [b.n, every.filter(a => a !== b && beats(a.r, b.r, v)).map(a => a.n)]).filter(x => x[1].length).map(([a, b]) => [a, b.length > 6 ? b.slice(0, 6).join('、') + ` 等 ${b.length} 列` : b.join('、')])); });
T['解除沒過'] = every.flatMap(({ r, n }) => SETS.filter(s => fail(r[s])).map(s => `- ${n}：${{ tuning: '調參', acceptance: '驗收', confirm: '加驗', fresh: '新資料' }[s]} ${mm(r[s].reset)} 分`)).join('\n') || '- 沒有';

/* 新資料和調參差最多的 */
const gap = every.map(({ r, n }) => ({ n, ok: r.fresh.ok - r.tuning.ok, fa: r.fresh.fa - r.tuning.fa, faH: r.fresh.faH - r.tuning.faH, r }));
T['落差'] = table(['點', '及時抓到', '誤報，沒有假日表', '誤報，有假日表'], [...new Set([...gap].sort((a, b) => a.ok - b.ok).slice(0, 5).concat([...gap].filter(g => g.r.tuning.fa < 10).sort((a, b) => b.fa - a.fa).slice(0, 5)))].map(g => [g.n, arrow(g.r, x => x.ok), arrow(g.r, x => n2(x.fa)), arrow(g.r, x => n2(x.faH))]));

/* 格子 */
const PN = { D: '手訂分鐘數', k: '安全倍數', dMin: '最少等幾分', W: '看最近幾分', r: '不到平常的幾倍', F: '撐幾分' };
T['格子'] = table(['參數', '上次的格子', '這次多加的'], Object.keys(PN).map(p => [PN[p], F.baseGrid[p].join('、'), F.grid[p].filter(x => !F.baseGrid[p].includes(x)).join('、') || '沒加'])) + `\n\n一共試 ${sum(Object.values(F.tried)).toLocaleString('en-US')} 組，解除有過的 ${F.passedS3.all.toLocaleString('en-US')} 組。`;
T['格子-踩邊'] = F.rounds.map((r, i) => r.moves.length ? `- 第 ${i + 1} 輪（${r.candidates.toLocaleString('en-US')} 組）踩邊，放寬：${r.moves.map(m => `${PN[m.p]}加 ${m.add}（${[...new Set(m.lines.map(l => l.split('|')[0]))].filter(x => x !== 'all').map(x => PRE[x]).join('、')}）`).join('；')}。` : `- 第 ${i + 1} 輪（${r.candidates.toLocaleString('en-US')} 組）還踩在邊上、沒再放寬：${r.stuck.map(m => `${PN[m.p]} ${m.side}`).join('；')}。`).join('\n');
const cells = Object.entries(F.bestPerCell); T['每格極限'] = `過得了解除線的 ${F.passedS3.all.toLocaleString('en-US')} 組裡，每一格單獨挑，最少也有一組能抓到 ${Math.min(...cells.map(([, c]) => c.best))}/24。`;
T['格子-批次剩一半'] = table(['要抓到「剩 50%」（共 24）', '最多幾件', '那一組的誤報'], F.seeds && R.profiles.map((pf, p) => { const c = F.bestPerCell['partial|1|' + pf]; return [TYPE[p], c.best, n2(c.fa)]; }));
T['對帳'] = fs.existsSync(path.join(__dirname, 'results-check.json')) ? table(['比什麼', '比了幾個數', '不一致'], Object.entries(load('results-check.json')).filter(([k]) => k !== 'samples').map(([k, x]) => [k, x.compared.toLocaleString('en-US'), x.mismatched])) : '還沒跑 --check。';

const W = load('results-swap-tuning.json'); T['換計時'] = table(['比平常低那條', '配的靜音計時', '及時抓到', '誤報，最差', '平常的系統，誤報', '突然歸零（普通），中位／最慢一成'], W.map(w => ['低' + w.pair, w.rule.t ? `最少等 ${w.rule.t.dMin} 分` : '沒有', w.ok, n2(w.fa), `${n2(Math.min(...w.faType.slice(0, 3)))}–${n2(Math.max(...w.faType.slice(0, 3)))}`, w.zero.map(mm).join('／')]));

module.exports = write => {
  if (!sameAll) console.error('注意：全部合起來的線和「計時加比平常低」的線不一樣了，報告的寫法要改');
  if (!write) { Object.entries(T).forEach(([k, v]) => console.log(`\n### ${k}\n\n${v}`)); return; }
  const f = path.join(__dirname, 'REPORT.md'); let s = fs.readFileSync(f, 'utf8'); const used = [...s.matchAll(/<!-- 表:(.+?) -->/g)].map(m => m[1]), miss = used.filter(k => T[k] === undefined); if (miss.length) throw new Error('沒有這張表：' + miss.join('、'));
  used.forEach(k => { const a = `<!-- 表:${k} -->`, i = s.indexOf(a) + a.length, j = s.indexOf('<!-- /表 -->', i); s = s.slice(0, i) + '\n' + T[k] + '\n' + s.slice(j); }); fs.writeFileSync(f, s); console.log(`寫了 ${used.length} 張表`);
};
