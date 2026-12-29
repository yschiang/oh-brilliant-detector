/* REPORT.md 和 QUICK.md 的文字。數字用 ${} 從結果帶入。標「覆核」的數字來自獨立覆核（/home/claude/review/allstrategies-review.md），這裡抄錄，check.js 不會重算 */
'use strict';
const L = require('./lib.js'), M4 = L.METRICS, LV = L.LEVELS;
const LISTS = `**可以說**

1. 「全部是模擬，還沒有用真實資料驗證。」
2. 「15 種策略、四個指標都搜尋過，每種 1,925 到 3,072 種設定。」
3. 「Memory：現行規則在這個模擬裡全部提前，沒有誤報（照定義排除了少數幾組）。這個模擬太簡單。」
4. 「Queue：可以更早 page 一部分快速堆積，代價是大起大落時多很多告警。這種事故現行規則已經會 notify。」
5. 「CPU：沒有找到清楚更好的。」
6. 「Latency：有一個候選（L5），提前差不多，誤報比較少。參數動一格就可能變差。」
7. 「把範圍放大，沒有找到明顯該換掉現行規則的理由。」

**不能說**

1. 「Latency 有兩個組合贏現行。」
2. 「L16 比較早。」
3. 「CPU 的 C6 或 C8 比現行好。」
4. 「現行規則抓不到快速堆積。」（page 沒有提前，notify 有。）
5. 「Q4 每 14 天誤報 15 次。」
6. 「現行 Latency 漏掉一件事故。」
7. 「15 種策略都可以上線。」（PromQL 只在乾淨的模擬資料上驗過。缺資料、剛上線歷史不夠時，行為會不一樣。沒有一種碰過真實資料。）
8. 「某某策略最好。」「真實環境會提前 N 件。」「建議採用。」`;
const ANSWER = '把每一種策略都搜尋過，沒有找到明顯該換掉現行規則的理由。有找到東西的地方，都有代價：Queue 可以更早 page 一部分快速堆積，但大起大落時會多很多告警；Latency 有一個候選，誤報比較少，提前差不多，但參數動一格就可能變差。哪一種策略看起來好，跟著模擬的事故長相走，那是本專案自己寫的。所以真正重要的，是用真實資料做同樣的搜尋。';
const NOTV = '尚未驗證，不能上線', ENG = '引擎有 PromQL。這一輪的設定沒有另外用 promtool 跑';
/* 工具更新後的 PromQL 核對：[幾組, 幾分鐘, 用什麼跑]。抄自 backtest/check-promql.json（2026-12-29），check.js 會比 */
const VER = { static: [3, 4317, 'promtool'], ratio_base: [4, 5756, 'promtool'], ratio_nojump: [4, 5756, 'promtool'], sigma_nojump: [4, 5756, 'promtool'], slope: [4, 5756, 'promtool'], floor_rise: [4, 5756, 'promtool'], ratio_height: [4, 5756, 'promtool'], burn: [2, 2878, 'promtool'], multiwin: [24, 34536, 'promtool'], predict: [4, 5756, 'promtool'], spc: [8, 11512, 'promtool'], gradual: [3, 4317, 'promtool'], cusum: [26, 37414, 'promtool'], ewma: [24, 34536, 'promtool'], sustained: [8, 161280, 'prometheus'] };
const verOf = f => `抽 ${VER[f][0]} 組、${VER[f][1].toLocaleString('en')} 分鐘（${VER[f][2] === 'promtool' ? 'promtool' : '本機的 Prometheus 伺服器'}），不一樣 0${f === 'burn' ? '。只有 Queue、Memory；Latency 的不在工具裡' : ''}`;
const NOW = 'PromQL 已用模擬資料抽幾組，在 Prometheus 2.53.2 上逐分鐘比過，和回測工具一樣。缺資料時會差幾十分鐘。都沒有碰過真實資料。';
const GAPS = `- **缺資料**：Prometheus 在缺口附近告警的分鐘比較少。覆核在一天裡挖了幾個 3 到 90 分鐘的缺口：CUSUM、EWMA、長短視窗比基線，每 1,439 分鐘差 65 到 111 分鐘；持續高於分位數線，每 2,880 分鐘差 38 到 40 分鐘。
- **剛上線、歷史不夠**：跟基線比的規則，Prometheus 有多少歷史就用多少，會先告警；回測工具要滿 14 天才開始判斷。
- **Latency 的長短視窗（Strategy 6）**：要看「超過門檻的比例」，是另一種序列，不在回測工具裡，也沒有驗過。
- **真實資料**：沒有一種跑過。`;
const PROM = { static: ENG, ratio_base: ENG, ratio_nojump: ENG, sigma_nojump: ENG, slope: ENG, floor_rise: ENG, ratio_height: ENG + '。解除靠 `ALERTS`', burn: 'Latency：' + ENG + '。Queue、Memory、CPU 是看指標本身，引擎印出的 PromQL 不適用，也沒有寫規則檔：' + NOTV, predict: ENG, spc: ENG + '。引擎只印「前 1 天」的寫法；「前 7 天」的設定' + NOTV, gradual: ENG, ewma: '不在引擎裡。L5 那一組，覆核用 promtool 跑過：語法通過，1,439 分鐘全部一致。其他設定' + NOTV, cusum: '不在引擎裡。C6 那一組，覆核用 promtool 跑過：語法通過，1,439 分鐘全部一致。其他設定' + NOTV, multiwin: '不在引擎裡。`experiments/strategies/` 有同類寫法（短視窗 = 長 ÷ 12），這裡用的 ÷5、÷10 沒有驗過：' + NOTV, sustained: '不在引擎裡。覆核寫的規則語法通過，但單元測試跑不完（14 天分位數超過樣本上限）：' + NOTV };
const NEW60 = `| 規則 | 提前，七種加總（候選 vs 現行） | 差（95% 區間） | 誤報，最差情境（只算事故資料） |
|---|---|---|---|
| Q4 | 1,829 vs 1,680 | +149（101 到 196） | 0.00 vs 0.02 |
| Q12 | 1,836 vs 1,680 | +156（107 到 204） | 1.63 vs 0.02 |
| C6 | 815 vs 805 | +10（4 到 16） | 0.37 vs 0.08 |
| L5 | 978 vs 967 | +11（0 到 22） | 0.50 vs 1.53 |
| L16 | 960 vs 967 | −7（−18 到 4） | 0.68 vs 1.53 |`;
const MISSNOTE = '**現行 Latency 的「漏報 1」是計分效果，不是沒偵測到。** 驗收種子 11113 的第二件事故：現行規則的告警在事故開始前 1 到 2 分鐘就響了，一直響到事故結束。計分程式把它記成一次誤報加一次漏報。七種情境有六種是這樣。突升 334/336 也是同一個原因（覆核查過）。所以漏報比較少，不能當成別的組合的優點。';
const MISS2 = '**單獨使用的 Latency，誤報 ≤ 3、網站算法，還有兩列也是計分效果。** EWMA 和漸進升高的漏報 1 → 0：同一個種子、同一件事故，在雜訊 3 倍時，告警在事故開始前 1 分鐘就響了，一直響到事故結束。同一級的另外兩列是**真的漏報**，從頭到尾沒有告警：低點上移（Latency）4 → 1，偏離基線倍數（Queue）1 → 0。';
const NBNOTE = '**鄰居**：每個參數往兩邊各走一格，用調校資料算。所有的挑選用同一條規則：誤報用網站算法，上限是「現行規則集」和「這一組自己」取大的。第一個數字是「站得住」：誤報沒有超過上限，最差情境提前還有自己的 95%。不到一半寫「脆弱」。第二個數字是「不輸現行」：提前、漏報、誤報都不比現行差。';
const DECNOTE = `| 干擾案例 | 每組有幾個機會 | 怎麼讀 |
|---|---|---|
| 鋸齒但低點未上移（Queue） | 3 段，每段 5 個高點，共 15 個 | 15 = 每個高點都告警；3 = 每一段告警一次 |
| 短暫變慢後恢復（Latency） | 6 次 | 6 = 每一次都告警 |
| 連假後恢復、流量永久上移（CPU） | 1 件，但是時間長 | 可能反覆告警，沒有固定上限 |

這些不是「每 14 天會誤報幾次」的估計。它們是刻意放進去的難題，數字要跟機會數一起看。`;
const cut = R => R.slice(1).map(r => r.k['0:fast'].reduce((a, b) => a + b, 0)).join(' → ');
function parts(B) {
  const { cf, W, FA, BOTH, row, id, FN, MN, BEFORE, f2, best, rivals, freshBest, steps } = B, fa = z => z === 'quiet' ? FA : BOTH, R1 = (m, i) => B.combos(m)[i - 1].R, ad = m => row(m, 'adopted');
  const ov = (R, lv, z) => [1, 2].some(t => fa(z)(R[t]) > lv + 1e-9);
  const a = z => '| 指標 | 誤報 | 調校資料挑出的（最差情境提前） | 新資料上最高的（事後看的） |\n|---|---|---|---|\n' + M4.flatMap(m => m === 'memory' ? [`| Memory（共 ${B.N(m)}） | 三級 | ${best(m, z, 0).tie.length} 家同分，分不出高下 | 同左 |`] : LV.map((lv, k) => { const b = best(m, z, k), fr = freshBest(m, z, k); const n = b.tie.map(x => { const R = row(m, id(z, x.f, lv)); return `${FN[x.f]} ${cf(R, W)}${ov(R, lv, z) ? '（新資料誤報超過）' : ''}`; }).join('；'); return `| ${MN[m]}（共 ${B.N(m)}） | ≤${lv} | ${n || '沒有任何家族做得到'} | ${fr.map(x => `${FN[x.f]} ${cf(x.R, W)}`).join('；') || '—'} |`; })).join('\n');
  const c = z => '| 指標 | 候選清單裡有的 | 清單沒有、有競爭力的（最差情境提前） |\n|---|---|---|\n' + M4.map(m => { const o = {}; LV.forEach((lv, k) => rivals(m, z, k).filter(x => !BEFORE[m].includes(x.f)).forEach(x => (o[x.f] = o[x.f] || []).push(`≤${lv}：${cf(x.R, W)}${x.over ? '，新資料誤報超過' : ''}`))); const l = Object.entries(o); return `| ${MN[m]} | ${BEFORE[m].map(f => FN[f]).join('、')} | ${m === 'memory' ? `${l.length} 家，滿分或差 1、2 件，分不出高下` : l.map(([f, v]) => `${FN[f]}（${v.join('；')}）`).join('、') || '沒有'} |`; }).join('\n');
  return { R1, ad, a, c, ov };
}
function guardWins(B) { const g = k => M4.flatMap(m => B.winners(m).filter(x => x[k]).map(x => x.name)).join(); if (g('s') !== 'C6,L5,L16' || g('a') !== 'Q4,Q9,L5,L6,L7,L9,L16' || g('out') !== 'C8') throw new Error('過關名單變了，文字要重寫：' + [g('s'), g('a'), g('out')]); }
function quick(B) {
  guardWins(B); const { cf, W, SUM, FA, BOTH, MISS, row, id, FN, MN, f2, picksOf, RESET, std, steps, N } = B, { R1, ad, a, c, ov } = parts(B), Q = ad('queue'), nq = row('queue', 'asPage'), q4 = R1('queue', 4), l5 = R1('latency', 5), A = ad('latency'), nb = (m, i) => B.nbOf(m, B.combos(m)[i - 1].tags[0].join('/')), n5 = nb('latency', 5);
  const rows = m => [['現行規則集（page）', ad(m)]].concat(m === 'queue' ? [['現行，notify 也算', nq]] : [], [['對照組', row(m, 'control')]], { queue: [[4, '']], memory: [], cpu: [[6, '']], latency: [[5, ''], [16, '']] }[m].map(([i]) => [`${m[0].toUpperCase()}${i}：保底＋${B.partsName(B.combos(m)[i - 1].q)}`, R1(m, i)]));
  const cell = (m, f) => { const q = picksOf(m, 'strict', f)[2]; if (!q) return '沒有'; const R = row(m, id('strict', f, 3)); return cf(R, W) + (ov(R, 3, 'strict') ? ' △' : '') + (B.badStep(R) ? ' ＊' : '') + (B.badReset(R) ? ' ✕' : ''); };
  return `# 一頁看完：全部策略 × 全部指標

**全部是模擬。把範圍放大到每一種策略，沒有找到明顯該換掉現行規則的理由。**

${LISTS}

## 答案

${ANSWER}

## 計分表

「驗收 → 最後一批」，兩批都是封存以後才產生的。**誤報用網站的算法**：事故資料的空檔和干擾案例，取最差的一種。「只算事故資料」放第二。合格標準和網站一樣：解除 ≤ 30 分鐘（最慢 10%）、突升 15 分鐘內告警。漏報另外看那一欄。有保底的組合，突升一定過，所以突升分不出高下。

| 指標 | 規則 | 提前，基準 | 提前，最差情境 | 漏報 | 誤報，網站算法 | 誤報，只算事故資料 | 解除（分） | 突升 | 解除、突升合格？ |
|---|---|---|---|---|---|---|---|---|---|
${M4.flatMap(m => rows(m).map(([n, R]) => `| ${MN[m]}（共 ${N(m)}） | ${n} | ${cf(R, r => r.e[0])} | ${cf(R, W)} | ${cf(R, MISS)} | ${cf(R, r => f2(BOTH(r)))} | ${cf(R, r => f2(FA(r)))} | ${RESET(R)} | ${steps(R)} | ${std(R)}${m === 'latency' && n[0] === '現' ? '，計分效果' : ''} |`)).join('\n')}

- **Queue 的 15** = 困難的鋸齒剛好有 15 個高點，全部告警。不是每 14 天誤報 15 次。
- ${MISSNOTE}
- **Memory 的 0** 有照定義排除：基線水位高 30% 時，有 ${B.T[1].metrics.memory.over[3]} 組和 ${B.T[2].metrics.memory.over[3]} 組在事故以外超過界限 10 分鐘以上，照定義算事故。不排除的話是 0.15 → 0.10（覆核）。

## 每個指標

- **Queue**：快速堆積，現行的 page 規則提前 ${cut(Q)}，加上 notify 規則就是 ${cut(nq)}（各共 140）；Q4 用 page 提前 ${cut(q4)}。Q4 的代價是鋸齒的高點全部告警，而且參數脆弱（鄰居 ${nb('queue', 4).ok}/${nb('queue', 4).n} 站得住）。用網站算法，沒有組合贏現行。
- **Memory**：現行全部提前。這個模擬太簡單，分不出策略的高下。
- **CPU**：沒有清楚更好的。C6 是拿別的情況的誤報，換最差那一格。C8 的告警要 ${RESET(R1('cpu', 8))} 分鐘才解除，不合格。
- **Latency**：L5 提前差不多，誤報比較少。覆核用 60 組新種子：提前多 11 件（共 1,260，區間 0 到 22），最差情境誤報 0.50，現行 1.53。鄰居只有 ${n5.ok}/${n5.n} 站得住，${n5.beat}/${n5.n} 不輸現行。L16 提前沒有比較多（新種子 −7，區間 −18 到 4），誤報比較少。

## 單獨使用：誤報 ≤ 3，網站算法，最差情境提前

△ = 新資料誤報超過 3。＊ = 沒有保底，突升不合格。✕ = 解除不合格。

| 策略 | ${M4.map(m => `${MN[m]}（共 ${N(m)}）`).join(' | ')} |
|---|---|---|---|---|
${L.FAM.map(f => `| ${FN[f]} | ${M4.map(m => cell(m, f)).join(' | ')} |`).join('\n')}

差 3 件以內當成一樣，換一批種子就會動。

${MISS2}

## 三個問題

**(a) 單獨哪一種最好？** 沒有一種到處都好。調校挑出來的，在新資料上常常不是最高的：

${a('strict')}

**(b) 有沒有組合贏過現行？** 沒有清楚的。照事前的判法和網站算法，C6、L5、L16 過關，但仔細看：C6 不是真的比較好，L16 在新種子上沒有比較早，只剩 L5 的誤報比較少。

**(c) 候選清單沒有的策略，有沒有跟得上的？** 指的是「回測工具的候選清單沒有的」。CUSUM、EWMA、長短視窗以前在別的實驗搜尋過。標準是最差情境有第一名的 95%；差一兩件就會換人，只當參考。

${c('strict')}

**PromQL（2026-12-29，工具更新後）**：${NOW}

${GAPS}

5ef04fb 當時：CUSUM、EWMA 只驗過 C6、L5 兩組設定；長短視窗比基線、持續高於分位數線尚未驗證，不能上線。這句已經過期，留著當紀錄。細節看 \`REPORT.md\`。
`;
}
function report(B) {
  guardWins(B); const { cf, W, SUM, FA, BOTH, MISS, row, id, FN, MN, f1, f2, RESET, S, X, P, Z, CAND, N } = B, { R1, ad, a, c } = parts(B), Q = ad('queue'), nq = row('queue', 'asPage'), A = ad('latency'), C = ad('cpu'), q4 = R1('queue', 4), q12 = R1('queue', 12), c6 = R1('cpu', 6), l5 = R1('latency', 5), l16 = R1('latency', 16);
  const nid = (m, i) => B.combos(m)[i - 1].tags[0].join('/'), nb = (m, i) => { const q = B.nbOf(m, nid(m, i)); return `${q.ok}/${q.n} 站得住，${q.beat}/${q.n} 不輸現行`; };
  const ties = L.FAM.map(f => X.memory[f].quiet.levels[0]).filter(q => q.best !== null), tieN = B.su(ties.map(q => q.tie)), nCombo = B.su(M4.flatMap(m => ['quiet', 'strict'].flatMap(z => ['plus1', 'plus2'].map(k => P.metrics[m].modes[z].combos[k].tried)))), nTest = M4.map(m => B.combos(m).length), frag = m => { const l = Object.keys(S[m].picks).map(k => B.nbOf(m, k)); return `${MN[m]} ${l.filter(q => q.ok < q.n / 2).length}/${l.length}`; };
  const ew = row('latency', id('quiet', 'ewma', 0.2)), sg = row('latency', id('strict', 'sigma_nojump', 0.2)), rb = row('cpu', id('quiet', 'ratio_base', 0.2)), low = R => B.mn(R[0].e);
  const failing = m => B.combos(m).map((x, i) => [m[0].toUpperCase() + (i + 1), x.R]).filter(([, R]) => !B.pass(R)).map(([n, R]) => `${n}（解除 ${RESET(R)} 分鐘）`).join('、'), failSingle = m => ['strict', 'quiet'].flatMap(z => L.FAM.flatMap(f => B.groups(m, z, f).filter(o => B.badReset(row(m, id(z, f, o.lv[0])))).map(o => `${FN[f]}（${RESET(row(m, id(z, f, o.lv[0])))}）`))).filter((x, i, l) => l.indexOf(x) === i).join('、');
  const TEXT = {
    queue: `**可以更早 page 一部分快速堆積，代價是大起大落時多很多告警。**

- 快速堆積（每批共 140），現行的 page 規則提前 ${cut(Q)}，現行的 notify 規則提前 ${cut(row('queue', 'notify'))}。Q4 用 page 提前 ${cut(q4)}，大約四分之一到三分之一。
- 現行的 notify 也要付代價：連 notify 一起算，網站算法的誤報是 ${cf(nq, r => f2(BOTH(r)))}，跟 Q4 的 ${cf(q4, r => f2(BOTH(r)))} 差不多。
- Q4 的 15 = 困難的鋸齒有 15 個高點（最高約 4,300），Q4 的門檻 3,500，每個高點都告警。
- **用網站算法，沒有組合贏現行。** 只算事故資料的話，Q4 和 Q9 過關。多出來的提前不是運氣（覆核：校正後 p ≤ 0.001），問題是代價。
- Q4 的鄰居：${nb('queue', 4)}。它的濾除倍數 1.1 是稽核時才加寬的那一格，也在格子盡頭。
- Q12（保底＋${B.partsName(B.combos('queue')[11].q)}）是**看完結果才挑出來講的**。最差情境 ${cf(q12, W)}，每一段鋸齒告警一次。它沒有贏：兩種算法的誤報都比現行多。鄰居 ${nb('queue', 12)}。`,
    memory: `**現行全部提前。這個模擬太簡單，分不出策略的高下。**

- 只算事故資料，誤報 ≤ 0.2 有 ${ties.length} 個家族全部提前，同分的設定有 ${tieN.toLocaleString('en')} 種。挑中哪一種，只是因為它排在格子前面。
- 趨勢斜率、低點上移在三級都找不到調校上沒有漏報的設定。
- 誤報 0 有照定義排除：基線水位高 30% 時，有 ${B.T[1].metrics.memory.over[3]} 組和 ${B.T[2].metrics.memory.over[3]} 組在事故以外超過界限 10 分鐘以上，照定義算事故。不排除的話，現行是 0.15 → 0.10（覆核）。
- 換難一點的題目就會分出高下。覆核用對抗測試最慢的洩漏（11 天才滿）試過：偏離基線 sigma 漏 56/112，SPC 連續點漏 15/112，其他有挑出設定的家族都沒有漏。這個實驗沒有放那一題。`,
    cpu: `**沒有清楚更好的。C6 是拿別的情況的誤報，換最差那一格。**

- 照事前的判法和網站算法，C6（保底＋CUSUM）過關：提前一樣多，最差的誤報 ${cf(c6, r => f2(BOTH(r)))}，現行 ${cf(C, r => f2(BOTH(r)))}。但是這只看最差的一格。
- 分開看七種情境的干擾案例，C6 在驗收有 ${B.RN.filter((_, g) => c6[1].d[g] > C[1].d[g]).length} 種比現行差，最後一批有 ${B.RN.filter((_, g) => c6[2].d[g] > C[2].d[g]).length} 種。全部格子平均也比較差。下面有表。
- 只算事故資料，C6 的誤報比較多：${cf(c6, r => f2(FA(r)))}，現行 ${cf(C, r => f2(FA(r)))}。
- C6 好的地方：流量永久上移 40% 時，現行規則有兩種情境會一直響，14 天裡約 160 小時；C6 約 37 小時（覆核）。
- C5、C8、C9 解除不合格：${failing('cpu')}。C8 提前和誤報都過得了判法，但解除不合格，所以不算。
- 單獨跟基線比（例如偏離基線倍數），在事故資料很安靜，在干擾案例告警 ${cf(rb, r => f1(B.DEC(r)))} 次。
- 靜態門檻、趨勢斜率、低點上移單獨使用，三級都沒有合乎條件的設定。

**干擾案例，每種情境最差的一種**

${B.decoyTable('cpu', [['現行', 'adopted'], ['C6', nid('cpu', 6)]])}`,
    latency: `**L5 提前差不多，誤報比較少。其他沒有清楚的好處。**

- **L5 = 保底＋一條 EWMA。** 七種加總 ${cf(l5, SUM)}，現行 ${cf(A, SUM)}（共 420）。只算事故資料的誤報 ${cf(l5, r => f2(FA(r)))}，現行 ${cf(A, r => f2(FA(r)))}。覆核的 60 組新種子：提前多 11 件（共 1,260，區間 0 到 22），最差情境誤報 0.50，現行 1.53。
- L5 對參數敏感：鄰居 ${nb('latency', 5)}。
- **L16 = 保底＋偏離基線倍數＋偏離基線 sigma。** 照事前的判法，它在封存的兩批過關。但是覆核的新種子是 960 對 967，少 7 件（區間 −18 到 4）；把比過的 16 個組合算進去，p = 0.085。所以不能說它比較早。站得住的只有誤報比較少。鄰居 ${nb('latency', 16)}。
- 只算事故資料，L6、L7、L9 也過關；用網站算法就沒有。
- ${MISSNOTE}
- ${MISS2}
- **小心過度擬合。** 網站算法、誤報 ≤ 0.2，調校挑出偏離基線 sigma：最差情境 ${low(sg)} 件，新資料剩 ${cf(sg, W)}。只算事故資料、同一級的 EWMA 是 ${low(ew)} 件，新資料剩 ${cf(ew, W)}。
- 「單獨最好」是調校挑出來的。在新資料上，常常是別的家族比較高，見 2(a)。差 3 件以內，當成一樣。`
  };
  const sec = m => `## ${{ queue: 3, memory: 4, cpu: 5, latency: 6 }[m]}. ${MN[m]}

${TEXT[m]}

### 組合和現行規則集

${B.comboBoard(m)}

「嚴」= 用網站算法挑的。沒有寫「嚴」= 只算事故資料挑的。

${B.versus(m)}

### 單獨使用，用網站算法挑（主要）

${B.board(m, 'strict')}

### 單獨使用，只算事故資料挑（第二）

${B.board(m, 'quiet')}

單獨用的「不合格：突升」，加上保底就會合格。${failSingle(m) ? '解除不合格的，加保底也救不了：' + failSingle(m) + '。' : ''}

### 分異常型態

${B.kinds(m)}

### 隨機命中

同樣多次告警，整串挪到隨機的時間，平均會碰巧提前幾件。

${B.chance(m)}
`;
  return `# 全部策略 × 全部指標：計分表

**全部是模擬。把範圍放大到每一種策略，沒有找到明顯該換掉現行規則的理由。**

${LISTS}

**答案。** ${ANSWER}

這份報告照一次獨立覆核改過。數字沒有變，改的是結論和呈現。寫「覆核」的數字是覆核者算的，\`check.js\` 不會重算。

## 1. 怎麼做的

回測工具的候選清單，每個指標只有一到三種策略。那幾種是以前的模擬挑出來的，而事故長相是本專案自己寫的。這次 15 個家族、四個指標全部搜尋，力氣差不多。CUSUM、EWMA、長短視窗以前在別的實驗搜尋過，只是沒有放進候選清單。

- **提前**：第一次 page 至少早使用者受影響 15 分鐘。Queue 有兩種情境，合在一起算。
- **最差情境**：七種資料情境裡，提前最少的那一種。
- **誤報，網站算法**（主要）：事故資料的空檔、干擾案例、完全正常的資料，取最差的一種，每 14 天幾次。跟網站的評估一樣。
- **誤報，只算事故資料**（第二）：只看事故資料裡，事故以外的時間。
- **合格標準**：解除（最慢 10%）≤ 30 分鐘；突升 15 分鐘內告警。兩批都要過。不合格的不能算贏現行。表裡這一欄只看這兩項，不看漏報。
- 漏報：挑選時排除有漏報的設定，**只看調校資料**。新資料上還是可能有漏報。
- 數字都是「驗收 → 最後一批」。

${NBNOTE}

**挑法。** 三級誤報：≤ 0.2、≤ 1、≤ 3。每一級，最差情境提前最多的勝出。兩種誤報算法各挑一次，都在看新資料之前挑好。

**封存。** ${Z.when.slice(0, 19).replace('T', ' ')}（UTC）寫好 \`frozen.json\`，之後才產生驗收和最後一批。種子：調校 11001–11020，驗收 11101–11120，最後 11201–11220；突升和干擾案例 11301–11308、11401–11408、11501–11508。

**贏過現行的事前判法**：驗收和最後一批都要，最差情境提前不少、加總不少、誤報不多、漏報不多，而且至少一項更好。覆核後加一條：合格標準要過。

### 干擾案例的數字怎麼讀

${DECNOTE}

### 這些假設會改變排名

| 假設 | 為什麼會改變排名 |
|---|---|
| 事故的長相是本專案寫的 | 例如 Queue 有三種事故是直線上升，剛好適合線性預測；CPU 的事故是慢慢升，剛好適合跟基線比 |
| 非事故的突波也是本專案寫的 | 照產生器的設定，Queue 的突波在基準情境最高約到 3,750，而且很短，所以門檻放在 3,500 附近剛好很少誤報 |
| 只有七種資料情境 | 「最差情境」只是這七種裡最差的。七種用的是同一批事故，所以每批只有 20 組獨立的種子 |
| 提前 = 受影響前 15 分鐘 | 改成 5 或 30 分鐘，快的和慢的策略可能換位子。沒有試 |
| 誤報算在安靜的資料上 | 有沒有算干擾案例，答案就不一樣 |
| 格子的範圍是人訂的 | 放寬過一次，還是有很多挑選卡在盡頭，見 \`AUDIT.md\` |

### 搜尋的力氣

${B.counts()}

組合一共試了 ${nCombo.toLocaleString('en')} 組，都有保底（主要 = 只算事故資料挑，嚴格 = 用網站算法挑）：

${B.tried()}

封存後拿去跟現行比的，去掉重複是 ${M4.map((m, i) => MN[m] + ' ' + nTest[i] + ' 個').join('、')}。比的次數多，就會有碰巧贏的。候選是從很多組裡挑的，現行規則集當初試的比較少，所以比較稍微偏向候選。

### PromQL：寫法驗過了，還不等於能上線

**2026-12-29，工具更新後。** ${NOW}

引擎沒有的 4 個家族（CUSUM、EWMA、長短視窗比基線、持續高於分位數線）已經加進回測工具（\`site/extra.js\`）。工具用得到的 8,330 組候選，每一組七種資料情境，成績和這個實驗存的全部一樣（\`backtest/check-families.json\`）。PromQL 的核對在 \`backtest/check-promql.json\`。

還沒有涵蓋的：

${GAPS}

下表右邊是版本 5ef04fb 當時的情況，已經過期，留著當紀錄。

| 家族 | 2026-12-29，工具更新後 | 5ef04fb 當時 |
|---|---|---|
${L.FAM.map(f => `| ${FN[f]} | ${verOf(f)} | ${PROM[f]} |`).join('\n')}

## 2. 三個問題

### (a) 單獨哪一種最好

左邊是調校資料挑出來的。右邊是新資料上最高的，那是事後看的，不能當成挑選。

網站算法：

${a('strict')}

只算事故資料：

${a('quiet')}

### (b) 有沒有組合贏過現行

沒有清楚的。照事前判法過關的，一個一個看：

| 組合 | 網站算法 | 只算事故資料 | 覆核後怎麼看 |
|---|---|---|---|
| Q4、Q9 | 沒有過 | 過 | 多 page 一部分快速堆積；代價是鋸齒的每個高點都告警 |
| C6 | 過 | 沒有過 | 不算贏：只有最差那一格比較好，其他情況誤報比較多 |
| C8 | 解除不合格 | 沒有過 | 不算 |
| L5 | 過 | 過 | 提前差不多，誤報比較少；參數脆弱 |
| L16 | 過 | 過 | 不算比較早：新種子上反過來。誤報比較少 |
| L6、L7、L9 | 沒有過 | 過 | 干擾案例的誤報比現行多 |

覆核另外跑了 60 組新種子（12001–12060，只有事故資料，誤報是兩種 Queue 情境相加）：

${NEW60}

### (c) 候選清單沒有的，有沒有跟得上的

標準（事前寫的）：同一級誤報，兩批新資料的最差情境都有第一名的 95%。差一兩件就會換人，只當參考。

網站算法：

${c('strict')}

只算事故資料：

${c('quiet')}

${M4.map(sec).join('\n')}
## 7. 敏感度

「脆弱」（站得住的鄰居不到一半）的挑選，兩種挑法都算：${M4.map(frag).join('、')}。

幾個被提到的組合：Q4 ${nb('queue', 4)}；Q12 ${nb('queue', 12)}；C6 ${nb('cpu', 6)}；L5 ${nb('latency', 5)}；L16 ${nb('latency', 16)}。

## 8. 沒有做到、沒有驗證的

- 沒有真實資料。
- 這個實驗沒有寫規則檔。PromQL 是後來在回測工具裡抽幾組驗的，不是每一組設定都驗過。5ef04fb 當時：除了覆核驗過的兩組，都沒有用 promtool 跑。
- PromQL 還沒有涵蓋：缺資料、剛上線歷史不夠、Latency 的長短視窗（Strategy 6）、真實資料。見第 1 節。
- **突升的測試考不倒有保底的組合。** Queue、Memory、CPU 的突升是這個實驗自己補的：超過界限 30 或 120 分鐘，保底 10 分鐘就會告警，一定過。它只對單獨使用的規則有意義。
- 沒有試三條以上的組合。
- 格子盡頭的檢查（\`edge.js\`）沒有查「持續高於分位數線」，也沒有查組合。放寬後還是有很多挑選在盡頭（覆核數過：Queue 47/80、Memory 68/74、CPU 15/32、Latency 46/90）。
- 95% 區間只算種子的運氣，不算「事故長相寫錯」的風險。
- \`candidates.json\`：2026-12-29 工具更新後，15 個家族都能在回測工具裡跑，只有 Latency 的長短視窗（Strategy 6）不行。5ef04fb 當時：有 4 個家族（CUSUM、EWMA、持續高於分位數線、長短視窗比基線）引擎不能跑，那一版的回測工具也不會讀這個檔案。

## 9. 事後看的（不是事前寫好的）

- 合格標準當成過關條件、鄰居改用同一條規則、把網站算法放在前面，都是覆核之後改的。挑選和封存沒有動。
- 「新資料上最高的」那一欄、Q12、過度擬合那一段，都是看完新資料才寫的。

## 附錄：每一組設定

給回測工具的候選清單在 \`candidates.json\`，共 ${CAND.total.toLocaleString('en')} 種。

${M4.map(m => `### ${MN[m]}\n\n${B.settings(m)}`).join('\n\n')}
`;
}
module.exports = { report, quick, VER };
