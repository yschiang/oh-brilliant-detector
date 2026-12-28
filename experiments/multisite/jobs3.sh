cd "$(dirname "$0")"
P=$1; R=$2
for m in latency queue cpu; do node extra.js $P $m $R; node notify.js ${P}n_$m $m $R; done
for m in latency queue cpu; do node luck.js ${P}l_$m $m $R bW,bX,cW,cX,B,A,bH,bWt,bHt; node grid.js ${P}14_$m $m 6 $R full w1; done
echo done
