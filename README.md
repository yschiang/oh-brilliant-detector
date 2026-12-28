# oh-brilliant-detector

## 提早偵測實驗室（第一階段：模擬）

在使用者有感的至少 15 分鐘前，先知道系統在變壞。這個 repo 是 demo site 和它背後的程式。

## 裡面有什麼

| 路徑 | 用途 |
|---|---|
| `site/index.html` | demo site，分四層：看懂（`#understand`）、玩：模擬（`#play`）、試：回測（`#try`，可以放進自己的檔案算；還沒用真實資料跑過）、用：上線（`#use`，還沒做）。直接用 Chrome 或 Edge 打開檔案就能用，不連任何外面的網址；也可以用靜態伺服器：`cd site && python3 -m http.server 8000` |
| `site/engine.js` | 共用引擎：模擬資料、偵測手法（每個對應一段 PromQL）、計分。頁面和回測用同一份 |
| `site/extra.js` | 後來加的手法：排除瞬跳（委員會）、`ratio_height`（Strategy 5+7，出自 `experiments/strategies/`）、`sigma_nojump`（Strategy 2 用 sigma 量，出自 `experiments/both/`） |
| `site/ablation.js` | 規則的固定名字（Strategy 1–8），還有逐條拿掉規則：誰先叫、少了它會漏幾次、它帶來幾次誤報 |
| `site/rules.js` | 規則組：現在的做法、方案 A、方案 B、合併版；還有頁面上的說明文字 |
| `site/app.js` | 頁面邏輯和圖：四層的切換、成績單、實驗室 |
| `site/redteam-view.js` | 「紅隊對防守隊」那一區的畫面 |
| `site/try.js` | 「試：回測」那一頁：讀檔、表單、把報告畫成表和圖、標記。計算全部在 `backtest-core.js` 和 `backtest-multi.js`（好幾個單位一起看），所以數字和 `backtest/cli.js` 一樣 |
| `site/backtest-core.js`、`site/sim-table.js` | 從 `backtest/` 複製來的，不要手改。由 `tools/sync_backtest.js` 產生 |
| `backtest/` | 真實資料回測：核心、命令列、設定檔範例、自我檢查。說明在 `backtest/README.md` |
| `HANDOFF.md`、`CLAUDE.md`、`AGENTS.md` | 給在內部環境執行的人或 agent：怎麼用真實資料跑回測。後兩份內容一樣，要一起改 |
| `site/copy.js`、`site/style.css` | 說明文字、樣式 |
| `site/tour.js` | 導覽模式：八步帶人玩一遍。只會換頁、選選單、按按鈕，不碰引擎 |
| `judge.js` | 裁判。拿一份規則檔，在很多組 14 天資料上打分數 |
| `redteam.js`、`site/redteam.js` | 紅隊：11 個隊員 × 3 個強度，對每個防守隊打分數 |
| `optimize.js` | 自動搜尋規則參數（實驗），說明在下面 |
| `optimizer/` | 搜尋的結果檔和報告 `REPORT.md` |
| `site/search-results.js` | 頁面用的搜尋結果。由 `tools/export_search_results.js` 產生，不要手改 |
| `site/regime-results.js` | 頁面一打開就用的七種資料型態成績。由 `tools/export_regime_results.js` 產生，不要手改 |
| `rules/*.json` | 規則檔，可以直接丟給裁判。`merged.json` 是現在的新做法；`merged-2026-12-27.json` 是新做法的前一版，`experiments/cusum`、`experiments/both` 和回測的比較列讀它，不要改；`merged-2026-12-26.json` 是再前一版，`experiments/sigma` 和 `experiments/tradeoff` 讀它，不要改；`hand-v1.json` 是更早的（換成 Strategy 之前，人工調的），`optimize.js` 拿它當人工版。`merged-before-redteam.json` 是紅隊考之前的版本，`merged-no-median.json` 是只跟昨天比的對照版；`searched.json` 是搜尋的原始輸出，不能上線 |
| `committee/` | 兩個方案各自的設計報告 |
| `tools/` | `check_strategy_rules.js`（手法和規則組的對帳，加 `--promtool <路徑>` 會用 promtool 比）、`rule_text.js`（印出 Prometheus 規則檔，見下面）、PromQL 語法檢查、畫面截圖、把搜尋結果匯出給頁面、`sync_backtest.js`（把回測核心複製進 `site/`；加 `--check` 只比對） |

