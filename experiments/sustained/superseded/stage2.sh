#!/bin/bash
# bash stage2.sh：凍結之後，驗收、最後一批、特別的題目，各讀一次。兩份同時跑，約 40 分鐘
cd "$(dirname "$0")"
for job in "general check check" "general final final" "special special special"; do set -- $job
  nice -n 10 node run.js $1 $2 12 $3 0/2 > /tmp/sus-$3-0.log 2>&1 & nice -n 10 node run.js $1 $2 12 $3 1/2 > /tmp/sus-$3-1.log 2>&1 & wait
  node -e "const X=require('./lib.js'),{join}=require('./run.js');X.save('results-$3.json',join(X.load('results-$3-p0.json'),X.load('results-$3-p1.json')))" && rm results-$3-p0.json results-$3-p1.json; done
