# 「沒聲音」實驗

交易量安靜下來（掉到 0、慢慢掉光、只剩一半），規則抓不抓得到？「多久沒聲音要叫」能不能從乾淨的歷史自己算？
結論在 `REPORT.md`。全部是模擬資料。這裡的規則還沒放進網站，也沒動到其他檔案。

| 檔案 | 用途 |
|---|---|
| `run.js` | 入口：對帳、搜尋、四個問題、加驗 |
| `search.js` | 搜尋格子、S1–S4 怎麼算、怎麼排名 |
| `lib.js` | 模擬交易量、紅隊、規則、區間計分。亂數、基準和計分對帳用 `site/engine.js` |
| `results-*.json`、`check.json` | 報告每張表背後的數字 |

```bash
node experiments/silence/run.js --check   # 對帳，約 2 秒
node experiments/silence/run.js --all     # 全部重跑，約 4 分鐘
```

也可以分開跑：`--main`（要先跑）、`--hand`、`--plans`、`--suit`、`--confirm`。
只要 Node，不用裝套件。種子固定，重跑結果一模一樣。

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
