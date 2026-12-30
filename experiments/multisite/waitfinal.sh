cd "$(dirname "$0")"
while pgrep -f "jobs5.sh|jobs6.sh" >/dev/null; do sleep 3; done
touch cache/final-done
node tuneall.js latency,queue,cpu f > cache/tune-f.log
echo final ready
