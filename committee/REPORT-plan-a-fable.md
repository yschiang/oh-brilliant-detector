# Fable design: early-detection rules (tuned on seeds 1-20 only)
## (a) Scorecard: baseline (`baseline_static.json`), then this design (`rules.json --extra extra.js`), seeds 1-20
```
┌─────────┬────────────────┬──────┬──────────┬──────┬──────┬──────────┬──────────┬───────────┬─────────────────────┐
│ (index) │ pattern        │ 事故 │ 提早抓到 │ 太晚 │ 漏抓 │ 最慢提早 │ 中位提早 │ 誤報/14天 │ 達標                │
├─────────┼────────────────┼──────┼──────────┼──────┼──────┼──────────┼──────────┼───────────┼─────────────────────┤
│ 0       │ 'queue_steady' │ 60   │ 60       │ 0    │ 0    │ '2分'    │ '24分'   │ '0.00'    │ 'FAIL(提早量)'      │
│ 1       │ 'queue_zigzag' │ 40   │ 40       │ 0    │ 0    │ '4分'    │ '73分'   │ '0.00'    │ 'FAIL(提早量)'      │
│ 2       │ 'memory'       │ 40   │ 40       │ 0    │ 0    │ '31分'   │ '99分'   │ '0.00'    │ 'PASS'              │
│ 3       │ 'cpu'          │ 40   │ 40       │ 0    │ 0    │ '2分'    │ '43分'   │ '0.00'    │ 'FAIL(提早量)'      │
│ 4       │ 'latency'      │ 60   │ 0        │ 60   │ 0    │ '-77分'  │ '-5分'   │ '3.80'    │ 'FAIL(抓到率+誤報)' │
└─────────┴────────────────┴──────┴──────────┴──────┴──────┴──────────┴──────────┴───────────┴─────────────────────┘
合計 20 組 × 14 天：事故 240，提早抓到 180（75.0%），太晚 60，漏抓 0，最慢提早 -77分，中位提早 31分，誤報 76 次
┌─────────┬────────────────┬──────┬──────────┬──────┬──────┬──────────┬──────────┬───────────┬────────────────┐
│ (index) │ pattern        │ 事故 │ 提早抓到 │ 太晚 │ 漏抓 │ 最慢提早 │ 中位提早 │ 誤報/14天 │ 達標           │
├─────────┼────────────────┼──────┼──────────┼──────┼──────┼──────────┼──────────┼───────────┼────────────────┤
│ 0       │ 'queue_steady' │ 60   │ 60       │ 0    │ 0    │ '23分'   │ '86分'   │ '0.00'    │ 'PASS'         │
│ 1       │ 'queue_zigzag' │ 40   │ 40       │ 0    │ 0    │ '36分'   │ '175分'  │ '0.00'    │ 'PASS'         │
│ 2       │ 'memory'       │ 40   │ 40       │ 0    │ 0    │ '153分'  │ '347分'  │ '0.00'    │ 'PASS'         │
│ 3       │ 'cpu'          │ 40   │ 40       │ 0    │ 0    │ '559分'  │ '1084分' │ '0.00'    │ 'PASS'         │
│ 4       │ 'latency'      │ 60   │ 60       │ 0    │ 0    │ '6分'    │ '133分'  │ '0.00'    │ 'FAIL(提早量)' │
└─────────┴────────────────┴──────┴──────────┴──────┴──────┴──────────┴──────────┴───────────┴────────────────┘
合計 20 組 × 14 天：事故 240，提早抓到 240（100.0%），太晚 0，漏抓 0，最慢提早 6分，中位提早 251分，誤報 0 次
目標：抓到率 100%、最慢也提早 >= 15 分鐘、每個 pattern 誤報 <= 1 次/14 天
```
Latency lead >= 15 min is not physically reachable for the `fast` class: its runway (onset to impact) is 14-29 min
(median 22; 2 of 20 are under 15) and p95 needs 3-12 min just to leave the normal band. Measured onset-to-alert delay
is 5-14 min (median 9), so fast-class lead is 6-20 min (median 13); 7 of 20 reach 15. Slow >= 76 min, step >= 189 min.
Queue `fast` class (runway 34-64 min) alerts 11-12 min after onset: lead 23-53 min.

