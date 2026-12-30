# 「持續 N 分鐘都高於一條線」

結論在 `REPORT.md`，一頁版在 `QUICK.md`。全部是模擬資料。這是重做的版本；前一版在 `superseded/`，已撤回，不要引用。

```bash
mkdir -p _snapshot && git -C ../.. archive 6307ffd site rules experiments/generalize | tar -x -C _snapshot   # 引擎和上一個實驗，不進版控
mkdir -p _snapshot/experiments/generalize/_snapshot && git -C ../.. archive 7757fd3 site rules judge.js redteam.js | tar -x -C _snapshot/experiments/generalize/_snapshot
ln -sfn ../_snapshot superseded/_snapshot
bash grids.sh; bash grids2.sh          # 格子，只用調校種子，約 1.5 到 2 小時
node picks.js; node freeze.js          # 挑規則、凍結。這時還沒有產生新的兩批種子
bash stage2.sh                         # 驗收、最後一批、特別案例、三種雜訊假設，約 45 分鐘
node indep.js 0/2 & node indep.js 1/2 & wait; node indep.js join   # Python 獨立重算，約 30 分鐘
node measure.js                        # 給真實資料的量測，先在模擬上試
node prom.js; node prom14.js           # 規則檔、單元測試（約 15 分鐘）；14 天的線放進真的 Prometheus 比
node recipe-test.js                    # 量測腳本的測試
node report.js --write; node check.js  # 表寫進報告；對帳約 1 分鐘
node check.js --redo=check             # 從頭重跑：check、final 各約 10 分鐘，world 約 25 分鐘，special 約 45 分鐘
```

交接用的 zip（`dist/`）是整個資料夾，`results-*.json` 和 `superseded/` 都在裡面，可以直接重跑對帳。

種子：調校 8001–8012，驗收 8101–8112，最後 9501–9512，特別案例 9601–9612。

| 檔案 | 用途 |
|---|---|
| `lib.js` | 規則拆成三塊：平均、線、持續。雜訊假設在載入時換一個數字，快照不動 |
| `grid.js`、`table.js`、`picks.js`、`picks.json`、`results-tuning.json` | 三個家族一樣大的格子、挑法、凍結的規則 |
| `freeze.js`、`frozen.json` | 凍結的雜湊 |
| `run.js`、`stage2.sh` | 測一批資料 |
| `measure.js` | 真實資料的第一個問題，先在模擬上試 |
| `measure_recipe.py`、`recipe-test.js` | 同一個問題，在內部環境跑的腳本，和它的測試（真的 Prometheus，只在本機） |
| `prom.js`、`prom14.js`、`rules-sustained.yml` | Prometheus |
| `report.js`、`check.js`、`claims.js`、`indep.js`、`indep.py`、`dump.js` | 表和對帳 |

格子檔（`results-grid-*`）不進版控。沒有它，`check.js` 會跳過「重新挑一次」。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
