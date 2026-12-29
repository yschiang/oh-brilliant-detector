# 「持續多少分鐘都偏高」：第三個候選

問題：規則看「多久」不看「多高」，會不會比較好。結論在 `REPORT.md`。全部是模擬資料，只動這個資料夾。`QUICK.md` 是 4 個種子的快看，留著對照。

```bash
mkdir -p _snapshot && git -C ../.. archive 6307ffd site rules experiments/generalize | tar -x -C _snapshot   # 上一個實驗，不進版控
mkdir -p _snapshot/experiments/generalize/_snapshot && git -C ../.. archive 7757fd3 site rules judge.js redteam.js | tar -x -C _snapshot/experiments/generalize/_snapshot   # 它自己要的引擎
node repro.js                                                  # 舊的候選要重現公布的數字，約 1 分鐘
node fix.js                                                    # 固定的線（對照）
for k in err err2 zero; do node grid.js $k 0/2 & node grid.js $k 1/2 & wait; done; node oldgrid.js 0/2 & node oldgrid.js 1/2 & wait   # 格子，只用調參種子，約 25 分鐘
node picks.js; node quick.js; node freeze.js                   # 挑點、快看、凍結
bash stage2.sh                                                 # 驗收、最後一批、特別的題目，約 30 分鐘
node calm.js; node follow.js freeze; node follow.js 0/2 & node follow.js 1/2 & wait; node follow.js join; node samefa.js   # 補考，約 15 分鐘
node indep.js; node prom.js                                    # 獨立重算約 20 分鐘；規則文字和單元測試約 25 分鐘，要 /tmp/prom 裡的 promtool
node report.js --write; node check.js                          # 表寫進報告；對帳
```

種子：調參 8001–8012，驗收 8101–8112，最後 8401–8412，特別的題目 8501–8512；補考 8601–8612、8701–8712。8201–8212、8301–8312 沒有用。

| 檔案 | 用途 |
|---|---|
| `lib.js` | 「持續偏高」的規則，包住上一個實驗的資料和計分 |
| `fix.js`、`fixed.json` | 固定的線 |
| `grid.js`、`oldgrid.js`、`table.js`、`picks.js`、`picks.json` | 格子、挑點 |
| `run.js`、`stage2.sh` | 考一批資料：一般題、再來一次、24 小時、小的、爆量、永久變多、安靜時段、難題 |
| `calm.js`、`follow.js`、`samefa.js`、`picks-calm.json` | 讀完最後一批之後的補考 |
| `freeze.js`、`frozen.json`、`frozen-follow.json` | 凍結 |
| `repro.js`、`indep.js`、`indep.py`、`dump.js`、`check.js`、`claims.js` | 對帳 |
| `prom.js`、`rules-sustained.yml` | Prometheus |
| `report.js` | 表 |

格子檔（`results-grid-*.json`，約 160 MB）不進版控。沒有它，`check.js` 會跳過「重新挑一次」。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
