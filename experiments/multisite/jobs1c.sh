cd "$(dirname "$0")"
while pgrep -f "jobs1b.sh" >/dev/null; do sleep 2; done
node away.js --write
bash jobs2.sh c 7101-7112 7101-7106
