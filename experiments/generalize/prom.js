'use strict'; // node prom.js：規則 → Prometheus 規則文字；promtool 查語法、做單元測試（跟 JavaScript 每分鐘比一次叫不叫）
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), L = require('./lib.js'), R = require('./rules.js'), { E, N, HIST, DAY } = L, BE = E.util.baseExpr;
const ER = 'svc:errors:per_min', RQ = 'svc:requests:per_min', DAYS = 14; // 每一段時間都少寫 30 秒（10 分鐘寫 9m30s）：樣本落在整分鐘或第 30 秒，都剛好是 10 點
function promql(rules, days = DAYS, alert = 'ErrorsAbnormal', M = ER) {
  const LONG = `${days - 1}d23h59m30s`;
  const rec = [], put = (record, expr) => { if (!rec.some(r => r.record === record)) rec.push({ record, expr }); return record; };
  const cnt = w => put(`svc:errors_sum:${w}m`, `sum_over_time(${M}[${w - 1}m30s])`), share = w => put(`svc:errors_share:${w}m`, `avg_over_time(${M}[${w - 1}m30s])\n  / on (service)\n(avg_over_time(${RQ}[${w - 1}m30s]) > 0)`), any = w => { put('svc:errors_any', `${M} > bool 0`); return put(`svc:errors_minutes:${w}m`, `sum_over_time(svc:errors_any[${w - 1}m30s])`); };
  const high = (r, q) => put(`${r}:high_${String(q).replace('.', '_')}`, `quantile_over_time(${q}, ${r}[${LONG}] offset 1h)\n  and\ncount_over_time(${r}[${LONG}] offset 1h) >= ${days * 720}`);
  const dev = (tag, now, norm, p) => { const n = put(`svc:${tag}_normal:${p.W}m`, norm), a = put(`svc:${tag}_gap_abs:${p.W}m`, `abs(${now} - ${n})`), s = put(`svc:${tag}_sigma:${p.W}m`, `1.4826 * quantile_over_time(0.5, ${a}[71h59m30s])\n  and\ncount_over_time(${a}[71h59m30s]) >= 360`); return `(${now} - ${n})\n  / ${s}\n  > ${p.h}`; };
  const med = r => 'quantile without (ref) (0.5,\n     label_replace(' + r + ' offset 1d, "ref", "d1", "", "")\n  or label_replace(' + r + ' offset 7d, "ref", "d7", "", "")\n  or label_replace(' + r + ' offset 14d, "ref", "d14", "", ""))';
  const alerts = rules.map((r, i) => { const p = r.params; let e;
    if (r.method === 'wq') { const s = cnt(p.W); e = `${s} > ${p.k} * ${high(s, p.Q)}\n  and\n${s} >= ${p.m}`; }
    else if (r.method === 'sq') { const s = share(p.W); e = `${s} > ${p.k} * ${high(s, p.Q)}\n  and\n${cnt(p.W)} >= ${p.m}`; }
    else if (r.method === 'me') { const s = any(p.W); e = `${s} >= ${p.n}` + (p.Q ? `\n  and\n${s} > ${high(s, p.Q)}` : ''); }
    else if (r.method === 'cs') { const s = put(`svc:errors_avg:${p.W}m`, `avg_over_time(${M}[${p.W - 1}m30s])`); e = dev('errors', s, med(s), p); }
    else if (r.method === 'rs') { const s = share(p.W); e = dev('errors_share', s, med(s), p); }
    else throw new Error(r.method); return Object.assign({ alert, expr: e }, p.F ? { for: p.F + 'm' } : {}, { labels: { severity: 'page', part: 'p' + i } }); });
  return { rec, alerts };
}
const yaml = (name, q) => `groups:\n- name: ${name}\n  interval: 1m\n  rules:\n` + q.rec.concat(q.alerts).map(r => `  - ${r.record ? 'record: ' + r.record : 'alert: ' + r.alert}\n    expr: |\n${r.expr.split('\n').map(l => '      ' + l).join('\n')}\n` + (r.for ? `    for: ${r.for}\n` : '') + (r.labels ? `    labels: { ${Object.entries(r.labels).map(([k, v]) => `${k}: ${v}`).join(', ')} }\n` : '')).join('');
const bin = () => execFileSync('find', ['/tmp/prom', '-name', 'promtool', '-type', 'f'], { encoding: 'utf8' }).split('\n')[0];
/* promtool 的單元測試一次最多讀 10,000 個樣本，14 天是 20,160 個，放不下。所以測試時把歷史縮成 4 天，兩邊都縮；其他每一個字都一樣 */
function test(dir, tag, rules, d, from, to, whole) { // whole：樣本落在整分鐘（recording rule 算出來的就是這樣）；不然落在第 30 秒
  rules = rules.map(r => ({ method: r.method, params: Object.assign({}, r.params, { D: 4 }) }));
  const q = promql(rules, 4), at = i => whole ? i : i + 1, want = rules.map(r => { const f = new Uint8Array(N), p = Object.assign({}, r.params), F = p.F || 0; delete p.F; const rs = R.M[r.method](Object.assign({}, d, { memo: null }), p); for (let i = 0; i < rs.length; i += 2) for (let k = rs[i] + F; k < rs[i + 1]; k++) f[k] = 1; return f; });
  fs.writeFileSync(path.join(dir, tag + '.rules.yml'), yaml(tag, q)); const ser = (m, a) => { const o = []; for (let i = 0; i < to; i++) { const v = a[i] === a[i] ? a[i] : 'stale'; if (whole) o.push(v, '_'); else o.push('_', v); } return { series: `${m}{service="a"}`, values: o.join(' ') }; };
  const ex = []; for (let i = from; i < to - 1; i++) q.alerts.forEach((a, k) => ex.push({ expr: `count(ALERTS{part="${a.labels.part}", alertstate="firing"}) or vector(0)`, eval_time: at(i) + 'm', exp_samples: [{ labels: '{}', value: want[k][i] }] }));
  fs.writeFileSync(path.join(dir, tag + '.test.yml'), JSON.stringify({ rule_files: [tag + '.rules.yml'], evaluation_interval: '1m', tests: [{ interval: '30s', input_series: [ser(ER, d.sc.series.main), ser(RQ, d.q)], promql_expr_test: ex }] }));
  const t = Date.now(); let bad = 0, msg = ''; try { execFileSync('nice', ['-n', '19', bin(), 'test', 'rules', tag + '.test.yml'], { cwd: dir, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1 << 28 }); } catch (e) { msg = String(e.stdout) + String(e.stderr); bad = (msg.match(/expr: /g) || []).length || -1; console.error(tag, msg.slice(0, 700)); }
  const r = { tag, sample: whole ? '整分鐘' : '第 30 秒', compared: ex.length, firing: want.map(w => w.subarray(from, to - 1).reduce((a, b) => a + b, 0)), mismatched: bad, seconds: Math.round((Date.now() - t) / 1000) }; console.log(JSON.stringify(r)); return r;
}
/* 計數器的坑：錯誤的線，在第一次出錯之前根本不存在。第一次出現就是 5，increase 算出來是 0 */
function absent(dir) {
  fs.writeFileSync(path.join(dir, 'absent.rules.yml'), 'groups:\n- name: a\n  interval: 1m\n  rules:\n  - record: errors:per_min\n    expr: sum by (service) (increase(errors_total[1m]))\n');
  const t = { rule_files: ['absent.rules.yml'], evaluation_interval: '1m', tests: [{ interval: '15s', input_series: [{ series: 'errors_total{service="born_late"}', values: '_x40 5x40' }, { series: 'errors_total{service="zero_first"}', values: '0x40 5x40' }], promql_expr_test: [{ expr: 'sum by (service) (sum_over_time(errors:per_min[10m]))', eval_time: '15m', exp_samples: [{ labels: '{service="born_late"}', value: 0 }, { labels: '{service="zero_first"}', value: 5 }] }] }] };
  fs.writeFileSync(path.join(dir, 'absent.test.yml'), JSON.stringify(t)); try { execFileSync(bin(), ['test', 'rules', 'absent.test.yml'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }); return { ok: true }; } catch (e) { return { ok: false, msg: (String(e.stdout) + String(e.stderr)).slice(0, 900) }; }
}
function cases() { // 事故放在第 16 天，自己擺，好讓測試短一點
  const s = HIST + DAY + 400, put = (d, from, len, f) => { for (let k = from; k < from + len; k++) { d.sc.series.main[k] = f(k); if (d.q[k] < d.sc.series.main[k]) d.q[k] = d.sc.series.main[k]; } return d; }, rg = L.RG[0], Q = L.U.mk(5);
  const z = () => L.placeZero(L.zeroBackground(8001, rg), 'quiet', 0, 'quiet'), e = () => L.placeErr(L.errBackground(8001, rg, 0.01), 'quiet', 0, 'quiet');
  const zero = put(put(put(z(), s, 60, () => L.pois(Q, 2)), s + 300, 150, () => L.pois(Q, 0.4)), s + 700, 1, () => 50), err = put(put(e(), s, 90, () => L.pois(Q, 24)), s + 500, 1, () => 240), gap = put(e(), s, 90, () => L.pois(Q, 24)); for (let k = s - 60; k < s + 120; k++) gap.q[k] = NaN;
  return { zero, err, gap, from: HIST + DAY, to: s + 1000 };
}
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
module.exports = { promql, yaml };
/* 「請求量不見了」：錯誤還有數字，請求量卻 10 分鐘沒有。要自己一條，不然比例那條會安靜地不叫 */
const GONE = { alert: 'RequestsMissing', expr: `count_over_time(${ER}[9m30s])\n  unless on (service)\ncount_over_time(${RQ}[9m30s])`, for: '5m', labels: { severity: 'page', part: 'requests_missing' } };
const HEAD = `# 模擬資料調出來的參數，還沒用真實資料驗證。兩個候選，各在不同的情況失靈，看 REPORT.md。不要兩組都沒看就上線。
# 要先有兩條每分鐘一點的線（service 換成你們的標籤）：
#   ${ER}   每分鐘幾個錯誤，例如 sum by (service) (increase(errors_total[1m]))。抓取間隔要 30 秒以內；沒有錯誤也要送 0，不要沒有線
#   ${RQ} 每分鐘幾筆請求，做法一樣
# 暖機：比歷史高點的，前 7 天不會叫，滿 14 天才準。用 sigma 的，前一天多不會叫（要先有昨天，再累積 6 小時）；「平常」滿 14 天才是三次取中間，再過 3 天 sigma 才準。
# 發生過一次事故之後，比歷史高點的會變鈍，最多 14 天。
`;
if (require.main === module) {
  const P = load('picks.json'), Fo = load('picks-follow.json'), z = id => P.zero.find(p => p.id === id).rules, f = id => Fo.find(p => p.id === id).rules, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-')), out = { version: execFileSync(bin(), ['--version'], { encoding: 'utf8' }).split('\n')[0], checked: [], tests: [] };
  const check = (id, y) => { const fl = path.join(dir, 'c.yml'); fs.writeFileSync(fl, y); let ok = true, msg = ''; try { msg = execFileSync(bin(), ['check', 'rules', fl], { encoding: 'utf8', stdio: 'pipe' }); } catch (e) { ok = false; msg = String(e.stdout) + String(e.stderr); console.error(id, msg); } if (!/SUCCESS/.test(msg) || /FAILED|duplicate rule/.test(msg)) { ok = false; console.error(id, msg); } out.checked.push({ id, ok, rules: +(msg.match(/SUCCESS: (\d+) rules/) || [])[1] || null }); };
  P.err.concat(P.zero).filter(p => p.prom).forEach(p => check(p.id, yaml('x', promql(p.rules)))); Fo.filter(p => p.form !== 'HH').forEach(p => check(p.id, yaml('x', promql(p.rules))));
  const FILE = [['errors-with-a-base-candidate-high', '平常就有錯誤，候選甲：比歷史高點，數量或比例', f('H30'), 'BaseErrorsHigh'], ['errors-with-a-base-candidate-sigma', '平常就有錯誤，候選乙：10 分鐘平均，高出 5 個 sigma，數量或比例', f('S30'), 'BaseErrorsSigma'], ['errors-near-zero-candidate-high', '平常幾乎沒有錯誤，候選甲：60 分鐘的總數，比歷史高點。第一次事故之後會聾', z('sum'), 'RareErrorsHigh'], ['errors-near-zero-candidate-minutes', '平常幾乎沒有錯誤，候選乙：60 分鐘裡 5 分鐘以上有錯。只能用在一天幾個錯的；一天 40 個，或有每天會出錯的固定工作，會一直叫', z('min'), 'RareErrorsMinutes']];
  const part = g => yaml(g[0], promql(g[2], DAYS, g[3])).replace('groups:\n', `# ${g[1]}\n`), [hi, si] = FILE.slice(0, 2).map(g => promql(g[2], DAYS, g[3])), base = { rec: hi.rec.concat(si.rec.filter(q => !hi.rec.some(z => z.record === q.record))), alerts: hi.alerts.concat(si.alerts) }; // 兩個候選共用一條先存的線，所以放同一組，不重複
  const file = HEAD + 'groups:\n' + yaml('errors-with-a-base', base).replace('groups:\n', `# ${FILE[0][1]}（告警 ${FILE[0][3]}）\n# ${FILE[1][1]}（告警 ${FILE[1][3]}）\n`) + FILE.slice(2).map(part).join('') + yaml('requests-missing', { rec: [], alerts: [GONE] }).replace('groups:\n', '# 請求量不見了\n');
  fs.writeFileSync(path.join(__dirname, 'rules-errors.yml'), file); check('rules-errors.yml', file); out.absent = absent(dir); console.log(out.checked.filter(c => !c.ok).length, '組語法有錯／', out.checked.length, JSON.stringify(out.absent));
  if (process.argv[2] === '--file') { const old = load('results-promtool.json'); out.tests = old.tests; out.requestsMissing = old.requestsMissing; fs.writeFileSync(path.join(__dirname, 'results-promtool.json'), JSON.stringify(out)); return; } // 只重寫規則檔和查語法，單元測試沿用
  /* 手擺的題目，再加兩題產生器自己出的（調參種子裡，最早開始的那一件） */
  const c = cases(), T = (...a) => out.tests.push(test(dir, ...a)); T('zero_sum', z('sum'), c.zero, c.from, c.to); T('zero_minutes', z('min'), c.zero, c.from, c.to, true); T('high', f('H30'), c.err, c.from, c.to); T('high_whole', f('H30'), c.err, c.from, c.to, true); T('high_requests_missing', f('H30'), c.gap, c.from, c.to);
  const early = (it, lo) => { let b = null; for (const d of it) { if (d.role !== 'trouble' || d.type === 'step') continue; const o = d.sc.incidents[0]; if (o.onset > lo + 200 && (!b || o.onset < b.sc.incidents[0].onset)) b = d; } return b; }, lo = HIST + 4 * DAY, g = early(L.data('err', L.SETS.tuning, [L.RG[0]], { shares: [0.1] }), lo), gz = early(L.data('zero', L.SETS.tuning, [L.RG[0]]), HIST + DAY), end = d => d.sc.incidents[0].end + 300; // sigma 要第 14 天之後再等 3 天：之前 Prometheus 的「平常」只有昨天
  T('high_generated', f('H30'), g, g.sc.incidents[0].onset - 700, end(g)); T('sigma_generated', f('S30'), g, g.sc.incidents[0].onset - 200, end(g), true); T('both_generated', f('HS30'), g, g.sc.incidents[0].onset - 200, end(g)); T('zero_minutes_history_generated', z('minQ'), gz, HIST + DAY, end(gz));
  fs.writeFileSync(path.join(dir, 'gone.rules.yml'), yaml('requests-missing', { rec: [], alerts: [GONE] })); fs.writeFileSync(path.join(dir, 'gone.test.yml'), JSON.stringify({ rule_files: ['gone.rules.yml'], evaluation_interval: '1m', tests: [{ interval: '1m', input_series: [{ series: `${ER}{service="a"}`, values: '6x60' }, { series: `${RQ}{service="a"}`, values: '600x20 stale _x40' }], promql_expr_test: [[20, 0], [40, 1]].map(([m, v]) => ({ expr: 'count(ALERTS{alertname="RequestsMissing", alertstate="firing"}) or vector(0)', eval_time: m + 'm', exp_samples: [{ labels: '{}', value: v }] })) }] })); let gone = true; try { execFileSync(bin(), ['test', 'rules', 'gone.test.yml'], { cwd: dir, stdio: 'pipe' }); } catch (e) { gone = String(e.stdout) + String(e.stderr); console.error(gone); } out.requestsMissing = gone; console.log('requests missing', gone);
  fs.writeFileSync(path.join(__dirname, 'results-promtool.json'), JSON.stringify(out)); fs.rmSync(dir, { recursive: true }); if (out.tests.some(t => t.mismatched) || out.checked.some(q => !q.ok) || gone !== true) process.exitCode = 1;
}
