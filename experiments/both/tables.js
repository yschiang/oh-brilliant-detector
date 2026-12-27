/* 從結果檔產生報告的表。REPORT.md 裡 <!-- 表:名字 --> 到 <!-- /表 --> 之間都由這裡寫，不手改。 */
'use strict';
const fs = require('fs'), path = require('path'), L = require('./lib.js'), { NOISE } = require('./sweep.js'), SETN = process.env.BOTH_SETS ? process.env.BOTH_SETS.split(',') : L.SETN, REG = L.RG.map(r => r.name), LIMIT = { latency: 30, cpu: 92, queue: 5000 };
const num = (v, d = 0) => v === null || v === undefined ? '—' : v === Infinity ? '沒叫' : v === -Infinity ? '有漏' : v.toFixed(d).replace('-', '−'), n2 = v => num(Math.round(v * 1000) / 1000 + 1e-9, 2), arrow = l => new Set(l.map(String)).size === 1 ? `${l[0]}（都一樣）` : l.join(' → '), sum = l => l.reduce((a, b) => a + b, 0);
const hold = f => f ? `撐 ${f} 分鐘` : '一超過就叫', gate = (j, l) => j ? `；${l} 分內跳過 ${j} 倍的不算` : '', avg = w => w > 1 ? `（${w} 分平均）` : '';
const SAY = { static: p => `高過 ${p.thr}、${hold(p.forMin)}`, ratio_base: p => `平常的 ${p.ratio} 倍、${hold(p.forMin)}`, floor_rise: p => `${p.winMin} 分鐘谷底抬高 ${p.rise}、${hold(p.forMin)}`,
  ratio_nojump: p => `平常的 ${p.ratio} 倍${avg(p.winMin)}、${hold(p.forMin)}${gate(p.jump, p.lookMin)}`, ratio_height: p => `平常的 ${p.ratio} 倍、也高過 ${p.height}${avg(p.winMin)}、${hold(p.forMin)}；低於 ${p.clear} 倍才解除`,
  sigma_above: p => `高出 ${p.h} 個 sigma${avg(p.win)}、${hold(p.forMin)}${gate(p.jump, p.look)}${p.height ? `；也要高過 ${p.height}（${p.hw} 分平均）` : ''}${p.clear ? `；低於平常 ${p.clear} 倍才解除` : ''}` };