## 規則的名字和分級

每一種規則有固定的名字。網站、規則檔的說明、命令列都用這一套。

| 名字 | 做什麼 | 程式裡的 `method` |
|---|---|---|
| Strategy 1 保底門檻 | 超過極限撐 10 分鐘就叫。線放在極限下面的，叫「Strategy 1 固定門檻（較低的線）」 | `static` |
| Strategy 2 偏離常態，用倍數量 | 比平常高出一個倍數，而且撐住 | `ratio_base`；瞬間跳高的不算：`ratio_nojump` |
| Strategy 2 偏離常態，用 sigma 量 | 比平常高出好幾個 sigma。sigma＝這條線平常自己抖多大，用最近 3 天算 | `sigma_nojump`（瞬間跳高的不算） |
| Strategy 3 看走勢 | 正在快速往上 | `slope` |
| Strategy 4 看谷底 | 最低點有沒有抬高 | `floor_rise` |
| Strategy 5 偏離加高度 | 比平常高，而且高過一條線 | `ratio_height`（和 Strategy 7 一起） |
| Strategy 7 撐住與解除 | 撐住才叫；掉到另一條更低的線才解除 | 同上 |
| Strategy 8 分級 | 分兩層：叫人（page）、通知（notify） | 規則裡的 `"tier"` |

- **分級的寫法**：規則加 `"tier": "notify"` 就是通知，沒寫就是叫人。
- **改了 `rules/merged.json` 之後**：`site/rules.js` 也要改成一樣，再跑 `node tools/export_regime_results.js`，網站才會用新的成績。忘了跑，網站會自己現場算（要等 20 秒到 1 分半），不會顯示舊的。
- **成績只看叫人的規則**：底線、主要分數、誤報、過關線、平手時都是。`Engine.evalRules` 只跑叫人的規則。
- **通知層另外報告，不影響結論**：提早通知率（叫人或通知，有一個至少早 15 分鐘）、沒事時的通知次數（每 14 天，最差的模式和平均）。在 `Engine.scoreRules(...)` 的 `notice` 和 `Engine.aggregate(...)` 的 `notice`。
- **現在的新做法**：Queue 分兩層；CPU 是 Strategy 1＋Strategy 5+7；Memory 是 Strategy 1＋Strategy 2；Latency 是 Strategy 1＋兩種量法的 Strategy 2，任一條叫就叫。
- **2026-12-28 換過 Latency**，照 `experiments/both/` 的 G3。用倍數量的管慢慢飄的，用 sigma 量的管衝得快的。其他指標沒動。
  - 好處：Latency 的提早抓到，七種型態加起來從 281 變 332 件（共 420 件），多的大多是一小時內衝上去的。平均從 83.0% 到 86.1%。誤報最差從 14.3 降到 8.2 次，現在最差的是 CPU。
  - 沒變：主要分數還是 77.5%。最差的是平常水位高 30%，那一種沒有變好。
  - 代價：雜訊 3 倍時少抓 4 件（42 變 38）。一般雜訊時，Latency 的誤報沒有變少，「完全正常」那一題還多一點（紅隊題 14 天 0 到 0.1 次變 0.1 到 0.4 次）。
  - 用倍數量的那條，在驗收資料上只有雜訊 3 倍時用得到（少了它少抓 7 件）；其他六種型態拿掉也沒差。所以「規則判斷」的功過表（只看基準型態）會寫它「沒用到」。
  - 代價：線上要多存 3 條線，其中一條每分鐘掃 3 天。前 6 小時不會叫，滿 3 天才準。
