cd "$(dirname "$0")"
while pgrep -f "jobs4.sh" >/dev/null; do sleep 2; done
for m in queue cpu; do node notify.js cn_$m $m 7101-7112; done
bash jobs3.sh f 7201-7212
for m in latency queue cpu; do node grid.js f_$m $m 6 7201-7212 full med3; done
echo done
