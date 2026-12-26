/* 從結果檔產生報告的表。REPORT.md 裡 <!-- 表:名字 --> 到 <!-- /表 --> 之間的內容都由這裡寫，不手改。 */
'use strict';
const fs = require('fs'), path = require('path'), unInf = (k, v) => v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v, load = n => JSON.parse(fs.readFileSync(path.join(__dirname, n), 'utf8'), unInf);
const SETN = ['tuning', 'acceptance', 'fresh'], REG = ['基準', '水位低 15%', '水位高 15%', '水位高 30%', '流量很平', '週末流量少', '雜訊 3 倍'];
const num = (v, d = 0) => v === null || v === undefined ? '—' : v === Infinity ? '沒叫' : v === -Infinity ? '有漏' : v.toFixed(d).replace('-', '−'), n2 = v => num(v, 2);
const hold = p => p.forMin ? `撐 ${p.forMin} 分鐘才叫` : '一超過就叫';
const SAY = {
  static: p => `超過 ${p.thr}、${hold(p)}`, slope: p => `最近 ${p.winMin} 分鐘每小時漲 ${p.perHour}、${hold(p)}`,
  ratio_base: p => `到平常的 ${p.ratio} 倍（${p.winMin} 分平均）、${hold(p)}`,
  ratio_nojump: p => `到平常的 ${p.ratio} 倍（${p.winMin} 分平均）、${hold(p)}；${p.lookMin} 分內一分鐘跳 ${p.jump} 倍的不算`,
  ratio_height: p => `到平常的 ${p.ratio} 倍而且高過 ${p.height}（${p.winMin} 分平均）、${hold(p)}；掉到 ${p.clear} 倍以下才解除`,
  floor_rise: p => `${p.winMin} 分鐘的谷底抬高 ${p.rise}、${hold(p)}`
};
const LIMIT = { latency: 30, cpu: 92, memory: 98, queue: 5000 }, say = (rules, g) => rules.filter(r => !(r.method === 'static' && r.params.forMin === 10 && r.params.thr === LIMIT[g])).map(r => SAY[r.method](r.params)).join('；') || '沒有別的規則';
const GRID = { winMin: '平均或回看幾分鐘', ratio: '到平常幾倍', jump: '一分鐘跳幾倍算瞬跳', lookMin: '回看幾分鐘有沒有瞬跳', forMin: '撐幾分鐘', height: '高過多少', clear: '掉到幾倍才解除', thr: '線', rise: '谷底抬高多少', perHour: '每小時漲多少' };
const NAME = { static: '較低的固定線（Strategy 1）', ratio_base: '偏離常態（Strategy 2）', ratio_nojump: '偏離常態，瞬間跳高的不算（Strategy 2）', ratio_height: '偏離加高度＋撐住與解除（Strategy 5+7）', slope: '看走勢（Strategy 3）', floor_rise: '看谷底（Strategy 4）' };
const three = (x, f) => SETN.map(s => f(x[s])).join(' → ');
function group(g) {
  const F = load(`results-frontier-${g}.json`), R = load(`results-readout-${g}.json`), nt = g === 'notify', E = nt ? '提早通知' : '提早抓到', A = nt ? '通知次數' : '誤報', cur = F.current.k;
  const rows = F.report.map((k, i) => Object.assign({ tag: 'ABCDEFGH'[i] + (k === cur ? '（現在）' : '') }, R.rows.find(r => r.k === k))), now = rows.find(r => r.k === cur) || Object.assign({ tag: '**現在**' }, R.rows.find(r => r.k === cur)), all = rows.includes(now) ? rows : rows.concat(now), N = now.tuning.total.n, each = now.tuning.total.nEach;
  const out = {};
  out[g] = [`| 點 | 規則 | ${E}（共 ${N}） | ${A}，最差型態 | ${A}，基準型態 |`, '|---|---|---|---|---|', ...all.map(r => `| ${r.tag}${r.k === F.nearest && r.k !== cur ? '（離現在最近）' : ''} | ${say(r.rules, F.group === 'notify' ? 'queue' : g)} | ${three(r, x => x.total.early)} | ${three(r, x => n2(x.total.fa))} | ${three(r, x => n2(x.total.faBase))} |`)].join('\n');
  const refs = Object.entries(R.refs).map(([k, x]) => Object.assign({ tag: { netOnly: '只有保底', baseline: '現在的做法', pageOnly: '沒有通知層' }[k] }, x)), det = refs.length ? all.concat(refs) : all;
  out[g + '-細節'] = [`| 點 | ${E}，最差型態（共 ${each}） | ` + (nt ? '只靠通知層提早' : ' 漏抓') + ' | 一開始就亮著 | 碰巧也會早 |' + (nt ? '' : ' 最慢一成早幾分 | 合格幾種 |'), '|---|---|---|---|---|' + (nt ? '' : '---|---|'),
    ...det.map(r => `| ${r.tag} | ${three(r, x => x.total.worstEarly)} | ${three(r, x => nt ? x.total.alone : x.total.missed)} | ${three(r, x => x.total.lit)} | ${three(r, x => x.total.luck)} |` + (nt ? '' : ` ${three(r, x => num(x.total.lead))} | ${three(r, x => x.total.nPass)} |`)), ...(refs.length ? ['', ...refs.map(r => `${r.tag}：${E}（共 ${N}）${three(r, x => x.total.early)}；${A}（最差型態）${three(r, x => n2(x.total.fa))}。`)] : [])].join('\n');
  const step = (a, b, s) => [a[s].total.early - b[s].total.early, a[s].total.fa - b[s].total.fa];
  out[g + '-交換'] = rows.length < 2 ? '線上只有一個點，沒有東西可以換。' : rows.slice(1).map((r, i) => { const a = r, b = rows[i], [e, f] = step(a, b, 'tuning'), t = s => { const [x, y] = step(a, b, s); return `${n2(y)} 次、${num(x)} 件`; }; return `- ${a.tag} → ${b.tag}：${A}少 ${n2(f)} 次，提早的少 ${e} 件。每省 1 次，少 ${num(e / f, 1)} 件。（驗收 ${t('acceptance')}；新資料 ${t('fresh')}）`; }).reverse().join('\n');
  const L = k => F.line.find(c => c.k === k), t = F.current.total, a = L(F.current.saferSameEarly), b = L(F.current.moreSameFa), d = c => `${say(c.rules, nt ? 'queue' : g)}（提早 ${c.total.early}、${A} ${n2(c.total.fa)}）`;
  out[g + '-現在'] = [`現在的設定（調參）：提早 ${t.early}/${t.n}、${A} ${n2(t.fa)}${nt ? '' : `、合格 ${t.nPass}/7 種`}。` + (t.nPass < F.poolPass ? '它不是七種都合格，所以不在這條線的候選裡。' : F.current.onLine ? '**在線上**：試過的裡面，沒有一組兩樣都不比它差、而且有一樣更好。' : '**不在線上**。'), ...(F.current.onLine ? [] : [a && `- 提早一樣多或更多，${A}最少的：${d(a)}`, b && `- ${A}一樣少或更少，提早最多的：${d(b)}`].filter(Boolean))].join('\n');
  out[g + '-每種型態'] = [`| 點 | ${REG.join(' | ')} |`, '|---|' + REG.map(() => '---|').join(''), ...all.map(r => `| ${r.tag} | ` + REG.map((_, i) => SETN.map(s => `${r[s].cells[i].early}`).join('、') + `／${SETN.map(s => n2(r[s].cells[i].fa)).join('、')}` + (nt ? '' : SETN.some(s => r[s].cells[i].fails.length) ? `（沒過：${SETN.map(s => r[s].cells[i].fails.join('+') || '過').join('、')}）` : '')).join(' | ') + ' |')].join('\n');
  out[g + '-格子'] = F.grid.map(p => { const { method, base, ...d } = p; return `- ${NAME[method]}：` + Object.entries(d).map(([k, v]) => `${GRID[k]} ${[].concat(v).join('、')}`).join('；'); }).join('\n') + `\n- 一共 ${F.tried} 組` + (nt ? '。' : `；合格 0 到 7 種的各有 ${F.passCounts.join('、')} 組。`) + `線上有 ${F.line.length} 個點。`;
  const wl = F.worst.line.filter(c => F.worst.report.includes(c.k)); out[g + '-最差型態線'] = g === 'latency' ? ['| 點 | 規則 | 提早抓到，最差型態（共 60） | 誤報，最差型態 | 誤報，基準型態 | 提早抓到（共 420） | 漏抓 |', '|---|---|---|---|---|---|---|', ...wl.map((c, i) => Object.assign({ tag: 'W' + (i + 1) }, R.rows.find(r => r.k === c.k))).concat(Object.assign({}, now, { tag: '**現在**' })).map(r => `| ${r.tag} | ${say(r.rules, g)} | ${three(r, x => x.total.worstEarly)} | ${three(r, x => n2(x.total.fa))} | ${three(r, x => n2(x.total.faBase))} | ${three(r, x => x.total.early)} | ${three(r, x => x.total.missed)} |`)].join('\n')
    : ['| 規則（只有調參資料） | 最差型態（共 ' + each + '） | ' + A + '，最差型態 |', '|---|---|---|', ...wl.map(c => `| ${say(c.rules, nt ? 'queue' : g)} | ${c.total.worstEarly} | ${n2(c.total.fa)} |`)].join('\n');
  if (F.calm) { const C = F.calm, rs = C.report.map((k, i) => Object.assign({ tag: 'abcde'[i] }, R.rows.find(r => r.k === k))).concat(Object.assign({}, now, { tag: '**現在**' })), x = C.line.find(c => c.k === C.saferSameEarly), y = C.line.find(c => c.k === C.moreSameFa), q = c => `${say(c.rules, g)}（提早 ${[0, 1, 2, 3, 4, 5].reduce((s, i) => s + c.cells[i].early, 0)}、誤報 ${n2(Math.max(...[0, 1, 2, 3, 4, 5].map(i => c.cells[i].fa)))}）`;
    out[g + '-不含雜訊'] = [`| 點 | 規則 | 提早抓到（共 ${C.now.n}） | 誤報，最差型態 | 漏抓 | 碰巧也會早 |`, '|---|---|---|---|---|---|', ...rs.map(r => `| ${r.tag} | ${say(r.rules, g)} | ${three(r, x => x.calm.early)} | ${three(r, x => n2(x.calm.fa))} | ${three(r, x => x.calm.missed)} | ${three(r, x => x.calm.luck)} |`), '', C.onLine ? '現在的設定在這條線上。' : '現在的設定不在這條線上（調參）：', ...(C.onLine ? [] : [x && `- 提早一樣多或更多，誤報最少的：${q(x)}`, y && `- 誤報一樣少或更少，提早最多的：${q(y)}`].filter(Boolean))].join('\n'); }
  return out;
}
module.exports = write => {
  const T = Object.assign({}, ...['latency', 'cpu', 'memory', 'queue', 'notify'].map(group));
  if (!write) { Object.entries(T).forEach(([k, v]) => console.log(`\n### ${k}\n\n${v}`)); return; }
  const f = path.join(__dirname, 'REPORT.md'); let n = 0; const s = fs.readFileSync(f, 'utf8').replace(/<!-- 表:(\S+) -->[\s\S]*?<!-- \/表 -->/g, (_, k) => { if (!T[k]) throw new Error('沒有這張表：' + k); n++; return `<!-- 表:${k} -->\n${T[k]}\n<!-- /表 -->`; }); fs.writeFileSync(f, s); console.log('寫了', n, '張表');
};
