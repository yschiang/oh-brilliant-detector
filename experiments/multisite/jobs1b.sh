cd "$(dirname "$0")"
while pgrep -f "jobs1.sh" >/dev/null; do sleep 2; done
for m in latency queue cpu; do node grid.js tx_$m $m 6 7001-7012 extra med3; done
echo done
