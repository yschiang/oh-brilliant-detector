#!/bin/bash
# 審查之後加的。兩份同時開也可以（有鎖）。需要先有 params-few.json（見 README）
cd "$(dirname "$0")"; go() { n=$1; shift; [ -f cache/$n.json ] && return; mkdir cache/$n.lock 2>/dev/null || return; nice -n 10 node "$@" > cache/$n.log 2>&1 || echo "失敗 $n" >> cache/fail.log; rmdir cache/$n.lock; }
for p in "c 91" "f 92"; do set -- $p; for m in latency queue cpu; do go $1_base_$m round2.js baseline $1_base_$m $m ${2}01-${2}12; done; go $1_base_few round2.js baseline $1_base_few latency ${2}01-${2}12 few; done
for m in queue latency cpu; do go r2_shapetune_$m round2.js shapetune $m; done
go r2_size_smooth round2.js size r2_size_smooth; go r2_size_few round2.js size r2_size_few few; go r2_shut round2.js shut
for m in latency queue cpu; do go r2_overlap_$m round2.js overlap $m; done
go r2_quiet_smooth sweep.js r2_quiet_smooth latency main 9301-9312 quiet '{"noAway":true}'
go r2_quiet_few sweep.js r2_quiet_few latency main 9301-9312 quiet '{"few":true,"noAway":true}'
for m in queue latency cpu; do while [ ! -f cache/r2_shapetune_$m.json ]; do sleep 5; done; go r2_shapescore_$m round2.js shapescore $m; done
while [ ! -f params-few-trace.json ]; do sleep 5; done
for s in 01-04 05-08 09-12; do go r2_pool_$s poolsweep.js r2_pool_$s 93${s:0:2}-93${s:3:2}; done
while ls -d cache/r2_*.lock > /dev/null 2>&1; do sleep 3; done; touch cache/r3.done
