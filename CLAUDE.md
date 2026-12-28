# 給 agent：在內部環境用真實資料跑回測

**只有一種情況要看這份：有人請你在內部環境裡，用這包工具拿真實資料跑回測。** 其他工作（改網站、改程式、做實驗）請忽略這份。

先讀 `HANDOFF.md`，照它的步驟做。這裡只列最重要的。

## 三條規矩

1. **真實的資料和名稱不離開內部環境。** 包含數字、指標名稱、主機和站點名稱、設定檔、`result.json`、`rules.yml`。
2. **能帶走的只有 `summary.md`**，它只有數字。帶走之前，要有人看過。由人帶，不是你送。
3. **不要改規則、評分方式、模擬成績表**（`rules/`、`site/engine.js`、`site/extra.js`、`backtest/core.js`、`backtest/multi.js`、`backtest/sim-table.js`）。覺得哪裡不對，寫下來回報。

不確定能不能做的，先停下來問請你做事的人。

## 第 0 步：確認工具是好的

```bash
node backtest/selftest.js
```

約 2 到 4 分鐘。最後一行要寫「沒過的有 0 項」。有沒過的就停，回報那一列。

## 第一次跑

全部的單位一起跑。資料用最細的標籤匯出，層級標籤全部留著，不要先加總或平均。複製範例到這個資料夾外面，把 `<…>` 換掉，`levels` 換成你們的標籤名稱（由粗到細），不用的線刪掉：

```bash
cp backtest/config.example.json ../backtest-first.json
node backtest/cli.js --config ../backtest-first.json
```

事故檔每一件至少要寫一個層級的欄位。Queue 每個單位的極限不一樣時，要分開給。

結果在設定檔的 `out` 那個資料夾。每張表怎麼看，寫在 `backtest/README.md` 第 4 節。

## 要交回來的

- 每個指標的 `summary.md`。單位只有代號，對照在 `result.json`，留在本機。
- `HANDOFF.md` 裡「請帶回來回答的問題」那張表的答案。
- 哪裡看不懂、哪裡出錯。錯誤訊息裡可能有名稱，不要直接附；只附「可以帶走的只有這一句」後面那一句。其他的用自己的話寫，名稱換掉，請人看過再帶。資料不要附。
