/* 紅隊對防守隊的畫面。分數全部來自 Engine.REDTEAM，打開這一區才開始算，一次一題。 */
(function () {
  'use strict';
  var A = window.APP, E = A.E, RS = A.RS, R = E.REDTEAM, $ = A.$, el = A.el, TEAMS = window.REDTEAM_TEAMS, SEEDS = window.REDTEAM_SEEDS;
  var NAME = { merged: '基線規則', mergedV1: '基線規則，對抗測試前', baseline: '靜態門檻', A: '方案 A', B: '方案 B' };
  var ORDER = ['merged', 'mergedV1', 'baseline', 'A', 'B'].filter(function (k) { return TEAMS.indexOf(k) >= 0; });
  var TYPE = { attack: '事故', decoy: '干擾案例', normal: '正常案例' };
  var CH = [ // 每個改動，各由哪一個隊員逼出來
    { rule: 'latency', by: 'jump' }, { rule: 'queue_zigzag', by: 'swing' }, { rule: 'cpu', by: 'shift' }, { rule: 'latency', by: 'spike' }
  ];
  var cells = {}, rows = [], pos = 0, team = 'merged', peek = { id: 'shift', lv: 1 }, opened = false, els = {}, chart, peekBox, peekSeen = {};
  TEAMS.forEach(function (k) { cells[k] = {}; });
  var total = R.MEMBERS.length * 3;
  function member(id) { return R.MEMBERS.filter(function (m) { return m.id === id; })[0]; }
  function lvName(m, lv) { return m.type === 'normal' ? m.levels[lv] : R.LEVEL_NAMES[lv]; }
  function done() { return pos >= rows.length; }
  function fa1(c) { return c.fa.toFixed(1) + ' 次'; }

  function open() {
    if (opened) return; opened = true;
    $('rt-goal').textContent = '容易和中等的事故，全部要告警，延遲告警也算；突升要在 ' + E.TARGET.jumpAlertMin + ' 分鐘內告警。及時偵測（及時＝提前 ' + E.TARGET.minLead + ' 分鐘以上；突升為 ' + E.TARGET.jumpAlertMin + ' 分鐘內告警）是主指標，不影響合格。誤報也不影響合格，只列每 14 天次數，取最差的案例。困難的事故只用來了解能力上限，不計入。';
    var first = CH.map(function (c) { return c.by; }); // 先考跟這些改動有關的隊員，結論早一點出來
    R.MEMBERS.slice().sort(function (a, b) { return (first.indexOf(b.id) >= 0) - (first.indexOf(a.id) >= 0); }).forEach(function (m) { for (var l = 0; l < 3; l++) rows.push([m, l]); });
    peekBox = el('div', 'peek');
    peekBox.appendChild(el('b')); var box = el('div', 'chartbox'), cv = el('canvas'), tip = el('div', 'tip');
    cv.setAttribute('height', '220'); cv.setAttribute('aria-label', '此案例的走勢，和三組規則的告警時間');
    box.appendChild(cv); box.appendChild(tip); peekBox.appendChild(box); peekBox.appendChild(el('div', 'txt'));
    chart = new A.Chart(cv, tip, false); A.addChart(chart);
    buildGallery(); buildGroups(); renderBoard(); renderChanges(); showPeek();
    $('rt-detail').addEventListener('toggle', function () { A.redraw(); }); // 收起來的時候圖量不到寬度，打開要重畫
    var teams = {}; TEAMS.forEach(function (k) { teams[k] = RS[k].rules; });
    A.addJob({ wanted: function () { return A.inRoom('redteam'); },
      step: function () {
        var m = rows[pos][0], lv = rows[pos][1], r = R.fightAll(m, lv, SEEDS, teams);
        TEAMS.forEach(function (k) { (cells[k][m.id] = cells[k][m.id] || [])[lv] = r[k]; });
        pos++; progress(); paintCell(m, lv); groupScore(m.home); renderBoard(); if (first.indexOf(m.id) >= 0 || done()) renderChanges();
        return !done();
      },
      done: function () { verdict(); } });
    progress();
  }
  function progress() {
    $('rt-prog-t').textContent = done() ? '測試完成：' + total + ' 個案例 × ' + TEAMS.length + ' 組規則集 × ' + SEEDS.length + ' 組資料。' : '測試中：第 ' + (pos + 1) + ' 個案例，共 ' + total + ' 個';
    $('rt-bar').style.width = (pos / total * 100) + '%'; $('rt-prog').dataset.done = done() ? '1' : '0';
  }

  /* ---- 改之前和改之後 ---- */
  function chgText(id) {
    function first(team, method) { return RS[team].rules[id].filter(function (r) { return r.method === method; })[0].params; } // 叫人的規則排在前面
    var n;
    if (id === 'queue_zigzag') { n = first('merged', 'floor_rise'); return '用 Strategy 8 分級。page 的 Strategy 4 低點上移，低點要升高 ' + n.rise + ' 筆才告警，原本是 ' + first('mergedV1', 'floor_rise').rise + ' 筆；較敏感的幾條只 notify。'; }
    if (id === 'cpu') { n = first('merged', 'ratio_height'); return '改用 Strategy 5+7：還要高於 ' + n.height + '% 才告警；低於基線的 ' + n.clear + ' 倍才解除，避免反覆告警。'; }
    n = first('merged', 'ratio_nojump'); var o = first('mergedV1', 'ratio_nojump');
    return '持續 ' + n.forMin + ' 分鐘才告警，原本 ' + o.forMin + ' 分鐘；快速劣化改用波動幅度（sigma）偵測。';
  }
  function renderChanges() {
    var host = $('rt-changes'); host.innerHTML = '';
    $('rt-changes-h').textContent = '對抗測試後的修正：' + CH.length + ' 項';
    CH.forEach(function (c) {
      var m = member(c.by), b = cells.mergedV1[c.by], a = cells.merged[c.by], lv = 0, i, atk = m.type === 'attack';
      for (i = 1; b && !atk && i < 3; i++) if (b[i] && b[i].fa > b[lv].fa) lv = i;
      var ready = b && b[0] && b[1] && b[2], d = el('div', 'chg'), t = el('div', 't');
      t.appendChild(el('b', null, atk ? '每種指標加一條 Strategy 1 靜態門檻（保底）' : E.SC_BY_ID[c.rule].short + ' 的規則'));
      t.appendChild(el('span', null, (atk ? '事故「' : '干擾案例「') + m.name + '」' + (ready ? '（' + m.levels[lv] + '）' : '') + (atk ? '，' + E.TARGET.jumpAlertMin + ' 分鐘內未告警。' : '造成誤報。')));
      t.appendChild(el('span', null, '修正：' + (atk ? '超過界限持續 ' + E.TARGET.limitHoldMin + ' 分鐘就告警。基線規則從此是一組規則。' : chgText(c.rule)))); d.appendChild(t);
      var ba = el('div', 'ba');
      function side(label, r) { var s = el('div', r && atk ? (r.pass ? 'good' : 'bad') : '', label); s.appendChild(el('span', 'v', r ? (atk ? r.early + '/' + r.n : fa1(r)) : '…')); ba.appendChild(s); }
      side(atk ? '測試前及時' : '測試前誤報', ready ? b[lv] : null); ba.appendChild(el('span', null, '→')); side(atk ? '現在及時' : '現在誤報', ready ? a[lv] : null);
      d.appendChild(ba); host.appendChild(d);
    });
  }
  function notice() { // 通知層：自己一行，不進過關的判定
    var q = R.teamScore(cells.merged).notice, p = $('rt-notice'); p.hidden = !q; if (!q) return;
    p.textContent = '及時＝提前 ' + E.TARGET.minLead + ' 分鐘以上；突升為 ' + E.TARGET.jumpAlertMin + ' 分鐘內告警。notify 另計（只有 Queue）：提前 notify ' + q.early + '/' + q.n + '；非事故 14 天最多 ' + q.worst.toFixed(1) + ' 次。';
  }
  function verdict() {
    var b = R.teamScore(cells.mergedV1), a = R.teamScore(cells.merged);
    function res(t) { return '偵測到事故 ' + t.mustCaught + '/' + t.must + '（及時 ' + t.mustEarly + '）；誤報最差的案例 ' + t.worst.v.toFixed(1) + ' 次'; }
    notice();
    $('rt-verdict').textContent = (a.pass ? '合格：' : '不合格：') + res(a) + '。';
    function minLead(k) { return Math.min(cells[k].zigzag[0].minLead, cells[k].zigzag[1].minLead); }
    var sc = R.build(member('shift'), 2, SEEDS[0])[0], long = E.score(sc, E.evalRules(sc, RS.merged.rules.cpu));
    var o = minLead('mergedV1'), n = minLead('merged');
    $('rt-cost').textContent = '測試前：' + res(b) + '。測試前的 Queue 規則是兩種異常型態分開計算；現在的基線規則一起用在同一個指標上計算，所以比較嚴格。' + (n < o ? '代價：「鋸齒且低點上移」的事故，最慢的一次從提前 ' + A.fmtLead(o) + '變成' + (n > 0 ? '提前 ' : '') + A.fmtLead(n) + '。' : '') + 'CPU 的誤報次數減少，但每次持續很久。「流量永久多 40%」的第 1 組模擬資料，誤報 ' + long.fa + ' 次，告警共持續 ' + A.fmtDur(onTime(long)) + '。';
  }

  /* ---- 五隊總分，同時是選單 ---- */
  function renderBoard() {
    var host = $('rt-board');
    if (!host.firstChild) {
      var h = el('div', 'bh'); ['規則集', '偵測到的事故', '誤報，最差案例', '誤報加總'].forEach(function (x) { h.appendChild(el('span', null, x)); }); host.appendChild(h);
      ORDER.forEach(function (k) {
        var b = el('button', 'team'); b.type = 'button'; b.dataset.team = k; for (var i = 0; i < 4; i++) b.appendChild(el('span', i ? 'num' : ''));
        b.addEventListener('click', function () { team = k; renderBoard(); buildGroups(); showPeek(); $('rt-detail').open = true; A.redraw(); }); host.appendChild(b);
      });
    }
    Array.prototype.forEach.call(host.querySelectorAll('.team'), function (b) {
      var k = b.dataset.team, s = R.teamScore(cells[k]), c = b.children;
      b.setAttribute('aria-pressed', k === team ? 'true' : 'false');
      c[0].innerHTML = ''; c[0].appendChild(el('b', null, NAME[k]));
      c[0].appendChild(done() ? el('small', s.pass ? 'ok-t' : 'no-t', s.pass ? '✓ 合格' : '✕ 不合格') : el('small', 'muted', '測試中'));
      c[1].textContent = pos ? s.mustCaught + '/' + s.must : '…'; if (pos) c[1].appendChild(el('small', s.attackOk ? null : 'no-t', '及時 ' + s.mustEarly)); c[2].textContent = s.worst ? s.worst.v.toFixed(1) + ' 次' : '…'; c[3].textContent = pos ? fa1(s) : '…';
      c[1].className = 'num' + (s.mustCaught < s.must ? ' no-t' : '');
    });
  }

  /* ---- 每一條規則、每一題 ---- */
  function buildGroups() {
    var host = $('rt-groups'); if (peekBox.parentNode) peekBox.parentNode.removeChild(peekBox); host.innerHTML = ''; els = {};
    var cols = [el('div', 'gcol'), el('div', 'gcol')]; cols.forEach(function (c) { host.appendChild(c); });
    $('rt-detail-h').textContent = '「' + NAME[team] + '」各測試案例的結果';
    E.SCENARIOS.map(function (m) { return m.id; }).concat(['all']).forEach(function (home, gi) {
      var meta = E.SC_BY_ID[home], g = el('div', 'card grp'), all = RS[team].rules[home] || [], rs = all.filter(function (r) { return !E.ABLATION.isNet(r, home); }); if (!rs.length) rs = all; // 保底每個指標都有，不重複寫
      g.appendChild(el('h3', null, meta ? meta.short : '五種指標一起測試'));
      g.appendChild(el('p', 'rule', meta ? (rs.length < all.length ? '規則（保底以外）：' : '規則：') + rs.map(function (r) { return (E.tierOf(r) === 'notify' ? '（僅 notify）' : '') + A.namedRule(r, meta); }).join('；') + '。' : '五種指標一起看，格內次數是五種的加總。'));
      els['g-' + home] = g.appendChild(el('p', 'gs'));
      R.MEMBERS.filter(function (m) { return m.home === home; }).forEach(function (m) {
        var d = el('div', 'mem'), t = el('div'), lv = el('div', 'lv');
        t.appendChild(el('b', null, m.name)); t.appendChild(el('span', 'tag', TYPE[m.type])); d.appendChild(t); d.appendChild(el('p', 'what', m.what)); d.appendChild(lv);
        [0, 1, 2].forEach(function (l) {
          var b = el('button', 'cell'); b.type = 'button'; b.appendChild(el('span', null, lvName(m, l))); b.appendChild(el('span', 'v', '…')); b.appendChild(el('span', 's'));
          b.setAttribute('aria-expanded', 'false');
          b.addEventListener('click', function () { peek = { id: m.id, lv: l }; showPeek(); });
          lv.appendChild(b); els[m.id + l] = b;
        });
        els['m-' + m.id] = d; g.appendChild(d);
      });
      g.style.order = gi; cols[home === 'queue_zigzag' || home === 'cpu' ? 1 : 0].appendChild(g); // 桌機兩欄；手機照原本順序排成一欄
      groupScore(home);
    });
    R.MEMBERS.forEach(function (m) { for (var l = 0; l < 3; l++) paintCell(m, l); });
  }
  function paintCell(m, l) {
    var c = cells[team][m.id] && cells[team][m.id][l], b = els[m.id + l]; if (!c) return;
    var free = m.type === 'attack' && l === 2; // 刁鑽的事故不算分，沒抓完也不標紅
    b.className = 'cell' + (c.pass === null ? '' : c.pass ? ' ok' : free ? '' : ' no'); // 誘餌和正常題只列次數，不標紅綠
    b.children[1].textContent = m.type === 'attack' ? (c.nJump ? c.early : c.caught) + '/' + c.n : fa1(c); // 跳高題看幾分鐘內叫
    b.children[2].textContent = m.type === 'attack' ? (c.nJump ? (c.pass ? '✓ ' : free ? '' : '✕ ') + E.TARGET.jumpAlertMin + (c.pass ? ' 分內告警' : c.early ? ' 分內部分告警' : ' 分內未告警') : (c.pass ? '✓ ' : free ? '' : '✕ ') + '提前 ' + c.early + '/' + c.n) : '每 14 天';
  }
  function groupScore(home) {
    var must = 0, caught = 0, early = 0, bad = false, q = 0, most = 0, decoys = 0, p = els['g-' + home];
    R.MEMBERS.filter(function (m) { return m.home === home; }).forEach(function (m) {
      if (m.type === 'decoy') decoys++;
      for (var l = 0; l < 3; l++) { var c = cells[team][m.id] && cells[team][m.id][l]; if (!c) continue; if (m.type === 'attack') { if (l < 2) { must += c.n; caught += c.caught; early += c.early; if (!c.pass) bad = true; } } else { q++; most = Math.max(most, c.faWorst); } }
    });
    var parts = []; if (must) parts.push('偵測到事故 ' + caught + '/' + must + '，及時 ' + early + '/' + must); if (q) parts.push('誤報最多 ' + most.toFixed(1) + ' 次');
    if (home !== 'all' && !decoys) parts.push('尚無專用的干擾案例');
    p.textContent = must || q ? parts.join('，') : '尚未測試'; p.className = 'gs ' + (must ? (bad ? 'no-t' : 'ok-t') : 'muted');
  }

  /* ---- 點一格，看那一題 ---- */
  function onTime(s) { return s.episodes.reduce(function (t, e) { return t + e.end - Math.max(e.start, E.HIST); }, 0); }
  function pickData(m, lv) { // 挑第一組「考之前和考之後結果不同」的資料；都一樣就用第一組
    var key = m.id + lv; if (peekSeen[key]) return peekSeen[key];
    var k0 = null;
    for (var i = 0; i < SEEDS.length; i++) {
      var ds = R.build(m, lv, SEEDS[i]), sc = m.home === 'all' ? ds.filter(function (d) { return d.id === 'cpu'; })[0] : ds[0];
      var o = E.score(sc, E.evalRules(sc, RS.mergedV1.rules[sc.id])), n = E.score(sc, E.evalRules(sc, RS.merged.rules[sc.id]));
      var it = { sc: sc, no: i + 1 }; if (!k0) k0 = it;
      if (m.type !== 'decoy') break; if (o.fa !== n.fa) { k0 = it; break; }
    }
    return (peekSeen = {}, peekSeen[key] = k0); // 手機記憶體有限，只留最近一題
  }
  function showPeek() {
    var m = member(peek.id), lv = peek.lv, it = pickData(m, lv), sc = it.sc, show = ['mergedV1', 'merged', 'baseline'];
    if (show.indexOf(team) < 0) show[2] = team;
    Object.keys(els).forEach(function (k) { if (els[k].classList.contains('cell')) els[k].setAttribute('aria-expanded', k === m.id + lv ? 'true' : 'false'); });
    els['m-' + m.id].appendChild(peekBox);
    peekBox.children[0].textContent = lvName(m, lv) + (m.type === 'normal' ? '（圖上只畫 CPU）' : '：' + m.levels[lv]);
    var res = show.map(function (k) { return { k: k, s: E.score(sc, E.evalRules(sc, RS[k].rules[sc.id])) }; }), i0 = E.HIST, i1 = sc.n - 1;
    if (m.type === 'attack') { var inc = sc.incidents[0], run = Math.max(30, inc.end - inc.onset); i0 = Math.max(E.HIST, inc.onset - Math.round(run * 0.4)); i1 = Math.min(sc.n - 1, inc.end + Math.max(40, Math.round(run * 0.15))); }
    else if (m.id === 'spike' || m.id === 'swing') {
      var hit = sc.benign.filter(function (b) { return res[0].s.episodes.some(function (e) { return e.start <= b.end + 60 && e.end >= b.start; }); })[0] || sc.benign[0], len = hit.end - hit.start;
      i0 = hit.start - Math.max(60, Math.round(len * 0.4)); i1 = hit.end + Math.max(60, Math.round(len * 0.4));
    }
    var LN = { mergedV1: ['測試前', '--ink-2'], merged: ['測試後', '--s2'], baseline: ['靜態門檻', '--s3'], A: ['方案 A', '--s3'], B: ['方案 B', '--s3'] };
    chart.set({ sc: sc, i0: i0, i1: i1, ml: 66, lanes: res.map(function (r) { return { label: LN[r.k][0], full: NAME[r.k], eps: r.s.episodes, color: LN[r.k][1] }; }) });
    var txt = peekBox.children[2]; txt.innerHTML = '';
    txt.appendChild(el('div', 'muted', '上方三排色塊是告警時間，實心是正確告警，空心是誤報。' + (m.type === 'attack' ? '紅色虛線是使用者受影響。' : '')));
    res.forEach(function (r) {
      var a = r.s, s;
      if (m.type === 'attack') { var q = a.incidents[0]; s = !q.caught ? '未告警' : q.kind === 'jump' ? '突升後 ' + A.fmtDur(q.detect) + '告警' : q.lead > 0 ? '提前 ' + A.fmtLead(q.lead) + '告警' : q.lead === 0 ? '使用者受影響時告警' : A.fmtLead(q.lead) + '告警'; }
      else s = a.fa ? '誤報 ' + a.fa + ' 次，共持續 ' + A.fmtDur(onTime(a)) : '未告警';
      txt.appendChild(el('div', null, NAME[r.k] + '：' + s));
    });
    var nt = E.scoreRules(sc, RS.merged.rules[sc.id]).notice; if (nt) txt.appendChild(el('div', 'muted', '基線規則的 notify，另計：' + (nt.episodes.length ? nt.episodes.length + ' 次' : '無') + '。'));
    txt.appendChild(el('div', 'muted', '這是 ' + SEEDS.length + ' 組模擬資料的第 ' + it.no + ' 組，計算整段 14 天。'));
  }
  /* ---- 考題圖鑑：選一個隊員，把它三個強度的線並排畫出來 ---- */
  function stars(m, lv) { return m.type === 'normal' ? '' : '★★★'.slice(0, lv + 1) + ' '; } // 正常題的三個是流量型態，不是難度
  var gal = { id: R.MEMBERS[0].id, seed: 0, lv: 1, charts: [], caps: [], tabs: [] };
  function galData(m, lv) { var ds = R.build(m, lv, SEEDS[gal.seed]); return m.home === 'all' ? ds.filter(function (d) { return d.id === 'cpu'; })[0] : ds[0]; }
  function galRange(m, sc) { // 畫哪一段：有事故就畫事故前後，短的誘餌畫第一次，其他畫整段 14 天
    if (m.type === 'attack') { var inc = sc.incidents[0], run = Math.max(30, inc.end - inc.onset); return [Math.max(E.HIST, inc.onset - Math.round(run * 0.4)), Math.min(sc.n - 1, inc.end + Math.max(40, Math.round(run * 0.15)))]; }
    if (m.id === 'spike' || m.id === 'swing') { var b = sc.benign[0], len = b.end - b.start; return [b.start - Math.max(60, Math.round(len * 0.4)), b.end + Math.max(60, Math.round(len * 0.4))]; }
    return [E.HIST, sc.n - 1];
  }
  function drawGallery() {
    var m = member(gal.id);
    $('gal-what').textContent = TYPE[m.type] + '。' + m.what + (m.home === 'all' ? '（圖上只畫 CPU。）' : '');
    for (var lv = 0; lv < 3; lv++) {
      var sc = galData(m, lv), r = galRange(m, sc), cap = gal.caps[lv]; cap.innerHTML = '';
      gal.charts[lv].set({ sc: sc, i0: r[0], i1: r[1] });
      cap.appendChild(el('b', null, stars(m, lv) + lvName(m, lv))); if (m.type !== 'normal') cap.appendChild(el('span', null, '：' + m.levels[lv]));
      if (m.type === 'attack') { var inc = sc.incidents[0]; cap.appendChild(el('div', 'muted', inc.kind === 'jump' ? '使用者立即受影響，要在 ' + E.TARGET.jumpAlertMin + ' 分鐘內告警' : inc.impact > inc.onset ? '從開始到使用者受影響：' + A.fmtDur((inc.impact - inc.onset) * sc.step / 60) : '這一組沒有影響到使用者')); }
      else cap.appendChild(el('div', 'muted', m.type === 'decoy' ? '非事故。規則在此告警，就是誤報。' : '沒有任何事故。'));
    }
    $('gal-seed-t').textContent = '第 ' + (gal.seed + 1) + ' 組，共 ' + SEEDS.length + ' 組';
    gal.tabs.forEach(function (b, i) { b.textContent = stars(m, i) + lvName(m, i); });
  }
  function galLevel(lv) { // 手機用：三張圖一次只看一張
    gal.lv = lv; gal.grid.dataset.lv = lv;
    gal.tabs.forEach(function (b, i) { b.setAttribute('aria-pressed', i === lv ? 'true' : 'false'); });
    gal.charts.forEach(function (c) { c.draw(); });
  }
  function buildGallery() {
    var host = $('rt-gallery'); if (!host) return;
    host.appendChild(el('h3', null, '測試案例：' + R.MEMBERS.length + ' 種手法，各三個強度'));
    var f = el('div', 'field'), lab = el('label', null, '選擇手法'), sel = el('select'); lab.setAttribute('for', 'gal-member'); sel.id = 'gal-member';
    ['attack', 'decoy', 'normal'].forEach(function (t) {
      var g = document.createElement('optgroup'); g.label = TYPE[t];
      R.MEMBERS.filter(function (m) { return m.type === t; }).forEach(function (m) { var o = el('option', null, m.name); o.value = m.id; g.appendChild(o); });
      sel.appendChild(g);
    });
    sel.value = gal.id; sel.addEventListener('change', function () { gal.id = sel.value; drawGallery(); });
    f.appendChild(lab); f.appendChild(sel); host.appendChild(f);
    var what = el('p', 'muted small'); what.id = 'gal-what'; host.appendChild(what);
    var lvs = el('div', 'tabs gal-lv'); lvs.setAttribute('role', 'group'); lvs.setAttribute('aria-label', '選擇強度');
    [0, 1, 2].forEach(function (i) { var b = el('button', 'btn'); b.type = 'button'; b.addEventListener('click', function () { galLevel(i); }); lvs.appendChild(b); gal.tabs.push(b); });
    host.appendChild(lvs);
    var grid = el('div', 'gal-charts'); gal.grid = grid;
    for (var lv = 0; lv < 3; lv++) {
      var d = el('div', 'gal-one'), box = el('div', 'chartbox'), cv = el('canvas'), tip = el('div', 'tip'), cap = el('div', 'gal-cap small');
      cv.setAttribute('height', '150'); cv.setAttribute('aria-label', '此強度的案例走勢');
      box.appendChild(cv); box.appendChild(tip); d.appendChild(box); d.appendChild(cap); grid.appendChild(d);
      var c = new A.Chart(cv, tip, true); A.addChart(c); gal.charts.push(c); gal.caps.push(cap);
    }
    host.appendChild(grid);
    var row = el('div', 'gal-row'), btn = el('button', 'btn', '換一組'), t = el('span', 'muted small'); btn.type = 'button'; t.id = 'gal-seed-t';
    btn.addEventListener('click', function () { gal.seed = (gal.seed + 1) % SEEDS.length; drawGallery(); });
    row.appendChild(btn); row.appendChild(t); host.appendChild(row);
    host.appendChild(el('p', 'muted small', '藍：指標；虛線：界限；灰底：事故；紅：受影響'));
    var how = el('details', 'more'); how.appendChild(el('summary', null, '測試案例的產生方式'));
    how.appendChild(el('p', 'small', '每個案例由固定設定加上亂數產生。型態和強度是預先訂好的數字，例如「35 分鐘堆滿」。發生日期、每輪的長度和高度，在訂好的範圍內隨機抽取；背景再疊上平時的日夜起伏和雜訊。按「換一組」，同一案例會產生不同的走勢。這些案例不是從真實事故的統計分布抽取，要等第二階段有真實資料才做得到。'));
    host.appendChild(how);
    drawGallery(); galLevel(gal.lv);
  }
  window.RedteamView = { open: open };
})();
