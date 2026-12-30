# oh-brilliant-detector

## 提早偵測實驗室（第一階段：模擬）

在使用者受影響（impact）的至少 15 分鐘前，先知道系統在劣化。這個 repo 是 demo site 和它背後的程式。

## 整包下載（Base64）

整個資料夾打包成一個純文字檔。每次提交前用 `sh tools/make_dist.sh` 重做，所以和程式是同一個 commit：

- [`dist/early-detection-lab.zip.b64`](dist/early-detection-lab.zip.b64)：整個資料夾的 zip，轉成 Base64 文字。
- [`dist/README.md`](dist/README.md)：這一版的大小、SHA-256、還原方法。

還原：`base64 -d early-detection-lab.zip.b64 > early-detection-lab.zip`（Windows：`certutil -decode early-detection-lab.zip.b64 early-detection-lab.zip`）。

zip 裡是這個資料夾的全部檔案，只少 `dist/` 自己（它不能包住自己），所以解開後的資料夾裡，上面兩個連結是空的。

## 裡面有什麼

| 路徑 | 用途 |
|---|---|
| `site/index.html` | demo site，分四頁：概觀 Overview（`#understand`）、模擬 Simulation（`#play`）、回測 Backtest（`#try`，可以匯入自己的檔案算；還沒用真實資料跑過）、上線 Rollout（`#use`，還沒做）。直接用 Chrome 或 Edge 打開檔案就能用，不連任何外面的網址；也可以用靜態伺服器：`cd site && python3 -m http.server 8000` |
| `site/engine.js` | 共用引擎：模擬資料、偵測方法（每個對應一段 PromQL）、計分。頁面和回測用同一份 |
| `site/extra.js` | 後來加的偵測方法：突波濾除（委員會）、`ratio_height`（Strategy 5+7，出自 `experiments/strategies/`）、`sigma_nojump`（Strategy 2 用 sigma 衡量，出自 `experiments/both/`）。另有只給回測工具用的六種（EWMA、CUSUM、長短視窗、分位數線、連續點，出自 `experiments/allstrategies/`），參數調校頁不會出現 |
| `site/ablation.js` | 規則的固定名字（Strategy 1–8），還有逐條拿掉規則：哪條先告警、少了它及時偵測減少幾次、它帶來幾次誤報 |
| `site/rules.js` | 規則組：靜態門檻、方案 A、方案 B、合併版；還有頁面上的說明文字 |
| `site/app.js` | 頁面邏輯和圖：四頁的切換、評估報告、參數調校 |
| `site/redteam-view.js` | 「對抗測試（Red team）」那一區的畫面 |
| `site/try.js` | 「回測 Backtest」那一頁：讀檔、表單、把報告畫成表和圖、標記。計算全部在 `backtest-core.js`、`backtest-multi.js`（好幾個單位一起看）和 `backtest-strategies.js`（各種策略的比較），所以數字和 `backtest/cli.js` 一樣 |
| `site/backtest-*.js`、`site/sim-table.js` | 從 `backtest/` 複製來的，不要手改。由 `tools/sync_backtest.js` 產生 |
| `backtest/` | 真實資料回測：核心、命令列、設定檔範例、自我檢查。除了候選規則集，還會印兩張表：「各策略在這份資料上的結果」（15 種策略各一列），和「三級告警上限：可以影子上線比較的候選（不是建議採用）」。選項 `--budgets` 改上限、`--pick T1`–`T3` 或 `F1`–`F15` 細看、`--no-strategies` 不印。給 `--expr` 會寫規則檔：`rules.yml` 是基線規則，候選另外成檔、只記錄。`--tag` 把兩次輸出的名字分開。說明在 `backtest/README.md` |
| `HANDOFF.md`、`CLAUDE.md`、`AGENTS.md` | 給在內部環境執行的人或 agent：怎麼用真實資料跑回測。後兩份內容一樣，要一起改 |
| `site/copy.js`、`site/style.css` | 說明文字、樣式 |
| `site/tour.js` | 操作導覽：八步。只會換頁、選選單、按按鈕，不碰引擎 |
| `judge.js` | 裁判。拿一份規則檔，在很多組 14 天資料上評估 |
| `redteam.js`、`site/redteam.js` | 對抗測試（Red team）：11 種手法 × 3 個強度，對每個受測規則集評估 |
| `optimize.js` | 參數搜尋（實驗），說明在下面 |
| `optimizer/` | 搜尋的結果檔和報告 `REPORT.md` |
| `site/search-results.js` | 頁面用的搜尋結果。由 `tools/export_search_results.js` 產生，不要手改 |
| `site/regime-results.js` | 頁面一打開就用的七種資料情境（regime）的評估結果。由 `tools/export_regime_results.js` 產生，不要手改 |
| `rules/*.json` | 規則檔，可以直接丟給裁判。`merged.json` 是現在的基線規則；`merged-2026-12-27.json` 是基線規則的前一版，`experiments/cusum`、`experiments/both` 和回測的比較列讀它，不要改；`merged-2026-12-26.json` 是再前一版，`experiments/sigma` 和 `experiments/tradeoff` 讀它，不要改；`hand-v1.json` 是更早的（換成 Strategy 之前，人工調的），`optimize.js` 拿它當人工版。`merged-before-redteam.json` 是對抗測試之前的版本，`merged-no-median.json` 是只跟前 1 天同時段比的對照版；`searched.json` 是搜尋的原始輸出，不能上線 |
| `committee/` | 兩個方案各自的設計報告 |
| `tools/` | `check_strategy_rules.js`（偵測方法和規則組的對帳，加 `--promtool <路徑>` 會用 promtool 比）、`rule_text.js`（印出 Prometheus 規則檔，見下面）、PromQL 語法檢查、畫面截圖、把搜尋結果匯出給頁面、`sync_backtest.js`（把回測核心複製進 `site/`；加 `--check` 只比對） |