- **2026-12-27 換過參數**，照 `experiments/tradeoff/`。換的是兩處：Latency 的偏離常態，瞬間跳高的不算（Strategy 2）；CPU 的偏離加高度＋撐住與解除（Strategy 5+7）。
  - 好處：七種型態都合格（之前 5 種）；誤報最差從 103.1 降到 14.3 次；主要分數從 75.0% 到 77.5%。
  - 代價：解除變慢，最慢一成從 6–17 分變成 16–25 分（線是 30 分）。基準型態的提早抓到從 86.3% 降到 83.8%，七種裡有五種變少。Latency 要撐 15 分鐘，一小時內衝上去的常常來不及。
  - （12-28 之後，Latency 已經再換過。上面這幾行是當時的數字。）
  - 沒有採用：放寬 Queue 的通知規則。通知會少很多，但約 75 到 100 分鐘堆滿的 Queue 常常來不及提早通知（90 分鐘的 0/8）。數字在 `experiments/tradeoff/candidate-package.NOTE.md`。
- CPU 這條要知道兩件事：流量永久變高之後，會亮約 7 天；平常水位高 30% 時，提早抓到從 40/40 掉到 34/40，沒有漏（看下面「分資料型態」）。
- `optimizer/` 和 `experiments/` 是做完的實驗，裡面用的是舊說法（比平常、看走勢、看谷底）。

```bash
node tools/check_strategy_rules.js    # 對帳：手法和實驗逐分鐘一樣、成績和實驗一樣、網站和規則檔一樣
node tools/rule_text.js latency txn:p95_seconds LatencyDrifting   # 印出 Prometheus 規則檔：先存的線加告警
```

## 怎麼跑回測

```bash
node judge.js rules/merged.json --seeds 101-120                      # 沒用來設計規則的 20 組資料
node judge.js rules/merged.json --seeds 101-120 --level 1.15         # 壓力測試一：平常水位高 15%
node judge.js rules/merged.json --seeds 101-120 --profile weekend    # 壓力測試二：週末流量只有平日七成
node judge.js rules/merged-no-median.json --seeds 101-120 --profile weekend   # 對照：沒開取中間值
node judge.js rules/baseline-static.json --seeds 101-120             # 對照組：固定門檻
node judge.js rules/merged.json --seeds 101-105 --verbose            # 每次事故的明細
node judge.js rules/merged.json --regimes                            # 分資料型態，再給總成績，約 12 秒
```

每組資料是 28 天。前 14 天只有正常狀況，給「跟平常比」當歷史；後 14 天才有事故、才打分數。
流量型態有三種：`daily`（每天差不多）、`flat`（24 小時都在跑，日夜差很小）、`weekend`（週末只有平日七成）。

seeds 1–20 是設計規則用的，101–120 是驗收用的。調規則的時候不要看 101 以後的分數。

## 分資料型態，和總成績

同一批題目，換七種資料型態各考一次。一次只改一件事：

| 代號 | 名稱 | 改什麼 |
|---|---|---|
| `base` | 基準 | 水位 1 倍、每天有日夜起伏、一般雜訊 |
| `level085` | 平常水位低 15% | 水位 0.85 倍 |
| `level115` | 平常水位高 15% | 水位 1.15 倍 |
| `level130` | 平常水位高 30% | 水位 1.3 倍 |
| `flat` | 流量很平 | 日夜差很小 |
| `weekend` | 週末流量少 | 週末只有平日七成 |
| `noisy` | 雜訊 3 倍 | 每分鐘的上下跳動放大 3 倍 |

- **總成績 = 每一項都取最差的型態。** 七種都合格才合格。平均只當參考，不進結論。
- 清單（`REGIMES`）和「取最差」的規則（`overall`）只寫在 `site/engine.js`。網站和 `judge.js` 用同一份；跑題目的是 `site/redteam.js` 的 `regimeJob`。
- 每種型態考什麼：慢變事故（種子 101–120）、跳高題好抓和普通（種子 301–308）、誘餌三個強度和完全正常（種子 301–308）。
- 誤報取最差的模式：事故題的空檔、每一種誘餌的每個強度、完全正常，各算一組。所以「基準」的誤報會比沒加 `--regimes` 時高，那邊不含誘餌。
- **網站不現場算**：先算好存在 `site/regime-results.js`，一打開就有。檔裡有規則、種子、型態清單、目標線的指紋；對不起來就改成現場算。報告最下面可以在瀏覽器裡重算，並告訴你和存好的一不一樣。
- 指紋不含程式本身。改了 `site/engine.js`、`site/extra.js` 或 `site/redteam.js`，一定要重跑產生器，再用 `--check` 確認。
- 雜訊在產生資料時就放大（`Engine.simulate` 的 `noise`），使用者有感的時間跟著算對。Latency 的「壞的比例」取樣誤差不放大，因為交易量沒變。
- 注意：水位高 15%、30% 和雜訊 3 倍時，有些誘餌真的超過極限 10 分鐘以上，照定義是事故，所以整組不算進誤報（成績裡的 `faClean`）。`--regimes` 和網站會寫有幾組。加 `--fa-all` 就連它們也算（舊算法，`experiments/sigma` 對帳用）。

