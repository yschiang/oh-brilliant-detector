#!/bin/sh
# 封存之後的步驟。每一步做完才有結果檔；有檔就跳過，中斷了再跑一次就好
cd "$(dirname "$0")"
[ -f frozen.json ] || { echo 還沒有封存; exit 1; }
[ -f results-read-tuning.json ] || node read.js tuning
[ -f results-read-check.json ] || node read.js check
[ -f results-read-final.json ] || node read.js final
[ -f results-sens.json ] || node sens.js
echo 全部做完 "$(date)"
