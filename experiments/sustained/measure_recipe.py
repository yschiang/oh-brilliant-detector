"""真實資料的第一個問題：每條序列，平時的錯誤比例會自己偏高多久。在內部環境跑，只輸出代號和段數。
用法：python3 -I measure_recipe.py http://<Prometheus>:9090 [結束時間，unix 秒] [--debug]
要有 errors_total、requests_total 往回 28 天的原始累計值，標籤 service（名稱不同就改下面三個字）。不用先載入規則。
基線、平均、偏高的算法跟 measure.js 一樣。代號對照只留在記憶體，不印出來。
失敗時，錯誤輸出最後一行是固定的一句，沒有任何名稱，只有那一句可攜出。前面的說明可能有網址和名稱，留在內部。
有的序列不到 28 天：那幾條不列，其他照算，最後一行是 M04，結束碼 4。全部都不到：什麼都不列。--debug 才印完整的錯誤過程，也留在內部。"""
import http.client, json, sys, time, traceback, urllib.error, urllib.parse, urllib.request
ERRORS, REQUESTS, LABEL = "errors_total", "requests_total", "service"
DAY = 1440; N = 28 * DAY; NAN = float("nan")
CODES = {1: "連不到 Prometheus。", 2: "Prometheus 回了錯誤。", 3: "找不到錯誤或請求的序列。", 4: "有序列不到 28 天。", 5: "其他錯誤。"}
class Stop(Exception):
    def __init__(self, code, detail): super().__init__(detail); self.code = code
def report(code, detail):  # 說明壓成一行；最後一行只用固定的字
    sys.stdout.flush(); print("留在內部，不可攜出：" + " ".join(str(detail).split())[:2000], file=sys.stderr); print(f"可攜出的只有這一句：[M{code:02d}] {CODES[code]}", file=sys.stderr, flush=True)
def ask(url, q):
    try:
        with urllib.request.urlopen(f"{url}/api/v1/query_range?{q}", timeout=300) as r: raw = r.read()
    except urllib.error.HTTPError as e:
        try: body = e.read(1500).decode("utf-8", "replace")
        except Exception: body = ""
        raise Stop(2, f"{url} HTTP {e.code} {body}") from e
    except (OSError, http.client.HTTPException, ValueError) as e: raise Stop(1, f"{url} {e!r}") from e  # 連不到、逾時、斷線、網址寫錯
    try:
        d = json.loads(raw)
        if d["status"] != "success" or d.get("warnings"): raise Stop(2, f"{url} {d.get('error') or d.get('warnings') or d['status']}")  # 有警告時，資料可能不完整
        return [(str(s["metric"].get(LABEL, "")), [(float(t), float(v)) for t, v in s["values"]]) for s in d["data"]["result"]]
    except (ValueError, KeyError, TypeError, AttributeError) as e: raise Stop(2, f"{url} 看不懂的回應 {e!r} {raw[:300]!r}") from e
def per_min(m):  # 跟 rules-sustained.yml 的每分鐘個數同一個式子：累計值相減，不用 increase()
    p = f"last_over_time({m}[10m] offset 1m)"
    return f"sum by ({LABEL}) ({m} - {p} >= 0 or {m} < {p} or {m} unless last_over_time({m}[1d] offset 1m))"
def fetch(url, m, t0):
    out = {}
    for a in range(0, N, 5 * DAY):  # 一次最多 11,000 點，所以 5 天一段
        q = urllib.parse.urlencode({"query": per_min(m), "start": t0 + a * 60, "end": t0 + (min(N, a + 5 * DAY) - 1) * 60, "step": 60})
        for name, values in ask(url, q):
            row = out.setdefault(name, [NAN] * N)
            for t, v in values:
                if 0 <= t - t0 < N * 60: row[int(t - t0) // 60] = v
    if not out or set(out) == {""}: raise Stop(3, f"{url} 指標 {m}、標籤 {LABEL}：沒有資料，或沒有這個標籤")
    return out
def first(row): return next((i for i, v in enumerate(row) if v == v), N)
def full(q): return first(q) <= 60 and first(q[::-1]) <= 60 and sum(v == v for v in q) >= 0.9 * N  # 頭尾各容許 1 小時，中間至少有九成
def share(e, q, w):  # 最近 w 分鐘的錯誤 ÷ 請求
    out = [NAN] * N
    for i in range(w - 1, N):
        k = [j for j in range(i - w + 1, i + 1) if q[j] == q[j]]; n = sum(q[j] for j in k)
        if n > 0: out[i] = sum(e[j] for j in k) / n
    return out
def segments(e, q):
    now, base = share(e, q, 5), share(e, q, 30); lens, start, last = [], None, None
    for i in range(14 * DAY + 60, N):  # 前 14 天只當基線
        old = sorted(v for v in (base[i - DAY], base[i - 7 * DAY], base[i - 14 * DAY]) if v == v)
        b = old[1] if len(old) == 3 else sum(old) / len(old) if old else NAN
        if b > 0 and now[i] > 1.5 * b:
            if start is None: start = i
            last = i
        elif start is not None and i - last > 5: lens.append(last - start + 1); start = None  # 掉回來 5 分鐘以內，算同一段
    if start is not None: lens.append(last - start + 1)
    return lens
def main(args):
    if not args: raise Stop(5, "少了網址。用法看檔案開頭")
    url = args[0].rstrip("/"); end = int(args[1]) if len(args) > 1 else int(time.time()); t0 = end // 60 * 60 - (N - 1) * 60
    err, req = fetch(url, ERRORS, t0), fetch(url, REQUESTS, t0); rows, short = ["代號,10分鐘以上,30分鐘以上,60分鐘以上,最長幾分鐘"], []
    if min(first(e) for e in err.values()) > DAY: raise Stop(4, f"{ERRORS} 每一條都是第 2 天以後才出現")  # 分不出是沒有錯誤，還是指標剛上線
    for k, name in enumerate(sorted(req), 1):
        q, e = req[name], err.get(name, [NAN] * N)
        if not full(q): short.append(name); continue
        for row in (q, e):
            if first(row) <= 60: row[first(row)] = NAN  # 第一點可能是整個累計值
        e = [0.0 if a != a and b == b else a for a, b in zip(e, q)]; s = segments(e, q)  # 有請求、沒有錯誤 = 0
        rows.append(f"S{k},{sum(x >= 10 for x in s)},{sum(x >= 30 for x in s)},{sum(x >= 60 for x in s)},{max(s, default=0)}")
    if len(rows) > 1: print("\n".join(rows))  # 全部算完才印
    if short: raise Stop(4, f"{REQUESTS} 不到 28 天、沒有列出來的：{'、'.join(short)}")
if __name__ == "__main__":
    for f in (sys.stdout, sys.stderr): f.reconfigure(encoding="utf-8", errors="backslashreplace")
    try: main([a for a in sys.argv[1:] if a != "--debug"])
    except BaseException as e:
        if "--debug" in sys.argv: print("留在內部，不可攜出：", file=sys.stderr); traceback.print_exc()
        code = e.code if isinstance(e, Stop) else 5
        report(code, e if isinstance(e, Stop) else repr(e)); sys.exit(code)
