# 加上請求量

同時看兩條線（請求量、完成量），會不會比只看一條好？考貼地（沒聲音）、CPU、Queue 叫人層；Latency 只考「請求量當附註」。結論在 `REPORT.md`。全部是模擬資料，不選答案、不訂線。

```bash
node --max-old-space-size=5000 experiments/paired/run.js --all      # 全部，一個核心約 70 分鐘
node --max-old-space-size=5000 experiments/paired/run.js --tune     # 只用調參資料畫線、挑點，約 19 分鐘
node experiments/paired/run.js --read tuning,seen,fresh             # 讀定好的點，不挑。一批約 11–14 分鐘；加 --metric cpu 只讀一種
node experiments/paired/run.js --promtool                           # 規則語法和單元測試，約 6 分鐘，找 /tmp/prom
node experiments/paired/run.js --promtool-b                         # 只做「請求量當附註」那兩組；加 --syntax 只查語法
node experiments/paired/run.js --check                              # 對帳，約 4 分鐘。要先跑過 --tune 和 --read tuning,seen。加 --light 只重做最後一段
node experiments/paired/run.js --tables --write                     # 重寫 REPORT.md 裡的表和 rules-all.yml.txt
```

| 檔案 | 用途 |
|---|---|
| `snapshot/` | 從 commit 02cdb07 複製來的程式和結果，只讀。說明文字換過一個詞 |
| `lib.js` | 三條線的產生器（每一種說法）、快的規則、區間 |
| `slow.js` | 另外寫的慢版，對帳用 |
| `sweep.js` | 格子、取捨線、挑點 |
| `read.js`、`framingb.js` | 讀定好的點；做法 B（只加附註） |
| `promtool.js`、`promb.js`、`rules-all.yml.txt` | Prometheus 規則文字和測試 |
| `check.js`、`tables.js` | 對帳；報告的表 |
| `results-frontier-*`、`results-readout-*`、`results-framing-b-*` | 線和點；三批成績；做法 B |
| `results-candidates-*` | 每一個候選，不進版控，重跑就有 |

種子：調參 1–20、401–408，貼地 5001–5012；看過的 101–120、301–308，6101–6112；全新 1501–1520、1601–1608，6401–6412。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
