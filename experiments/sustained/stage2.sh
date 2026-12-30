#!/bin/bash
# bash stage2.sh：凍結之後，驗收、最後一批、特別案例、三種雜訊假設，各讀一次。兩份同時跑
cd "$(dirname "$0")"
go() { nice -n 10 node run.js $1 $2 $3 0/2 $4 > /tmp/s-$3-0.log 2>&1 & nice -n 10 node run.js $1 $2 $3 1/2 $4 > /tmp/s-$3-1.log 2>&1 & wait
  node -e "const X=require('./lib.js'),{join}=require('./run.js');X.save('results-$3.json',join(X.load('results-$3-p0.json'),X.load('results-$3-p1.json')))" && rm results-$3-p0.json results-$3-p1.json; }
go general check check; go general final final; go special special special
for p in 0 0.9 0.9993; do go general final world-$p $p; done
