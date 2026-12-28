'use strict'; // node prom.js：「持續偏高」→ Prometheus 規則文字；promtool 查語法、單元測試（每分鐘跟 JavaScript 比一次）→ results-promtool.json、rules-sustained.yml
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), X = require('./lib.js'), { L, R, N, HIST, DAY } = X;
const ER = 'svc:errors:per_min', RQ = 'svc:requests:per_min', w = m => m === 1 ? null : `${m - 1}m30s`; // 每一段都少寫 30 秒：樣本落在整分鐘或第 30 秒，都剛好是 m 點
const med = r => 'quantile without (ref) (0.5,\n     label_replace(' + r + ' offset 1d, "ref", "d1", "", "")\n  or label_replace(' + r + ' offset 7d, "ref", "d7", "", "")\n  or label_replace(' + r + ' offset 14d, "ref", "d14", "", ""))';
function promql(rules, alert, days = 14) { const rec = [], put = (record, expr) => { if (!rec.some(r => r.record === record)) rec.push({ record, expr }); return record; }, LONG = `${days - 1}d23h59m30s`;
  /* 數量用總數，不用平均：都是整數，剛好等於線的時候不會因為小數誤差算錯 */
  const cnt = A => A === 1 ? ER : put(`svc:errors_sum:${A}m`, `sum_over_time(${ER}[${w(A)}])`), share = A => put(`svc:errors_share:${A}m`, A === 1 ? `${ER} / on (service) (${RQ} > 0)` : `avg_over_time(${ER}[${w(A)}])\n  / on (service)\n(avg_over_time(${RQ}[${w(A)}]) > 0)`);
  const alerts = rules.map((r, i) => { const p = r.params, s = p.src === 'n' ? cnt(p.A) : share(p.A), tag = (p.src === 'n' ? 'errors' : 'errors_share'); let line; const base = s.startsWith('svc:errors:') ? 'svc:errors_sum:1m' : s;
    if (p.line === 'q' || p.line === 'b') { const h = put(`${base}:p${String(p.z * 100).replace('.', '_')}`, `quantile_over_time(${p.z}, ${s}[${LONG}] offset 1h)\n  and\ncount_over_time(${s}[${LONG}] offset 1h) >= ${days * 720}`); line = `${p.k ? p.k + ' * ' : ''}${h}`; }
    let tod; if (p.line === 't' || p.line === 'b') { const y = p.line === 'b' ? p.y : p.z; const b = p.src === 'n' ? put(`svc:errors_avg:${p.B}m`, `avg_over_time(${ER}[${w(p.B)}])`) : share(p.B), n = put(`svc:${tag}_normal:${p.B}m`, med(b)); tod = `${p.src === 'n' ? y * p.A : y} * ${n}`; if (p.line === 't') line = tod; }
    if (p.line === 'f') line = p.src === 'n' ? String(p.z * p.A) : String(p.z);
    const on = put(`svc:${tag}_high:${alert}`, p.line === 'b' ? `(${s} > bool ${line})\n  * on (service)\n(${s} > bool ${tod})` : `${s} > bool ${line}`); return { alert, expr: `sum_over_time(${on}[${w(p.N)}]) >= ${p.m}`, labels: { severity: 'page', part: p.src === 'n' ? 'count' : 'share' } }; });
  return { rec, alerts };
}
const yaml = (name, q) => `- name: ${name}\n  interval: 1m\n  rules:\n` + q.rec.concat(q.alerts).map(r => `  - ${r.record ? 'record: ' + r.record : 'alert: ' + r.alert}\n    expr: |\n${r.expr.split('\n').map(l => '      ' + l).join('\n')}\n` + (r.labels ? `    labels: { ${Object.entries(r.labels).map(([k, v]) => `${k}: ${v}`).join(', ')} }\n` : '')).join('');
const bin = () => execFileSync('find', ['/tmp/prom', '-name', 'promtool', '-type', 'f'], { encoding: 'utf8' }).split('\n')[0];
/* promtool 一次最多讀 10,000 個樣本，14 天是 20,160 個，放不下。看分位數的，測試時兩邊都縮成 4 天；其他每一個字都一樣。固定的線、同一時段的線，不用縮 */
function test(dir, tag, rules, d, from, to, whole) { const long = rules.some(r => 'qb'.includes(r.params.line)); if (long) rules = rules.map(r => ({ method: 'mn', params: Object.assign({}, r.params, { D: 4 }) }));
  const q = promql(rules, 'T', long ? 4 : 14), at = i => whole ? i : i + 1, want = rules.map(r => { const f = new Uint8Array(N), rs = R.M.mn(Object.assign({}, d, { memo: null }), r.params); for (let i = 0; i < rs.length; i += 2) f.fill(1, rs[i], rs[i + 1]); return f; });
  const ser = (m, a) => { const o = []; for (let i = 0; i < to; i++) { const v = a[i] === a[i] ? a[i] : 'stale'; if (whole) o.push(v, '_'); else o.push('_', v); } return { series: `${m}{service="a"}`, values: o.join(' ') }; };
  const ex = []; for (let i = from; i < to - 1; i++) q.alerts.forEach((a, k) => ex.push({ expr: `count(ALERTS{part="${a.labels.part}", alertstate="firing"}) or vector(0)`, eval_time: at(i) + 'm', exp_samples: [{ labels: '{}', value: want[k][i] }] }));
  fs.writeFileSync(path.join(dir, tag + '.rules.yml'), 'groups:\n' + yaml(tag, q)); fs.writeFileSync(path.join(dir, tag + '.test.yml'), JSON.stringify({ rule_files: [tag + '.rules.yml'], evaluation_interval: '1m', tests: [{ interval: '30s', input_series: [ser(ER, d.sc.series.main), ser(RQ, d.q)], promql_expr_test: ex }] }));
  const t = Date.now(); let bad = 0; try { execFileSync('nice', ['-n', '10', bin(), 'test', 'rules', tag + '.test.yml'], { cwd: dir, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1 << 28 }); } catch (e) { const msg = String(e.stdout) + String(e.stderr); bad = (msg.match(/expr: /g) || []).length || -1; console.error(tag, msg.slice(0, 900)); }
  const r = { tag, history: long ? '4 天' : rules[0].params.line === 't' ? '14 天（只取三個時間點）' : '不看歷史', sample: whole ? '整分鐘' : '第 30 秒', compared: ex.length, firing: want.map(v => v.subarray(from, to - 1).reduce((a, b) => a + b, 0)), changes: want.map(v => { let c = 0; for (let i = from + 1; i < to - 1; i++) c += v[i] !== v[i - 1]; return c; }), mismatched: bad, seconds: Math.round((Date.now() - t) / 1000) }; console.log(JSON.stringify(r)); return r; }
