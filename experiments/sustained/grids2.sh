#!/bin/bash
cd "$(dirname "$0")"; while pgrep -f grids.sh >/dev/null; do sleep 5; done; nice -n 10 node grid.js err 0.9 a > /tmp/g-err-0.9-a.log 2>&1
