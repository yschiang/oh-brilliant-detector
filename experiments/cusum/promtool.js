/* 規則 → Prometheus 規則檔；再用 promtool 查語法、做單元測試（原始資料從第 0 天餵進去，每分鐘比一次叫不叫）。 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), L = require('./lib.js'), { E, HIST } = L;
const NAME = { queue: 'queue_depth', cpu: 'cpu_used_percent', latency: 'txn:p95_seconds' }, half = w => w > 1 ? `${w - 1}m30s` : '30s'; // 存好的線剛好每分鐘一點，[W−30 秒] 在 2.x 和 3.x 都剛好 W 點
const r6 = v => +v.toFixed(6);
/* 一條累積規則 → 要先存的線 + 告警 */
function promql(rule, metric, alert) {
  const p = rule.params, M = NAME[metric], w = p.win + 'm', rec = [], avg = k => `avg_over_time(${M}[${k}m])`, base = k => E.util.baseExpr(M, k, 'med3'), R = (record, expr) => { if (!rec.some(q => q.record === record)) rec.push({ record, expr }); return record; };
  const ratio = k => R(`${metric}:ratio_to_normal:${k}m`, `${avg(k)}\n  / ${base(k)}`); let y;
  if (p.unit === 'ratio') { ratio(p.win); y = R(`${metric}:deviation:${w}`, `${metric}:ratio_to_normal:${w} - 1`); }
  else { const d = R(`${metric}:above_normal:${w}`, `${avg(p.win)}\n  - ${base(p.win)}`), a = R(`${metric}:above_normal_abs:${w}`, `abs(${d})`), s = R(`${metric}:sigma_mad:${w}`, `1.4826 * quantile_over_time(0.5, ${a}[3d])\n  and count_over_time(${a}[3d]) >= 360`); y = R(`${metric}:sigmas_above_normal:${w}`, `${d} / ${s}`); }
  const id = `${p.form}_${p.unit}`, capd = p.cap ? `clamp_max(${y}, ${p.cap})` : y; let s, h = p.h;
  if (p.form === 'hold') s = y;
  else if (p.form === 'mean') s = `avg_over_time(${y}[${half(p.W)}])`;
  else if (p.form === 'excess') s = `avg_over_time(${R(`${metric}:excess_${p.unit}:${w}`, p.cap ? `clamp(${y} - ${p.k}, 0, ${p.cap})` : `clamp_min(${y} - ${p.k}, 0)`)}[${half(p.W)}])`;
  else if (p.form === 'ewma') { const n = `${metric}:${id}:${w}`; s = R(n, `${p.a} * ${capd}\n  + ${r6(1 - p.a)} * last_over_time(${n}[15m] offset 1m)\nor\n${p.a} * ${capd}`); }
  else { const n = `${metric}:${id}:${w}`, top = x => p.top ? `clamp_max(${x}, ${r6(p.top * p.h)})` : x; s = R(n, `${top(`clamp_min(last_over_time(${n}[15m] offset 1m) + ${capd} - ${p.k}, 0)`)}\nor\n${top(`clamp_min(${capd} - ${p.k}, 0)`)}`); }
  const c = [`${s} > ${h}`]; if (p.now) c.push(`avg_over_time(${y}[${half(L.NOWWIN)}]) > ${p.now}`); if (p.jump) c.push(`max_over_time((${M} / (${M} offset 1m))[${half(p.look)}:1m]) < ${p.jump}`); if (p.height) c.push(`${avg(p.hw)} > ${p.height}`);
  let expr = c.join('\n  and\n'); if (p.clear) { const q = ratio(p.hw); expr = `(\n${expr}\n)\nor\n(\n${q} > ${p.clear}\n  and ignoring (alertname, alertstate, severity)\nALERTS{alertname="${alert}", alertstate="firing"}\n)`; }
  return { rec, alert: Object.assign({ alert, expr }, p.forMin ? { for: p.forMin + 'm' } : {}, { labels: { severity: 'page' } }) };
}
const yaml = groups => 'groups:\n' + groups.map(g => `- name: ${g.name}\n  interval: 1m\n  rules:\n` + g.rules.map(r => { const head = r.record ? 'record: ' + r.record : 'alert: ' + r.alert; return `  - ${head}\n    expr: |\n` + r.expr.split('\n').map(l => '      ' + l).join('\n') + '\n' + (r.for ? `    for: ${r.for}\n` : '') + (r.labels ? `    labels: { severity: ${r.labels.severity} }\n` : ''); }).join('')).join('');
function find() { try { return execFileSync('find', ['/tmp/prom', '-name', 'promtool', '-type', 'f'], { encoding: 'utf8' }).split('\n')[0] || null; } catch (e) { return null; } }
/* 測試資料：真的模擬資料，事故在第 17 天半開始，比第 17 到第 18 天。
 * 從第 17 天才比：Prometheus 在第 1 天就有「平常」（只看得到昨天），引擎要滿 14 天才有，sigma 看 3 天，所以前 3 天兩邊的 sigma 會差一點點 */
