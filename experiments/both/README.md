# 兩條一起用：倍數管慢的，sigma 管快的

問題：任一條叫就叫，會不會比現在的規則、比只用倍數、比只用 sigma 都好？考 Latency、CPU、Queue 叫人層。結論在 `REPORT.md`。全部是模擬資料。只動這個資料夾，不選答案、不訂線。

```bash
node --max-old-space-size=5000 experiments/both/run.js --tune      # 只用調參資料：找線、挑點。約 39 分鐘
node experiments/both/run.js --read      # 讀定好的點，考四批資料，不挑。約 9 分鐘
node experiments/both/run.js --extra     # 盲點、碰巧、記憶、缺口。約 11 分鐘
node experiments/both/run.js --promtool  # Latency 的規則語法和單元測試。約 37 分鐘。找 /tmp/prom，也可以在後面給路徑
node --max-old-space-size=5000 experiments/both/run.js --check     # 對帳。約 20 分鐘。要先跑過 --tune
node experiments/both/run.js --tables    # 印出所有的表；加 --write 寫進 REPORT.md 的標記之間
node --max-old-space-size=5000 experiments/both/run.js --all       # 前四步加寫表
```

一次只用一個核心。`--metric latency` 只跑一個指標，兩個核心可以各跑一個，`--tune` 就約 20 分鐘。Queue 的 `--tune` 要約 5 GB 記憶體，不要跟別的一起跑。`--set fresh` 只讀一批。

| 檔案 | 用途 |
|---|---|
| `lib.js` | 資料、規則（sigma 有快的和慢的各一份）、計分、格子 |
| `sweep.js` | 一次替很多組計分；先估、再精算，找取捨線；「每一項不比現在差」的定義 |
| `run.js` | 入口：找線、挑點、讀資料 |
| `extra.js` | 報告列的點：盲點、碰巧、起伏之後、流量變高之後、缺口 |
| `gaps.js` | 有缺樣本時 Prometheus 會怎麼算，sigma 也用缺了樣本的 3 天重算 |
| `promtool.js` | Latency 的規則文字、語法檢查、單元測試 |
| `check.js` | 對帳 |
| `tables.js` | 產生報告的表 |
| `results-frontier-*.json` | 線上的每一點、規則、調參成績 |
| `results-readout-*.json` | 四批資料的成績，還有拿掉其中一部分的成績 |
| `results-extra-*.json` | 盲點、碰巧、記憶、缺口 |
| `results-promtool.json`、`results-check.json` | 單元測試、對帳 |
| `results-candidates-*.json` | 每一個單邊候選、精算過的合併候選，不進版控，重跑就有。`--check` 的 c4 要用 |

種子：調參 1–20、401–408；驗收 101–120、301–308；1101 組 1101–1120、1201–1208；全新 1301–1320、1401–1408。只要 Node，不用裝套件。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
