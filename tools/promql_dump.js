const E = require('../site/engine.js'); require('../site/extra.js'); global.window = {}; require('../site/rules.js');
const out = [];
const PM = { queue_steady: 'queue_depth', queue_zigzag: 'queue_depth', memory: 'memory_used_percent', cpu: 'cpu_used_percent', latency: 'txn:p95_seconds' };
for (const k in window.RULESETS) for (const id in window.RULESETS[k].rules) for (const r of window.RULESETS[k].rules[id]) { const m = E.METHODS[r.method]; if (m.records) m.records(r.params, PM[id]).forEach(q => out.push({ where: k + '/' + id + '/' + q.record, expr: q.expr })); out.push({ where: k + '/' + id + '/' + r.method, expr: m.promql(r.params, m.ratio ? 'txn_duration_seconds' : PM[id], { le: '15' }) }); }
for (const id in window.METHOD_DEFAULTS) for (const mm in window.METHOD_DEFAULTS[id]) { const m = E.METHODS[mm]; out.push({ where: 'default/' + id + '/' + mm, expr: m.promql(window.METHOD_DEFAULTS[id][mm], m.ratio ? 'txn_duration_seconds' : PM[id], { le: '15' }) }); }
console.log(JSON.stringify(out));
