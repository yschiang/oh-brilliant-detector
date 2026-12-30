# 四種業界策略的實驗（Strategy 5–8）

業界常用的四種做法，在這裡有沒有用？結論在 `REPORT.md`。全部是模擬資料。這裡的規則還沒放進網站，也沒動到其他檔案。

| 檔案 | 用途 |
|---|---|
| `run.js` | 入口：對帳、搜尋、判定、印表。格子寫在最上面 |
| `lib.js` | 新規則、PromQL、資料、區間計分。「平常」和計分用 `site/engine.js`，分組照抄 `optimize.js` |
| `results-queue.json`、`results-cpu.json`、`results-memory.json`、`results-latency.json` | 報告每張表背後的數字，含每一組試過的參數 |
| `results-check.json` | 對帳結果 |
| `results-promtool.json` | PromQL 在真的 Prometheus 程式上跑的結果 |

```bash
node experiments/strategies/run.js --check    # 對帳，約 30 秒
node experiments/strategies/run.js --all      # 全部重跑，兩個核心約 7 分鐘
node experiments/strategies/run.js --tables   # 從結果檔印出表和 PromQL
node experiments/strategies/run.js --tune     # 只看調參資料，不寫檔
node experiments/strategies/run.js --promtool <promtool 的路徑>   # 選用，要自己下載 Prometheus
```

只要 Node，不用裝套件。種子固定，重跑結果一樣。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