```bash
node judge.js rules/merged.json --regimes                                        # 種子 101-120、301-308，和網站一樣
node judge.js rules/baseline-static.json --regimes --seeds 101-105 --rt-seeds 301-302   # 換種子
node tools/export_regime_results.js                                              # 更新網站用的成績，約 12 秒
node tools/export_regime_results.js --check                                      # 對帳：存好的 = 重算的
```

## 紅隊對防守隊

紅隊專門出題考規則。每個隊員只會一招，每一招有三個強度：好抓、普通、刁鑽。
攻擊是真的事故；誘餌看起來可怕其實沒事；正常就是什麼事都沒有。防守隊就是一份規則檔。

```bash
node redteam.js --seeds 301-312                                    # 四個防守隊都考
node redteam.js --seeds 301-312 --teams merged-before-redteam,merged   # 看紅隊考完之後改了什麼
```

過關：好抓和普通的攻擊全部叫到，晚叫也算（直接跳起來的，15 分鐘內叫）；誘餌和正常資料只列誤報幾次，不擋過關（加 `--budget N` 才照 N 次判，`optimize.js` 對帳用）；刁鑽的只量極限。
分數：提早抓到幾次，也就是至少早使用者有感 15 分鐘叫。不擋過關。
紅隊資料的種子：調規則用 401 起，驗收用 301 起，兩邊不混用。隊員定義在 `site/redteam.js`。

注意：紅隊和規則是同一個人寫的，不算真正獨立。它是考場，用來擋掉爛規則、防止改壞；規則對不對，要靠真實事故重播和線上實測。

## 自動搜尋參數（實驗，沒有採用）

`optimize.js` 一次調一個指標：每個參數訂幾個候選值，組合全部試過。先看合不合格（全部叫到、誤報在預算內、解除時間、跳高反應時間），合格的比提早抓到幾次，一樣多再比最慢的一成早多久，再來選規則少的。2026-12-26 用新的定義重跑過。
調參和驗收用不同的資料，驗收資料選完才看。

```bash
node optimize.js --check                  # 計分對帳
node optimize.js --metric all             # 正式搜尋，約 3 分鐘
node optimize.js --metric all --frontier  # 取捨曲線（誤報對抓到率），約 3 分鐘，寫 optimizer/frontier-*.json，不改搜尋結果
node optimize.js --metric queue --probe   # 補充試算，cpu 也可以
node tools/export_search_results.js       # 重跑之後，更新頁面用的 site/search-results.js
```

- **這次搜尋用的誤報預算是 1 次**，固定寫在 `optimize.js` 的 `SEARCH_FA`，存檔的結果才對得起來。現在誤報沒有過關線，還沒照新的規則重新搜尋。`site/app.js` 的 `SEARCH_FA` 要和它一樣。
- 取捨曲線在第 4 站「程式怎麼調」裡（`site/curve.js`），資料也由 `tools/export_search_results.js` 併進 `site/search-results.js`。
- 結果在 `optimizer/results-*.json`，報告在 `optimizer/REPORT.md`。
- `rules/searched.json` 不能上線：CPU 放的是最接近的，不是合格的；Queue 在調參資料上合格，驗收誤報超出當時的預算（1 次）。
- 「人工版」是 `rules/hand-v1.json`，也就是換成 Strategy 之前的那一組。
- 正式搜尋選中的沒有採用。現在 `rules/merged.json` 裡 Queue 叫人的規則，用的是補充試算選中的（`optimizer/results-queue.probe.json`）。
- `experiments/strategies/run.js` 的「merged」指的也是 `hand-v1.json` 的內容。它直接讀 `rules/hand-v1.json`，所以 `rules/merged.json` 換版之後，`--check` 還是全部一致。`experiments/sigma` 和 `experiments/tradeoff` 的「merged」「現在」同理，讀的是 `rules/merged-2026-12-26.json`；`experiments/cusum` 和 `experiments/both` 讀的是 `rules/merged-2026-12-27.json`。