## 規則的名字和分級

每一種規則有固定的名字。網站、規則檔的說明、命令列都用這一套。

| 名字 | 做什麼 | 程式裡的 `method` |
|---|---|---|
| Strategy 1 靜態門檻 | 門檻設在界限：超過 10 分鐘就告警，也就是保底。較低的那條叫「低於界限」 | `static` |
| Strategy 2 偏離基線（倍數） | 比基線高出一個倍數，而且持續一段時間 | `ratio_base`；含突波濾除（spike filter）：`ratio_nojump` |
| Strategy 2 偏離基線（sigma） | 比基線高出好幾個 sigma。sigma＝這條序列自身的波動幅度，用最近 3 天算 | `sigma_nojump`（含突波濾除） |
| Strategy 3 趨勢斜率 | 上升速度超過每小時增量門檻 | `slope` |
| Strategy 4 低點上移 | 視窗內的最低點有沒有上移 | `floor_rise` |
| Strategy 5 偏離基線＋絕對高度 | 比基線高，而且高過一個固定高度 | `ratio_height`（和 Strategy 7 一起） |
| Strategy 7 持續與解除（`for` / `keep_firing_for`） | 持續一段時間才告警；低於解除倍數才解除（resolve） | 同上 |
| Strategy 8 分級（page / notify） | 分兩級：page、notify | 規則裡的 `"tier"` |