const PLAN = { latency: (c, k) => { for (let q = 1; q <= 480; q++) c.f[k++] = 1 + 2.5 * q / 480; return k; }, cpu: (c, k) => { let l = 0; while (l < 30) { l += 3 / 60; c.extra[k++] = l; } return k; }, queue: (c, k) => { let l = 0; while (l < 5800) { l += 1500 / 60; c.extra[k++] = l; } return k; } };
function testCase(bin, dir, metric, rule, tag, hole) {
  const id = L.SCENARIOS[metric][0], sc = E.simulate(id, 7, { lite: true, plan: c => { const k = HIST + 4320 + 720; c.incs.push({ onset: k, end: PLAN[metric](c, k), kind: 'x' }); } }), n = HIST + 4320 + 1440, alert = tag.replace(/\W/g, '_'), q = promql(rule, metric, alert), x = sc.series.main, miss = new Uint8Array(sc.n), G = require('./gaps.js');
  if (hole) { const f = L.fire(L.view(sc), rule).find((a, z) => z % 2 === 0 && a >= sc.incidents[0].onset); for (let i = 0; i < hole; i++) miss[f - 2 - i] = 1; }
  const v = Array.from(x.subarray(0, n), a => +a.toFixed(6)); v.forEach((a, i) => { sc.series.main[i] = a; }); const want = hole ? G.gappy(sc, [rule], miss) : (() => { const o = new Uint8Array(sc.n), iv = E.evalRule(sc, rule); o.set(iv); return o; })();
  fs.writeFileSync(path.join(dir, tag + '.rules.yml'), yaml([{ name: tag, rules: q.rec.concat(q.alert) }])); const run = a => { try { return { ok: true, out: execFileSync(bin, a, { encoding: 'utf8', cwd: dir, stdio: 'pipe', maxBuffer: 1 << 28 }) }; } catch (e) { return { ok: false, out: String(e.stdout) + String(e.stderr) }; } };
  const syntax = run(['check', 'rules', tag + '.rules.yml']); if (!syntax.ok) console.error(syntax.out.slice(0, 800));
  // 樣本放在每分鐘的第 30 秒，規則在整分鐘算，所以 [5m] 剛好 5 點。第 i 個樣本 ↔ 第 i+1 分鐘。缺口 = 沒有樣本，前面補一個 stale，和 scrape 失敗一樣
  const vals = []; v.forEach((a, i) => { vals.push('_', miss[i] ? 'stale' : a); }); const from = HIST + 4320, exps = []; for (let i = from; i < n - 1; i++) exps.push({ expr: `count(ALERTS{alertname="${alert}", alertstate="firing"}) or vector(0)`, eval_time: (i + 1) + 'm', exp_samples: [{ labels: '{}', value: want[i] }] });
  fs.writeFileSync(path.join(dir, tag + '.test.yml'), JSON.stringify({ rule_files: [tag + '.rules.yml'], evaluation_interval: '1m', tests: [{ interval: '30s', input_series: [{ series: NAME[metric] + '{instance="a"}', values: vals.join(' ') }], promql_expr_test: exps }] }));
  const t = Date.now(), r = run(['test', 'rules', tag + '.test.yml']), bad = (r.out.match(/expr: /g) || []).length; if (!r.ok) console.error(tag, bad, r.out.slice(0, 600));
  return { tag, metric, params: rule.params, gapMin: hole || 0, syntax: syntax.ok, minutes: exps.length, firingMinutes: want.subarray(from, n - 1).reduce((a, b) => a + b, 0), mismatchedMinutes: r.ok ? 0 : bad || null, same: r.ok, seconds: +((Date.now() - t) / 1000).toFixed(0) };
}
module.exports = function (bin) {
  const { load, save } = require('./run.js'); if (!bin || bin.startsWith('--')) bin = find(); if (!bin || !fs.existsSync(bin)) { console.log('找不到 promtool，規則文字沒有查過語法'); save('results-promtool.json', { version: null }); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cusum-')), out = { version: execFileSync(bin, ['--version'], { encoding: 'utf8' }).split('\n')[0], checked: {}, tests: [] }, seen = new Set(), acc = rs => rs.find(r => r.method === 'accum');
  L.METRICS.forEach(m => { const F = load(`results-frontier-${m}.json`), ids = [...new Set([...F.lines.cand.report, ...F.lines.cand.reportWorst, ...F.lines.hold.report, ...F.lines.ref.report])];
    const rules = ids.map((i, k) => [i, acc(F.points[i].rules), `${m}_${k}`]).filter(r => r[1]), f = path.join(dir, m + '.yml'); fs.writeFileSync(f, yaml(rules.map(([, r, a]) => { const q = promql(r, m, a); return { name: a, rules: q.rec.concat(q.alert) }; }))); let ok = true, msg = ''; try { msg = execFileSync(bin, ['check', 'rules', '--lint=none', f], { encoding: 'utf8', stdio: 'pipe' }); } catch (e) { ok = false; msg = String(e.stdout) + String(e.stderr); console.error(msg.slice(0, 1000)); } out.checked[m] = { rows: rules.length, ok, found: (msg.match(/SUCCESS: (\d+) rules/) || [])[1] };
    rules.forEach(([i, r, a]) => { const k = r.params.form + (r.params.form === 'hold' || r.params.form === 'cusum' ? '' : m); if (seen.has(k)) return; seen.add(k); out.tests.push(testCase(bin, dir, m, r, a)); if (r.params.form === 'ewma' || r.params.form === 'excess') { if (!seen.has('gap' + r.params.form)) { seen.add('gap' + r.params.form); out.tests.push(testCase(bin, dir, m, r, a + '_gap', 3)); } } }); });
  save('results-promtool.json', out); console.log(out.version, JSON.stringify(out.checked)); console.table(out.tests.map(({ params, ...t }) => t)); if (out.tests.some(t => !t.same || !t.syntax) || Object.values(out.checked).some(c => !c.ok)) process.exitCode = 1; fs.rmSync(dir, { recursive: true });
};
Object.assign(module.exports, { promql, yaml, NAME });
