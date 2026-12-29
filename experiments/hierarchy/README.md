# hierarchy：同一個服務，三層標籤，要在哪一層偵測

報告在 `REPORT.md`。`QUICK.md` 是最早的快速版，已被取代。資料全部是模擬的。

## 怎麼重跑

```bash
cd experiments/hierarchy
mkdir -p _snapshot && git -C ../.. archive bc84d73 site rules judge.js redteam.js experiments/multisite | tar -x -C _snapshot
node tune.js 9001-9012          # 調參，寫 params.json（約 20 分鐘）
bash stage1.sh                  # 快速版（4 個種子）
bash stage2.sh c 91             # 驗收 9101–9112；兩個核心都空的時候可以同時開兩份
bash stage2.sh f 92             # 最後那一批 9201–9212；會先對 frozen-before-final.sha1，要先把 frozen-copy/ 的兩個檔案放回來
POOLTUNE=params-few-trace.json node -r ./pool.js tune.js 9001-9012 /tmp/x.json  # 請求很少的時候，另外挑一次參數
bash stage3.sh                  # 審查之後加的（新種子 9301–9312）；兩個核心都空可以開兩份
node promrules.js --test        # 規則檔、語法、逐分鐘比對（promtool 放在 /tmp/prom）
node dump.js 9101-9112 | python3 indep.py   # 另外用 Python 寫的一份，結果存成 results-indep.json 裡的 c；最後那一批存成 f
node tables.js --write          # 把表寫進 REPORT.md
node check.js                   # 對帳；--all 重跑主要那一批
```

`cache/` 和 `_snapshot/` 不進版控。快照裡的檔案沒有改過，只多一個指回自己的連結（multisite 的程式從那裡讀 `site/`、`rules/`）。

| 檔案 | 做什麼 |
|---|---|
| `env.js` | 從快照借用 multisite 的程式 |
| `gen.js` | 三層的資料、事故、小漂移、請求很少的雜訊 |
| `analyse.js` | 兩層的線、規則、標籤、碰巧 |
| `tune.js`、`params.json` | 中間層的參數、慢的那一條 |
| `sweep.js`、`view.js` | 跑世界、加總 |
| `size.js` | 多小才算看不準 |
| `notify.js` | 模擬 Alertmanager |
| `past.js`、`gap.js` | 14 天、缺資料 |
| `promrules.js`、`rules-hierarchy.yml` | Prometheus 規則和單元測試 |
| `round2.js`、`pool.js`、`poolsweep.js`、`stage3.sh`、`params-few-trace.json` | 審查之後加的考題 |
| `frozen-copy/` | 凍結之後改過的檔案，原本的版本 |
| `tables.js` | 報告裡的表 |
| `dump.js`、`indep.py`、`results-indep.json` | 獨立重算 |
| `check.js` | 對帳 |
| `frozen-before-final.sha1` | 讀最後那一批之前，程式和參數的指紋 |

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