## 事故的定義，和一組規則

- 定義：超過極限撐 10 分鐘以上是事故；不到 10 分鐘是尖峰，不該叫。這是先訂的預設，可以改（`TARGET.limitHoldMin`）。
- 新做法是一組規則，各管一種模式，成績看整組。每個指標有一條 Strategy 1 保底門檻：超過極限 10 分鐘就叫，抓直接跳起來的。
- 過關線之一：直接跳起來的，15 分鐘內要叫（`TARGET.jumpAlertMin`）。使用者馬上有感，所以不算進提早量。
- 每一條規則都要證明自己有用：拿掉它，看會多漏幾次、少幾次誤報（`site/ablation.js`，頁面在「規則判斷」）。

## 怎麼評一組規則

照這個順序看。看懂頁的「目標與現況」和第 3 站的評量報告，都從 `site/app.js` 的同一份清單（`METRICS`）畫。

1. **底線（M0）**：有叫到率 100%。事故期間到結束後 60 分鐘內有告警就算，晚叫也算。漏一件就不合格。
2. **主要分數（M1）**：提早抓到率。有幾成事故在使用者有感的至少 15 分鐘前就叫了（`TARGET.minLead`，留給值班的人反應；更晚的算晚叫）。沒有及格線，越高越好，附 95% 下限。
   **代價（M2 誤報）**：每 14 天幾次，最差的模式算。只列次數，不判合不合格。誤報的成本低，漏抓和太晚抓的成本高；過關線等有真實資料再定（2026-12-26 決定）。
3. **過關線（M3、M4）**：事故結束後 30 分鐘內解除（最慢的一成）；直接跳起來的 15 分鐘內叫。
4. **主要分數一樣時**：誤報少的排前面；再一樣，看 M5。
5. **平手時（M5）**：比最慢的一成早多久，期望最慢的一次也早 15 分鐘。

合格 = 底線守住、兩條過關線都過。比好壞先看主要分數和誤報，不要只數幾種型態合格。
不用 F1：它會跟著事故多寡變，也看不出早晚。F1、F2 只放在取捨曲線裡當參考。
網站上 M0–M5 都是總成績：七種資料型態裡最差的。
`judge.js` 用同一條規則印結論。沒加 `--regimes` 時只考一種型態，資料裡沒有跳高題，也沒有誘餌。
M0 和 M1 用同一批慢變事故算；跳高題只用在 M4。
有些事故從開始到有感不到 15 分鐘，不可能提早，也沒有排除，所以 M1 不一定能到 100%。最多能到多少，`judge.js` 和頁面會寫。
`optimize.js` 和第 4 站用同一套結構。

同一個指標上的規則一起評量：兩種 queue 模式共用同一份規則，互相造成的誤報也算進去。

目標寫在 `engine.js` 的 `TARGET`。

## 已知的限制

- 資料全是模擬的。真的證明要等第二階段放進真實的 Prometheus 資料（14 天試跑，28 天正式）。
- PromQL 語法檢查過；Latency 的三條用 promtool（Prometheus 的檢查工具）和引擎每分鐘比過，一樣。還沒在真的 Prometheus 上跑過。
- sigma 是 0 的時候（一半以上的時間跟平常一模一樣，例如很粗的整數），高一點點就會叫。模擬裡沒有這種線。
- 其他限制寫在頁面最下面。

## 第二階段要加的

- 已經有的：匯入 Prometheus 資料、放進事故時間、打分數、排菜單、標記沒有紀錄的告警。頁面是「試」，命令列是 `backtest/cli.js`。只用模擬資料驗過，還沒用真實資料跑過
- 留一段資料只驗不調。現在是在同一份資料上挑、同一份資料上算，會偏樂觀
- 閉環：用真實資料自動掃參數，每個系統找出最合的規則組合。搜尋程式已經有了（`optimize.js`），目前只跑過模擬資料
- 獨立的紅隊資料產生器

