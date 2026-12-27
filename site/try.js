/* 「試：回測」那一頁。全部在瀏覽器裡算：不連網路、不存任何東西（關掉分頁就沒了）。
 * 計算和文字都來自 backtest-core.js（和命令列同一份）：頁面把 Backtest.report() 的每一塊畫出來，所以數字和提醒的話與 cli.js 一樣。
 * 這裡只管：讀檔、表單、把表排成手機看得下的樣子、圖、選哪一組、標記。
 */
(function () {
  'use strict';
  var A = window.APP, $ = A.$, el = A.el, E = A.E, B = window.Backtest, HOME = 'try';
  var SHOW = 20, MOST = 60000; // 一次列幾筆告警；圖最多拿幾格（28 天每分鐘一點是 40,320）
  var form = { files: [], dir: 'high', demo: false }; // files：[{ name, text }]，只在記憶體裡
  var S = null; // 這次的結果：{ res, pick, labels, simMissed, zoom, shown, look, expr, open }
  var busy = false, main = null, small = null;

  function later() { return new Promise(function (ok) { setTimeout(ok, 0); }); }
  function val(id) { return $(id).value.trim(); }
  function numOf(id, what) { var v = val(id); if ($(id).validity && $(id).validity.badInput) throw new B.BacktestError(what + '要是一個數字。'); return v === '' ? undefined : Number(v); }
  function each(list, f) { Array.prototype.forEach.call(list, f); }
  function button(text, cls, f) { var b = el('button', 'btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; if (f) b.addEventListener('click', f); return b; }
  function rich(node, s) { s.split('**').forEach(function (t, i) { if (t) node.appendChild(i % 2 ? el('b', null, t) : document.createTextNode(t)); }); return node; } // 核心的 **粗體**

  /* ---------- 模擬成績表（1.5 MB）：打開這一頁才載入，不拖慢別頁 ---------- */
  var table = null;
  function simTable() {
    return table || (table = new Promise(function (ok) {
      var s = document.createElement('script'); s.src = 'sim-table.js'; s.onload = function () { ok(window.BacktestSim || null); }; s.onerror = function () { table = null; ok(null); }; // 沒有這個檔也能算，「模擬裡」那幾欄留空
      document.head.appendChild(s);
    }));
  }

  /* ---------- 表單 ---------- */
  function setDir(d) {
    form.dir = d; var low = d === 'low';
    each(document.querySelectorAll('#try-form [data-dir]'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-dir') === d ? 'true' : 'false'); });
    each(document.querySelectorAll('#try-form [data-high]'), function (n) { n.hidden = low; }); each(document.querySelectorAll('#try-form [data-low]'), function (n) { n.hidden = !low; });
    $('try-limit-g').textContent = low ? '選填' : '必填'; $('try-limit-w').textContent = low ? '低於就是真的不正常' : '超過就是真的不正常'; $('try-cw').textContent = low ? '低於' : '超過';
  }
  function setFiles(files, demo) {
    form.files = files; form.demo = !!demo; if (S) S.stale = true; // 換了資料，舊的標記不能沿用
    $('try-files').hidden = !files.length; $('try-files').textContent = files.map(function (f) { return f.name; }).join('、');
    var sel = $('try-series'); sel.hidden = true; sel.innerHTML = ''; fail(null); if (!files.length) return;
    try {
      form.list = B.listSeries(files[0].text); if (form.list.length < 2) return;
      var o = el('option', null, '這份有 ' + form.list.length + ' 條線，選一條'); o.value = ''; sel.appendChild(o);
      form.list.forEach(function (s, i) { var p = el('option', null, '#' + s.index + ' ' + (s.label || '第 ' + (s.valueCol + 1) + ' 欄') + '（' + s.samples.toLocaleString('en-US') + ' 點）'); p.value = i; sel.appendChild(p); }); sel.hidden = false;
    } catch (e) { fail(e); }
  }
  function readAll(input) { return Promise.all(Array.prototype.map.call(input.files, function (f) { return f.text().then(function (t) { return { name: f.name, text: t }; }); })); }
  function fail(e) { // 核心的錯誤已經是白話，原樣寫出來
    var p = $('try-err'); p.hidden = !e; p.textContent = !e ? '' : e.friendly ? '沒辦法算：' + e.message : '程式出錯了，這不是你的資料格式問題：' + e.message;
  }
  function progress(f, text) { $('try-prog').hidden = f === null; if (f === null) return; $('try-prog-t').textContent = text + '… ' + Math.round(f * 100) + '%'; $('try-bar').style.width = f * 100 + '%'; }

  /* ---------- 模擬資料：現場產生一條 Latency，匯出成 Prometheus 的 JSON，再走同一條路讀回來 ---------- */
  function demo() {
    var sc = E.simulate('latency', 1, { noise: 3 }), w = function (i) { return B.local({ t0: sc.t0, tz: 480 }, i); }, v = [];
    for (var i = 0; i < sc.n; i++) v.push([sc.t0 + i * 60, String(sc.series.main[i])]);
    $('try-form').reset(); setDir('high');
    setFiles([{ name: '模擬資料：Latency，28 天，雜訊大', text: JSON.stringify({ status: 'success', data: { resultType: 'matrix', result: [{ metric: { __name__: 'demo_latency_p95_seconds' }, values: v }] } }) }], true);
    $('try-limit').value = 30; $('try-warn').value = 25; $('try-kind').value = 'latency';
    $('try-inc').value = 'noticed,end,start,note\n' + sc.incidents.map(function (c) { return w(c.impact) + ',' + w(c.end) + ',,'; }).join('\n');
    run();
  }

  /* ---------- 算 ---------- */
  function setup() { // 表單 → 核心的選項。和 cli.js 的 one() 同樣的對法
    var low = form.dir === 'low', tz = val('try-tz'), po = { tz: tz }, k = val('try-series'), thr = numOf('try-cthr', '你們線上的設定：門檻'), hold = numOf('try-cfor', '你們線上的設定：撐幾分鐘');
    if (!form.files.length) throw new B.BacktestError('還沒有資料檔。請選一個，或按「用模擬資料試一次」。');
    if (k !== '') { var s = form.list[+k]; if (s.valueCol !== undefined) { po.timeCol = 0; po.valueCol = s.valueCol; } else po.index = s.index; }
    var o = { limit: numOf('try-limit', '極限'), direction: form.dir, lookbackMin: numOf('try-look', '往回看'), incidents: B.parseIncidents(val('try-inc'), tz), merged: A.RS.merged.rules, previous: window.PREV_RULES, baseline: A.RS.baseline.rules };
    if (!low) { o.warn = numOf('try-warn', '警戒線'); o.kind = val('try-kind') || undefined; }
    if (thr !== undefined || hold !== undefined) o.currentAlert = { thr: thr, forMin: hold };
    return { parse: po, norm: { type: val('try-type'), tz: tz, missingIsZero: low && $('try-zero').checked }, opts: o };
  }
  function lock(on) { busy = on; ['try-run', 'try-demo'].forEach(function (id) { $(id).disabled = on; }); each($('try-out').querySelectorAll('button,input'), function (b) { b.disabled = on; }); }
  function run() {
    if (busy) return Promise.resolve();
    fail(null); var q; try { q = setup(); } catch (e) { fail(e); return Promise.resolve(); }
    var keep = S && !S.stale ? S.labels : [], expr = S ? S.expr : '', texts = form.files.map(function (f) { return f.text; }), isDemo = form.demo; lock(true); progress(0, '讀資料');
    return later().then(function () { return simTable(); }).then(function (t) { q.opts.sim = t; return later(); })
      .then(function () { var p = B.parseMany(texts, q.parse); return later().then(function () { return p; }); })
      .then(function (p) { var s = B.normalise(p, q.norm); q.opts.labels = B.parseLabels(keep, q.norm.tz); return later().then(function () { return s; }); })
      .then(function (s) { return B.analyseAsync(E, s, q.opts, function (p) { progress(p.fraction, p.text); }); })
      .then(function (res) { S = { res: res, pick: first(res), labels: keep, simMissed: false, zoom: 'all', shown: SHOW, look: null, expr: expr, open: {}, demo: isDemo }; return later(); })
      .then(function () { lock(false); progress(null); draw(); $('try-out').scrollIntoView({ block: 'start' }); })
      .catch(function (e) { lock(false); progress(null); S = null; $('try-out').hidden = true; fail(e); });
  }
  function first(res) { var ids = res.sets.map(function (s) { return s.id; }); return ids.indexOf('current') >= 0 ? 'current' : ids.indexOf('suggest') >= 0 ? 'suggest' : ids[0]; }
  function rowOf(res, tag) { return (res.menu ? res.menu.rows : []).concat(res.menuReal ? res.menuReal.rows : []).filter(function (r) { return r.tag === tag; })[0]; }
  /* 換標記，或把「模擬裡有漏抓」的放回來：規則不用重跑，菜單會重排。選好的那一組照規則找，不照代號找 */
  function redo(key) {
    if (busy) return Promise.resolve(); lock(true); var old = rowOf(S.res, S.pick), rules = old && JSON.stringify(old.rules); S.say = '';
    return later().then(function () { return B.relabelAsync(S.res, B.parseLabels(S.labels), { simMissed: S.simMissed }); }).then(function (res) {
      S.res = res;
      if (old) { var tags = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8'].filter(function (t) { var r = rowOf(res, t); return r && JSON.stringify(r.rules) === rules; }); if (tags.length) S.pick = tags[0]; else { S.pick = first(res); S.say = '菜單重排了，原本那一組不在表上，改看「' + B.pick(res, S.pick).name + '」。'; } }
      lock(false); draw(key);
    }).catch(function (e) { lock(false); draw(key); fail(e); });
  }

  /* ---------- 圖：同一個 Chart，換掉提示的說法 ---------- */
  function chartData(id) { // chartSeries → Chart 要的樣子。一格一分鐘就一個點；格子更大時，每格放最低、最高兩個點
    var c = B.chartSeries(S.res, Math.min(S.res.cx.n, MOST), id), two = c.bucketMin > 1, per = two ? c.bucketMin / 2 : 1, x = new Float64Array(c.points.length * (two ? 2 : 1)), at = function (m) { return m / per; };
    c.points.forEach(function (p, i) { if (two) { x[2 * i] = p.min === null ? NaN : p.min; x[2 * i + 1] = p.max === null ? NaN : p.max; } else x[i] = p.mean === null ? NaN : p.mean; });
    return { per: per, data: c, sc: { n: x.length, step: per * 60, t0: c.t0 + (c.tzMin - 480) * 60, limit: c.limit, meta: { unit: '', short: '這條線', limitWord: S.res.direction === 'low' ? '下限' : '極限' }, series: { main: x }, // Chart 用台北時間寫刻度，所以先把時差加進去
      incidents: c.incidents.map(function (q) { return { no: q.no, onset: at(q.lookFrom), impact: q.noticed === null ? -1 : at(q.noticed), end: at(q.end) }; }) }, eps: c.alerts.map(function (a) { return { start: at(a.start), end: at(a.end), kind: a.kind }; }) };
  }
  function tipLines(i) {
    var o = this.o, sc = o.sc, t = A.timeParts(sc, i), v = sc.series.main[i], out = [t.md + ' ' + t.hm, v !== v ? '沒有資料' : '數字：' + A.fmtVal(v, '')];
    o.lanes[0].eps.forEach(function (e) { if (i >= e.start && i < e.end) out.push('在叫' + (e.kind === 'fa' ? '（沒有事故紀錄）' : '')); });
    sc.incidents.forEach(function (c) { if (i >= c.onset && i <= c.end) out.push('事故 #' + c.no + (c.impact < 0 ? '' : i < c.impact ? '：還沒發現' : '：已經發現')); });
    if (i * o.per < o.from) out.push('只當對照，不打分數'); return out;
  }
  function plot(chart, d, a, b) { chart.set({ sc: d.sc, per: d.per, from: d.data.scoreFrom, i0: Math.floor(a / d.per), i1: Math.ceil(b / d.per), lanes: [{ label: '叫了', full: '這一組', color: '--s2', eps: d.eps }] }); }
  function newChart(h, label) { var box = el('div', 'chartbox'), cv = el('canvas'), tip = el('div', 'tip'); cv.setAttribute('height', h); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', label); box.appendChild(cv); box.appendChild(tip); var c = new A.Chart(cv, tip, false); c.tipLines = tipLines; c.box = box; return c; }
  function range(d) { // 看哪一段：整段，或一件事故前後
    var c = d.data.incidents.filter(function (q) { return 'i' + q.no === S.zoom; })[0]; if (!c) return [0, d.data.minutes - 1];
    var len = (c.noticed === null ? c.end : c.noticed) - c.lookFrom, pad = Math.max(90, Math.round(len * 0.3)); return [c.lookFrom - pad, c.end + pad];
  }

  /* ---------- 規則的名字 ---------- */
  function ruleName(r) {
    switch (r.method) {
      case 'static': return r.params.thr === S.res.limit ? '保底門檻（Strategy 1）' : '固定門檻（Strategy 1）';
      case 'ratio_base': return '偏離常態（Strategy 2）'; case 'ratio_nojump': return '偏離常態，用倍數量（Strategy 2）'; case 'sigma_nojump': return '偏離常態，用 sigma 量（Strategy 2）';
      case 'slope': return '看走勢（Strategy 3）'; case 'floor_rise': return '看谷底（Strategy 4）';
      case 'ratio_height': return '偏離加高度、撐住與解除（Strategy 5+7）';
      case 'silence_timer': return '靜音計時（貼地用）'; case 'low_ratio': return '比平常低（貼地用）'; default: return '固定下限';
    }
  }

  /* ---------- 把報告畫出來 ---------- */
  function block(id, title, out) { // out：可以帶走
    var s = el('section', 'card pad try-b'), h = el('h3', null, title); s.id = 'try-b-' + id; h.appendChild(el('span', 'try-tag' + (out ? ' out' : ''), out ? '可以帶走' : '留在本機')); s.appendChild(h); return s;
  }
  function group(blocks) { var g = [], cur; blocks.forEach(function (b) { if (b.h) g.push(cur = { id: b.id, title: b.h, items: [] }); else cur.items.push(b); }); return g; }
  function para(s) { return rich(el('p', s.indexOf('**') === 0 ? 'rep-nt' : 'small'), s); } // 整段粗體的是提醒，放進框裡
  function bullets(l) { var u = el('ul', 'list try-l'); l.forEach(function (t) { u.appendChild(rich(el('li'), t)); }); return u; }
  function fold(id, title, node) { var d = el('details', 'more'), s = el('summary', null, title); d.open = !!S.open[id]; d.addEventListener('toggle', function () { S.open[id] = d.open; }); d.appendChild(s); d.appendChild(node); return d; }

  /* 一張表的樣子：第一欄是名字，中間是數字，其他的字放最後一格。手機上最後一格換到下一行，不用橫向捲 */
  var L = {
    like: { label: function (r) { return r[0]; }, cols: [1, 2, 3], more: function (r) { return [r[4]]; } },
    now: { cols: [2, 3, 4], more: function (r) { return [r[1], '只靠碰巧，大約會提早 ' + r[5] + ' 件']; } },
    menu: { cols: [2, 3, 5, 6], more: function (r) { return [r[1], '真實每件：' + r[7] + '；只靠碰巧會提早 ' + r[8] + ' 件' + (r[4] ? '。模擬裡誤報每 14 天 ' + r[4] + ' 次' : '')]; } },
    real: { cols: [2, 3, 4, 7], more: function (r) { return [r[1], '每件：' + r[5] + '；只靠碰巧會提早 ' + r[6] + ' 件']; } },
    incidents: { cols: [1, 2, 3], more: function (r) { return [r[4], '碰巧的機會：' + r[5]]; } },
    alerts: { cols: [1, 2, 4], more: function (r) { return [r[3], r[5]]; } }
  };
  function drawTable(t, o) { // o：{ act 每一列第一格按了做什麼, on 哪一列是選中的, key, after 每一列最後再加的東西, most }
    var isMenu = t.table === 'menu' || t.table === 'menuReal', kind = isMenu ? t.head[4].indexOf('模擬裡誤報') === 0 ? 'menu' : 'real' : t.table, f = L[kind], cols = f.cols.filter(function (c) { return c < t.head.length; }), tb = el('table', 'ut try-t n' + cols.length + ' ' + kind), th = el('thead'), tr = el('tr'), body = el('tbody');
    [0].concat(cols).forEach(function (c) { var h = el('th', c ? 'n' : null, t.head[c]); h.scope = 'col'; tr.appendChild(h); }); var hm = el('th', 'd', t.table === 'like' ? '意思' : '規則和細節'); hm.scope = 'col'; tr.appendChild(hm); th.appendChild(tr); tb.appendChild(th); tb.setAttribute('aria-label', t.title);
    t.rows.slice(0, o.most || t.rows.length).forEach(function (r, i) {
      var row = el('tr'), h = el('th'), act = o.act && (!t.picks || t.picks[i]) ? o.act(i) : null; h.scope = 'row';
      if (act) { var on = o.on(i), b = el('button', 'try-pick', String(r[0]).replace(/\*\*/g, '')); b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.dataset.key = o.key + i; h.appendChild(b); if (on) row.className = 'on'; row.classList.add('tap'); row.addEventListener('click', function (e) { if (busy || (e.target.closest('button') && e.target !== b)) return; act('' + o.key + i); }); }
      else rich(h, String(r[0])); row.appendChild(h);
      cols.forEach(function (c) { var m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d)$/.exec(r[c]), n = el('td', 'n', m ? null : r[c]); if (m) { n.appendChild(el('span', 'nb', m[1])); n.appendChild(document.createTextNode(' ')); n.appendChild(el('span', 'nb', m[2])); } row.appendChild(n); }); // 日期和時間各自不斷行
      var d = el('td', 'd'); f.more(r).filter(Boolean).forEach(function (s, k) { d.appendChild(el(k ? 'small' : 'span', null, s)); }); if (o.after) d.appendChild(o.after(i)); row.appendChild(d); body.appendChild(row);
    }); tb.appendChild(body); var w = el('div', 'tablewrap'); w.appendChild(tb); return w;
  }

  function choose(id, key) { S.pick = id; S.shown = SHOW; S.look = null; S.say = ''; draw(key); }
  function sets(t, key) { return { key: key, act: function (i) { return function (k) { choose(t.picks[i], k); }; }, on: function (i) { return t.picks[i] === S.pick; } }; }

  function chartBlock(p, d) {
    var s = block('chart', p ? '現在看的：' + p.name : '資料'); if (S.say) s.appendChild(el('p', 'rep-nt', S.say));
    if (p) { var u = el('ul', 'list try-l'); p.rules.forEach(function (r) { var li = el('li'); li.appendChild(el('b', null, ruleName(r))); li.appendChild(document.createTextNode('：' + B.sayRule(r) + (E.tierOf(r) === 'notify' ? '（只通知，不算在下面）' : ''))); u.appendChild(li); }); s.appendChild(u); }
    if (d.data.incidents.length) { var z = el('div', 'tabs scroll'); z.setAttribute('role', 'group'); z.setAttribute('aria-label', '看哪一段'); [['all', '全部']].concat(d.data.incidents.map(function (q) { return ['i' + q.no, '事故 #' + q.no]; })).forEach(function (q) { var b = button(q[1], null, function () { zoom(q[0]); }); b.dataset.zoom = q[0]; b.setAttribute('aria-pressed', S.zoom === q[0] ? 'true' : 'false'); z.appendChild(b); }); s.appendChild(z); }
    main = newChart(window.matchMedia('(max-width:820px)').matches ? 210 : 300, '這條線、極限、事故和告警'); s.appendChild(main.box);
    var g = el('div', 'legend'); g.innerHTML = '<span><i class="lg-line"></i>你的資料</span>' + (S.res.limit ? '<span><i class="lg-lim"></i>' + (S.res.direction === 'low' ? '下限' : '極限') + '</span>' : '') + '<span><i class="lg-band"></i>事故：往回看到結束</span><span><i class="lg-imp"></i>發現的時間</span><span><i class="lanekey" style="background:var(--s2)"></i>叫了，對到事故</span><span><i class="lanekey" style="border:1.5px solid var(--s2)"></i>叫了，沒有事故紀錄</span>'; s.appendChild(g); return s;
  }
  function zoom(k) { S.zoom = k; each(document.querySelectorAll('#try-out [data-zoom]'), function (b) { b.setAttribute('aria-pressed', b.dataset.zoom === k ? 'true' : 'false'); }); var r = range(S.d); plot(main, S.d, r[0], r[1]); }

  /* 沒有事故紀錄的告警：看圖、標記 */
  function alertsBlock(s, g, p) {
    var a = p.ev.alerts, t0 = S.res.cx.s.t0, per = p.ev; g.items.forEach(function (b) {
      if (!b.table) { s.appendChild(b.list ? bullets(b.list) : para(b.p)); return; }
      s.appendChild(el('p', 'try-count', '算誤報的 ' + per.fa + ' 次，每 14 天 ' + per.per14d.toFixed(1) + ' 次。其實沒事 ' + per.confirmedFine + '、其實有問題 ' + per.foundProblem + '、還沒標 ' + per.unlabelled + '。'));
      small = newChart(130, '選到的那一次告警前後'); var cap = el('p', 'small muted'); s.appendChild(cap); s.appendChild(small.box); small.cap = cap;
      var most = Math.min(a.length, S.shown), look = function (i) { S.look = i; peek(); };
      s.appendChild(drawTable(b, { key: 'a', most: most, on: function (i) { return S.look === i; }, act: function (i) { return function () { look(i); each(s.querySelectorAll('tbody tr'), function (r, k) { r.classList.toggle('on', k === i); r.querySelector('.try-pick').setAttribute('aria-pressed', k === i ? 'true' : 'false'); }); }; },
        after: function (i) { var x = a[i], w = el('div', 'try-lab'); [['fine', '其實沒事'], ['problem', '其實有問題']].forEach(function (q) { var n = button(q[1], null, function () { mark(x, q[0], i, t0); }); n.dataset.key = 'l' + i + q[0]; n.setAttribute('aria-pressed', x.label === q[0] ? 'true' : 'false'); w.appendChild(n); }); return w; } }));
      if (a.length > most) s.appendChild(button('還有 ' + (a.length - most) + ' 次，再列 ' + Math.min(SHOW, a.length - most) + ' 次', null, function () { S.shown += SHOW; draw('a' + (most - 1)); }));
      s.appendChild(el('p', 'small muted', '「其實有問題」不再算誤報，但也不會加進「有叫到」。想算進去，請寫進「過去的事故」再算一次。標記關掉分頁就不見了。'));
    });
  }
  function peek() { if (!small) return; var a = B.pick(S.res, S.pick).ev.alerts[S.look], m = a.start.minute, pad = Math.max(180, a.durationMin); small.cap.textContent = '第 ' + (S.look + 1) + ' 次：' + a.start.local + ' 開始，亮 ' + a.durationMin + ' 分鐘。點別列就換。'; plot(small, S.d, Math.max(0, m - pad), Math.min(S.d.data.minutes - 1, m + a.durationMin + pad)); }
  function mark(x, label, i, t0) { // 再按一次就取消。和這一次重疊的舊標記先拿掉
    var a = t0 + x.start.minute * 60, b = a + x.durationMin * 60, off = x.label === label;
    S.labels = S.labels.filter(function (l) { return !(l.start < b && l.end >= a); }); if (!off) S.labels.push({ start: a, end: b, label: label }); S.look = i; redo('l' + i + label);
  }

  function promBlock(p) {
    var s = block('promql', 'PromQL（' + p.name + '）'), f = el('div', 'field'), lab = el('label', null, '你們的指標或查詢，結果要剛好一條線'), inp = el('input'), say = el('ul', 'list try-l'), pre = el('pre'), cp = button('複製 PromQL', null, function () { A.copyText(cp, pre.textContent); });
    inp.type = 'text'; inp.id = 'try-expr'; inp.placeholder = 'sum(queue_depth{app="x"})'; inp.spellcheck = false; inp.setAttribute('autocomplete', 'off'); inp.value = S.expr; lab.htmlFor = 'try-expr'; f.appendChild(lab); f.appendChild(inp); s.appendChild(f); s.appendChild(say); s.appendChild(pre); s.appendChild(cp);
    function fill() { S.expr = inp.value; say.innerHTML = ''; pre.hidden = cp.hidden = true; if (!S.expr.trim()) return; try { var q = B.promql(S.res, p.rules, S.expr); q.notes.forEach(function (n) { say.appendChild(el('li', null, n)); }); pre.textContent = '# 線 A\n' + q.notes.map(function (n) { return '# ' + n + '\n'; }).join('') + q.yaml; pre.hidden = cp.hidden = false; } catch (e) { say.appendChild(el('li', null, e.message)); } }
    pre.className = 'try-pre'; inp.addEventListener('input', fill); fill();
    s.appendChild(el('p', 'small muted', '在你打字之前，這裡不會有內容。語法檢查過，還沒在你們的 Prometheus 上跑過。')); return s;
  }
  function summaryBlock() {
    var s = block('summary', '摘要', true), md = B.summary(S.res, [S.pick]).markdown, pre = el('pre', 'try-pre', md), w = el('div', 'tabs'), cp = button('複製摘要', null, function () { A.copyText(cp, md); });
    s.appendChild(el('p', 'small', '只有數字和規則，沒有指標名稱、標籤、日期、原始數字。帶走之前請自己再看一次。')); s.appendChild(pre); w.appendChild(cp);
    w.appendChild(button('下載 summary.md', null, function () { var u = URL.createObjectURL(new Blob([md], { type: 'text/markdown' })), a = el('a'); a.href = u; a.download = 'summary.md'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000); })); s.appendChild(w); return s;
  }
  function missBox(id) { // 菜單下面的開關
    var m = S.res[id], q = m && m.simMissed; if (!q || !q.count) return null; var w = el('div', 'switch'), l = el('label'), c = el('input'); c.type = 'checkbox'; c.checked = S.simMissed; c.dataset.key = 'miss-' + id;
    c.addEventListener('change', function () { S.simMissed = c.checked; redo('miss-' + id); }); l.appendChild(c); l.appendChild(document.createTextNode('也列出模擬裡有漏抓的組')); w.appendChild(l); return w;
  }

  function draw(key) { // 整份重畫。key：剛剛按的那個，重畫後留在畫面上同一個高度
    var out = $('try-out'), old = key && out.querySelector('[data-key="' + key + '"]'), y = old ? old.getBoundingClientRect().top : null, res = S.res, p = res.sets.length ? B.pick(res, S.pick) : null, gs = group(B.report(res, { inside: true, page: true, pick: p ? S.pick : undefined, maxAlerts: Infinity })), frag = document.createDocumentFragment(); S.d = chartData(p ? S.pick : undefined); main = small = null;
    var head = el('div', 'sec-head'), h2 = el('h2', null, '結果'); head.appendChild(h2); head.appendChild(el('p', 'muted', (S.demo ? '這是模擬資料，只是示範。' : '') + '只有最下面的「摘要」可以帶走，其他都留在本機。')); frag.appendChild(head);
    gs.forEach(function (g) {
      var s = block(g.id, g.id === 'top' ? '讀到什麼：' + g.title.replace(/^線 A：/, '') : g.title);
      if (g.id === 'alerts') alertsBlock(s, g, p);
      else { var fresh = true; g.items.forEach(function (b) {
        if (b.p) s.appendChild(para(b.p));
        else if (b.table) s.appendChild(drawTable(b, b.table === 'incidents' ? { key: 'i', on: function () { return false; }, act: function (i) { return function () { zoom('i' + p.ev.incidents[i].no); $('try-b-chart').scrollIntoView({ block: 'start' }); }; } } : b.picks ? sets(b, b.table) : {}));
        else if (g.id === 'menu' || g.id === 'menuReal') { var keep = b.list.filter(function (t, i) { return i === 0 || /沒放進來比|也放進來比|「漏 n 件」|「約」|不在取捨線上/.test(t); }), rest = b.list.filter(function (t) { return keep.indexOf(t) < 0; }); s.appendChild(bullets(keep)); var c = missBox(g.id); if (c) s.appendChild(c); s.appendChild(fold(g.id, '這張表怎麼排、怎麼看', bullets(rest))); }
        else s.appendChild(bullets(b.list));
        if (b.table && b.picks && fresh) { fresh = false; s.insertBefore(el('p', 'small muted', '點一列，圖和下面的明細就換成那一組。' + (g.id === 'now' && S.res.direction !== 'low' && S.res.sets.every(function (q) { return q.id !== 'baseline' || q.real; }) ? '「新做法」是這個網站用的那一組，不是你們線上的。' : '')), s.lastChild); }
      }); }
      frag.appendChild(s); if (g.id === 'top') frag.appendChild(chartBlock(p, S.d));
    });
    if (p) frag.appendChild(promBlock(p)); frag.appendChild(summaryBlock());
    out.innerHTML = ''; out.appendChild(frag); out.hidden = false; zoom(S.d.data.incidents.some(function (q) { return 'i' + q.no === S.zoom; }) ? S.zoom : 'all');
    if (small) { if (S.look === null) S.look = 0; peek(); var on = out.querySelectorAll('#try-b-alerts tbody tr')[S.look]; if (on) { on.classList.add('on'); on.querySelector('.try-pick').setAttribute('aria-pressed', 'true'); } }
    var now = key && out.querySelector('[data-key="' + key + '"]'); if (now) { window.scrollBy(0, now.getBoundingClientRect().top - y); now.focus({ preventScroll: true }); }
  }

  /* ---------- 接線 ---------- */
  var badge = document.querySelector('.badge'), badgeText = badge.textContent;
  function route() { var here = location.hash.slice(1) === HOME; badge.textContent = here ? '工具能用，還沒驗過真實資料' : badgeText; if (here) { simTable(); if (main && S) { main.draw(); if (small) small.draw(); } } }
  window.addEventListener('hashchange', route); route();
  window.addEventListener('resize', function () { [main, small].forEach(function (c) { if (c && c.c.offsetParent) c.draw(); }); });
  if (location.protocol !== 'file:') $('try-hosted').hidden = false;
  each(document.querySelectorAll('#try-form [data-dir]'), function (b) { b.addEventListener('click', function () { setDir(b.getAttribute('data-dir')); }); });
  $('try-data').addEventListener('change', function () { readAll(this).then(function (f) { setFiles(f); }).catch(function (e) { fail(new B.BacktestError('檔案打不開：' + e.message)); }); });
  $('try-incf').addEventListener('change', function () { readAll(this).then(function (f) { if (f[0]) $('try-inc').value = f[0].text; }); });
  $('try-form').addEventListener('submit', function (e) { e.preventDefault(); run(); });
  $('try-demo').addEventListener('click', demo);
})();