## (b) Rules: 5 patterns, 6 rules, 1 new method
1. queue_steady A: "queue has stayed above twice its normal peak for longer than any batch burst lasts."
   `queue_depth > 1000`, `for: 30m`. Normal peaks at about 700; a burst is over in <= 26 min. 800-1200, 25-35m: still pass.
2. queue_steady B: "queue has been climbing faster than 2400/h for 10 minutes without a pause."
   `deriv(queue_depth[5m]) * 3600 > 2400`, `for: 10m`. A burst keeps a 5m slope positive <= 7 min; the fast class climbs
   4000-8000/h. 2000-3000/h, window 4-6m, for 9-12m: still pass. Rule A alone is late on the fast class (min lead 0).
3. queue_zigzag: "the trough has not come back to normal for 100 minutes."
   `queue_depth > 1000`, `for: 100m`. A benign zigzag returns to baseline every <= 90 min. Scores like
   `floor_rise(100m, 300)` but is plainer. 700-1200 and 95-110m: no false alarm, min lead 26-41 min.
4. memory: "memory has stayed above the normal band longer than any big job lasts."
   `memory_used_percent > 65`, `for: 45m`. Normal stays under about 60%; a big job lasts <= 29 min. 60-70%, 35-60m: still pass.
5. cpu: "the 30-minute average is 20% above the same time yesterday, for an hour."
   `avg_over_time(cpu_used_percent[30m]) / avg_over_time(cpu_used_percent[30m] offset 1d) > 1.2`, `for: 60m`.
   An 8-min spike lifts a 30m average for 38 min: `for: 30m` gave 0.60 FA/14d, 45m and 60m gave 0. Ratio 1.15-1.3: still pass.
6. latency, new method `gradual`: "p95 is above normal and it crept there; it did not jump there in one minute."
   `txn_duration_seconds > 19 and max_over_time((txn_duration_seconds / (txn_duration_seconds offset 1m))[15m:1m]) < 1.5`,
   `for: 2m` (metric = the p95 recording rule). 19s: highest normal p95 is 18.6s for one minute, 17.9s for three in a row;
   false alarms start at 17.5s. 1.5x: spikes jump about 1.8x or more in one minute, real ramps about 1.25x at most; 1.2-1.8
   gives the same score. 15m look-back outlasts the 9-min spike. Why a new method: `static 19s` needs `for: 10m` to outlast
   a spike, giving fast-class lead min -2 / median 5 with 1 late; `gradual` gives min 6 / median 13, 0 late, 0 false alarms.

Given up on purpose: (i) a second latency rule (slope + the same no-jump gate) adds about 3 min on the fast class, but its
false alarms went from 0.05 to 1.15 per 14d when `for` moved 5m to 3m: too touchy, not shipped. (ii) `gradual` as the only
queue_steady rule scores better (min lead 27/94/271 vs 23/67/244 for fast/medium/slow) but breaks at jump 1.4 and
divides by zero on an idle queue. (iii) latency threshold 18s buys 2 min of lead and leaves 0.5s of false-alarm margin.
## (c) Fragile on real data
- 1000 / 65% / 19s are this simulation's normal band. Every real service needs its own numbers.
- Every `for:` is "longest benign event in the simulation plus margin" (26-min burst, 90-min zigzag, 29-min job, 9-min
  spike). A longer real batch or job becomes a false alarm; nothing here adapts.
- The two queue rule sets exclude each other: steady rules on zigzag data give 11.3 FA/14d; the zigzag rule on steady
  data is late on all 20 fast incidents (median -63 min). One queue showing both behaviours cannot have both.
- cpu rule is blind the day after an incident (yesterday is high) and will fire on Monday-vs-Sunday differences.
- `gradual` assumes a spike arrives within one scrape. A spike that builds over 2-3 minutes passes the gate.
## (d) Missing from the simulation
- Weekly cycle, holidays, deploys and restarts (level shifts), missing scrapes, many instances per metric.
- Noise is stationary and bell-shaped. Real p95 is heavy-tailed and jumpy at low traffic (few requests per bucket).
## (e) Most valuable next iteration
Replay these 6 rules on 4-8 weeks of real Prometheus history with past incidents labelled (same judge, real series) to
re-fit the two things the simulation invented: the normal band and the longest benign event. After that, replace the
absolute thresholds with "x times the service's own baseline" so one rule definition serves every service.
