"""獨立重算。只看報告的文字重寫規則和計分，不用這個資料夾的規則程式。
用法：node dump.js <種子組> <err|zero> <情境> | python3 -I indep.py '<規則 json>'"""
import sys, json, bisect
import numpy as np
N, HIST, DAY = 40320, 20160, 1440; RULES = json.loads(sys.argv[1])
def total(x, w):
    ok = ~np.isnan(x); c = np.concatenate([[0.0], np.cumsum(np.where(ok, x, 0))]); n = np.concatenate([[0], np.cumsum(ok)]); o = np.full(N, np.nan); o[w - 1:] = np.where(n[w:] - n[:-w] > 0, (c[w:] - c[:-w]) / np.maximum(1, n[w:] - n[:-w]), np.nan); return o  # 平均
def quantile(v, q):
    v = v.tolist(); lo, out = [], np.full(N, np.inf); first = HIST - 60 - 14 * DAY + 1
    for t in range(max(0, first), N - 60):
        if v[t] == v[t]: bisect.insort(lo, v[t])
        old = t - 14 * DAY
        if old >= max(0, first) and v[old] == v[old]: del lo[bisect.bisect_left(lo, v[old])]
        if t + 60 >= HIST and len(lo) >= 7 * DAY: p = q * (len(lo) - 1); a = int(p + 1e-9); f = p - a; out[t + 60] = lo[a] + (lo[a + 1] - lo[a]) * f if f > 1e-9 else lo[a]
    return out
def nth_day(v, r):
    x = np.where(np.isnan(v), -np.inf, v); best = np.array([x[max(0, t - DAY + 1):t + 1].max() for t in range(N)]); out = np.full(N, np.inf)  # 每一分鐘往回 24 小時的最高
    for t in range(HIST, N): out[t] = sorted(best[t - 60 - k * DAY] for k in range(14) if t - 60 - k * DAY >= 0)[-r]
    return out
def usual(v):
    a = np.stack([np.concatenate([np.full(k, np.nan), v[:-k]]) for k in (DAY, 7 * DAY, 14 * DAY)]); return np.concatenate([np.full(HIST, np.inf), np.nanmedian(a[:, HIST:], axis=0)])
def series(y, q, s, w):
    e = np.round(total(y, w) * w) / w
    if s == "n": return e
    r = total(q, w)
    with np.errstate(all="ignore"): return np.where(r > 0, e / r, np.nan)
def high(y, q, s, r):
    w = r["W"]; v = series(y, q, s, w); kind, f = r["line"][0], r["line"][1]; cnt = total(y, r.get("min") and w or max(w, 5)) * (w if r.get("min") else max(w, 5)); e = 1 + 1e-9
    if kind == "c": return total(y, w) * w >= f - 1e-6
    if kind[0] == "k": on = v > f * nth_day(v, int(kind[1])) * e
    elif kind[0] == "q": on = v > f * quantile(v, float("0." + kind[1:])) * e
    elif kind == "t": on = v > f * usual(series(y, q, s, 30)) * e
    elif kind[0] == "b": on = (v > r["line"][2] * quantile(v, float("0." + kind[1:])) * e) & (v > f * usual(series(y, q, s, 30)) * e)
    elif kind == "s":
        u = usual(v); u[:HIST] = np.nan; gap = v - u; gap[np.abs(gap) < 1e-9 * np.abs(u)] = 0  # 滿 14 天才開始有基線
        lo, sd = [], np.full(N, np.inf); g = np.abs(gap).tolist()
        for t in range(HIST - 3 * DAY, N):
            if g[t] == g[t]: bisect.insort(lo, g[t])
            o = t - 3 * DAY
            if o >= HIST - 3 * DAY and g[o] == g[o]: del lo[bisect.bisect_left(lo, g[o])]
            if t >= HIST and len(lo) >= 360: m = len(lo); sd[t] = 1.4826 * (lo[(m - 1) // 2] + lo[m // 2]) / 2
        with np.errstate(all="ignore"): on = gap / sd > f + 1e-9
    return on & (cnt >= (r["min"] if r.get("min") else 5) - 1e-6)
def fires(y, q, r):
    on = np.zeros(N, bool); m, n = r["m"], r["n"]
    for s in {"n": "n", "s": "s"}.get(r.get("src"), "ns"):
        h = high(y, q, s, r); h[:HIST] = False; c = np.concatenate([[0], np.cumsum(h)])
        for t in range(HIST, N): on[t] |= c[t + 1] - c[max(0, t + 1 - n)] >= m
    return on
T = {}; inp = sys.stdin.buffer
while True:
    head = inp.readline()
    if not head: break
    d = json.loads(head); y = np.frombuffer(inp.read(8 * N)); q = np.frombuffer(inp.read(8 * N))
    for i, r in enumerate(RULES):
        eps = []
        for t in np.flatnonzero(fires(y, q, r)):
            if eps and t - eps[-1][1] <= 31: eps[-1][1] = t
            else: eps.append([t, t])
        row = T.setdefault(str(i), {}).setdefault("|".join(str(d[z]) for z in ("share", "role", "type", "lv")), [0] * 6)
        if d["onset"] < 0: row[5] += len(eps); continue
        mine = [a for a, _ in eps if d["onset"] <= a <= d["end"] + 60]; row[0] += 1; row[4] += not mine; row[5] += len(eps) - len(mine)
        for j, felt in enumerate((60, 30, 20)): row[1 + j] += bool(mine and min(d["end"], d["onset"] + d["ref"] + felt) - mine[0] >= 15)
print(json.dumps(T))
