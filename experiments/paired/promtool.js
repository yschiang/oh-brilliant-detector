/* 加了請求量的規則 → Prometheus 規則文字；promtool 查語法、做單元測試（跟 JavaScript 每分鐘比一次叫不叫）。 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), L = require('./lib.js'), slow = require('./slow.js'), { E, HIST, N, F } = L, BE = E.util.baseExpr;
const CPU = 'svc:cpu_percent', QD = 'svc:queue_depth', RQ = 'svc:requests:per_min', OK = 'svc:success:per_min', ON = 'on (service)', avg = (m, w) => `avg_over_time(${m}[${w}m])`;
function promql(metric, rules, D) {
  const rec = [], R = (record, expr) => { if (!rec.some(r => r.record === record)) rec.push({ record, expr }); return record; }, alerts = [], M = metric === 'cpu' ? CPU : QD;
  const grow = w => R(`svc:requests_vs_normal:${w}m`, `${avg(RQ, w)}\n  / ${ON}\n(${BE(RQ, w, 'med3')} > 0)`), done = w => `${avg(OK, w)} / ${ON} (${avg(RQ, w)} > 0)`, vs = w => R(`${M}_vs_normal:${w}m`, `${avg(M, w)}\n  /\n(${BE(M, w, 'med3')} > 0)`);
  const A = (part, expr, f, name) => alerts.push(Object.assign({ alert: name || { cpu: 'CpuAbnormal', queue: 'QueueAbnormal', floor: 'NoSuccess' }[metric], expr, labels: { severity: 'page', part } }, f ? { for: f + 'm' } : {}));
  const single = r => { const p = r.params; return r.method === 'static' ? `${M} > ${p.thr}` : r.method === 'ratio_base' ? `${vs(p.winMin)} > ${p.ratio}` : `min_over_time(${M}[${p.winMin}m]) - min_over_time(${M}[${p.winMin}m] offset ${p.winMin}m) > ${p.rise}`; };
  if (metric === 'floor') { const s = rules.share, t = rules.req, o = rules.one || {};
    if (s) A('share', `${done(s.W)} < ${s.r}\n  and ${ON}\n${avg(RQ, s.W)} * ${s.W} >= ${s.minVol}`, s.F);
    if (t) A('req_silent', `max_over_time(${RQ}[${D + 1}m]) == 0`, 0);
    if (o.t) A('done_silent', `max_over_time(${OK}[${D + 1}m]) == 0`, 0);
    if (o.l) { const n = R(`svc:success_normal:${o.l.W}m`, BE(OK, o.l.W, o.l.base)); A('low', `${avg(OK, o.l.W)} < ${o.l.r} * ${n}\n  and\n${n} * ${o.l.W} >= 30`, o.l.F); }
    return { rec, alerts }; }
  rules.forEach((r, i) => { const p = r.params, part = 'p' + i;
    if (r.method === 'cpu_effort') { const c = vs(p.winMin), g = grow(p.winMin), e = R(`svc:cpu_per_request_vs_normal:${p.winMin}m`, `${c}\n  / ${ON}\nclamp_min(${g} or ${ON} (${c} * 0 + 1), ${p.lo})`); // 請求量沒有值：當 1，等於只看 CPU
      A(part, `(${e} > ${p.ratio}\n  and ${ON} ${avg(M, p.winMin)} > ${p.height})\nor\n(${e} > ${p.clear}\n  and ${ON} ALERTS{alertname="CpuAbnormal", part="${part}", alertstate="firing"})`, p.forMin); }
    else if (r.method === 'queue_pair') A(part, [`${M} > ${p.h}`, `  and\nderiv(${M}[${p.W}m]) * 3600 > ${p.perHour}`, p.r && `  and ${ON}\n${done(p.W)} < ${p.r}`, p.g && `  unless ${ON}\n${grow(p.W)} > ${p.g}`].filter(Boolean).join('\n'), p.forMin);
    else if (r.method === 'queue_rise') A(part, `${M} > ${p.h}\n  and\nderiv(${M}[${p.W}m]) * 3600 > ${p.perHour}`, p.forMin);
    else if (r.method === 'gated') A(part, [single(r.of), p.g && `  unless ${ON}\n${grow(p.W)} > ${p.g}`, p.r && `  unless ${ON}\n${done(p.W)} >= ${p.r}`].filter(Boolean).join('\n'), r.of.params.forMin);
    else A(part, single(r), p.forMin); });
  return { rec, alerts };
}
const yaml = (name, q) => `groups:\n- name: ${name}\n  interval: 1m\n  rules:\n` + q.rec.concat(q.alerts).map(r => `  - ${r.record ? 'record: ' + r.record : 'alert: ' + r.alert}\n    expr: |\n${r.expr.split('\n').map(l => '      ' + l).join('\n')}\n` + (r.for ? `    for: ${r.for}\n` : '') + (r.labels ? `    labels: { ${Object.entries(r.labels).map(([k, v]) => `${k}: ${v}`).join(', ')} }\n` : '')).join('');
const find = () => { try { return execFileSync('find', ['/tmp/prom', '-name', 'promtool', '-type', 'f'], { encoding: 'utf8' }).split('\n')[0] || null; } catch (e) { return null; } };
function test(bin, dir, tag, metric, rules, x, p, D, end) { // 樣本放在每分鐘第 30 秒，規則在整分鐘算；NaN = 沒有樣本（stale，等於抓不到）
  const from = HIST + 1440, n = Math.min(N, end), r6 = v => +v.toFixed(6), X = Float64Array.from(x, r6), pp = { q: p.q, s: p.s, memo: {}, gap: true }, q = promql(metric, rules, D);
  let want; if (metric === 'floor') { const d = { x, from: HIST, to: N }; want = q.alerts.map(a => a.labels.part === 'share' ? slow.floorFiring(d, pp, { share: rules.share }) : slow.floorFiring(d, pp, {}, F.flatD(D))); } else { const sc = { step: 60, n: N, scoreFrom: HIST, series: { main: X }, incidents: [] }; want = rules.map(r => ['cpu_effort', 'queue_pair', 'gated'].includes(r.method) ? slow.firing(X, pp, r) : E.evalRule(sc, r)); }
  fs.writeFileSync(path.join(dir, tag + '.rules.yml'), yaml(tag, q)); const ser = (m, a) => { const o = []; for (let i = 0; i < n; i++) o.push('_', a[i] === a[i] ? a[i] : 'stale'); return { series: `${m}{service="a"}`, values: o.join(' ') }; };
  const exps = []; for (let i = from; i < n - 1; i++) q.alerts.forEach((a, k) => exps.push({ expr: `count(ALERTS{part="${a.labels.part}", alertstate="firing"}) or vector(0)`, eval_time: (i + 1) + 'm', exp_samples: [{ labels: '{}', value: want[k][i] }] }));
  fs.writeFileSync(path.join(dir, tag + '.test.yml'), JSON.stringify({ rule_files: [tag + '.rules.yml'], evaluation_interval: '1m', tests: [{ interval: '30s', input_series: (metric === 'floor' ? [] : [ser(metric === 'cpu' ? CPU : QD, X)]).concat(ser(RQ, p.q), ser(OK, p.s)), promql_expr_test: exps }] }));
  const t = Date.now(); let bad = 0, msg = ''; try { execFileSync(bin, ['test', 'rules', tag + '.test.yml'], { cwd: dir, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1 << 28 }); } catch (e) { msg = String(e.stdout) + String(e.stderr); bad = (msg.match(/expr: /g) || []).length || -1; console.error(tag, msg.slice(0, 900)); }
  let gone = 0; for (let i = from; i < n; i++) if (p.q[i] !== p.q[i]) gone++; return { tag, minutes: n - 1 - from, compared: exps.length, firing: Object.fromEntries(q.alerts.map((a, k) => [a.labels.part, want[k].subarray(from, n - 1).reduce((s, v) => s + v, 0)])), requestsMissingMin: gone, mismatched: bad, seconds: Math.round((Date.now() - t) / 1000) };
}
function main(rows, save) {
  const bin = find(); if (!bin) { console.log('找不到 promtool'); return save('results-promtool.json', { version: null }); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paired-')), out = { version: execFileSync(bin, ['--version'], { encoding: 'utf8' }).split('\n')[0], checked: [], tests: [] };
  ['floor', 'cpu', 'queue'].forEach(m => rows[m].forEach((r, i) => { const f = path.join(dir, `${m}${i}.yml`); fs.writeFileSync(f, yaml(m, promql(m, r.rules, 10))); let ok = true, msg = ''; try { msg = execFileSync(bin, ['check', 'rules', f], { encoding: 'utf8', stdio: 'pipe' }); } catch (e) { ok = false; msg = String(e.stdout) + String(e.stderr); console.error(msg.slice(0, 500)); } out.checked.push({ metric: m, id: r.id, ok, rules: +(msg.match(/SUCCESS: (\d+) rules/) || [])[1] || null }); }));
  const blind = (p, t) => { const q = Float64Array.from(p.q); for (let i = t; i < t + 180; i++) q[i] = NaN; return { q, s: p.s }; }, go = (...a) => { const r = test(bin, dir, ...a); out.tests.push(r); console.log(JSON.stringify(r)); };
  const regime = L.RG[0], pick = (m, id) => rows[m].find(r => r.id === id) || rows[m][0];
  ['cpu', 'queue'].forEach(m => rows[m].forEach(r => { if (!r.test) return; const ds = L.buildSet(m, 'tuning', regime).filter(d => !d.over), hit = ds.filter(d => d.must).map(d => ({ d, p: L.story(d, 'tidy') })).map(z => Object.assign(z, { t: (() => { const iv = r.rules.filter(q => ['cpu_effort', 'queue_pair', 'gated'].includes(q.method)).map(q => L.fire(L.T.view(z.d.sc), z.p, q)).reduce(L.T.union, []); return iv.find((s, i) => i % 2 === 0 && z.d.sc.incidents.some(c => s >= c.onset && s < c.end)); })() })).filter(z => z.t > HIST + 1440 + 200).sort((a, b) => a.t - b.t)[0];
    if (hit) { const x = hit.d.sc.series.main, end = hit.d.sc.incidents.find(c => hit.t < c.end + 1).end + 240; go(`${m}_${r.tag}_incident`, m, r.rules, x, hit.p, 0, end); go(`${m}_${r.tag}_requests_absent`, m, r.rules, x, blind(hit.p, hit.t - 10), 0, end); }
    const b = ds.find(d => d.member === (m === 'cpu' ? 'shift' : 'swing') && d.lv === 1), p = L.story(b, 'tidy'); go(`${m}_${r.tag}_decoy`, m, r.rules, b.sc.series.main, p, 0, b.sc.benign[0].start + 1440); const zz = b.sc.benign[0].start + 60; go(`${m}_${r.tag}_decoy_requests_absent`, m, r.rules, b.sc.series.main, blind(p, zz), 0, zz + 1200); }));
  rows.floor.forEach(r => { if (!r.test) return; const ds = L.buildFloor('tuning', ['daily']), D = 20, rules = { share: r.rules.share, req: { flat: D } }, at = (mm, lv) => ds.filter(d => d.member === mm && d.lv === lv && (!d.incidents.length || d.incidents[0].onset > HIST + 1700)).sort((a, b) => (a.incidents[0] || { onset: 0 }).onset - (b.incidents[0] || { onset: 0 }).onset)[0];
    const a = at('partial', 1), p = L.floorStory(a, 'tidy'), on = a.incidents[0].onset; go('floor_partial50', 'floor', rules, a.x, p, D, on + 600); go('floor_partial50_requests_absent', 'floor', rules, a.x, blind(p, on + 10), D, on + 600); const u = at('zero', 1), pu = L.floorStory(u, 'upstream'); go('floor_upstream_zero', 'floor', rules, u.x, pu, D, u.incidents[0].onset + 600); const h = ds.find(d => d.member === 'holiday' && d.lv === 1); go('floor_holiday', 'floor', rules, h.x, L.floorStory(h, 'tidy'), D, HIST + 5760); });
  save('results-promtool.json', out); fs.rmSync(dir, { recursive: true });
}
module.exports = { promql, yaml, main, find };
