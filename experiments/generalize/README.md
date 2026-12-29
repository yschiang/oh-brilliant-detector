# 規則跟著形狀走，不跟指標的名字

問題：新的序列只宣告方向、極限、是不是計數器，剩下從歷史讀，規則可不可以直接搬。另外考兩種錯誤數。結論在 `REPORT.md`。全部是模擬資料，只動這個資料夾。

```bash
mkdir -p _snapshot && git -C ../.. archive 7757fd3 site rules judge.js redteam.js | tar -x -C _snapshot   # 引擎，不進版控
node tune-err.js zero 12 zero; node tune-err.js err 12 err            # 錯誤數的格子，約 20 分鐘
for k in disk conns lag; do node tune-limit.js $k 12 $k; done         # 有極限的三種，約 5 分鐘
node matrix.js tuning 12 matrix-tuning; node picks.js; node side.js   # 現成規則的調參成績、挑點、補充數字
for s in check final; do node classify.js $s 12 shape-$s; node matrix.js $s 12 matrix-$s; node read.js $s 12 read-$s; node indep.js $s; done   # 每批約 25 分鐘
node side2.js                                                         # 標準誤差、頭一小時的差別，約 25 分鐘
node follow-tune.js; node follow.js                                   # 覆核之後補考：補調候選 5 分鐘，八種新情況 12 分鐘
node tune-limit.js pool 12 pool; node follow-pool.js                  # 不照 CPU 寫的連線數，約 3 分鐘
node prom.js                                                          # 規則文字、語法、單元測試，約 20 分鐘，要 /tmp/prom 裡的 promtool
node report.js --write; node check.js                                 # 表寫進報告；對帳，約 70 分鐘（--light 不重算成績，約 2 分鐘）
```

種子：調參 8001–8012，驗收 8101–8112，最後 8201–8212，覆核之後補考 8301–8312。`QUICK.md` 是 2 到 4 個種子的快看，留著對照。

| 檔案 | 用途 |
|---|---|
| `lib.js` | 新序列的背景、事故、沒事的題目、難題、「有感」的定義 |
| `rules.js` | 規則、計分、碰巧、照極限換算 |
| `shape.js`、`classify.js` | 認形狀 |
| `grid.js`、`tune-*.js`、`picks.js` | 格子、調參、挑點（`picks.json`） |
| `matrix.js`、`read.js`、`mix.js` | 現成規則的配對、讀一批資料、混在一起的錯誤 |
| `follow*.js`、`side*.js`、`picks-follow.json`、`picks-pool.json` | 覆核之後補考的題目、補調的候選、補充數字 |
| `prom.js`、`rules-errors.yml` | Prometheus |
| `report.js`、`check.js`、`dump.js`、`indep.js`、`indep.py` | 表、對帳、獨立重算 |

---

整包下載（Base64，整個資料夾）：[`dist/early-detection-lab.zip.b64`](../../dist/early-detection-lab.zip.b64)，大小和還原方法見 [`dist/README.md`](../../dist/README.md)。這兩個檔只在 repo 裡；解開的 zip 裡沒有。
