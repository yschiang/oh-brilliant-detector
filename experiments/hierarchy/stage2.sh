#!/bin/bash
# 完整版。bash stage2.sh c 91 （驗收 9101–9112）；bash stage2.sh f 92 （最後那一批，只跑一次，先寫好 frozen-before-final.sha1）
# 兩個核心都空的時候，可以同時開兩份：有鎖，不會重複跑
# 主要的情境、「請求很少」12 個種子；變化形、大小、通知、14 天、缺資料用前 4 到 6 個
cd "$(dirname "$0")"; P=$1; S=$2; go() { n=$1; shift; [ -f cache/$n.json ] && return; mkdir cache/$n.lock 2>/dev/null || return; nice -n 10 node "$@" > cache/$n.log 2>&1 || echo "失敗 $n" >> cache/fail.log; rmdir cache/$n.lock; }
if [ "$P" = f ]; then sha1sum -c frozen-before-final.sha1 || exit 1; fi
for m in latency queue cpu; do go ${P}_$m sweep.js ${P}_$m $m main ${S}01-${S}12 main; done
for m in latency queue cpu; do go ${P}_notify_$m notify.js ${P}_notify_$m $m ${S}01-${S}06; done
for m in latency queue cpu; do go ${P}_size_$m size.js ${P}_size_$m $m ${S}01-${S}04; done
go ${P}_size_few size.js ${P}_size_few latency ${S}01-${S}04 few
go ${P}_few_latency sweep.js ${P}_few_latency latency main ${S}01-${S}12 short '{"few":true,"noAway":true}'
for m in latency queue cpu; do go ${P}_uneven_$m sweep.js ${P}_uneven_$m $m uneven ${S}01-${S}04 short; done
for m in queue cpu; do go ${P}_odd_$m sweep.js ${P}_odd_$m $m oddlimit ${S}01-${S}04 short '{"noAway":true}'; done
go ${P}_blip_latency sweep.js ${P}_blip_latency latency main ${S}01-${S}06 quiet '{"sharedBlip":true,"noAway":true}'
for m in latency queue cpu; do go ${P}_past_$m past.js ${P}_past_$m $m ${S}01-${S}06; done
for m in latency queue cpu; do go ${P}_gap_$m gap.js ${P}_gap_$m $m ${S}01-${S}06; done
while ls -d cache/${P}_*.lock > /dev/null 2>&1; do sleep 3; done; touch cache/$P.done
