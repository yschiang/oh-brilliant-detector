#!/bin/bash
# 兩份同時跑：目前的雜訊假設、接近 0，再來兩種別的雜訊假設（只用前 6 個調校種子）
cd "$(dirname "$0")"
run() { nice -n 10 node grid.js $1 $2 $3 > /tmp/g-$1-$2-$3.log 2>&1; }
run err 0.99 a & run err 0.99 b & wait
run zero 0.99 a & run zero 0.99 b & wait
run err 0 a & run err 0.9993 a & wait
