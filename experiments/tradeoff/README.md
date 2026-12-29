# 誤報和提早抓到的取捨

當時用的五組規則（`rules/merged-2026-12-26.json`），參數放鬆或收緊，各會多幾次誤報、多抓到幾件？結論在 `REPORT.md`。全部是模擬資料。只動這個資料夾，不選答案、不訂線。

```bash
node experiments/tradeoff/run.js --all              # 全部重跑，兩個核心約 15 分鐘（畫線 11.5 分、讀三批資料 3.5 分）
node experiments/tradeoff/run.js --check            # 對帳，約 1 分鐘
node experiments/tradeoff/run.js --tables           # 從結果檔印出所有的表，含每一種型態
node experiments/tradeoff/run.js --tables --write   # 把表寫進 REPORT.md 的標記之間
```

`--all` 分兩步，也可以分開跑：`--tune` 只用調參資料畫線、挑點、存檔；`--read` 讀存好的點，考三批資料，不挑任何東西。

| 檔案 | 用途 |
|---|---|
| `lib.js` | 資料、快的規則算法、區間計分、五組規則的格子 |
| `run.js` | 入口：畫線、挑點、讀資料、對帳 |
| `tables.js` | 產生報告的表 |
| `results-frontier-*.json` | 取捨線上的每一點、現在的設定、格子。`worst` 是改看最差型態的線；`calm` 是 Latency 拿掉雜訊 3 倍的線 |
| `results-candidates-*.json` | 每一個候選在七種型態的成績（只有調參資料），欄位寫在檔頭。五個檔共約 7 MB，可以不進版控，重跑就有 |
| `results-readout-*.json` | 報告列的點，三批資料、七種型態的成績，含規則，可以直接貼進規則檔 |
| `results-check.json` | 對帳結果 |

種子：調參 1–20、401–408；驗收 101–120、301–308；新資料 701–720、901–908。只要 Node，不用裝套件，重跑結果一樣。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
