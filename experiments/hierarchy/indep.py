"""完全另外寫一次：從 dump.js 倒出來的線，自己算「平常」、sigma、瞬跳、接段、提早幾件、誤報幾次。
不讀 detect.js、analyse.js、view.js 的任何東西。規則的數字是照文字抄的：
  >30 撐 10 分鐘以上；比平常高 1.4 倍撐 10 分鐘以上、15 分鐘內沒有跳 1.5 倍；3 分鐘平均高 4.5 個 sigma、30 分鐘內沒有跳 1.4 倍
中間層：三個孩子各是對數常態（寬度 0.6），照請求量混在一起，解 95% 的那一點。
node dump.js 9101-9112 | python3 indep.py"""
import sys, json, math, bisect
import numpy as np
N, H, D = 40320, 20160, 1440
cdf_z = np.linspace(-9, 9, 180001); cdf_v = np.array([0.5 * math.erfc(-z / math.sqrt(2)) for z in cdf_z])
Phi = lambda z: np.interp(z, cdf_z, cdf_v)
def mean(x, w):
    c = np.concatenate([[0], np.cumsum(x)]); o = np.full(N, np.nan); o[w-1:] = (c[w:] - c[:-w]) / w; return o
def usual(a, w):
    o = np.full(N, np.nan); i = np.arange(H + w - 1, N); o[i] = np.median(np.stack([a[i-D], a[i-7*D], a[i-14*D]]), axis=0); return o
def nojump(x, lim, n):
    big = np.zeros(N, bool); big[1:] = x[1:] / x[:-1] >= lim; c = np.concatenate([[0], np.cumsum(big)]); i = np.arange(N); return c[i+1] - c[np.maximum(0, i+1-n)] == 0
def hold(c, m):
    i = np.arange(N); last = np.maximum.accumulate(np.where(~c, i, -1)); return c & (i - last > m)
def sigma(d):
    win, o = [], np.full(N, np.nan); q = []
    for i in range(H, N):
        v = abs(d[i])
        if v == v: bisect.insort(win, v)
        q.append(v)
        if len(q) > 4320:
            u = q[len(q) - 4321]
            if u == u: del win[bisect.bisect_left(win, u)]
        n = len(win)
        if n >= 360: o[i] = 1.4826 * (win[n//2] if n % 2 else (win[n//2-1] + win[n//2]) / 2)
    return o
def fire(x):
    with np.errstate(invalid='ignore'):
        a = hold(x > 30, 10); b = hold((x / usual(x, 1) > 1.4) & nojump(x, 1.5, 15), 10)
        m = mean(x, 3); d = m - usual(m, 3); s = (d / sigma(d) > 4.5 + 1e-9) & nojump(x, 1.4, 30); return a | b | s
def segments(f):
    i = np.flatnonzero(f[H:]) + H
    if not len(i): return []
    out = [[i[0], i[0] + 1]]
    if i[0] == H:
        while out[0][0] > 0 and f[out[0][0] - 1]: out[0][0] -= 1
    for t in i[1:]:
        if t - out[-1][1] <= 30: out[-1][1] = t + 1
        else: out.append([t, t + 1])
    return out
def merged(xs, ws):
    L = np.log(np.stack(xs)) - 1.645 * 0.6; W = np.stack(ws); W = W / W.sum(0); lo, hi = L.min(0) + 0.6 * 1.645, L.max(0) + 0.6 * 1.645
    for _ in range(40):
        q = (lo + hi) / 2; up = (W * Phi((q - L) / 0.6)).sum(0) < 0.95; lo = np.where(up, q, lo); hi = np.where(up, hi, q)
    return np.exp((lo + hi) / 2)
R, inp = {}, sys.stdin.buffer
while True:
    head = inp.readline()
    if not head: break
    h = json.loads(head); lines = [np.frombuffer(inp.read(8 * N), dtype=np.float64) for _ in range(h['n'])]; X = {l['i']: lines[2*k] for k, l in enumerate(h['leaves'])}; T = {l['i']: lines[2*k+1] * l['vol'] for k, l in enumerate(h['leaves'])}
    key = h['sp']['scen'] + ('' if 'str' not in h['sp'] else str(h['sp']['str'])); r = R.setdefault(key, dict(n=0, leaf=0, mid=0, both=0, faLeaf=0, faMid=0))
    need = set(X) if key == 'normal' else {l['i'] for e in h['ev'] for l in e['leaves']}; seg = {i: segments(fire(X[i])) for i in need}; mseg = {m['m']: segments(fire(merged([X[i] for i in m['kids']], [T[i] for i in m['kids']]))) for m in h['mids']}
    if key == 'normal': r['n'] += 1; r['faLeaf'] += sum(map(len, seg.values())); r['faMid'] += sum(map(len, mseg.values())); continue
    for e in h['ev']:
        def ok(s, on, end): return any(on <= a <= end + 60 and e['im'] - a >= 15 for a, _ in s)
        a = any(ok(seg[l['i']], l['on'], l['end']) for l in e['leaves'])
        kids = {m['m']: m['kids'] for m in h['mids']}; b = any(ok(mseg[m], min(l['on'] for l in e['leaves'] if l['i'] in kids[m]), max(l['end'] for l in e['leaves'] if l['i'] in kids[m])) for m in e['mids'])
        r['n'] += 1; r['leaf'] += a; r['mid'] += b; r['both'] += a or b
print(json.dumps({k: {a: int(b) for a, b in v.items()} for k, v in R.items()}))