- **分級的寫法**：規則加 `"tier": "notify"` 就是 notify，沒寫就是 page。
- **改了 `rules/merged.json` 之後**：`site/rules.js` 也要改成一樣，再跑 `node tools/export_regime_results.js`，網站才會用新的評估結果。忘了跑，網站會自己現場算（要等 20 秒到 1 分半），不會顯示舊的。
- **評估結果只看 page 的規則**：必要條件、主指標、誤報、合格標準、同分時比較都是。`Engine.evalRules` 只跑 page 的規則。
- **notify 層另外報告，不影響結論**：提前 notify（page 或 notify，有一個至少提前 15 分鐘）、非事故時的 notify 次數（每 14 天，最差的測試案例和平均）。在 `Engine.scoreRules(...)` 的 `notice` 和 `Engine.aggregate(...)` 的 `notice`。
- **兩組規則**：基線規則（動態基線規則，Dynamic baseline）以自身基線為主，每個指標都留一條靜態門檻保底。靜態門檻（Static threshold，`rules/baseline-static.json`）是對照組，門檻由本專案參考常見做法自訂，不是任何人線上實際的設定；Latency 的就設在規格（SLO，30 秒）上。
- **現在的基線規則**：Queue 分兩級；CPU 是 Strategy 1＋Strategy 5+7；Memory 是 Strategy 1＋Strategy 2；Latency 是 Strategy 1＋兩種 Strategy 2（倍數、sigma），任一條成立就告警。
- **2026-12-28 換過 Latency**，照 `experiments/both/` 的 G3。依倍數的規則偵測緩慢漂移，依 sigma 的規則偵測快速上升。其他指標沒動。
  - 好處：Latency 的提前偵測，七種資料情境加起來從 281 變 332 件（共 420 件），多的大多是一小時內衝上去的。平均從 83.0% 到 86.1%。誤報最差從 14.3 降到 8.2 次，現在最差的是 CPU。
  - 沒變：主指標還是 77.5%。最差的是基線水位高 30%，那一種沒有變好。
  - 成本：雜訊 3 倍時少提前偵測 4 件（42 變 38）。一般雜訊時，Latency 的誤報沒有變少，「完全正常」的測試案例還多一點（對抗測試，14 天 0 到 0.1 次變 0.1 到 0.4 次）。
  - 依倍數的規則，在驗收資料上只有雜訊 3 倍時用得到（少了它少提前偵測 7 件）；其他六種資料情境拿掉也沒差。所以「偵測規則」頁的逐條比較表（只看基準情境）會寫它「未用到」。
  - 成本：線上要多存 3 條序列，其中一條每分鐘掃 3 天。前 6 小時不會告警，滿 3 天才準。
- **2026-12-27 換過參數**，照 `experiments/tradeoff/`。換的是兩處：Latency 的偏離基線加上突波濾除（Strategy 2）；CPU 的偏離基線＋絕對高度、持續與解除（Strategy 5+7）。
  - 好處：七種資料情境都合格（之前 5 種）；誤報最差從 103.1 降到 14.3 次；主指標從 75.0% 到 77.5%。
  - 成本：解除變慢，最慢 10% 從 6–17 分變成 16–25 分（合格標準是 30 分）。基準情境的提前偵測率從 86.3% 降到 83.8%，七種裡有五種變少。Latency 要持續 15 分鐘，一小時內衝上去的常常來不及。
  - （12-28 之後，Latency 已經再換過。上面這幾行是當時的數字。）
  - 沒有採用：放寬 Queue 的 notify 規則。notify 會少很多，但約 75 到 100 分鐘堆滿的 Queue 常常來不及提前 notify（90 分鐘的 0/8）。數字在 `experiments/tradeoff/candidate-package.NOTE.md`。
- CPU 這條要知道兩件事：流量永久上移之後，會持續告警約 7 天；基線水位高 30% 時，提前偵測從 40/40 掉到 34/40，沒有漏報（看下面「依資料情境」）。
- `optimizer/` 和 `experiments/` 是做完的實驗，裡面用的是舊名稱，沒有改。`optimize.js` 印出來的「參數」那一欄也是舊名稱。

```bash
node tools/check_strategy_rules.js    # 對帳：偵測方法和實驗逐分鐘一樣、評估結果和實驗一樣、網站和規則檔一樣
node tools/rule_text.js latency txn:p95_seconds LatencyDrifting   # 印出 Prometheus 規則檔：先存的序列加告警
```

