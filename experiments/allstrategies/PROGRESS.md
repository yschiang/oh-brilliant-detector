# 進度

- 06:21–07:12 第一位：寫程式、跑調校格子、挑選。被外部停止。
- 07:15–08:35 第二位：稽核（見 AUDIT.md）、放寬 Queue 和 Latency 的格子（只用調校資料）、08:01 格子重跑完、08:11 重新挑（`picks.json`）、08:27 調校讀數、08:35 候選清單（`candidates.json`）和封存（`frozen.json`，08:35:01）。中間約 08:00 執行代理的程式被重啟（機器沒有關）。
- 08:36 執行代理的程式又被重啟。封存之後 `read.js check` 可能剛開始就斷了，沒有留下檔案。
- 08:37 確認封存檔包含單獨挑選（三級 × 15 家族）和組合（保底＋1、保底＋2），程式和檔案的雜湊都對。用 `run.sh` 在背景跑：驗收 → 最後一批 → 敏感度。記錄在 `run.log`。有結果檔的步驟會跳過。
- 下一步：`report.js`（產生 REPORT.md、QUICK.md）、`check.js`、README.md。
- 08:40 驗收（`results-read-check.json`）跑完，和引擎對帳 11,375 次不一樣 0；最後一批和敏感度接著跑。下一步 report.js。
- 08:43 最後一批（`results-read-final.json`）跑完，對帳不一樣 0。敏感度在背景跑。正在寫 report.js：REPORT.md 和 QUICK.md 的數字全部由它從結果檔產生。
- 08:45 敏感度（`results-sens.json`）、`results-extract.json`、`report.js`（表）完成。正在寫 text.js（文字）、check.js、README.md。結論方向：Queue 只在不算干擾案例時被贏（Q4、Q9）；Memory 滿分；CPU 只在算干擾案例時被贏（C6、C8）；Latency 兩種算法都被 L5、L16 贏。（這一行的結論後來被覆核推翻一部分，看下面和 REPORT.md。）
- 08:48 check.js 0 不一樣，README.md 寫好。全部完成，只剩回報。
- 12-29 09:27 收到獨立覆核（/home/claude/review/allstrategies-review.md）。開始改報告：不重跑格子，封存檔和挑選不動。
- 12-29 09:28 neighbours.js（鄰居用同一條規則）在背景跑 → results-neighbours.json；接著重寫 report.js、text.js（網站的誤報算法放前面、加解除和突升的合格欄）、check.js 補鄰居。
- 12-29 09:32 report.js、text.js 重寫好，REPORT.md、QUICK.md 已產生。剩 check.js（補鄰居）、AUDIT、README、校對。
- 12-29 09:41 覆核的修改全部完成。check.js 0 不一樣（約兩分鐘），竄改鄰居或解除時間都會被抓到。沒有做：重跑格子、改 candidates.json（已封存，注意事項寫在 README 和 REPORT）。
- 12-29 12:07 依最後一次覆核更新文字：PromQL 現況（工具更新後）、5ef04fb 當時的說法留作紀錄、兩列計分效果和兩列真的漏報。沒有改任何成績數字。check.js 多比兩項。
