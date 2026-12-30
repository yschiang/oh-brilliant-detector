/* Latency 合併規則 → Prometheus 規則檔；用 promtool 查語法，再做單元測試：同一條線餵給 Prometheus 和 JavaScript，三條告警各自每分鐘比一次叫不叫。 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), L = require('./lib.js'), { E, HIST } = L, { gappy } = require('./gaps.js');
const M = 'txn:p95_seconds', NAME = 'TxnLatencyAbnormal', r6 = v => +v.toFixed(6), half = w => w > 1 ? `${w - 1}m30s` : '30s';
const PART = r => r.method === 'static' ? 'limit' : r.method === 'sigma_above' ? 'fast' : 'slow';
/* 一整組規則 → 先存的線 + 三條同名的告警（標籤 part 分開）。平常、差、sigma 先存；其他直接寫在告警裡 */
function promql(rules, alert = NAME) {
  const rec = [], R = (record, expr) => { if (!rec.some(q => q.record === record)) rec.push({ record, expr }); return record; }, avg = w => `avg_over_time(${M}[${w}m])`, normal = w => R(`latency:normal:${w}m`, E.util.baseExpr(M, w, 'med3'));
  const nojump = (j, l) => `max_over_time((${M} / (${M} offset 1m))[${half(l)}:1m]) < ${j}`;
  const alerts = rules.map(r => { const p = r.params; let c;
    if (r.method === 'static') c = [`${M} > ${p.thr}`];
    else if (r.method === 'ratio_nojump') c = [`${avg(p.winMin)}\n  / ${normal(p.winMin)}\n  > ${p.ratio}`, nojump(p.jump, p.lookMin)];
    else { const n = normal(p.win), a = R(`latency:above_normal_abs:${p.win}m`, `abs(${avg(p.win)} - ${n})`), s = R(`latency:sigma:${p.win}m`, `1.4826 * quantile_over_time(0.5, ${a}[71h59m30s])\n  and count_over_time(${a}[71h59m30s]) >= 360`); c = [`(${avg(p.win)} - ${n})\n  / ${s}\n  > ${p.h}`]; if (p.jump) c.push(nojump(p.jump, p.look)); }
    return Object.assign({ alert, expr: c.join('\n  and\n') }, p.forMin ? { for: p.forMin + 'm' } : {}, { labels: { severity: 'page', part: PART(r) } }); });
  return { rec, alerts };
}
const yaml = groups => 'groups:\n' + groups.map(g => `- name: ${g.name}\n  interval: 1m\n  rules:\n` + g.rules.map(r => `  - ${r.record ? 'record: ' + r.record : 'alert: ' + r.alert}\n    expr: |\n` + r.expr.split('\n').map(l => '      ' + l).join('\n') + '\n' + (r.for ? `    for: ${r.for}\n` : '') + (r.labels ? `    labels: { ${Object.entries(r.labels).map(([k, v]) => `${k}: ${v}`).join(', ')} }\n` : '')).join('')).join('');
const text = (rules, name = 'latency-abnormal') => { const q = promql(rules); return yaml([{ name, rules: q.rec.concat(q.alerts) }]); };
function find() { try { return execFileSync('find', ['/tmp/prom', '-name', 'promtool', '-type', 'f'], { encoding: 'utf8' }).split('\n')[0] || null; } catch (e) { return null; } }
/* 考題：事故都在第 17 天半開始，比第 17 到第 18 天。從第 17 天才比：Prometheus 第 1 天就有「平常」（只看得到昨天），引擎要滿 14 天才有，所以前 3 天兩邊的 sigma 會不一樣 */
const ramp = (c, k, n, from, to) => { for (let q = 1; q <= n; q++) c.f[k++] = from + (to - from) * q / n; return k; };
const PLANS = {
  slow: ['慢慢高一成多、停住：只有倍數那一條叫', (c, k) => ramp(c, ramp(c, k, 120, 1, 1.16), 560, 1.16, 1.16)], fast: ['20 分鐘衝到 2 倍、15 分鐘後回來：只有 sigma 那一條叫', (c, k) => ramp(c, ramp(c, ramp(c, k, 20, 1, 2), 5, 2, 2), 10, 2, 1)],
  all: ['8 小時飄到 3.5 倍：三條都叫', (c, k) => ramp(c, ramp(c, k, 480, 1, 3.5), 60, 3.5, 3.5)], spike: ['突然慢 2.5 倍、9 分鐘後自己好：都不該叫', (c, k) => { for (let q = 0; q < 9; q++) c.f[k++] = 2.5; return k; }]
};
const testData = (plan, seed) => ({ from: HIST + 4320, sc: E.simulate('latency', seed, { lite: true, plan: c => { const k = HIST + 4320 + 720; c.incs.push({ onset: k, end: PLANS[plan][1](c, k), kind: 'x' }); } }) });
function testCase(bin, dir, rules, plan, tag, hole, seed = 8) {
  const { sc, from } = testData(plan, seed), n = from + 1440, x = sc.series.main, miss = new Uint8Array(sc.n);
  for (let i = 0; i < x.length; i++) x[i] = +x[i].toFixed(6); const parts = rules.map(PART), sim = () => rules.map(r => hole ? gappy(sc, [r], miss) : E.evalRule(sc, r)); // 沒有缺口：引擎 + 慢的那一份 sigma；有缺口：gaps.js
  let first = null; if (hole) { const w = rules.map(r => E.evalRule(sc, r)), on = sc.incidents[0].onset; for (let i = on; i < n && first === null; i++) if (w.some(a => a[i])) first = i; if (first === null) throw new Error('沒有告警，不知道缺口要放哪裡'); for (let i = 0; i < hole; i++) miss[first - 2 - i] = 1; }
  const want = sim(), q = promql(rules), f = path.join(dir, tag); fs.writeFileSync(f + '.rules.yml', yaml([{ name: tag, rules: q.rec.concat(q.alerts) }]));
  // 樣本放在每分鐘的第 30 秒，規則在整分鐘算，所以 [5m] 剛好 5 點。第 i 個樣本 ↔ 第 i+1 分鐘。缺口 = 補一個 stale，和 scrape 失敗一樣
  const vals = []; for (let i = 0; i < n; i++) vals.push('_', miss[i] ? 'stale' : x[i]); const exps = []; for (let i = from; i < n - 1; i++) parts.forEach((p, k) => exps.push({ expr: `count(ALERTS{alertname="${NAME}", part="${p}", alertstate="firing"}) or vector(0)`, eval_time: (i + 1) + 'm', exp_samples: [{ labels: '{}', value: want[k][i] }] }));
  fs.writeFileSync(f + '.test.yml', JSON.stringify({ rule_files: [tag + '.rules.yml'], evaluation_interval: '1m', tests: [{ interval: '30s', input_series: [{ series: M + '{instance="a"}', values: vals.join(' ') }], promql_expr_test: exps }] }));
  const t = Date.now(); let ok = true, msg = ''; try { execFileSync(bin, ['test', 'rules', tag + '.test.yml'], { encoding: 'utf8', cwd: dir, stdio: 'pipe', maxBuffer: 1 << 28 }); } catch (e) { ok = false; msg = String(e.stdout) + String(e.stderr); console.error(tag, msg.slice(0, 700)); }
  const lit = want.map(w => w.subarray(from, n - 1).reduce((a, b) => a + b, 0)); return { tag, what: PLANS[plan][0], gapMin: hole || 0, minutes: n - 1 - from, compared: exps.length, firing: Object.fromEntries(parts.map((p, k) => [p, lit[k]])), mismatched: ok ? 0 : (msg.match(/expr: /g) || []).length || null, seconds: +((Date.now() - t) / 1000).toFixed(0) };
}
function main(bin) {
  const { load, save, reportRows, isBoth } = require('./run.js'); if (!bin || bin.startsWith('--')) bin = find(); if (!bin || !fs.existsSync(bin)) { console.log('找不到 promtool，規則文字沒有查過語法'); save('results-promtool.json', { version: null }); return; }
  const F = load('results-frontier-latency.json'), rows = reportRows(F).filter(r => isBoth(r.id)).map(r => Object.assign(r, { rules: [L.NET('latency')].concat(r.rules) })), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'both-')), out = { version: execFileSync(bin, ['--version'], { encoding: 'utf8' }).split('\n')[0], checked: [], tests: [] };
  rows.forEach(r => { const f = path.join(dir, r.tag + '.yml'); fs.writeFileSync(f, text(r.rules)); let ok = true, msg; try { msg = execFileSync(bin, ['check', 'rules', f], { encoding: 'utf8', stdio: 'pipe' }); } catch (e) { ok = false; msg = String(e.stdout) + String(e.stderr); console.error(msg.slice(0, 600)); } const q = promql(r.rules); out.checked.push({ tag: r.tag, ok, rules: +(msg.match(/SUCCESS: (\d+) rules/) || [])[1] || null, recorded: q.rec.length, alerts: q.alerts.length }); });
  const alone = r => { const lit = p => testData(p, 8), one = (p, k) => { const { sc, from } = lit(p); return L.fireAll(L.view(sc), [r.rules[k]])[0].some(x => x > from); }; return one('slow', 1) && !one('slow', 2) && !one('slow', 0) && one('fast', 2) && !one('fast', 1); };
  const main = rows.find(alone); if (!main) throw new Error('沒有一列能在考題裡「只有倍數叫」又「只有 sigma 叫」'); [['slow', 0], ['fast', 0], ['all', 0], ['spike', 0], ['slow', 3], ['fast', 3], ['all', 10]].forEach(([p, h]) => { out.tests.push(testCase(bin, dir, main.rules, p, `${main.tag}_${p}${h ? '_gap' + h : ''}`, h)); console.log(JSON.stringify(out.tests.at(-1))); });
  rows.filter(r => r !== main).forEach(r => ['all'].concat(r.tag === 'G1' ? ['fast'] : []).forEach(p => { out.tests.push(testCase(bin, dir, r.rules, p, `${r.tag}_${p}`, 0)); console.log(JSON.stringify(out.tests.at(-1))); }));
  save('results-promtool.json', out); fs.rmSync(dir, { recursive: true }); console.log(out.version, out.checked.every(c => c.ok) ? '語法全過' : '語法有錯'); if (out.tests.some(t => t.mismatched !== 0) || out.checked.some(c => !c.ok)) process.exitCode = 1;
}
module.exports = { main, promql, yaml, text, NAME, PLANS };
