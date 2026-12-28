/* 建議的做法 → Prometheus 規則檔（每個站點一條線，標籤 site）。查語法；再拿模擬世界，逐分鐘比 Prometheus 和這裡的算法。
 * node promrules.js            寫 rules-multisite.yml、查語法（選用的規則打開、關掉各查一次）
 * node promrules.js --test     再做逐分鐘單元測試（約十幾分鐘） */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), D = require('./detect.js'), { E, N, HIST } = D, U = E.util, NEAR = 0.7, SHARED = 1.1, KEEP = 30;
const away = JSON.parse(fs.readFileSync(path.join(__dirname, 'params.json'), 'utf8')).away;
/* 通知那一端的設定。只寫在這裡：規則檔、報告、check.js 都讀這一份 */
const GROUP_BY = ['symptom', 'site', 'severity'], ROUTE = `route:\n  group_by: [${GROUP_BY.join(', ')}]\n  group_wait: 30s\n  group_interval: 5m\n  repeat_interval: 4h`;
const CFG = { latency: { M: 'txn:p95_seconds', name: 'TxnLatency', lim: 30, h: 'txn' }, queue: { M: 'queue:of_limit', name: 'Queue', lim: 1, h: 'queue', pre: [{ record: 'queue:of_limit', expr: 'queue_depth / on (site) group_left () queue_limit' }] }, cpu: { M: 'cpu:used_percent', name: 'Cpu', lim: 92, h: 'cpu', pre: [] } };
const r4 = x => +x.toFixed(4), scale = (m, p) => { if (m !== 'queue') return p; const o = Object.assign({}, p); ['thr', 'rise', 'perHour'].forEach(k => { if (o[k] !== undefined) o[k] = r4(o[k] / 5000); }); return o; };
function rules(m) { // opt：選用的規則，規則檔裡預設關掉（整段註解）
  const { M, name, lim, h, pre } = CFG[m], rec = (pre || []).slice(), al = [], add = q => { if (!rec.some(r => r.record === q.record)) rec.push(q); }, normal = w => { add({ record: `${h}:normal:${w}m`, expr: U.baseExpr(M, w, 'med3') }); return `${h}:normal:${w}m`; };
  const base = (list, tag, sev) => list.forEach((r, i) => { const e = E.METHODS[r.method], p = scale(m, r.params), alert = name + tag + (i + 1); (e.records ? e.records(p, M) : []).forEach(add); al.push(Object.assign({ alert, expr: e.promql(p, M, { alert }).replace('alertstate, severity)', 'alertstate, severity, symptom)') }, p.forMin ? { for: p.forMin + 'm' } : {}, m === 'latency' ? { keep: KEEP + 'm' } : {}, { labels: { severity: sev, symptom: m } })); });
  base(D.PAGE[m], 'Site', 'page'); if (D.NOTE[m].length) base(D.NOTE[m], 'SiteNotice', 'notify');
  // 同儕：每個站點比自己平常高幾倍，再取中間值。上一層的標籤（例如 parent）留著，所以只跟同一個上一層的比
  const a = away[m]; [...new Set([5, a.w])].forEach(w => { const q = w === 5 ? {} : { opt: true }; if (w === 5) normal(w); else if (!rec.some(r => r.record === `${h}:normal:${w}m`)) rec.push(Object.assign({ record: `${h}:normal:${w}m`, expr: U.baseExpr(M, w, 'med3') }, q)); add(Object.assign({ record: `${h}:ratio:${w}m`, expr: `avg_over_time(${M}[${w}m]) / ${h}:normal:${w}m` }, q)); add(Object.assign({ record: `${h}:peer_ratio:${w}m`, expr: `quantile without (site) (0.5, ${h}:ratio:${w}m)` }, q)); });
  // 分級：另外一條叫人的告警。原本的告警照發；大家一起動、而且離極限還遠，才不升成叫人
  al.push({ alert: name + 'PageTiered', opt: true, note: '選用：分級。打開它的時候，要把上面 Site1…N 的 severity 改成 notify，不然會叫兩次。代價：大家一起忙的時候出事，會晚叫人', expr: `max without (alertname, alertstate, severity, symptom) (ALERTS{alertname=~"${name}Site[0-9]+", alertstate="firing"})\nunless on (site)\n(\n  avg_over_time(${M}[5m]) < ${r4(NEAR * lim)}\n  and ${M} < ${r4(NEAR * lim)}\n  and ignoring (site) ${h}:peer_ratio:5m > ${SHARED}\n)`, labels: { severity: 'page', symptom: m } });
  const A = `${h}:away:${a.w}m`, o = { opt: true }; add({ record: A, expr: `ln(${h}:ratio:${a.w}m) - ignoring (site) group_left () ln(${h}:peer_ratio:${a.w}m)`, ...o }); add({ record: `${h}:away_abs:${a.w}m`, expr: `abs(${A})`, ...o });
  add({ record: `${h}:away_sigma:${a.w}m`, expr: `1.4826 * quantile_over_time(0.5, ${h}:away_abs:${a.w}m[71h59m30s])\n  and count_over_time(${h}:away_abs:${a.w}m[71h59m30s]) >= 360`, ...o });
  al.push(Object.assign({ alert: name + 'AwayFromPeers', opt: true, note: '選用：這個站點跟別的站點不一樣。同一群不到 6 個站點不要打開：3 個站點的時候，Latency 每個站點每 14 天會多叫約 70 次。symptom 和上面不一樣，才不會跟原本的告警併在同一組', expr: `${A} / ${h}:away_sigma:${a.w}m > ${a.h}` + (a.jump ? `\n  and\nmax_over_time((${M} / (${M} offset 1m))[${a.look - 1}m30s:1m]) < ${a.jump}` : '') }, a.forMin ? { for: a.forMin + 'm' } : {}, { labels: { severity: 'page', symptom: m + '_away' } }));
  /* Queue 的輸入是先存起來的線（剛好落在整分鐘），[60m] 會含到 61 點。少半分鐘，才剛好 60 點 */
  if (m === 'queue') rec.concat(al).forEach(r => { r.expr = r.expr.replace(/(queue:of_limit)\[(\d+)m\]/g, (_, a, n) => `${a}[${n > 1 ? n - 1 + 'm' : ''}30s]`); });
  return { rec, al };
}
/* mode：all 全部打開；file 選用的整段註解掉 */
const yaml = (g, mode) => 'groups:\n' + g.map(([n, q]) => `- name: ${n}\n  interval: 1m\n  rules:\n` + q.rec.concat(q.al).map(r => { const t = (r.note ? `# ${r.note}\n` : '') + `- ${r.record ? 'record: ' + r.record : 'alert: ' + r.alert}\n  expr: |-\n` + r.expr.split('\n').map(l => '    ' + l).join('\n') + '\n' + (r.for ? `  for: ${r.for}\n` : '') + (r.keep ? `  keep_firing_for: ${r.keep}\n` : '') + (r.labels ? `  labels: { severity: ${r.labels.severity}, symptom: ${r.labels.symptom} }\n` : ''); return t.trimEnd().split('\n').map(l => (mode === 'file' && r.opt ? '  # ' : '  ') + l.replace(/^# (選用)/, mode === 'file' && r.opt ? '$1' : '# $1')).join('\n') + '\n'; }).join('')).join('');
const HEAD = `# 多站點規則。每個站點一條線，標籤 site。數字是模擬資料挑的，還沒用真實資料確認。
# 輸入：txn:p95_seconds、queue_depth、queue_limit（每個站點自己的極限）、cpu:used_percent（每個站點自己的百分比）。上一層的標籤會一路留著。站點的名字在全部裡面不可以重複。
# 前面有 # 的規則是選用的，預設關掉。
#
# 通知那一端（Alertmanager）用這一份，和 REPORT.md 一樣：
${ROUTE.split('\n').map(l => '#   ' + l).join('\n')}
#   收的那一端，每一則更新都要響。severity 要放進 group_by，叫人的才不會變成通知那一組的更新。
#
# keep_firing_for: 30m（熄了再亮 30 分鐘）只加在 Latency，忽亮忽滅不會一直重響。
# CpuSite2 不要加：它會看自己有沒有在叫，加了之後解除會更慢。
`;
const bin = () => execFileSync('find', ['/tmp/prom', '-name', 'promtool', '-type', 'f'], { encoding: 'utf8' }).split('\n')[0];
/* Prometheus 的 for 加 keep_firing_for：叫起來之後，條件不成立滿 k 分鐘才熄；中間條件又成立一分鐘，就重新算 */
function fireKeep(v, r, k) { const f = r.params.forMin || 0, c = D.fire(v, { method: r.method, params: Object.assign({}, r.params, { forMin: 0 }) }), o = new Uint8Array(N); let run = 0, off = -1; for (let i = 0; i < N; i++) { if (c[i]) { run++; if (off >= 0 || run > f) { o[i] = 1; off = 0; } } else { run = 0; if (off >= 0 && off < k) { o[i] = 1; off++; } else off = -1; } } return o; }
const PARENT = 'G1', SITES = 'ABCDEF';
function test(B, m, { K = 3, scen = 'all', place, needAway } = {}) { // 事故在第 17 天之後（Prometheus 的歷史這時才和引擎一樣完整）
  const G = D.G, aw = away[m], { M, name } = CFG[m]; let w, from = HIST + 4320, sd = 7001, to, ex;
  const awayOf = () => { const vs = w.x.map(x => D.view(x)), P = D.peersOf(vs); return vs.map((v, i) => D.awayFire(v, D.awayZ(v, { w: aw.w, p: P(i, aw.w) }), aw)); };
  for (; ; sd++) { w = G.world({ metric: m, K, coupling: 'together', scen, place, str: 1, seed: sd }); const e = w.events.find(q => q.onset > from + 60 && q.end < from + 4000 && q.impact >= 0); if (!e) continue; to = e.end + 90; if (!needAway || awayOf().some(a => a.subarray(from, to).some(Boolean))) break; }
  const lim = w.vol.map(v => 5000 * v), raw = w.x.map((x, i) => Float64Array.from(x, y => +(m === 'queue' ? y / 5000 * lim[i] : y).toPrecision(9))); w.x.forEach((x, i) => { for (let t = 0; t < N; t++) x[t] = m === 'queue' ? raw[i][t] / lim[i] * 5000 : raw[i][t]; });
  const vs = w.x.map(x => D.view(x)), P = D.peersOf(vs), k = m === 'latency' ? KEEP : 0, pg = vs.map(v => D.or(D.PAGE[m].map(r => k ? fireKeep(v, r, k) : D.fire(v, r)))), nt = vs.map(v => D.NOTE[m].length ? D.fireAll(v, D.NOTE[m]) : null), q = rules(m), p5 = P(0, 5), L = w.limit * NEAR; ex = awayOf();
  const tier = pg.map((a, i) => { const s = vs[i].avg(5), o = new Uint8Array(N); for (let t = 0; t < N; t++) o[t] = a[t] && !(p5[t] > SHARED && s[t] < L && w.x[i][t] < L) ? 1 : 0; return o; }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-'));
  fs.writeFileSync(path.join(dir, 'r.yml'), yaml([[m, q]], 'all')); const exps = [], on = {}; for (let t = from; t < to; t++) for (let i = 0; i < K; i++) [['site', `alertname=~"${name}Site[0-9]+"`, pg[i][t]], ['tier', `alertname="${name}PageTiered"`, tier[i][t]], ['away', `alertname="${name}AwayFromPeers"`, ex[i][t]]].concat(nt[i] ? [['notify', `alertname=~"${name}SiteNotice[0-9]+"`, nt[i][t]]] : []).forEach(([kk, sel, v]) => { on[kk] = (on[kk] || 0) + v; exps.push({ expr: `max(ALERTS{${sel}, site="${SITES[i]}", parent="${PARENT}", alertstate="firing"}) or vector(0)`, eval_time: (t + 1) + 'm', exp_samples: [{ labels: '{}', value: v }] }); });
  const lab = i => `{site="${SITES[i]}", parent="${PARENT}"}`, series = raw.map((x, i) => { const v = []; for (let t = 0; t < to; t++) v.push('_', x[t]); return { series: (m === 'queue' ? 'queue_depth' : M) + lab(i), values: v.join(' ') }; }); if (m === 'queue') lim.forEach((l, i) => series.push({ series: `queue_limit{site="${SITES[i]}"}`, values: `${l}x${2 * to}` })); // 極限那條線故意不帶上一層的標籤
  fs.writeFileSync(path.join(dir, 't.yml'), JSON.stringify({ rule_files: ['r.yml'], evaluation_interval: '1m', tests: [{ interval: '30s', input_series: series, promql_expr_test: exps }] }));
  const t0 = Date.now(); let ok = true, msg = ''; try { execFileSync(B, ['test', 'rules', 't.yml'], { cwd: dir, stdio: 'pipe', maxBuffer: 1 << 28 }); } catch (e) { ok = false; msg = String(e.stdout) + String(e.stderr); console.log(msg.slice(0, 1500)); } fs.rmSync(dir, { recursive: true }); const r = { metric: m, K, scen, seed: sd, minutes: to - from, compared: exps.length, firing: on, mismatched: ok ? 0 : (msg.match(/expr: /g) || []).length, seconds: Math.round((Date.now() - t0) / 1000) }; console.log(JSON.stringify(r)); return r; }
if (require.main === module) { const B = bin(), f = path.join(__dirname, 'rules-multisite.yml'), sets = ['latency', 'queue', 'cpu'].map(m => [m, rules(m)]), chk = p => execFileSync(B, ['check', 'rules', p], { encoding: 'utf8' }).split('\n')[1].trim(); fs.writeFileSync(f, HEAD + yaml(sets, 'file'));
  const all = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-')), 'all.yml'); fs.writeFileSync(all, yaml(sets, 'all')); const o = { version: execFileSync(B, ['--version'], { encoding: 'utf8' }).split('\n')[0], file: chk(f), allOpen: chk(all), tests: [] }; console.log('規則檔：', o.file, '｜選用的也打開：', o.allOpen);
  const only = process.argv[process.argv.indexOf('--test') + 1]; if (process.argv.includes('--test')) { [['latency'], ['cpu'], ['queue'], ['queue', { K: 6, scen: 'one', place: 2, needAway: true }], ['cpu', { K: 6, scen: 'one', place: 2, needAway: true }]].filter(x => !only || x[0] === only).forEach(([m, q]) => o.tests.push(test(B, m, q))); if (!only) fs.writeFileSync(path.join(__dirname, 'results-promtool.json'), JSON.stringify(o, null, 1)); if (o.tests.some(t => t.mismatched)) process.exitCode = 1; } }
module.exports = { rules, yaml, GROUP_BY, ROUTE, fireKeep, KEEP };