## 怎麼跑回測

```bash
node judge.js rules/merged.json --seeds 101-120                      # 沒用來設計規則的 20 組資料
node judge.js rules/merged.json --seeds 101-120 --level 1.15         # 壓力測試一：基線水位高 15%
node judge.js rules/merged.json --seeds 101-120 --profile weekend    # 壓力測試二：週末流量只有平日七成
node judge.js rules/merged-no-median.json --seeds 101-120 --profile weekend   # 對照：沒開取中位數
node judge.js rules/baseline-static.json --seeds 101-120             # 對照組：靜態門檻
node judge.js rules/merged.json --seeds 101-105 --verbose            # 每次事故的明細
node judge.js rules/merged.json --regimes                            # 依資料情境（regime），再給總評估結果，約 12 秒
```

每組資料是 28 天。前 14 天只有正常狀況，給「跟基線比」當歷史；後 14 天才有事故、才評估。
流量的寫法有三種：`daily`（每天差不多）、`flat`（24 小時都在跑，日夜差很小）、`weekend`（週末只有平日七成）。

seeds 1–20 是設計規則用的，101–120 是驗收用的。調校規則的時候不要看 101 以後的評估結果。

## 依資料情境（regime），和總評估結果

同一批測試案例，換七種資料情境各測試一次。一次只改一件事：

| 代號 | 名稱 | 改什麼 |
|---|---|---|
| `base` | 基準 | 水位 1 倍、每天有日夜起伏、一般雜訊 |
| `level085` | 基線水位低 15% | 水位 0.85 倍 |
| `level115` | 基線水位高 15% | 水位 1.15 倍 |
| `level130` | 基線水位高 30% | 水位 1.3 倍 |
| `flat` | 流量平坦 | 日夜差很小 |
| `weekend` | 週末流量低 | 週末只有平日七成 |
| `noisy` | 雜訊 3 倍 | 每分鐘的上下跳動放大 3 倍 |

- **總評估結果 = 每一項都取最差的資料情境。** 七種都合格才合格。平均只當參考，不進結論。
- 清單（`REGIMES`）和「取最差」的規則（`overall`）只寫在 `site/engine.js`。網站和 `judge.js` 用同一份；跑測試案例的是 `site/redteam.js` 的 `regimeJob`。
- 每種資料情境測試什麼：慢變事故（種子 101–120）、突升（step）的容易和中等（種子 301–308）、干擾案例三個強度和完全正常（種子 301–308）。
- 誤報取最差的測試案例：事故案例的空檔、每一種干擾案例的每個強度、完全正常，各算一組。所以「基準」的誤報會比沒加 `--regimes` 時高，那邊不含干擾案例。
- **網站不現場算**：先算好存在 `site/regime-results.js`，一打開就有。檔裡有規則、種子、資料情境清單、合格標準的指紋；對不起來就改成現場算。報告最下面可以在瀏覽器裡重算，並告訴你和預先計算的一不一樣。
- 指紋不含程式本身。改了 `site/engine.js`、`site/extra.js` 或 `site/redteam.js`，一定要重跑產生器，再用 `--check` 確認。
- 雜訊在產生資料時就放大（`Engine.simulate` 的 `noise`），使用者受影響的時間跟著算對。Latency 的「異常比例」取樣誤差不放大，因為交易量沒變。
- 注意：水位高 15%、30% 和雜訊 3 倍時，有些干擾案例真的超過界限 10 分鐘以上，照定義是事故，所以整組不算進誤報（評估結果裡的 `faClean`）。`--regimes` 和網站會寫有幾組。加 `--fa-all` 就連它們也算（舊算法，`experiments/sigma` 對帳用）。

