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
| `rules/*.json` | 四份規則檔，可以直接丟給裁判 |
| `committee/` | 兩個方案各自的設計報告 |
| `tools/` | PromQL 語法檢查 |

## 怎麼跑回測

```bash
node judge.js rules/merged.json --seeds 101-120            # 沒用來設計規則的 20 組資料
node judge.js rules/merged.json --seeds 101-120 --level 1.15   # 壓力測試：平常水位高 15%
node judge.js rules/baseline-static.json --seeds 101-120   # 對照組：固定門檻
node judge.js rules/merged.json --seeds 101-105 --verbose  # 每次事故的明細
```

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

- 匯入 14 天 Prometheus 資料（`query_range` 的 JSON），標事故區間，用同一個裁判打分數
- 閉環：自動掃參數，每個系統找出最合的規則組合；留一段資料只驗不調
- 誤報、漏抓的區間標記後放回來重跑
- 獨立的紅隊資料產生器
