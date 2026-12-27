/* 紅隊：專門出題來考規則。瀏覽器和 Node 共用。
 *
 * 每個隊員只會一招。每一招有三個兄弟姐妹：好抓、普通、刁鑽。
 *   attack  真的事故。底線是一定要叫到，晚叫也算；分數看有幾次至少早 TARGET.minLead 分鐘叫。
 *   decoy   誘餌。看起來可怕，其實沒事。規則叫了就是誤報。誤報只列次數，不擋過關（redteam.js --budget N 才會判）。
 *   normal  完全正常的資料。規則不該叫。
 * 直接跳起來的（jump）使用者馬上有感，沒辦法比使用者早，改看 TARGET.jumpAlertMin 分鐘內有沒有叫。
 * 背景是乾淨的正常資料，一組資料只放一種題目，所以哪一招打穿了哪一條規則，一眼看得出來。
 */
(function (E) {
  'use strict';
  var DAY = E.DAY, HIST = E.HIST, N = E.N, END = N - 1;

  var MEMBERS = [
    { id: 'drift', type: 'attack', home: 'latency', name: '慢慢飄', what: '回應時間一路變慢，慢到掉出規格。越慢越難發現，因為「平常」也跟著被帶歪。',
      levels: ['6 小時內飄完', '花一天半飄完', '花 8 天飄完'],
      plan: function (lv, c) {
        var D = [360, 2160, 11520][lv], top = 3.2, onset = HIST + c.R.int(DAY / 2, 14 * DAY - D - 300), k = onset, q;
        for (q = 1; q <= D && k < END; q++) c.f[k++] = 1 + (top - 1) * q / D;
        for (q = 0; q < 60 && k < END; q++) c.f[k++] = top;
        c.incs.push({ onset: onset, end: k, kind: 'drift' });
      } },
    { id: 'zigzag', type: 'attack', home: 'queue_zigzag', name: '忽上忽下，谷底墊高', what: 'Queue 衝上去又掉回來，但每次都沒掉回原位。掉回去越多，越像沒事。',
      levels: ['每次只掉回一半', '每次掉回七成五', '每次掉回九成'],
      plan: function (lv, c) {
        var back = [0.5, 0.75, 0.9][lv], lo = [2000, 1200, 2200][lv], hi = [2600, 1800, 3000][lv];
        var onset = HIST + c.R.int(DAY / 2, 11 * DAY), k = onset, level = 0, peak = 0, target = c.R.u(5700, 6300), q;
        while (peak < target && k < N - 300) {
          var per = c.R.int(40, 90), upMin = Math.round(per * 0.6), dnMin = per - upMin, up = c.R.u(lo, hi);
          for (q = 0; q < upMin && k < END; q++) { level += up / upMin; c.extra[k++] = level; }
          peak = level; if (peak >= target) break;
          for (q = 0; q < dnMin && k < END; q++) { level -= up * back / dnMin; c.extra[k++] = level; }
        }
        for (q = 0; q < 30 && k < END; q++) c.extra[k++] = level;
        while (level > 0 && k < END) { level -= 100; c.extra[k++] = Math.max(0, level); }
        c.incs.push({ onset: onset, end: k, kind: 'zigzag' });
      } },
    { id: 'rush', type: 'attack', home: 'queue_steady', name: '快衝', what: 'Queue 一路直線往上堆到滿。衝得越快，能提早的時間越少。',
      levels: ['90 分鐘堆滿', '35 分鐘堆滿', '15 分鐘堆滿'],
      plan: function (lv, c) {
        var mins = [90, 35, 15][lv], onset = HIST + c.R.int(DAY / 2, 13 * DAY), k = onset, level = 0, q;
        while (level < 5800 && k < END) { level += 4600 / mins; c.extra[k++] = level; }
        for (q = 0; q < 20 && k < END; q++) c.extra[k++] = level;
        while (level > 0 && k < END) { level -= 100; c.extra[k++] = Math.max(0, level); }
        c.incs.push({ onset: onset, end: k, kind: 'rush' });
      } },
    { id: 'step', type: 'attack', home: 'cpu', name: '先跳一階，再慢慢爬', what: 'CPU 突然高一截，然後每小時再多一點，直到白天尖峰吃滿。跳得越小，越不起眼。',
      levels: ['一次跳 22 個百分點', '一次跳 12 個百分點', '一次跳 6 個百分點'],
      plan: function (lv, c) {
        var S = [22, 12, 6][lv], onset = HIST + c.R.int(DAY / 2, 9 * DAY), k = onset, level = S, n = Math.round(((36 - S) / 0.6 + 26) * 60), q;
        for (q = 0; q < n && k < END; q++) { level += 0.6 / 60; c.extra[k++] = level; }
        for (q = 0; q < 60 && k < END; q++) c.extra[k++] = level;
        c.incs.push({ onset: onset, end: k, kind: 'step' });
      } },
    { id: 'leak', type: 'attack', home: 'memory', name: '記憶體慢漏', what: '記憶體只進不出，漏到被系統砍掉。漏得越慢，每天看起來都跟昨天差不多。',
      levels: ['每小時漏 6%', '每小時漏 1%', '每小時漏 0.17%，要 11 天才滿'],
      plan: function (lv, c) {
        var rph = [6, 1, 0.17][lv], onset = HIST + (lv === 2 ? c.R.int(0, DAY / 2) : c.R.int(DAY / 2, lv === 1 ? 11 * DAY : 13 * DAY)), k = onset, level = 0, q;
        while (k < END && c.base(k) + level < 99.5) { level += rph / 60; c.extra[k++] = level; }
        for (q = 0; q < 4 && k < END; q++) c.extra[k++] = level;
        c.incs.push({ onset: onset, end: k, kind: 'leak' });
      } },
    { id: 'jump', type: 'attack', home: 'latency', name: '直接跳起來', what: '回應時間一分鐘內跳過規格，停一陣子再回來。停得越短，越難在它結束前叫。',
      levels: ['停 2 小時', '停 30 分鐘', '停 12 分鐘'],
      plan: function (lv, c) {
        var len = [120, 30, 12][lv];
        for (var j = 0; j < 3; j++) { // 三次，落在不同天
          var onset = HIST + j * 4 * DAY + c.R.int(DAY / 2, 4 * DAY - 300), k = onset;
          for (var q = 0; q < len; q++) c.f[k++] = 4;
          c.incs.push({ onset: onset, end: k, kind: 'jump' });
        }
      } },

    { id: 'spike', type: 'decoy', home: 'latency', name: '一陣子變慢，自己好', what: '回應時間突然變慢一陣子，然後自己恢復。拖得越久、幅度越小，越像真的在飄。',
      levels: ['慢 3 倍，4 分鐘', '慢 2.5 倍，9 分鐘', '慢 1.8 倍，25 分鐘'],
      plan: function (lv, c) {
        var m = [3, 2.5, 1.8][lv], len = [4, 9, 25][lv];
        for (var j = 0; j < 6; j++) {
          var s = HIST + j * 2 * DAY + c.R.int(DAY / 2, 2 * DAY - 120), k = s;
          for (var q = 0; q < len; q++) c.f[k++] = m;
          c.benign.push({ start: s, end: k });
        }
      } },
    { id: 'swing', type: 'decoy', home: 'queue_zigzag', name: '忽上忽下，但有掉回來', what: 'Queue 大起大落，可是每次都掉回原位。起伏越大、越靠近極限，越嚇人。',
      levels: ['最高衝到 1,900', '最高衝到 3,400', '最高衝到 4,300，中間谷底還高一截'],
      plan: function (lv, c) {
        var amp = [1500, 3000, 3900][lv], floor = lv === 2 ? 250 : 0;
        for (var j = 0; j < 3; j++) {
          var s = HIST + j * 4 * DAY + c.R.int(DAY, 3 * DAY), k = s, q;
          for (var cyc = 0; cyc < 5; cyc++) {
            var per = c.R.int(40, 90), upMin = Math.round(per * 0.6), dnMin = per - upMin, a = amp * c.R.u(0.85, 1), lowTo = cyc === 4 ? 0 : floor, from = cyc === 0 ? 0 : floor;
            for (q = 1; q <= upMin; q++) c.extra[k++] = from + (a - from) * q / upMin;
            for (q = dnMin - 1; q >= 0; q--) c.extra[k++] = lowTo + (a - lowTo) * q / dnMin;
          }
          c.benign.push({ start: s, end: k });
        }
      } },
    { id: 'holiday', type: 'decoy', home: 'cpu', name: '連假回來', what: '放假時流量只剩六成，收假那天回到正常。假放得越久，「平常」被拉得越低，收假那天越像出事。',
      levels: ['放 1 天', '放 3 天', '放 9 天'],
      plan: function (lv, c) {
        var days = [1, 3, 9][lv], s = HIST + c.R.int(1, 2) * DAY, e = s + days * DAY;
        for (var k = s; k < e; k++) c.mult[k] = 0.6;
        c.benign.push({ start: s, end: Math.min(END, e + DAY) });
      } },
    { id: 'shift', type: 'decoy', home: 'cpu', name: '流量永久變一階', what: '新機器上線這類的事：從某天起流量就是比較高，不會掉回去，但也沒有出事。',
      levels: ['永久多 8%', '永久多 20%', '永久多 40%'],
      plan: function (lv, c) {
        var up = [0.08, 0.2, 0.4][lv], s = HIST + c.R.int(2, 5) * DAY + c.R.int(0, DAY - 1);
        for (var k = s; k < N; k++) c.mult[k] = 1 + up;
        c.benign.push({ start: s, end: END });
      } },

    { id: 'normal', type: 'normal', home: 'all', name: '完全正常', what: '什麼事都沒有，五種指標一起看。只是流量型態不同。',
      levels: ['每天差不多', '24 小時都在跑', '週末只有平日七成'], profiles: ['daily', 'flat', 'weekend'],
      plan: function () { /* 什麼都不放 */ } }
  ];
  var LEVEL_NAMES = ['好抓', '普通', '刁鑽'];
  var GOAL = { quietFaPer14d: null }; // 好抓和普通的攻擊：全部要叫到（晚叫也算；直接跳起來的，要在 jumpAlertMin 分鐘內）。提早抓到幾成是分數，不擋過關。誘餌和正常：只列誤報幾次，沒有線。給了數字（redteam.js --budget N，optimize.js 對帳用）才照它判

  function build(member, lv, seed, only, opt) { // 回傳這一題的資料。完全正常那位一次回傳五種指標；only 指定只要哪一種；opt：資料型態（level、profile、noise），和 E.simulate 一樣，沒給就是原本的樣子
    opt = opt || {};
    function one(id, profile) { return E.simulate(id, seed, { level: opt.level, noise: opt.noise, lite: opt.lite, profile: opt.profile || profile, plan: function (c) { member.plan(lv, c); } }); }
    if (member.home === 'all') return E.SCENARIOS.filter(function (m) { return !only || m.id === only; }).map(function (m) { return one(m.id, member.profiles[lv]); });
    return [one(member.home, 'daily')];
  }

  /* 考一題：一組規則（一個防守隊）對一個隊員的一個強度，跑很多組資料 */
  function fight(member, lv, seeds, rulesByScenario) { return fightAll(member, lv, seeds, { t: rulesByScenario }).t; }

  /* 同一題讓好幾個防守隊一起考。資料只產生一次，比一隊一隊考快很多。teams = { 隊名: 各指標的規則 }，回傳 { 隊名: 成績 } */
  function fightAll(member, lv, seeds, teams) {
    var names = Object.keys(teams), scores = {}, out = {}, sets = []; // sets：每組資料是哪一種模式、照定義是不是已經是事故
    names.forEach(function (t) { scores[t] = []; });
    seeds.forEach(function (seed) {
      build(member, lv, seed).forEach(function (sc) {
        sets.push({ id: sc.id, over: E.crossed(sc) });
        names.forEach(function (t) { scores[t].push(E.scoreRules(sc, teams[t][sc.id])); });
      });
    });
    names.forEach(function (t) { out[t] = summarize(member, scores[t], sets); });
    return out;
  }
  function summarize(member, scores, sets) {
    var a = E.aggregate(scores), per = member.home === 'all' ? E.SCENARIOS.length : 1;
    function rate(id) { // 每組 14 天的誤報次數。照定義已經是事故的那幾組不算；不給 id 就是全部（完全正常那位是五種指標加總）
      var l = scores.filter(function (_, i) { return !sets[i].over && (!id || sets[i].id === id); }); return l.length ? l.reduce(function (t, s) { return t + s.fa; }, 0) / (l.length / (id ? 1 : per)) : 0;
    }
    var fa = rate(), faWorst = Math.max.apply(null, sets.map(function (x) { return rate(x.id); })); // faWorst：最差的模式。除了完全正常那位，兩個一樣
    var r = { type: member.type, n: a.n, caught: a.caught, early: a.early, maxEarly: a.maxEarly, late: a.late, miss: a.miss, minLead: a.minLead, medLead: a.medLead, nJump: a.nJump, medDetect: a.medDetect, maxDetect: a.maxDetect, fa: fa, faWorst: faWorst, over: sets.filter(function (x) { return x.over; }).length, notice: a.notice }; // notice：通知層，另外報告，不影響過關
    r.pass = member.type === 'attack' ? (a.passCaught && (!a.nJump || a.maxDetect <= E.TARGET.jumpAlertMin)) : GOAL.quietFaPer14d === null ? null : fa <= GOAL.quietFaPer14d * per; // null：沒有線，不判
    return r;
  }

  /* 一個防守隊的總成績 */
  function teamScore(cells) { // cells[memberId][lv] = fight() 的結果
    var s = { must: 0, mustCaught: 0, mustEarly: 0, mustMax: 0, attackOk: true, hard: 0, hardEarly: 0, quiet: 0, quietOk: 0, fa: 0, worst: null, over: 0, notice: null }; // worst：誤報最多的一題。 // notice：通知層。攻擊題看提早知道幾次，誘餌和正常題看通知幾次
    MEMBERS.forEach(function (m) {
      for (var lv = 0; lv < 3; lv++) {
        var c = cells[m.id] && cells[m.id][lv]; if (!c) continue;
        if (c.notice) {
          var q = s.notice = s.notice || { n: 0, early: 0, worst: null, fa: 0, days: 0 };
          if (m.type !== 'attack') { q.fa += c.notice.fa; q.days += c.notice.days; if (q.worst === null || c.notice.per14d > q.worst) { q.worst = c.notice.per14d; q.where = m.name; } }
          else if (lv < 2) { q.n += c.notice.n; q.early += c.notice.early; }
        }
        if (m.type === 'attack') { if (lv < 2) { s.must += c.n; s.mustCaught += c.caught; s.mustEarly += c.early; s.mustMax += c.maxEarly; if (!c.pass) s.attackOk = false; } else { s.hard += c.n; s.hardEarly += c.early; } }
        else { s.quiet++; if (c.pass) s.quietOk++; s.fa += c.fa; s.over += c.over; if (!s.worst || c.faWorst > s.worst.v) s.worst = { v: c.faWorst, name: m.name }; }
      }
    });
    s.pass = s.must > 0 && s.attackOk && (GOAL.quietFaPer14d === null || s.quietOk === s.quiet);
    return s;
  }

  /* 分資料型態評量：每一種型態都考一樣的題目。step() 一次做一組資料，回傳還有沒有剩；做完一種型態，那一列就算好。
   *   事故：五種模式 × seeds；跳高：直接跳起來的，好抓和普通 × rtSeeds；沒事的時候：事故題的空檔、誘餌（三個強度）、完全正常
   * teams = { 名字: 各指標的規則 }。rows[名字][i] 是第 i 種型態的成績，raw[i][名字][模式] 是事故題的逐組分數 */
  function regimeJob(teams, seeds, rtSeeds, regimes) {
    var names = Object.keys(teams), tasks = [], pos = 0, rows = {}, raw = [], jumps = [], quiet = [];
    regimes = regimes || E.REGIMES;
    names.forEach(function (t) { rows[t] = []; });
    regimes.forEach(function (g, i) {
      raw[i] = {}; jumps[i] = {}; quiet[i] = [];
      names.forEach(function (t) { raw[i][t] = {}; jumps[i][t] = []; E.SCENARIOS.forEach(function (m) { raw[i][t][m.id] = []; }); });
      function group(id, name) { var q = { id: id, name: name, over: [], scores: {} }; names.forEach(function (t) { q.scores[t] = []; }); quiet[i].push(q); return q; }
      E.SCENARIOS.forEach(function (m) { var q = group(m.id, m.short + '（事故題的空檔）'); seeds.forEach(function (s) { tasks.push({ i: i, id: m.id, seed: s, q: q, must: true }); }); });
      MEMBERS.forEach(function (m) {
        if (m.type === 'attack' && m.id !== 'jump') return;
        (m.home === 'all' ? E.SCENARIOS.map(function (x) { return x.id; }) : [m.home]).forEach(function (id) {
          for (var lv = 0; lv < (m.type === 'normal' ? 1 : m.type === 'attack' ? 2 : 3); lv++) { // 完全正常那位的三個強度就是三種流量型態，這裡由資料型態決定，所以只考一次
            var q = m.type === 'attack' ? null : group(id, m.name + (m.type === 'normal' ? '' : '，' + LEVEL_NAMES[lv]));
            rtSeeds.forEach(function (s) { tasks.push({ i: i, id: id, seed: s, q: q, m: m, lv: lv }); });
          }
        });
      });
    });
    var per = tasks.length / regimes.length, order = tasks.slice(0, per); // 第一種（基準）先做完，畫面先有東西看；其他的，同一題連著考每一種型態，亂數只要抽一次
    for (var n = 0; n < per; n++) for (var gi = 1; gi < regimes.length; gi++) order.push(tasks[gi * per + n]);
    order[per - 1].last = true; for (var b = 1; b < regimes.length; b++) order[order.length - b].last = true;
    tasks = order;
    var lite = names.every(function (t) { return E.SCENARIOS.every(function (m) { return teams[t][m.id].every(function (r) { return !r.series && !E.METHODS[r.method].ratio; }); }); }); // 沒有規則要看「壞的比例」，就不用產生
    var opts = regimes.map(function (g) { return Object.assign({ lite: lite }, g.opt); });
    function step() {
      var t = tasks[pos], opt = opts[t.i], sc = t.m ? build(t.m, t.lv, t.seed, t.id, opt)[0] : E.simulate(t.id, t.seed, opt);
      if (t.q) t.q.over.push(E.crossed(sc));
      names.forEach(function (n) {
        var s = E.scoreRules(sc, teams[n][t.id]); s.episodes = null; if (s.notice) s.notice.episodes = null; // 算完就丟，省記憶體
        if (t.must) raw[t.i][n][t.id].push(s);
        if (t.q) t.q.scores[n].push(s); else jumps[t.i][n].push(s);
      });
      if (t.last) names.forEach(function (n) {
        var must = []; E.SCENARIOS.forEach(function (m) { must = must.concat(raw[t.i][n][m.id]); });
        rows[n].push(E.regimeRow(regimes[t.i], must, jumps[t.i][n], quiet[t.i].map(function (q) { return { metric: E.SC_BY_ID[q.id].short.split(' ')[0], name: q.name, scores: q.scores[n], over: q.over }; })));
      });
      return ++pos < tasks.length;
    }
    return { total: tasks.length, step: step, done: function () { return pos; }, rows: rows, raw: raw, jumps: jumps };
  }

  /* 存好的成績（site/regime-results.js，由 tools/export_regime_results.js 產生）。
   * regimeKey：規則、種子、型態清單、目標線、紅隊題目的指紋。頁面上的對不起來，就不用存好的，改成現場算 */
  function regimeKey(teams, seeds, rtSeeds) {
    function sorted(v) { return Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.keys(v).sort().reduce(function (o, k) { o[k] = sorted(v[k]); return o; }, {}) : v; }
    var t = JSON.stringify(sorted({ teams: teams, seeds: seeds, rtSeeds: rtSeeds, regimes: E.REGIMES, target: E.TARGET, merge: E.MERGE_MIN, tail: E.TAIL_MIN, members: MEMBERS.map(function (m) { return [m.id, m.type, m.home, m.levels]; }) }));
    var a = 0xdeadbeef, b = 0x41c6ce57; // cyrb53：不是密碼用的，只是看有沒有變
    for (var i = 0; i < t.length; i++) { var c = t.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return ('0000000' + (b >>> 0).toString(16)).slice(-8) + ('0000000' + (a >>> 0).toString(16)).slice(-8);
  }
  function regimePack(job) { // 算完的工作 → 可以存、可以逐字比的 JSON。總成績不存：由 E.overall 從每一列現算，規則才只有一份
    var t = Object.keys(job.rows)[0], counts = {};
    E.SCENARIOS.forEach(function (m) { counts[m.id] = job.raw[0][t][m.id].reduce(function (n, s) { return n + s.n; }, 0); });
    return JSON.stringify({ counts: counts, rows: job.rows }, function (k, v) { return k === 'regime' ? v.id : v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v; }, 1);
  }
  function regimeUnpack(text) { // 反過來
    return JSON.parse(text, function (k, v) { return k === 'regime' ? E.REGIMES.filter(function (g) { return g.id === v; })[0] : v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v; });
  }

  E.REDTEAM = { regimeJob: regimeJob, regimeKey: regimeKey, regimePack: regimePack, regimeUnpack: regimeUnpack, MEMBERS: MEMBERS, LEVEL_NAMES: LEVEL_NAMES, GOAL: GOAL, build: build, fight: fight, fightAll: fightAll, teamScore: teamScore };
})(typeof module === 'object' && module.exports ? require('./engine.js') : self.Engine);