const PC = X.load('picks-calm.json').err, c = id => PC.find(p => p.id === id).rules, P = X.load('picks.json'), e = id => P.err.find(p => p.id === id).rules, z = id => P.zero.find(p => p.id === id).rules;
module.exports = { promql, yaml };
if (require.main === module) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sus-')), out = { version: execFileSync(bin(), ['--version'], { encoding: 'utf8' }).split('\n')[0], checked: [], tests: [] };
  const check = (id, y) => { const f = path.join(dir, 'c.yml'); fs.writeFileSync(f, y); let msg = ''; try { msg = execFileSync(bin(), ['check', 'rules', f], { encoding: 'utf8', stdio: 'pipe' }); } catch (x) { msg = String(x.stdout) + String(x.stderr); } const ok = /SUCCESS/.test(msg) && !/FAILED|duplicate/.test(msg); if (!ok) console.error(id, msg); out.checked.push({ id, ok, rules: +(msg.match(/SUCCESS: (\d+) rules/) || [])[1] || null }); };
  const HEAD = `# 模擬資料調出來的參數，還沒用真實資料驗證。看 REPORT.md，不要沒看就上線。
# 要先有兩條每分鐘一點的線（service 換成你們的標籤）：
#   ${ER}   每分鐘幾個錯誤，例如 sum by (service) (increase(errors_total[1m]))。沒有錯誤也要送 0，不要沒有線
#   ${RQ} 每分鐘幾筆請求，做法一樣
# 抓取間隔要 30 秒以內。每一段時間都少寫 30 秒（3 分鐘寫 2m30s），才剛好是那麼多點。
# 暖機：看 14 天分位數的，前 7 天不會叫，滿 14 天才準。
# 比例那一條，請求量缺資料時不會叫。要另外看著請求量有沒有斷（generalize/rules-errors.yml 的 RequestsMissing）。
groups:
`;
  const TOD = [['errors-with-a-base-both-lines', '平常就有錯誤，兩條線都要過：每分鐘的錯誤，最近 10 分鐘有 8 分鐘，同時高過「14 天的 90% 分位數」和「同一時段平常的 1.5 倍」，數量或比例。資料很抖的服務會一直叫', c('Bc'), 'BaseErrorsSustainedBothLines'], ['errors-with-a-base-time-of-day', '平常就有錯誤，同一時段的線：連續 10 分鐘，每分鐘都高過同一時段平常的 1.5 倍，數量或比例。資料很抖的服務會一直叫', c('Tc'), 'BaseErrorsSustainedTimeOfDay']];
  const G = [['errors-with-a-base', '平常就有錯誤：3 分鐘平均，連續 15 分鐘都高過「14 天的 99% 分位數 × 1.2」，數量或比例', e('P'), 'BaseErrorsSustained'], ['errors-with-a-base-lower-line', '平常就有錯誤，線低一點：最近 15 分鐘有 12 分鐘高過「14 天的 95% 分位數 × 1.5」，數量或比例', e('M'), 'BaseErrorsSustainedLowerLine'], ['errors-near-zero-history', '平常幾乎沒有錯誤，線從歷史算：5 分鐘的總數，最近 45 分鐘有 6 分鐘高過 14 天的 99% 分位數', z('PQ'), 'RareErrorsSustained'], ['errors-near-zero-fixed', '平常幾乎沒有錯誤，固定的線：5 分鐘裡有 2 個以上的錯誤，最近 45 分鐘有 6 分鐘是這樣', z('P'), 'RareErrorsSustainedFixed'], ['errors-near-zero-strict', '平常幾乎沒有錯誤，等久一點：同上（線從歷史算），要 15 分鐘', z('PD'), 'RareErrorsSustainedStrict']];
  /* 有兩組共用先存的線（幾乎是 0 的三組）：放在同一組，免得先後順序不對 */
  const merged = (name, l) => { const qs = l.map(g => promql(g[2], g[3])), rec = []; qs.forEach(q => q.rec.forEach(r => { if (!rec.some(s => s.record === r.record)) rec.push(r); })); return l.map(g => `# ${g[3]}：${g[1]}\n`).join('') + yaml(name, { rec, alerts: qs.flatMap(q => q.alerts) }); };
  /* 八條共用先存的線，全部放同一組，免得重複、先後順序不對 */
  const loose = ['', '平常就有錯誤，鬆一點：5 分鐘平均，最近 10 分鐘有 6 分鐘高過「14 天的 99% 分位數 × 1.2」，數量或比例', e('P4'), 'BaseErrorsSustainedLoose'];
  const file = HEAD.replace('# 比例那一條', '# 用「同一時段平常」的兩條（BothLines、TimeOfDay）：平常 = 昨天、上週、兩週前同一時間，取中間，滿 14 天才準。資料很抖的服務會一直叫，看 REPORT.md 第 2 題。\n# 幾條是讓人比較的候選，不是要全部一起開。\n# 比例那一條') + merged('errors-sustained', [G[0], G[1], loose].concat(TOD, G.slice(2))); fs.writeFileSync(path.join(__dirname, 'rules-sustained.yml'), file); check('rules-sustained.yml', file);
  ['P60', 'O', 'PT'].forEach(id => check('err ' + id, 'groups:\n' + yaml('x', promql(e(id), 'X')))); ['PA', 'P60', 'PT'].forEach(id => check('zero ' + id, 'groups:\n' + yaml('x', promql(z(id), 'X'))));
  if (process.argv[2] === '--file') { out.tests = X.load('results-promtool.json').tests; X.save('results-promtool.json', out); console.log(out.checked); process.exit(); }
  /* 產生器自己出的題（調參種子），加兩題手擺的：缺請求量、平常幾乎是 0 的一次爆量加零星 */
  const pick = (it, lo, ok) => { let b = null; for (const d of it) { if (d.role !== 'trouble' || !ok(d)) continue; const c = d.sc.incidents[0]; if (c.onset > lo && (!b || c.onset < b.sc.incidents[0].onset)) b = d; } return b; }, only = process.argv[2] === '--only' ? process.argv[3].split(',') : null, T = (...a) => { if (!only || only.includes(a[0])) out.tests.push(test(dir, ...a)); }, rg = L.RG[0];
  const g1 = pick(L.data('err', X.SETS.tuning, [rg], { shares: [0.1] }), HIST + DAY + 700, d => d.type === 'rise' && d.lv < 2), g2 = pick(L.data('err', X.SETS.tuning, [rg], { shares: [0.01] }), HIST + DAY + 700, d => d.type === 'rise' && d.lv === 0), s1 = d => d.sc.incidents[0].onset - 600, s2 = d => d.sc.incidents[0].end + 300;
  T('base_count_share', e('P'), g1, s1(g1), s2(g1)); T('base_count_share_whole', e('P'), g2, s1(g2), s2(g2), true); T('base_lower_line', e('M'), g2, s1(g2), s2(g2));
  const gap = L.placeErr(L.errBackground(8001, rg, 0.01), 'quiet', 0, 'quiet'), Q = L.U.mk(5), s = HIST + DAY + 900; for (let k = s; k < s + 90; k++) gap.sc.series.main[k] = L.pois(Q, 26); for (let k = s - 60; k < s + 120; k++) gap.q[k] = NaN; T('base_requests_missing', e('P'), gap, s - 400, s + 400);
  const zz = pick(L.data('zero', X.SETS.tuning, [rg]), HIST + DAY + 700, d => d.type === 'pulse'), zs = pick(L.data('zero', X.SETS.tuning, [rg]), HIST + DAY + 700, d => d.type === 'sparse' && d.lv > 0); T('zero_history_pulse', z('PQ'), zz, s1(zz), s2(zz)); T('zero_history_sparse_whole', z('PQ'), zs, s1(zs), s2(zs), true); T('zero_fixed_sparse', z('P'), zs, s1(zs), s2(zs)); T('zero_strict_sparse', z('PD'), zs, s1(zs), s2(zs)); T('zero_any_error', z('PA'), zz, s1(zz), s2(zz));
  T('time_of_day', e('PT'), g2, s1(g2), s2(g2));
  T('time_of_day_low', c('Tc'), g1, s1(g1), s2(g1)); T('both_lines', c('Bc'), g1, s1(g1), s2(g1)); T('both_lines_whole', c('Bc'), g2, s1(g2), s2(g2), true);
  if (only) out.tests = X.load('results-promtool.json').tests.filter(t => !only.includes(t.tag)).concat(out.tests);
  X.save('results-promtool.json', out); fs.rmSync(dir, { recursive: true }); console.log(out.checked.filter(c => !c.ok).length, '份語法有錯／', out.checked.length, '；單元測試比', out.tests.reduce((a, t) => a + t.compared, 0), '不一致', out.tests.reduce((a, t) => a + Math.abs(t.mismatched), 0)); }
