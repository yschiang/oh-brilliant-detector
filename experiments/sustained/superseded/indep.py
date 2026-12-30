"""獨立重算「持續偏高」：不用這個資料夾裡任何規則或計分的程式，照報告的文字重寫。
用法：node dump.js check err base | python3 -I indep.py err（或 zero、both）"""
import sys, json, bisect
N, HIST, DAY = 40320, 20160, 1440
import numpy as np
RULE = {  # 照文字寫：先平均幾分鐘、分位數、倍數、最近幾分鐘、要幾分鐘、看哪幾條線
    "err": dict(avg=3, q=0.99, k=1.2, window=15, need=15, lines=("count", "share")),
    "zero": dict(avg=5, q=0.99, k=1.0, window=45, need=6, lines=("count",)),
    "both": dict(avg=1, q=0.9, k=1.0, window=10, need=8, lines=("count", "share"), day=1.5),  # 兩條線都要過
}[sys.argv[1]]
def usual(v):
    """同一時段的平常：昨天、上週、兩週前同一分鐘，取中間；少一個就用剩下的平均"""
    a = np.stack([np.concatenate([np.full(k, np.nan), v[:-k]]) for k in (DAY, 7 * DAY, 14 * DAY)]); out = np.nanmedian(a[:, HIST:], axis=0)
    return np.concatenate([np.full(HIST, np.inf), out])
def line(v, q):
    """每一分鐘 t 的線 = [t-60-14天+1, t-60] 這一段的分位數。一直保持排序的清單"""
    v = v.tolist(); lo, out = [], [float("inf")] * N
    first = HIST - 60 - 14 * DAY + 1
    for t in range(max(0, first), N - 60):
        if v[t] == v[t]: bisect.insort(lo, v[t])
        old = t - 14 * DAY
        if old >= max(0, first) and v[old] == v[old]: del lo[bisect.bisect_left(lo, v[old])]
        if t + 60 >= HIST and len(lo) >= 7 * DAY:
            pos = q * (len(lo) - 1); a = int(pos + 1e-9); frac = pos - a
            out[t + 60] = lo[a] + (lo[a + 1] - lo[a]) * frac if frac > 1e-9 else lo[a]
    return np.array(out)
def total(x, w):
    c = np.concatenate([[0.0], np.cumsum(x)]); o = np.full(N, np.nan); o[w - 1:] = c[w:] - c[:-w]; return o
def fires(y, q):
    on = np.zeros(N, bool)
    for name in RULE["lines"]:
        v = np.round(total(y, RULE["avg"])) if name == "count" else np.round(total(y, RULE["avg"])) / np.round(total(q, RULE["avg"]))
        high = v > RULE["k"] * line(v, RULE["q"]) * (1 + 1e-9); high[:HIST] = False
        if "day" in RULE:
            m = total(y, 30) / 30 if name == "count" else total(y, 30) / total(q, 30)
            high &= v > RULE["day"] * usual(m) * (1 + 1e-9)
        c = np.concatenate([[0], np.cumsum(high)]); w = RULE["window"]
        for t in range(HIST, N): on[t] |= c[t + 1] - c[max(0, t + 1 - w)] >= RULE["need"]
    return on
T = {}; inp = sys.stdin.buffer
while True:
    head = inp.readline()
    if not head: break
    d = json.loads(head); y = np.frombuffer(inp.read(8 * N)); q = np.frombuffer(inp.read(8 * N)); eps = []
    for t in np.flatnonzero(fires(y, q)):  # 中間停不到 30 分鐘的，算同一次
        if eps and t - eps[-1][1] <= 31: eps[-1][1] = t
        else: eps.append([t, t])
    row = T.setdefault("|".join(str(d[z]) for z in ("share", "role", "type", "lv")), [0] * 6)
    if d["onset"] < 0: row[5] += len(eps); continue
    mine = [a for a, _ in eps if d["onset"] <= a <= d["end"] + 60]; row[0] += 1; row[4] += not mine; row[5] += len(eps) - len(mine)
    for i, felt in enumerate((60, 30, 20)):
        at = min(d["end"], d["onset"] + d["ref"] + felt); row[1 + i] += bool(mine and at - mine[0] >= 15)
print(json.dumps(T))
