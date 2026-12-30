# 累積證據：CUSUM、EWMA

問題：「把偏離累積起來」會不會比現在的規則更早抓到慢慢飄的事故？考 Latency、CPU、Queue 叫人層。結論在 `REPORT.md`。全部是模擬資料。只動這個資料夾，不選答案、不訂線。

```bash
node experiments/cusum/run.js --tune      # 只用調參資料：試整個格子、畫線、挑點。約 13 分鐘
node experiments/cusum/run.js --read      # 讀定好的點，考三批資料，不挑。約 10 分鐘
node experiments/cusum/run.js --extra     # 盲點、碰巧、記憶、缺口。約 17 分鐘
node experiments/cusum/run.js --promtool  # 規則語法和單元測試。約 8 分鐘。找 /tmp/prom，也可以在後面給路徑
node experiments/cusum/run.js --check     # 對帳。約 2 分鐘。要先跑過 --tune
node experiments/cusum/run.js --tables    # 印出所有的表；加 --write 寫進 REPORT.md 的標記之間
node experiments/cusum/run.js --all       # 前四步加寫表，一個核心約 48 分鐘
```

時間是在兩個核心、另一個核心有別人在用的機器上量的。每一步只用一個核心。`--metric latency` 只跑一個指標。記憶體不夠就加 `node --max-old-space-size=5000`。

| 檔案 | 用途 |
|---|---|
| `lib.js` | 資料、累積的規則（快的和慢的各一份）、計分、格子 |
| `sweep.js` | 一次替幾萬組候選計分 |
| `run.js` | 入口：畫線、挑點、讀資料 |
| `extra.js` | 報告列的點：盲點、碰巧、起伏之後、流量變高之後、缺口 |
| `gaps.js` | 有缺樣本時 Prometheus 會怎麼算 |
| `promtool.js` | 規則文字、語法檢查、單元測試 |
| `check.js` | 對帳 |
| `tables.js` | 產生報告的表 |
| `results-frontier-*.json` | 線上的每一點、規則、調參成績 |
| `results-readout-*.json` | 三批資料的成績 |
| `results-extra-*.json` | 盲點、碰巧、記憶、缺口 |
| `results-candidates-*.json` | 每一個候選的調參成績，共約 85 MB，不進版控，重跑就有。`--check` 的 c1 要用 |

種子：調參 1–20、401–408；驗收 101–120、301–308；新資料 1101–1120、1201–1208。只要 Node，不用裝套件。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
