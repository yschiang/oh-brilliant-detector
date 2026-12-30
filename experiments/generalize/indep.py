"""獨立重算：不用這個資料夾裡任何規則程式。原始的線從 dump.js 來，規則和計分照報告的文字重寫。
用法：node dump.js check err base | python3 -I indep.py '<json 規則>'"""
import sys, json, bisect
import numpy as np
N, HIST, DAY = 40320, 20160, 1440
rules = json.loads(sys.argv[1]); inp = sys.stdin.buffer
def roll(x, w):  # 最近 w 點的總數
    c = np.concatenate([[0.0], np.cumsum(x)]); o = np.full(N, np.nan); o[w-1:] = c[w:] - c[:-w]; return o
def high(s, q):  # 過去 14 天（往前挪 60 分）的分位數；用一直保持排序的清單，慢但簡單
    s = s.tolist(); lo, o = [], [np.nan] * N
    for t in range(HIST - 60 - 2 * DAY * 7, N - 60):
        if t >= 0 and s[t] == s[t]: bisect.insort(lo, s[t])
        j = t - 14 * DAY
        if j >= 0 and s[j] == s[j] and j >= HIST - 60 - 14 * DAY: del lo[bisect.bisect_left(lo, s[j])]
        if t + 60 >= HIST:
            h = q * (len(lo) - 1); a = int(h); o[t + 60] = lo[a] + ((lo[a + 1] - lo[a]) * (h - a) if h > a else 0.0)
    return np.array(o)
def firing(y, q, r):
    p, m = r["params"], r["method"]; W = p["W"]; cnt = np.round(roll(y, W))
    if m == "wq": c = (cnt > p["k"] * high(cnt, p["Q"])) & (cnt >= p["m"])
    elif m == "sq": s = roll(y, W) / W / (roll(q, W) / W); c = (s > p["k"] * high(s, p["Q"])) & (cnt >= p["m"])
    elif m == "me":
        a = np.round(roll((y > 0) * 1.0, W)); c = a >= p["n"]
        if p.get("Q"): c &= a > high(a, p["Q"])
    else: raise SystemExit("沒有 " + m)
    F = p.get("F", 0); f = np.zeros(N, bool); run = 0
    for i in range(HIST - 200, N):
        run = run + 1 if c[i] else 0; f[i] = run > F
    return f
def episodes(f):
    e = []; on = np.flatnonzero(f)
    for i in on:
        if e and i - e[-1][1] <= 30: e[-1][1] = i + 1  # 上一段的結束是「最後一分鐘 + 1」
        else: e.append([i, i + 1])
    return [x for x in e if x[1] > HIST]
T = {}
while True:
    h = inp.readline()
    if not h: break
    d = json.loads(h); y = np.frombuffer(inp.read(8 * N)); q = np.frombuffer(inp.read(8 * N)); f = np.zeros(N, bool)
    for r in rules: f |= firing(y, q, r)
    e = episodes(f); k = "|".join(str(d.get(z)) for z in ("share", "role", "type", "lv")); t = T.setdefault(k, [0, 0, 0, 0])
    hit = [a for a, b in e if d["onset"] >= 0 and d["onset"] <= a <= d["end"] + 60]
    if d["onset"] >= 0: t[0] += 1; t[1] += bool(hit and d["impact"] - hit[0] >= 15); t[2] += not hit
    t[3] += len(e) - len(hit)
print(json.dumps(T))
