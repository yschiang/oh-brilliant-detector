/* 逐條拿掉：一組規則裡，哪一條先叫、少了它會漏幾次、它帶來幾次誤報。瀏覽器和 Node 共用。
 * 每組資料只產生一次，每條規則只判斷一次，再組出「全部」和「少一條」的結果。
 * 過看兩個數：這條自己叫錯幾次（solo），和拿掉它整組少幾次誤報（fa）。
 * 判定用 solo：幾條規則常在同一段一起叫，拿掉一條，另一條還在叫，fa 會看不出來，甚至變成負的。
 * 漏抓看：驗收資料 + 紅隊必過的攻擊題。誤報看：驗收資料 + 紅隊的誘餌和正常題。
 */
(function (E) {
  'use strict';
  var R = E.REDTEAM;
  /* 規則分四種，各有一件工作 */
  var KINDS = [
    { id: 'net', name: '保底', methods: ['static'], what: '超過極限 ' + E.TARGET.limitHoldMin + ' 分鐘就叫' },
    { id: 'base', name: '比平常', methods: ['ratio_base', 'ratio_nojump'], what: '比平常同時段高，而且撐住（Latency 另外排除瞬跳）' },
    { id: 'trend', name: '看走勢', methods: ['slope'], what: '正在快速往上' },
    { id: 'floor', name: '看谷底', methods: ['floor_rise'], what: '忽上忽下時，最低點有沒有抬高' }
  ];
  function kindOf(rule) { return KINDS.filter(function (k) { return k.methods.indexOf(rule.method) >= 0; })[0]; }
  function isNet(rule, scId) { return rule.method === 'static' && rule.params.thr === E.SC_BY_ID[scId].limit; }

  /* 同一個指標上掛了好幾種模式的規則時，哪幾種手法是為這個模式寫的。其他的是同一個指標上的鄰居 */
  var OWN = { queue_steady: ['static', 'ratio_base', 'slope'], queue_zigzag: ['static', 'floor_rise'] };
  function own(rule, scId) { return !OWN[scId] || OWN[scId].indexOf(rule.method) >= 0; }

  function or(list, n) { // 任一條叫就算叫
    var o = new Uint8Array(n);
    list.forEach(function (f) { for (var i = 0; i < n; i++) if (f[i]) o[i] = 1; });
    return o;
  }

  /* 建一份工作：step() 一次做一組資料，回傳還有沒有剩。前 nFirst 組做完，「誰先叫」就齊了 */
  function create(rules, seeds, rtSeeds, opt) {
    var tasks = [], jump = R.MEMBERS.filter(function (m) { return m.id === 'jump'; })[0], pos = 0;
    var HOLD = [5, E.TARGET.limitHoldMin]; // 例子：Latency 的保底撐幾分鐘
    var first = {}, acc = {}, sum = { holdSets: 0, holdFa: 0, quietFa: 0 }, share = { sets: 0, fa: 0, ownFa: 0 }, ex = HOLD.map(function (h) { return { hold: h, fa: 0, sets: 0, n: 0, early: 0 }; });
    E.SCENARIOS.forEach(function (m) {
      seeds.forEach(function (s) { tasks.push({ src: 'hold', id: m.id, seed: s, row: m.id }); });
      acc[m.id] = { sets: 0, n: 0, rules: rules[m.id].map(function (r) { return { rule: r, kind: kindOf(r), lost: 0, gained: 0, fa: 0, solo: 0 }; }) };
    });
    function rt(m, lv, src, id, row) { rtSeeds.forEach(function (s) { tasks.push({ src: src, id: id, seed: s, m: m, lv: lv, row: row }); }); }
    [0, 1].forEach(function (lv) { rt(jump, lv, 'attack', jump.home, 'jump'); });
    var nFirst = tasks.length;
    rt(jump, 2, 'probe', jump.home);
    R.MEMBERS.forEach(function (m) {
      for (var lv = 0; lv < 3; lv++) {
        if (m === jump || (m.type === 'attack' && lv === 2)) continue; // 刁鑽的攻擊不算必過
        (m.home === 'all' ? E.SCENARIOS.map(function (q) { return q.id; }) : [m.home]).forEach(function (id) { rt(m, lv, m.type === 'attack' ? 'attack' : 'quiet', id); });
      }
    });
    E.SCENARIOS.map(function (m) { return m.id; }).concat(['jump']).forEach(function (row) {
      first[row] = { n: 0, rules: rules[row === 'jump' ? jump.home : row].map(function (r) { return { kind: kindOf(r), first: 0 }; }) };
    });

    function step() {
      var t = tasks[pos], sc = t.m ? R.build(t.m, t.lv, t.seed, t.id)[0] : E.simulate(t.id, t.seed, opt), rs = rules[t.id];
      var fires = rs.map(function (r) { return E.evalRule(sc, r); });
      if (t.row) { // 每條規則單獨看，誰最早叫。同一分鐘叫的都算
        var alone = fires.map(function (f) { return E.score(sc, f).incidents; }), w = first[t.row];
        sc.incidents.forEach(function (_, i) {
          var best = Infinity; w.n++;
          alone.forEach(function (a) { if (a[i].caught) best = Math.min(best, a[i].detect); });
          if (best < Infinity) alone.forEach(function (a, k) { if (a[i].caught && a[i].detect === best) w.rules[k].first++; });
        });
      }
      if (t.id === jump.home && (t.src === 'hold' || t.src === 'probe')) { // 例子：把保底換成撐 5 分鐘或 10 分鐘
        var rest = fires.filter(function (_, i) { return !isNet(rs[i], t.id); });
        ex.forEach(function (e) {
          var s = E.score(sc, or(rest.concat([E.evalRule(sc, { method: 'static', params: { thr: sc.limit, forMin: e.hold } })]), sc.n));
          if (t.src === 'hold') { e.fa += s.fa; e.sets++; } else { e.n += s.n; e.early += s.early; }
        });
      }
      if (t.src !== 'probe') {
        var full = E.score(sc, or(fires, sc.n)), a = acc[t.id];
        if (t.src !== 'attack') { a.sets++; sum[t.src + 'Fa'] += full.fa; if (t.src === 'hold') sum.holdSets++; }
        if (t.src !== 'quiet') a.n += full.n;
        if (t.src === 'hold' && t.id === 'queue_zigzag') { // 共用指標的代價：整組一起掛，和只掛自己的規則，各誤報幾次
          share.sets++; share.fa += full.fa; share.ownFa += E.score(sc, or(fires.filter(function (_, i) { return own(rs[i], t.id); }), sc.n)).fa;
        }
        a.rules.forEach(function (r, k) {
          var s = E.score(sc, or(fires.filter(function (_, i) { return i !== k; }), sc.n));
          if (t.src !== 'quiet') full.incidents.forEach(function (q, i) { if (q.early && !s.incidents[i].early) r.lost++; if (!q.early && s.incidents[i].early) r.gained++; });
          if (t.src !== 'attack') { r.fa += full.fa - s.fa; r.solo += E.score(sc, fires[k]).fa; }
        });
      }
      return ++pos < tasks.length;
    }
    function label(lost, fa) { return fa > lost ? '過大於功' : lost > 0 ? '有功' : '沒用到'; }
    function result() {
      var rows = [], kinds = [];
      E.SCENARIOS.forEach(function (m) {
        acc[m.id].rules.forEach(function (r) { // 同一個指標上的同一條規則，只算一條，功過加在一起
          var key = m.metric + JSON.stringify(r.rule), o = rows.filter(function (x) { return x.key === key; })[0];
          if (!o) rows.push(o = { key: key, name: m.short.split(' ')[0], kind: r.kind, rule: r.rule, lost: 0, gained: 0, faN: 0, soloN: 0, sets: 0 });
          o.lost += r.lost; o.gained += r.gained; o.faN += r.fa; o.soloN += r.solo; o.sets += acc[m.id].sets;
        });
      });
      rows.forEach(function (r) { r.fa = r.faN / r.sets; r.solo = r.soloN / r.sets; r.tag = label(r.lost, r.soloN); r.bad = r.soloN > r.lost; });
      KINDS.forEach(function (k) {
        var mine = rows.filter(function (r) { return r.kind === k; }); if (!mine.length) return;
        function add(f) { return mine.reduce(function (s, r) { return s + r[f]; }, 0); }
        var o = { kind: k, used: mine.length, lost: add('lost'), faN: add('faN'), soloN: add('soloN'), sets: add('sets') };
        o.fa = o.faN / o.sets; o.solo = o.soloN / o.sets; o.tag = label(o.lost, o.soloN); o.bad = o.soloN > o.lost; kinds.push(o);
      });
      return { rows: rows, kinds: kinds, sum: sum, share: { fa: share.fa / share.sets, own: share.ownFa / share.sets }, ex: ex.map(function (e) { return { hold: e.hold, fa: e.fa / e.sets, n: e.n, early: e.early }; }) };
    }
    return { total: tasks.length, nFirst: nFirst, step: step, done: function () { return pos; }, first: first, result: result };
  }
  E.ABLATION = { KINDS: KINDS, kindOf: kindOf, isNet: isNet, own: own, create: create };
})(typeof module === 'object' && module.exports ? require('./engine.js') : self.Engine);