```bash
node judge.js rules/merged.json --regimes                                        # 種子 101-120、301-308，和網站一樣
node judge.js rules/baseline-static.json --regimes --seeds 101-105 --rt-seeds 301-302   # 換種子
node tools/export_regime_results.js                                              # 更新網站用的評估結果，約 12 秒
node tools/export_regime_results.js --check                                      # 對帳：預先計算的 = 重算的
```

## 對抗測試（Red team）

對抗測試專門產生測試案例來檢驗規則。每一種手法有三個強度：容易、中等、困難。
攻擊是真的事故；干擾案例看起來像異常，其實是非事故；正常就是沒有任何異常。受測的一方就是一份規則檔。

```bash
node redteam.js --seeds 301-312                                    # 四份規則檔都測試
node redteam.js --seeds 301-312 --teams merged-before-redteam,merged   # 看對抗測試之後改了什麼
```

合格：容易和中等的攻擊全部偵測到，延遲告警也算（突升的，15 分鐘內告警）；干擾案例和正常資料只列誤報幾次，不影響合格（加 `--budget N` 才照 N 次判，`optimize.js` 對帳用）；困難的只用來了解能力上限，不計入。
主指標：及時偵測幾次，也就是至少比使用者受影響早 15 分鐘告警；突升的，是 15 分鐘內告警。不影響合格。
對抗測試資料的種子：調校用 401 起，驗收用 301 起，兩邊不混用。手法定義在 `site/redteam.js`。

注意：對抗測試和規則是同一個人寫的，不算真正獨立。它用來擋掉不合格的規則、防止改壞；規則對不對，要靠真實事故重播和線上實測。

## 參數搜尋（實驗，沒有採用）

`optimize.js` 一次調一個指標：每個參數訂幾個候選值，組合全部試過。先看合不合格（全部偵測到、誤報在預算內、告警解除時間、突升反應時間），合格的比及時偵測幾次（定義和對抗測試一樣），一樣多再比前置時間（最慢 10%），再來選規則少的。2026-12-26 用新的定義重跑過。
調校和驗收用不同的資料，驗收資料選完才看。

```bash
node optimize.js --check                  # 計分對帳
node optimize.js --metric all             # 正式搜尋，約 3 分鐘
node optimize.js --metric all --frontier  # 取捨曲線（誤報對及時偵測率），約 3 分鐘，寫 optimizer/frontier-*.json，不改搜尋結果
node optimize.js --metric queue --probe   # 補充試算，cpu 也可以
node tools/export_search_results.js       # 重跑之後，更新頁面用的 site/search-results.js
```

- **這次搜尋用的誤報預算是 1 次**，固定寫在 `optimize.js` 的 `SEARCH_FA`，存檔的結果才對得起來。現在誤報沒有合格標準，還沒照新的規則重新搜尋。`site/app.js` 的 `SEARCH_FA` 要和它一樣。
- 取捨曲線在第 4 步「參數調校」的參數搜尋裡（`site/curve.js`），資料也由 `tools/export_search_results.js` 併進 `site/search-results.js`。
- 結果在 `optimizer/results-*.json`，報告在 `optimizer/REPORT.md`。
- `rules/searched.json` 不能上線：CPU 放的是最接近的，不是合格的；Queue 在調校資料上合格，驗收誤報超出當時的預算（1 次）。
- 「人工版」是 `rules/hand-v1.json`，也就是換成 Strategy 之前的那一組。
- 正式搜尋選中的沒有採用。現在 `rules/merged.json` 裡 Queue 的 page 規則，用的是補充試算選中的（`optimizer/results-queue.probe.json`）。
- `experiments/strategies/run.js` 的「merged」指的也是 `hand-v1.json` 的內容。它直接讀 `rules/hand-v1.json`，所以 `rules/merged.json` 換版之後，`--check` 還是全部一致。`experiments/sigma` 和 `experiments/tradeoff` 的「merged」「現在」同理，讀的是 `rules/merged-2026-12-26.json`；`experiments/cusum` 和 `experiments/both` 讀的是 `rules/merged-2026-12-27.json`。

