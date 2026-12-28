cd "$(dirname "$0")"
while pgrep -f "grid.js t_" >/dev/null; do sleep 2; done
for m in latency queue cpu; do for K in 3 6 12; do node grid.js m28_${m}_$K $m $K 7001-7012 mix med3; node grid.js m14_${m}_$K $m $K 7001-7012 mix w1; done; done
for m in latency queue cpu; do node grid.js c_$m $m 6 7101-7112 full med3; done
echo done
