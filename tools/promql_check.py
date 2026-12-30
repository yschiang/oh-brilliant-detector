"""用 promql-parser 檢查所有規則產生的 PromQL 語法。 pip install promql-parser；先跑 node tools/promql_dump.js > promql.json"""
import json, sys, promql_parser as pp
items = json.load(open(sys.argv[1] if len(sys.argv) > 1 else 'promql.json')); bad = 0
for it in items:
    expr = '\n'.join(l for l in it['expr'].split('\n') if not l.strip().startswith('#'))
    try: pp.parse(expr)
    except Exception as e: bad += 1; print('BAD', it['where'], '::', e)
print(len(items), 'expressions,', bad, 'failed to parse'); sys.exit(1 if bad else 0)