## 事故的定義，和一組規則

- 定義：超過界限持續 10 分鐘以上是事故；不到 10 分鐘是突波，不該告警。這是先訂的預設，可以改（`TARGET.limitHoldMin`）。
- 基線規則是一組規則，以自身基線為主，各管一種異常型態（pattern），評估結果看整組。每個指標有一條 Strategy 1 靜態門檻保底：超過界限 10 分鐘就告警，偵測突升（step）。
- 合格標準之一：突升的，15 分鐘內要告警（`TARGET.jumpAlertMin`）。使用者馬上受影響，所以不算進前置時間。
- 每一條規則都要證明自己有用：拿掉它，看及時偵測減少幾次、誤報少幾次（`site/ablation.js`，頁面在「偵測規則」）。

## 怎麼評一組規則

照這個順序看。概觀頁的「評估結果」和第 3 步的評估報告，都從 `site/app.js` 的同一份清單（`METRICS`）畫。

1. **必要條件（M0）**：偵測率（recall）100%。事故期間到結束後 60 分鐘內有告警就算，延遲告警也算。漏報一件就不合格。
2. **主指標（M1）**：提前偵測率。有幾成事故在使用者受影響的至少 15 分鐘前就告警了（`TARGET.minLead`，留給值班的人反應；更晚的算延遲告警）。沒有合格標準，越高越好，附 95% 信賴下限。
   **成本指標（M2 誤報，false positive）**：每 14 天幾次，最差的測試案例算。只列次數，不判合不合格。誤報的成本低，漏報和延遲告警的成本高；合格標準等有真實資料再定（2026-12-26 決定）。
3. **合格標準（M3、M4）**：告警解除時間在事故結束後 30 分鐘內（最慢 10%）；突升的 15 分鐘內告警。
4. **主指標一樣時**：誤報少的排前面；再一樣，看 M5。
5. **同分時比較（M5）**：比前置時間（最慢 10%），期望最慢的一次也提前 15 分鐘。

合格 = 必要條件和兩項合格標準都通過。比好壞先看主指標和誤報，不要只數幾種資料情境合格。
不用 F1：它會跟著事故多寡變，也看不出早晚。F1、F2 只放在取捨曲線裡當參考。
網站上 M0–M5 都是總評估結果：七種資料情境裡最差的。
`judge.js` 用同一條規則印結論。沒加 `--regimes` 時只測試一種資料情境，資料裡沒有突升的案例，也沒有干擾案例。
M0 和 M1 用同一批慢變事故算；突升的案例只用在 M4。
有些事故從開始到使用者受影響不到 15 分鐘，不可能提前偵測，也沒有排除，所以 M1 不一定能到 100%。最多能到多少，`judge.js` 和頁面會寫。
`optimize.js` 和第 4 步用同一套結構。

同一個指標上的規則一起評估：兩種 queue 異常型態共用同一份規則，互相造成的誤報也算進去。

目標寫在 `engine.js` 的 `TARGET`。

## 已知的限制

- 資料全是模擬的。真的證明要等第二階段放進真實的 Prometheus 資料（14 天試跑，28 天正式）。
- PromQL 語法檢查過；Latency 的三條用 promtool（Prometheus 的檢查工具）和引擎每分鐘比過，一樣。回測工具的 15 種策略，用模擬資料抽幾組在 Prometheus 2.53.2 上逐分鐘比過，也一樣。都還沒在真實環境的 Prometheus 上跑過。
- sigma 是 0 的時候（一半以上的時間與基線相同，例如很粗的整數），高一點點就會告警。模擬裡沒有這種序列。
- 其他限制寫在頁面最下面。

## 第二階段要加的

