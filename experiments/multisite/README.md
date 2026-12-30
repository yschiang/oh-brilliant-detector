# multisite：同一個服務有好幾個站點，要怎麼看

報告在 `REPORT.md`。`QUICK.md` 是最早的快速版，已被取代。

## 怎麼重跑

```bash
cd experiments/multisite
mkdir -p _snapshot && git -C ../.. archive 98021db site rules judge.js redteam.js experiments/both experiments/tradeoff README.md | tar -x -C _snapshot
bash jobs1.sh            # 格子表：調參 7001–7012 要先跑 node grid.js t_<指標> <指標> 6 7001-7012 full med3
bash jobs1b.sh           # 「多加一條」的格子
node tuneall.js          # 調參，寫 results-tune.json
node away.js --write     # 挑「多加一條」的門檻，寫 params.json
node combtune.js         # 合在一起的 Latency 線調參，寫進 params.json
bash jobs2.sh c 7101-7112 7101-7106 && bash jobs3.sh c 7101-7112 && bash jobs4.sh   # 驗收
bash jobs2.sh f 7201-7212 7201-7206 && bash jobs3.sh f 7201-7212                     # 最後那一批
for m in latency queue cpu; do node grid.js f_$m $m 6 7201-7212 full med3; done
touch cache/final-done && node tuneall.js latency,queue,cpu f
node promrules.js --test # 規則檔、語法、逐分鐘比對（promtool 放在 /tmp/prom）
node report.js --write   # 把表寫進 REPORT.md
node ringsens.js         # 通知次數靠哪些假設
node check.js            # 對帳；加 --all 重跑全部種子
```

一個核心全部跑完大約三小時。`cache/` 和 `_snapshot/` 不進版控。

| 檔案 | 做什麼 |
|---|---|
| `gen.js` | 多站點資料 |
| `detect.js`、`options.js` | 規則、同儕、計分；每一種做法 |
| `sweepworlds.js`、`extra.js` | 跑主要的情境；審查之後加的情境 |
| `grid.js`、`tune.js`、`tuneall.js`、`away.js`、`combtune.js` | 調參 |
| `notify.js` | 模擬 Alertmanager 的分組和通知 |
| `luck.js` | 碰巧會抓到幾件 |
| `sens.js` | 同儕含不含自己，差多少 |
| `ringsens.js` | 通知次數靠哪些假設 |
| `promrules.js`、`rules-multisite.yml` | Prometheus 規則 |
| `check.js` | 對帳 |
| `frozen-before-final.sha1` | 讀最後那一批之前，程式和參數的指紋 |

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