## 改畫面的規矩：一定要有改之前、改之後兩張圖

每次改畫面，先拍、再改、再拍，兩張並排給人看。

```
python3 tools/ux_shots.py before   # 改之前，先拍
# ...改...
python3 tools/ux_shots.py after    # 改之後，在同樣的位置再拍
python3 tools/ux_pair.py           # 併成前後對照圖
```

都用手機尺寸（390 × 844）拍。需要 Python 的 Playwright 和 Chrome。

拍的時候會印出每一頁要滑幾個螢幕。改完之後頁面不應該變長。新東西先放結論，細節收起來，要看再點開。

## 參考文獻

文獻支持的是做法，不是這裡的成績。這裡的成績全是模擬資料。

### 學術文獻

1. Liu, D., Zhao, Y., Xu, H., Sun, Y., Pei, D., Luo, J., Jing, X., Feng, M. Opprentice: Towards Practical and Automatic Anomaly Detection Through Machine Learning. ACM Internet Measurement Conference (IMC) 2015, pp. 211–224. <https://doi.org/10.1145/2815675.2815679>
   - 支持：人只要定期標出異常，程式自動選偵測方法、參數和門檻。
   - 提醒：他們在真實資料上的目標是抓到率和準確率各 0.66 以上，比這裡的過關線鬆。
2. Goswami, M., Challu, C., Callot, L., Minorics, L., Kan, A. Unsupervised Model Selection for Time-series Anomaly Detection. ICLR 2023. <https://arxiv.org/abs/2210.01078>
   - 支持：沒有標註時，可以用「注入的合成異常」來選方法，效果接近用部分標註來選。
3. Chatterjee, S., Bopardikar, R., Guerard, M., Thakore, U., Jiang, X. MOSPAT: AutoML based Model Selection and Parameter Tuning for Time Series Anomaly Detection. arXiv:2205.11755, 2022. <https://arxiv.org/abs/2205.11755>
   - 支持：先做出乾淨的資料，再注入位置已知的異常，用來自動選方法和參數。
4. Lavin, A., Ahmad, S. Evaluating Real-time Anomaly Detection Algorithms – the Numenta Anomaly Benchmark. IEEE ICMLA 2015. <https://arxiv.org/abs/1510.03336>
   - 支持：評分要算時間。早抓到加分，誤報扣分。
5. Carrasco, J., López, D., Aguilera-Martos, I., García-Gil, D., Markova, I., García-Barzana, M., Arias-Rodil, M., Luengo, J., Herrera, F. Anomaly Detection in Predictive Maintenance: A New Evaluation Framework for Temporal Unsupervised Anomaly Detection Algorithms. arXiv:2105.12818, 2021. <https://arxiv.org/abs/2105.12818>
   - 提醒：把早晚和誤報混成一個總分，會太獎勵「不誤報」，漏抓很多也能拿高分。所以這裡先看過關線，再比誰早。
6. Wu, R., Keogh, E. Current Time Series Anomaly Detection Benchmarks are Flawed and are Creating the Illusion of Progress. IEEE Transactions on Knowledge and Data Engineering, 2021. <https://doi.org/10.1109/TKDE.2021.3112126>
   - 提醒：測試資料常見四種毛病：太簡單、異常太密、標註錯、異常總在資料尾端。紅隊的題目還沒對照檢查。

### 業界做法（產品文件，不是學術文獻）

7. IBM Instana. Adaptive thresholds in Smart Alerts（產品文件）. <https://www.ibm.com/docs/en/SSE1JP5/src/pages/adaptive-threshold/adaptive-thresholds-in-smart-alerts.html>
   - 一致：需要至少 14 天連續資料，並定期重新訓練。
8. New Relic. Anomaly detection（產品文件）. <https://docs.newrelic.com/docs/alerts/create-alert/set-thresholds/anomaly-detection/>
   - 一致：需要 1 到 4 週的歷史資料。硬上限和規格仍然用固定門檻。

查閱日期：2026-12-26