- 已經有的：匯入 Prometheus 資料、放進事故時間、評估、排候選規則集、標記沒有紀錄的告警。各種策略的比較和三級候選。頁面是「回測 Backtest」，命令列是 `backtest/cli.js`。只用模擬資料驗過，還沒用真實資料跑過
- 留一段資料只驗不調。現在是在同一份資料上挑、同一份資料上算，會偏樂觀
- 閉環：用真實資料自動掃參數，每個系統找出最合的規則組合。搜尋程式已經有了（`optimize.js`），目前只跑過模擬資料
- 獨立的對抗測試資料產生器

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

文獻支持的是做法，不是這裡的評估結果。這裡的評估結果全是模擬資料。

### 學術文獻

1. Liu, D., Zhao, Y., Xu, H., Sun, Y., Pei, D., Luo, J., Jing, X., Feng, M. Opprentice: Towards Practical and Automatic Anomaly Detection Through Machine Learning. ACM Internet Measurement Conference (IMC) 2015, pp. 211–224. <https://doi.org/10.1145/2815675.2815679>
   - 支持：人只要定期標出異常，程式自動選偵測方法、參數和門檻。
   - 提醒：他們在真實資料上的目標是偵測率（recall）和準確率各 0.66 以上，比這裡的合格標準鬆。
2. Goswami, M., Challu, C., Callot, L., Minorics, L., Kan, A. Unsupervised Model Selection for Time-series Anomaly Detection. ICLR 2023. <https://arxiv.org/abs/2210.01078>
   - 支持：沒有標註時，可以用「注入的合成異常」來選方法，效果接近用部分標註來選。
3. Chatterjee, S., Bopardikar, R., Guerard, M., Thakore, U., Jiang, X. MOSPAT: AutoML based Model Selection and Parameter Tuning for Time Series Anomaly Detection. arXiv:2205.11755, 2022. <https://arxiv.org/abs/2205.11755>
   - 支持：先做出乾淨的資料，再注入位置已知的異常，用來自動選方法和參數。
4. Lavin, A., Ahmad, S. Evaluating Real-time Anomaly Detection Algorithms – the Numenta Anomaly Benchmark. IEEE ICMLA 2015. <https://arxiv.org/abs/1510.03336>
   - 支持：評分要算時間。提前偵測加分，誤報扣分。
5. Carrasco, J., López, D., Aguilera-Martos, I., García-Gil, D., Markova, I., García-Barzana, M., Arias-Rodil, M., Luengo, J., Herrera, F. Anomaly Detection in Predictive Maintenance: A New Evaluation Framework for Temporal Unsupervised Anomaly Detection Algorithms. arXiv:2105.12818, 2021. <https://arxiv.org/abs/2105.12818>
   - 提醒：把早晚和誤報混成一個總分，會太獎勵「不誤報」，漏報很多也能拿高分。所以這裡先看合格標準，再比前置時間。
6. Wu, R., Keogh, E. Current Time Series Anomaly Detection Benchmarks are Flawed and are Creating the Illusion of Progress. IEEE Transactions on Knowledge and Data Engineering, 2021. <https://doi.org/10.1109/TKDE.2021.3112126>
   - 提醒：測試資料常見四種毛病：太簡單、異常太密、標註錯、異常總在資料尾端。對抗測試的案例還沒對照檢查。

### 業界做法（產品文件，不是學術文獻）

7. IBM Instana. Adaptive thresholds in Smart Alerts（產品文件）. <https://www.ibm.com/docs/en/SSE1JP5/src/pages/adaptive-threshold/adaptive-thresholds-in-smart-alerts.html>
   - 一致：需要至少 14 天連續資料，並定期重新訓練。
8. New Relic. Anomaly detection（產品文件）. <https://docs.newrelic.com/docs/alerts/create-alert/set-thresholds/anomaly-detection/>
   - 一致：需要 1 到 4 週的歷史資料。硬上限和規格仍然用固定門檻。

查閱日期：2026-12-26
