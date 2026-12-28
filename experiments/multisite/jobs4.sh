cd "$(dirname "$0")"
while pgrep -f "jobs3.sh c" >/dev/null; do sleep 2; done
for m in latency queue cpu; do node grid.js t14_$m $m 6 7001-7012 full w1; done
echo done
