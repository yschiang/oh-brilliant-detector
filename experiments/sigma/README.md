# Strategy 2 偏離常態：用倍數量，還是用 sigma 量

「比平常高多少」可以用倍數量，也可以用 sigma 量（sigma = 這條線自己平常抖多大）。哪一種好？結論在 `REPORT.md`。全部是模擬資料。這裡的規則還沒放進網站，也沒動到其他檔案。

| 檔案 | 用途 |
|---|---|
| `run.js` | 入口：對帳、搜尋、判定、印表。格子、排名、判定都寫在裡面，跑之前就訂好 |
| `lib.js` | sigma 的三種算法、規則、PromQL、七種型態的資料。「平常」和計分用 `site/engine.js`；區間計分用 `experiments/strategies/lib.js` |
| `results-latency.json`、`results-memory.json`、`results-cpu.json`、`results-queue-page.json`、`results-queue-notify.json` | 報告每張表背後的數字，含每一組試過的參數 |
| `results-combined.json` | 整組換上之後，五種模式一起考 |
| `results-check.json` | 對帳結果 |
| `results-promtool.json` | PromQL 在真的 Prometheus 程式上跑的結果 |

```bash
node experiments/sigma/run.js --check    # 對帳，約 2 分鐘
node experiments/sigma/run.js --all      # 全部重跑，兩個核心約 14 分鐘
node experiments/sigma/run.js --tables   # 從結果檔印出所有的表和 PromQL
node experiments/sigma/run.js --promtool <promtool 的路徑>   # 選用，要自己下載 Prometheus
```

只要 Node，不用裝套件。種子固定，重跑結果一樣。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
