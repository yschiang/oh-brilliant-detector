cd "$(dirname "$0")"
while pgrep -f "jobs2.sh c" >/dev/null; do sleep 2; done
bash jobs2.sh f 7201-7212 7201-7206
