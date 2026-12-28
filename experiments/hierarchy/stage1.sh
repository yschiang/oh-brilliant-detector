#!/bin/bash
# 快速版：Latency 和 Queue，4 個種子
cd "$(dirname "$0")"; while [ ! -f params.json ]; do sleep 5; done
nice -n 10 node sweep.js q_queue queue main 9101-9104 quick > cache/q_queue.log 2>&1
nice -n 10 node sweep.js q_latency latency main 9101-9104 quick > cache/q_latency.log 2>&1
touch cache/stage1.done