const say = rules => rules.map(r => `${r.method === 'sigma_above' ? '**sigma** ' : ''}${SAY[r.method](r.params)}`).join('；**或** ') || '只有保底';
const KN = { slow: '慢', fast: '快', step: '先跳一階', creep: '慢慢爬', medium: '中', quick: '快' }, kn = k => k.replace(/[a-z]+$/, x => KN[x] || x);
const cellSum = s => s.cells.map(sum);
/* 一項一項跟現在比。hard = 真的比較差；soft = 差在誤差內 */
function versus(F, s, cur) {
  const hard = [], soft = []; if (!s.pass) hard.push('不合格' + (s.missed ? `（漏 ${s.missed} 件）` : `（${s.failsBy.map((f, i) => f && REG[i] + ' ' + f).filter(Boolean).join('、')}）`));
  if (s.early <= cur.early) (cur.early - s.early <= NOISE.cell ? soft : hard).push(`提早 ${s.early}，現在 ${cur.early}`);
  [['fa', '誤報最差型態'], ['faBase', '誤報基準型態']].forEach(([k, n]) => { const d = s[k] - cur[k]; if (d > 1e-4) (d <= NOISE.fa ? soft : hard).push(`${n} ${n2(s[k])}，現在 ${n2(cur[k])}`); });
  if (s.reset > cur.reset) (s.reset - cur.reset <= 0 ? soft : hard).push(`解除 ${s.reset} 分，現在 ${cur.reset} 分`);
  const a = cellSum(s), b = cellSum(cur); a.forEach((v, k) => { if (v < b[k] - NOISE.cell) hard.push(`「${kn(F.cells[k])}」${v}，現在 ${b[k]}（共 ${F.cellN[k]}）`); });
  s.cells.forEach((c, k) => c.forEach((v, r) => { const n = F.cellN[k] / 7; if (v <= 0.1 * n && cur.cells[k][r] - v > NOISE.cell && a[k] >= b[k] - NOISE.cell) hard.push(`「${kn(F.cells[k])}」在${REG[r]}幾乎歸零：${v}，現在 ${cur.cells[k][r]}`); }));
  return { hard, soft };
}
/* 拿來比的那一條線，不管那一點在這批資料合不合格都算進去（對「一起用」比較不利） */
const bestAt = (l, fa) => { const q = l.filter(s => s.fa <= fa + 1e-4).map(s => s.early); return q.length ? Math.max(...q) : null; }, cheapAt = (l, e) => { const q = l.filter(s => s.early >= e).map(s => s.fa); return q.length ? Math.min(...q) : null; };
function group(m) {
  const { load, reportRows, isBoth } = require('./run.js'), F = load(`results-frontier-${m}.json`), R = load(`results-readout-${m}.json`), X = load(`results-extra-${m}.json`), out = {}, rep = reportRows(F), at = (id, s) => R.sets[s][id], cur = s => at(F.current, s), three = (id, f) => arrow(SETN.map(s => f(at(id, s)))), xi = id => X.ids.indexOf(id), gi = id => X.gapIds.indexOf(id), br = (s, id) => X.breakdown[s][xi(id)];
  const N = sum(F.cellN.slice(0, F.nKinds)), name = r => (r.tag === '現在' ? '**現在**' : r.tag) + (r.also.length ? `（＝${r.also.join('、')}）` : ''), tagOf = id => { const r = rep.find(q => q.id === id); return r ? r.tag : id; }, both = rep.filter(r => isBoth(r.id)), curRow = rep.find(r => r.id === F.current), withCur = l => l.includes(curRow) ? l : l.concat([curRow]), ids = l => l.map(i => rep.find(r => r.id === i));
  const T = (head, rows) => ['| ' + head.join(' | ') + ' |', '|' + head.map(() => '---|').join(''), ...rows.map(r => '| ' + r.join(' | ') + ' |')].join('\n');
  const lineT = l => T(['點', `提早抓到（共 ${N}）`, '誤報，最差型態', '誤報，基準', `最差型態提早（共 ${N / 7}）`, '合格'], l.map(r => [name(r), three(r.id, s => s.early), three(r.id, s => n2(s.fa)), three(r.id, s => n2(s.faBase)), three(r.id, s => s.worst), SETN.every(s => at(r.id, s).pass) ? '都合格' : three(r.id, s => s.pass ? '過' : '沒過')]));
  const G = { '一起用': ids(F.lines.both.earlyReport), '每項不差': ids(F.lines.good.earlyReport), '一起用最差型態': ids(F.lines.both.worstReport), '家族': ids(F.lines.family.earlyReport), 'sigma': ids(F.lines.sigma.earlyReport) };
  Object.entries(G).forEach(([k, l]) => { out[`${m}-${k}`] = l.length ? lineT(k === '家族' ? withCur(l) : l) : '沒有。'; }); out[m + '-現在'] = lineT([curRow]);
  out[m + '-規則'] = T(['點', '規則（保底都有，不寫）'], rep.map(r => [name(r), say(r.rules)]));
  // 三條線互比：同樣或更少的誤報，最多抓幾件
  const lineS = (g, s) => F.lines[g].early.map(i => at(i, s)); out[m + '-互比'] = T(['點', '提早：一起用／家族最多／只有 sigma 最多（誤報都不比它多）', '誤報：一起用／家族最少／只有 sigma 最少（提早都不比它少）'], G['一起用'].map(r => [name(r), SETN.map(s => { const c = at(r.id, s), b = g => { const v = bestAt(lineS(g, s), c.fa); return v === null ? '無' : v; }; return `${c.early}／${b('family')}／${b('sigma')}`; }).join(' → '), SETN.map(s => { const c = at(r.id, s), b = g => { const v = cheapAt(lineS(g, s), c.early); return v === null ? '到不了' : n2(v); }; return `${n2(c.fa)}／${b('family')}／${b('sigma')}`; }).join(' → ')]));
  const gainRow = (g, h) => SETN.map(s => { const l = lineS(h, s); let w = null; lineS(g, s).filter(c => c.pass).forEach(c => { const b = bestAt(l, c.fa); if (b !== null && (w === null || c.early - b > w)) w = c.early - b; }); return w === null ? '—' : (w > 0 ? '+' : '') + num(w); }).join(' → ');
  out[m + '-贏多少'] = T(['誰比誰', '誤報一樣或更少時，最多多抓幾件'], [['一起用 比 家族', 'both', 'family'], ['一起用 比 只有 sigma', 'both', 'sigma'], ['只有 sigma 比 家族', 'sigma', 'family']].map(([n, a, b]) => [n, gainRow(a, b)]));
  // 每一項都不比現在差
  const V = (id, s) => versus(F, at(id, s), cur(s)), mark = v => !v.hard.length && !v.soft.length ? '✓' : v.hard.length ? '✗' : '△', cand = rep.filter(r => r.id !== F.current);
  out[m + '-判定'] = T(['點'].concat(SETN.map(s => L.SETS[s].name)), cand.map(r => [name(r)].concat(SETN.map(s => mark(V(r.id, s)))))); const why = cand.filter(r => isBoth(r.id)).flatMap(r => { const l = SETN.flatMap(s => { const v = V(r.id, s), t = v.hard.concat(v.soft.map(x => x + '（誤差內）')); return t.length ? [`${L.SETS[s].name}：${t.join('；')}`] : []; }); return l.length ? [[name(r), l.join('。')]] : []; }); out[m + '-哪一項差'] = why.length ? T(['點', '哪一項比現在差'], why) : '沒有。';
  const allOk = cand.filter(r => SETN.every(s => !V(r.id, s).hard.length)), strict = allOk.filter(r => SETN.every(s => mark(V(r.id, s)) === '✓')); out[m + '-名單'] = [`- 四批都是每一項不比現在差：${strict.length ? strict.map(r => r.tag).join('、') : '沒有'}。`, `- 其中只差在誤差內的：${allOk.filter(r => !strict.includes(r)).map(r => r.tag).join('、') || '沒有'}。`, `- 每一批各自通過的（含只差在誤差內的）：${SETN.map(s => `${L.SETS[s].name} ${cand.filter(r => !V(r.id, s).hard.length).length} 個`).join('、')}（一共列了 ${cand.length} 個）。`].join('\n');
  // 盲點
  const cells = F.cells; out[m + '-盲點'] = T(['點'].concat(cells.map((k, i) => `${kn(k)}（${F.cellN[i]}）`)), rep.map(r => [name(r)].concat(cells.map((_, k) => SETN.map(s => sum(at(r.id, s).cells[k])).join('、')))));
  const missT = rep.flatMap(r => cells.map(k => [name(r), kn(k), SETN.map(s => br(s, r.id).cells[k].n - br(s, r.id).cells[k].caught)])).filter(x => x[2].some(Boolean)); out[m + '-漏抓'] = missT.length ? T(['點', '哪一種', '漏幾件'], missT.map(x => [x[0], x[1], x[2].join('、')])) : '每一種都有叫到，沒有漏。';
  const zero = r => { const all = [], some = []; cells.forEach((k, i) => { const n = F.cellN[i], e = REG.map((_, ri) => sum(SETN.map(s => at(r.id, s).cells[i][ri]))); if (sum(e) <= 0.1 * n * SETN.length) { all.push(`${kn(k)} ${sum(e)}/${n * SETN.length}`); return; } const z = REG.filter((_, ri) => e[ri] <= 0.1 * n / 7 * SETN.length); if (z.length) some.push(`${kn(k)}：在${z.join('、')}`); }); return all.concat(some).join('；') || '沒有'; }; out[m + '-近零'] = T(['點', '四批加起來，提早不到一成的格子'], rep.map(r => [name(r), zero(r)]));
  const lk = cells.slice(0, F.nKinds); out[m + '-提早幾分'] = T(['點'].concat(lk.map(k => kn(k))), withCur(both).map(r => [name(r)].concat(lk.map(k => SETN.map(s => num(br(s, r.id).cells[k].lead)).join('、')))));
  // 碰巧、解除
  out[m + '-碰巧'] = T(['點', '提早抓到', '拿掉事故也會叫'], rep.map(r => [name(r), three(r.id, s => s.early), arrow(SETN.map(s => br(s, r.id).luck))]));
  out[m + '-解除'] = T(['點', '最慢一成（最差型態）', '最久一次', '最久的在哪'], withCur(both).map(r => { const mx = SETN.map(s => Math.max(...br(s, r.id).reset.max)), w = mx.indexOf(Math.max(...mx)); return [name(r), arrow(SETN.map(s => Math.max(...br(s, r.id).reset.p90))), arrow(mx), `${L.SETS[SETN[w]].name}，${REG[br(SETN[w], r.id).reset.max.indexOf(mx[w])]}`]; }));
  out[m + '-解除細'] = T(['點'].concat(REG), withCur(both).map(r => [name(r)].concat(REG.map((_, ri) => SETN.map(s => `${br(s, r.id).reset.p90[ri]}/${br(s, r.id).reset.max[ri]}`).join('、')))));
  // 每一部分
  const PN = r => r.method === 'sigma_above' ? 'sigma' : r.method === 'static' ? '較低的固定線' : r.method === 'floor_rise' ? '看谷底' : '倍數'; const attackLoss = (r, k, s) => { const a = at(r.id, s), b = at(`${r.id}-${k}`, s), l = cells.map((c, i) => [c, sum(a.cells[i]) - sum(b.cells[i])]).slice(F.nKinds); return sum(l.map(x => x[1])); }; out[m + '-每一部分'] = T(['點', '拿掉哪一部分', '少抓幾件', '紅隊攻擊少抓幾件', '少幾次誤報'], both.flatMap(r => r.rules.map((q, k) => [name(r), PN(q), SETN.map(s => num(at(r.id, s).early - at(`${r.id}-${k}`, s).early)).join(' → '), SETN.map(s => num(attackLoss(r, k, s))).join(' → '), SETN.map(s => n2(at(r.id, s).fa - at(`${r.id}-${k}`, s).fa)).join(' → ')])));
  // 記憶
  const sw = X.memory.swing, kindsI = [...new Set(sw.map(o => o.kind))]; kindsI.forEach((k, j) => { const os = sw.filter(o => o.kind === k); out[`${m}-起伏後${j + 1}`] = `${k}，共 ${os[0].n} 件。每格：有起伏提早幾件／沒有起伏幾件（出事時已經亮著幾件）。\n\n` + T(['點'].concat(os.map(o => `隔 ${o.gapH} 小時`)), withCur(both).map(r => [name(r)].concat(os.map(o => { const q = o.rows[xi(r.id)]; return `${q.early}／${q.control}（${q.lit}）`; })))); });
  const sh = X.memory.shift; out[m + '-永久變高'] = T(['點'].concat(sh.map(o => `多 ${num(o.up * 100)}%：亮幾小時（叫幾次）`)), withCur(both).map(r => [name(r)].concat(sh.map(o => { const q = o.rows[xi(r.id)]; return q.ever ? `${num(q.litHours, 1)}（${q.episodes}）` : '沒叫'; }))));
  out[m + '-變高後出事'] = `變高 24 小時之後才出事，慢的和快的加起來共 ${sum(sh[0].incidents.map(q => q.n))} 件。每格：提早幾件／沒變高時幾件（出事時已經亮著幾件，其中有新告警幾件）。\n\n` + T(['點'].concat(sh.map(o => `多 ${num(o.up * 100)}%`)), withCur(both).map(r => [name(r)].concat(sh.map(o => { const a = k => sum(o.incidents.map(q => q.rows[xi(r.id)][k])); return `${a('early')}／${a('control')}（${a('lit')}，${a('litNew')}）`; }))));
  // 缺口
  ['base', 'noisy'].forEach(rid => { out[`${m}-缺口-${rid === 'base' ? '基準' : '雜訊'}`] = T(['點', '哪一部分', '缺 1 分：晚幾分', '缺 3 分', '缺 10 分', '少提早幾件（1、3、10 分）'], withCur(both).filter(r => gi(r.id) >= 0).flatMap(r => X.gaps[rid][gi(r.id)].parts.map(p => [name(r), p.name].concat([1, 3, 10].map(q => !p.before[q].n ? '沒叫過' : p.before[q].median === null ? '沒有再叫' : `${num(p.before[q].median)}（最多 ${num(p.before[q].max)}）`), [[1, 3, 10].map(q => p.before[q].lostEarly).join('、') + `（共 ${p.before[1].early}）`])))); });
  out[m + '-缺口-隨機'] = T(['點', '基準：提早（沒缺口）', '基準：誤報（沒缺口）', '雜訊 3 倍：提早（沒缺口）', '雜訊 3 倍：誤報（沒缺口）'], withCur(both).filter(r => gi(r.id) >= 0).map(r => [name(r)].concat(['base', 'noisy'].flatMap(q => { const a = X.gaps[q][gi(r.id)].ambient; return [`${a.early}（${a.earlyNoGap}）`, `${a.fa}（${a.faNoGap}）`]; }))));
  out[m + '-每種型態'] = T(['點'].concat(REG), rep.map(r => [name(r)].concat(REG.map((_, k) => SETN.map(s => at(r.id, s).earlyBy[k]).join('、') + '／' + SETN.map(s => n2(at(r.id, s).faBy[k])).join('、')))));
  const st = F.search; out[m + '-搜尋'] = `整個交叉格子 ${st.pairs.toLocaleString('en')} 組。精算 ${st.exact.toLocaleString('en')} 組。其他的，就算用最樂觀的估法也贏不了，所以沒算。剩下可能有影響卻沒算的：${st.notChecked} 組。`;
  out[m + '-一行'] = `| ${{ latency: 'Latency', cpu: 'CPU', queue: 'Queue 叫人層' }[m]} | ${gainRow('both', 'family')} | ${gainRow('both', 'sigma')} | ${strict.concat(allOk.filter(r => !strict.includes(r))).length} |`;
  return out;
}
module.exports = write => {
  const { load, reportRows, isBoth } = require('./run.js'), have = L.METRICS.filter(m => fs.existsSync(path.join(__dirname, `results-extra-${m}.json`))), T = Object.assign({}, ...have.map(group)); T['總表'] = ['| 指標 | 一起用 比 現在的家族：最多多抓幾件 | 一起用 比 只有 sigma | 四批都「每一項不比現在差」的有幾個 |', '|---|---|---|---|', ...have.map(m => T[m + '-一行'])].join('\n');
  T['搜尋'] = have.map(m => `- ${{ latency: 'Latency', cpu: 'CPU', queue: 'Queue' }[m]}：${T[m + '-搜尋']}`).join('\n');
  const { text, promql } = require('./promtool.js'), F = load('results-frontier-latency.json'), rows = reportRows(F).filter(r => isBoth(r.id)).map(r => Object.assign(r, { rules: [L.NET('latency')].concat(r.rules) })); T['規則文字'] = rows.map(r => `<details><summary>${r.tag}${r.also.length ? `（＝${r.also.join('、')}）` : ''}</summary>\n\n\`\`\`yaml\n${text(r.rules)}\`\`\`\n\n</details>`).join('\n\n');
  T['成本'] = ['| 點 | 要先存幾條線 | 幾條告警 | 每分鐘掃 3 天的有幾條 |', '|---|---|---|---|', ...rows.map(r => { const q = promql(r.rules); return `| ${r.tag} | ${q.rec.length} | ${q.alerts.length} | ${q.rec.filter(x => x.expr.includes('quantile_over_time')).length} |`; })].join('\n');
  if (fs.existsSync(path.join(__dirname, 'results-promtool.json'))) { const P = load('results-promtool.json'); T['promtool'] = !P.version ? '這台機器沒有 promtool，沒有查。' : `${P.version.split(' (')[0]}。語法：${P.checked.length} 份規則檔，${P.checked.filter(c => c.ok).length} 份通過。\n\n| 測試 | 考什麼 | 挖掉幾分鐘 | 每條告警各比幾分鐘 | 在叫的分鐘：保底、倍數、sigma | 不一樣 |\n|---|---|---|---|---|---|\n` + P.tests.map(t => `| ${t.tag} | ${t.what} | ${t.gapMin} | ${t.minutes} | ${t.firing.limit}、${t.firing.slow}、${t.firing.fast} | ${t.mismatched} |`).join('\n'); }
  if (!write) { Object.entries(T).forEach(([k, v]) => console.log(`\n### ${k}\n\n${v}`)); return; }
  const f = path.join(__dirname, 'REPORT.md'); let n = 0; const s = fs.readFileSync(f, 'utf8').replace(/<!-- 表:(\S+) -->[\s\S]*?<!-- \/表 -->/g, (_, k) => { if (!T[k]) throw new Error('沒有這張表：' + k); n++; return `<!-- 表:${k} -->\n${T[k]}\n<!-- /表 -->`; }); fs.writeFileSync(f, s); console.log('寫了', n, '張表');
};
Object.assign(module.exports, { group, say, versus });
