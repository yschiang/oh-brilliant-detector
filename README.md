# oh-brilliant-detector

## 提早偵測實驗室（第一階段：模擬）

在使用者有感之前，先知道系統在變壞。這個 repo 是 demo site 和它背後的程式。

## 裡面有什麼

| 路徑 | 用途 |
|---|---|
| `site/index.html` | demo site。用任何靜態伺服器開：`cd site && python3 -m http.server 8000` |
| `site/engine.js` | 共用引擎：模擬資料、偵測手法（每個對應一段 PromQL）、計分。頁面和回測用同一份 |
| `site/extra.js` | 委員會新增的手法（排除瞬跳） |
| `site/rules.js` | 規則組：現在的做法、方案 A、方案 B、合併版；還有頁面上的說明文字 |
| `site/app.js` | 頁面邏輯和圖 |
| `judge.js` | 裁判。拿一份規則檔，在很多組 14 天資料上打分數 |
| `rules/*.json` | 五份規則檔，可以直接丟給裁判。`merged.json` 是建議的版本（跟昨天、上週、上上週比，取中間值），`merged-no-median.json` 是只跟昨天比的對照版 |
| `committee/` | 兩個方案各自的設計報告 |
| `tools/` | PromQL 語法檢查 |

## 怎麼跑回測

```bash
node judge.js rules/merged.json --seeds 101-120                      # 沒用來設計規則的 20 組資料
node judge.js rules/merged.json --seeds 101-120 --level 1.15         # 壓力測試一：平常水位高 15%
node judge.js rules/merged.json --seeds 101-120 --profile weekend    # 壓力測試二：週末流量只有平日七成
node judge.js rules/merged-no-median.json --seeds 101-120 --profile weekend   # 對照：沒開取中間值
node judge.js rules/baseline-static.json --seeds 101-120             # 對照組：固定門檻
node judge.js rules/merged.json --seeds 101-105 --verbose            # 每次事故的明細
```

每組資料是 28 天。前 14 天只有正常狀況，給「跟平常比」當歷史；後 14 天才有事故、才打分數。
流量型態有三種：`daily`（每天差不多）、`flat`（24 小時都在跑，日夜差很小）、`weekend`（週末只有平日七成）。

seeds 1–20 是設計規則用的，101–120 是驗收用的。調規則的時候不要看 101 以後的分數。

## 三個分數和目標

1. 抓到率：每次事故都在使用者有感之前叫（100%）
2. 提早量：最慢的一次也要提早 15 分鐘
3. 誤報：每種 pattern 14 天內最多 1 次

目標寫在 `engine.js` 的 `TARGET`。

## 已知的限制

- 資料全是模擬的。真的證明要等第二階段放進 14 天的 Prometheus 資料。
- PromQL 語法用 parser 檢查過，還沒在真的 Prometheus 上跑過。
- 其他限制寫在頁面最下面。

## 第二階段要加的

- 匯入至少 4 週的 Prometheus 資料（`query_range` 的 JSON），標事故區間，用同一個裁判打分數。4 週是因為取中間值要用到兩週前的資料
- 閉環：自動掃參數，每個系統找出最合的規則組合；留一段資料只驗不調
- 誤報、漏抓的區間標記後放回來重跑
- 獨立的紅隊資料產生器
