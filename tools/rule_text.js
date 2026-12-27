/* 1 規則參數的中文短句。optimize.js --frontier 和 export_search_results.js 共用，兩邊寫法才會一樣。
 * 2 promRules、yamlOf：一組規則 → Prometheus 規則檔（先存的線加告警）。寫法一律用引擎每個手法自己的 records() 和 promql()，和網站、backtest/ 同一份。直接印出來：node tools/rule_text.js latency txn:p95_seconds LatencyDrifting */
'use strict';
const hold = (p) => (p.forMin ? '、撐 ' + p.forMin + ' 分' : '') + (p.keepMin ? '、至少亮 ' + p.keepMin + ' 分' : '');
const SAY = { // 搜尋實驗用的舊說法（Strategy 命名之前），已經寫進結果檔，不改
  static: (p) => '固定門檻 ' + p.thr + hold(p),
  ratio_base: (p) => '比平常 ' + p.ratio + ' 倍' + hold(p),
  ratio_nojump: (p) => '比平常 ' + p.ratio + ' 倍' + hold(p) + '、排除 ' + p.lookMin + ' 分內瞬跳 ' + p.jump + ' 倍',
  slope: (p) => '看走勢 每小時漲 ' + p.perHour + hold(p),
  floor_rise: (p) => '看谷底 ' + p.winMin + ' 分抬高 ' + p.rise + hold(p)
};
module.exports = (rules) => rules.map((r) => {
  if (!SAY[r.method]) throw new Error('沒有這個手法的說法：' + r.method);
  return SAY[r.method](r.params);
});
/* rules：只收叫人的。M：你們的指標名稱。告警名稱是 alert 加編號，和網站一樣 */
function promRules(E, rules, M, alert) {
  const list = E.ofTier(rules, 'page'), records = [], alerts = list.map((r, i) => { const m = E.METHODS[r.method], name = alert + (list.length > 1 ? i + 1 : '');
    (m.records ? m.records(r.params, M) : []).forEach(q => { if (!records.some(o => o.record === q.record)) records.push(q); });
    return Object.assign({ alert: name, expr: m.promql(r.params, M, { alert: name }) }, r.params.forMin ? { for: r.params.forMin + 'm' } : {}, r.params.keepMin ? { keep_firing_for: r.params.keepMin + 'm' } : {}, { labels: { severity: 'page' } }); });
  return { records, alerts };
}
const yamlOf = (q, group) => `groups:\n- name: ${group || 'rules'}\n  interval: 1m\n  rules:\n` + q.records.concat(q.alerts).map(r => `  - ${r.record ? 'record: ' + r.record : 'alert: ' + r.alert}\n    expr: |-\n` + r.expr.split('\n').map(l => '      ' + l).join('\n') + '\n' + (r.for ? `    for: ${r.for}\n` : '') + (r.keep_firing_for ? `    keep_firing_for: ${r.keep_firing_for}\n` : '') + (r.labels ? `    labels: { severity: ${r.labels.severity} }\n` : '')).join('');
module.exports.promRules = promRules; module.exports.yamlOf = yamlOf;
if (require.main === module) {
  const E = require('../site/engine.js'); require('../site/extra.js'); const [id, M, alert] = process.argv.slice(2), rules = require('../rules/merged.json')[id];
  if (!rules || !M) { console.error('用法：node tools/rule_text.js <latency | cpu | memory | queue_steady> <指標名稱> [告警名稱]'); process.exit(2); }
  process.stdout.write(yamlOf(promRules(E, rules, M, alert || 'Abnormal'), id));
}
