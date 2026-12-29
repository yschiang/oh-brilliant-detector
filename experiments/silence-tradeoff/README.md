# 貼地（沒聲音）：誤報和及時抓到的取捨

交易量掉下去、停在那裡。多接受幾次誤報，可以多抓到幾件？結論在 `REPORT.md`。全部是模擬資料。資料、紅隊和規則從 `../silence` 讀，只讀不改。這裡不選答案，不訂線。

```bash
node experiments/silence-tradeoff/run.js --all              # 全部重跑，兩個核心約 5 分鐘（畫線約 2.5 分、讀四批資料約 2.5 分）
node experiments/silence-tradeoff/run.js --check            # 對帳，約 3 分鐘。先跑過 --all 或 --tune，才有隨機候選那一項
node experiments/silence-tradeoff/run.js --tables           # 從結果檔印出所有的表，含每一批的明細
node experiments/silence-tradeoff/run.js --tables --write   # 把表寫進 REPORT.md 的標記之間
```

`--all` 分三步，也可以分開跑：`--tune` 只用調參資料畫線、挑點、存檔；`--read` 讀存好的點，考四批資料，不挑任何東西；`--swap` 只看調參，換掉 5 分鐘的計時比一比。

| 檔案 | 用途 |
|---|---|
| `lib.js` | 快的計分、取捨線、抽稀、每一列的完整成績 |
| `run.js` | 入口 |
| `check.js` | 對帳：對上次的結果檔、對引擎、跑上次的 `--check` |
| `tables.js` | 產生報告的表 |
| `results-frontier.json` | 每一類的取捨線、報告選的點、格子怎麼放寬 |
| `results-readout.json` | 報告每一列在四批資料的成績：攻擊 × 強度 × 型態、碰巧、反應時間 |
| `results-swap-tuning.json` | 換計時的對照，只有調參 |
| `results-check.json` | 對帳結果 |
| `results-candidates-all.json` | 每一個候選的成績，約 9 MB，不進版控，重跑就有 |

種子：調參 5001–5012，驗收 6101–6112，加驗 6201–6212，新資料 6301–6312。只要 Node，不用裝套件，重跑結果一樣。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
