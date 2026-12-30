/* 「試：回測」那一頁。全部在瀏覽器裡算：不連網路、不存任何東西（關掉分頁就沒了）。
 * 計算和文字都來自 backtest-core.js（和命令列同一份）：頁面把 Backtest.report() 的每一塊畫出來，所以數字和提醒的話與 cli.js 一樣。
 * 這裡只管：讀檔、表單、把表排成手機看得下的樣子、圖、選哪一組、標記。
 */
(function () {
  'use strict';
  var A = window.APP, $ = A.$, E = A.E, B = window.Backtest, M = window.BacktestMulti, HOME = 'try';
  var SHOW = 20, FEW = 6, MOST = 60000; // 一次列幾筆告警；圖最多拿幾格（28 天每分鐘一點是 40,320）
  var form = { files: [], succ: [], dir: 'high', demo: false }; // files：[{ name, text }]，只在記憶體裡
  var S = null; // 這次的結果：{ res, pick, labels, simMissed, zoom, shown, look, expr, open }
  var busy = false, main = null, small = null, toRules = null; // toRules：示範時把 PromQL 捲到規則開始的地方，不要只看到開頭的說明

  /* 示範用的模擬資料，不能叫「真實」。算的和命令列同一份，只在畫到頁面上時換字；說「還沒用真實資料驗證過」的句子不換 */
  function demoWords(s) {
    if (!(S && S.demo) || s === null || s === undefined) return s;
    return String(s).replace('# 真實資料回測摘要', '# 示範資料回測摘要（模擬資料，不是真實資料）').replace(/真實事故/g, '示範事故').replace(/「真實」那幾欄/g, '「示範」那幾欄').replace(/真實：/g, '示範：').replace(/真實每件/g, '示範每件').replace(/這裡真實資料的數字/g, '這裡示範資料的數字');
  }
  function el(tag, cls, text) { return A.el(tag, cls, demoWords(text)); }
  function txt(s) { return document.createTextNode(demoWords(s)); }
  function later() { return new Promise(function (ok) { setTimeout(ok, 0); }); }
  function val(id) { return $(id).value.trim(); }
  function numOf(id, what) { var v = val(id); if ($(id).validity && $(id).validity.badInput) throw new B.BacktestError(what + '要是一個數字。'); return v === '' ? undefined : Number(v); }
  function each(list, f) { Array.prototype.forEach.call(list, f); }
  function button(text, cls, f) { var b = el('button', 'btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; if (f) b.addEventListener('click', f); return b; }
  function rich(node, s) { s.split('**').forEach(function (t, i) { if (t) node.appendChild(i % 2 ? el('b', null, t) : txt(t)); }); return node; } // 核心的 **粗體**

  /* ---------- 模擬成績表（約 2 MB）和策略比較：打開這一頁才載入，不拖慢別頁 ---------- */
  var table = null, more = document.createElement('script'); // 策略比較（backtest-strategies.js）：沒有這個檔也能算，只是少兩張表
  more.src = 'backtest-strategies.js';
  function simTable() {
    return table || (table = new Promise(function (ok) {
      var s = document.createElement('script'); s.src = 'sim-table.js'; s.onload = function () { ok(window.BacktestSim || null); }; s.onerror = function () { table = null; ok(null); }; // 沒有這個檔也能算，「模擬裡」那幾欄留空
      if (more.parentNode) document.head.appendChild(s); else { more.onload = more.onerror = function () { document.head.appendChild(s); }; document.head.appendChild(more); }
    }));
  }

  /* ---------- 表單 ---------- */
  function setDir(d) {
    form.dir = d; var low = d === 'low';
    each(document.querySelectorAll('#try-form [data-dir]'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-dir') === d ? 'true' : 'false'); });
    each(document.querySelectorAll('#try-form [data-high]'), function (n) { n.hidden = low; }); each(document.querySelectorAll('#try-form [data-low]'), function (n) { n.hidden = !low; });
    $('try-limit-g').textContent = low ? '選填' : '必填'; $('try-limit-w').textContent = low ? '低於即為異常' : '超過即為異常'; $('try-cw').textContent = low ? '低於' : '超過';
  }
  function setFiles(files, demo) {
    form.files = files; form.demo = !!demo; if (demo) form.succ = []; if (S) S.stale = true; // 換了資料，舊的標記不能沿用
    $('try-files').hidden = !files.length; $('try-files').textContent = files.map(function (f) { return f.name; }).join('、');
    shown($('try-out'), false); $('try-limits').value = ''; $('try-same').checked = false; form.units = null; form.levels = ''; var sel = $('try-series'); sel.hidden = true; sel.innerHTML = ''; fail(null); showMulti(); if (!files.length) return;
    try {
      form.list = B.listSeries(files[0].text); findUnits(files); if (form.list.length < 2 && !form.units) return;
      if (form.units && form.list[0].valueCol !== undefined) return; // CSV 長格式：一列寫一個單位，只能一起看
      var o = el('option', null, form.units ? '全部一起計算（' + form.units.length + ' 條序列）' : '資料有 ' + form.list.length + ' 條序列，選一條'); o.value = ''; sel.appendChild(o);
      form.list.forEach(function (s, i) { var p = el('option', null, '#' + s.index + ' ' + (s.label || '第 ' + (s.valueCol + 1) + ' 欄') + '（' + s.samples.toLocaleString('en-US') + ' 點）'); p.value = i; sel.appendChild(p); }); sel.hidden = false;
    } catch (e) { fail(e); }
  }
  /* 好幾條線（標籤不一樣）：預設一起看。只有一條的時候，什麼都不變 */
  function findUnits(files) {
    if (files.length < 2 && form.list.length < 2) return; var l; try { files.forEach(function (f) { if (/^\s*[{[]/.test(f.text.replace(/^\uFEFF/, ''))) f.obj = JSON.parse(f.text.replace(/^\uFEFF/, '')); }); l = M.peek(files.map(function (f) { return f.obj || f.text; })); } catch (e) { return; } // 讀不懂的，照單一條線的路去報錯
    if (l.length < 2) return; form.units = l; form.levels = M.guessLevels(l).join(','); $('try-levels').value = form.levels; showMulti();
  }
  function labelsAt(i) { var o = form.files[0].obj, l = (o.data || o).result || o; return (l[i] && l[i].metric) || {}; }
  function isMulti() { return !!form.units && val('try-series') === ''; }
  function showMulti() { $('try-multi').hidden = !isMulti(); }
  function readAll(input) { return Promise.all(Array.prototype.map.call(input.files, function (f) { return f.text().then(function (t) { return { name: f.name, text: t }; }); })); }
  function fail(e) { // 核心的錯誤已經是白話，原樣寫出來
    var p = $('try-err'); p.hidden = !e; p.textContent = !e ? '' : (e.friendly ? '無法計算：' + e.message : '程式發生錯誤，不是資料格式的問題：' + e.message) + '\n\n上面的訊息可能含有內部名稱，請留在本機。\n可攜出的只有這一句：' + M.safeError(e);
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

  function demoMany() { // 好幾個單位：2 個上層 × 3 個中間 × 2 到 3 個單位的 Queue
    if (busy) return; lock(true); progress(0, '產生模擬資料'); later().then(later).then(function () {
      var s = M.sample(E), text = JSON.stringify(s.data); $('try-form').reset(); setDir('high'); setFiles([{ name: '模擬資料：Queue，15 個單位，28 天', text: text }], true);
      $('try-levels').value = s.levels; $('try-kind').value = s.kind; $('try-limits').value = Object.keys(s.limit).map(function (k) { return k + '=' + s.limit[k]; }).join('\n'); $('try-inc').value = s.incidents; lock(false); run();
    }).catch(function (e) { lock(false); progress(null); fail(e); });
  }

  /* ---------- 算 ---------- */
  function setup() { // 表單 → 核心的選項。和 cli.js 的 one() 同樣的對法
    var low = form.dir === 'low', tz = val('try-tz'), po = { tz: tz }, k = val('try-series'), thr = numOf('try-cthr', '現行設定：門檻'), hold = numOf('try-cfor', '現行設定：持續幾分鐘');
    if (!form.files.length) throw new B.BacktestError('沒有資料檔。請選一個，或按「以模擬資料示範」。');
    if (isMulti() && !val('try-levels')) throw new B.BacktestError('資料有 ' + form.units.length + ' 條序列。請填層級（標籤名稱，由粗到細），或在選單選一條序列。');
    if (k !== '') { var s = form.list[+k]; if (s.valueCol !== undefined) { po.timeCol = 0; po.valueCol = s.valueCol; } else po.index = s.index; }
    var one0 = k !== '' && s.valueCol === undefined && form.list.length > 1; var one = form.units && k !== '' ? M.oneUnit(val('try-inc'), labelsAt(s.index), tz) : null, cut = one ? M.filesFor(form.files.map(function (f) { return f.obj || f.text; }), { index: s.index }) : null, extra = []; if (one && one.other) extra.push(M.otherNote(one.other)); if (cut && cut.skipped) extra.push(M.skipNote(cut.skipped));
    var o = { limit: numOf('try-limit', '界限'), direction: form.dir, lookbackMin: numOf('try-look', '回看時間'), incidents: isMulti() ? val('try-inc') : one ? one.list : B.parseIncidents(val('try-inc'), tz), merged: A.RS.merged.rules, previous: window.PREV_RULES, baseline: A.RS.baseline.rules };
    if (!low) { o.warn = numOf('try-warn', '警戒線'); o.kind = val('try-kind') || undefined; }
    if (low) { o.quietFor = numOf('try-qfor', '連續幾分鐘歸零'); o.quietBelow = numOf('try-qbelow', '每分鐘不超過幾筆算歸零'); if (form.succ.length && isMulti()) throw new B.BacktestError('好幾個單位一起看時，這一頁還不支援成功量檔。請在選單選一條序列，或拿掉成功量檔；要全部單位一起看，用命令列的 --levels 加 --success。'); }
    if (thr !== undefined || hold !== undefined) o.currentAlert = { thr: thr, forMin: hold };
    if (isMulti()) { var lm = val('try-limits'); Object.assign(o, { levels: val('try-levels'), limit: lm ? lm + (o.limit === undefined ? '' : '\n*=' + o.limit) : o.limit, sameLimit: $('try-same').checked, middle: !low && $('try-mid').checked ? 'max' : undefined, counts: low && $('try-counts').checked, type: val('try-type'), tz: tz, missingIsZero: low && $('try-zero').checked, page: true }); }
    return { picked: one0 ? s : null, succ: low && form.succ.length ? form.succ.map(function (f) { return f.text; }) : null, texts: cut && cut.skipped ? cut.texts : null, extra: extra, parse: po, norm: { type: val('try-type'), tz: tz, missingIsZero: low && $('try-zero').checked }, opts: o };
  }
  function lock(on) { busy = on; ['try-run', 'try-demo', 'try-demo2'].forEach(function (id) { $(id).disabled = on; }); each($('try-out').querySelectorAll('button,input'), function (b) { b.disabled = on; }); }
  function run() {
    if (busy) return Promise.resolve();
    fail(null); var q; try { q = setup(); } catch (e) { shown($('try-out'), false); fail(e); return Promise.resolve(); }
    if (isMulti()) return runMany(q); var keep = S && !S.multi && !S.stale ? S.labels : [], texts = q.texts || form.files.map(function (f) { return f.text; }), isDemo = form.demo, pins = []; lock(true); progress(0, '讀取資料');
    return later().then(function () { return simTable(); }).then(function (t) { q.opts.sim = t; q.opts.strategies = window.BacktestStrategies; return later(); })
      .then(function () { var p = B.parseMany(texts, q.parse); return later().then(function () { return p; }); })
      .then(function (p) { var s = B.normalise(p, q.norm), sl = q.succ && B.parseLike(q.succ, p, { tz: q.norm.tz }), u = sl && B.normalise(sl, q.norm); if (q.picked) { pins[0] = pinOf(p.labels, texts); if (sl) pins[1] = Object.keys(sl.labels).length ? pinOf(sl.labels, q.succ) : pins[0]; } q.opts.labels = B.parseLabels(keep, q.norm.tz); return later().then(function () { return [s, u]; }); })
      .then(function (s) { var tell = function (p) { progress(p.fraction, p.text); }; return s[1] ? B.analysePairAsync(E, s[0], s[1], null, q.opts, tell) : B.analyseAsync(E, s[0], q.opts, tell); })
      .then(function (got) { var pair = Array.isArray(got) ? got : null, res = pair ? pair[0] : got, same = expr0(isDemo); (pair || [res]).forEach(function (r) { r.notes = r.notes.concat(q.extra); }); S = { from: fileNames(), pin: pins[0], pin2: pins[1], pair: pair, at: 0,  extra: q.extra, res: res, pick: first(res), labels: keep, firstLabels: keep, kept: [], expr2: S && !S.demo && S.expr2 || '', simMissed: false, zoom: 'all', shown: res.custom ? FEW : SHOW, look: null, expr: same, open: {}, demo: isDemo }; return later(); })
      .then(function () { lock(false); progress(null); draw(); $('try-out').scrollIntoView({ block: 'start' }); })
      .catch(function (e) { lock(false); progress(null); S = null; shown($('try-out'), false); fail(e); });
  }
  /* 示範時先放一段範例查詢，PromQL 那一塊才看得到輸出。換成自己的資料就清掉 */
  var EXAMPLE = { one: 'max(demo_latency_p95_seconds)', many: 'sum by (site, subsite, unit) (demo_queue_depth)' };
  function exampleTag(lab, inp, which) { if (!S.demo) return; var t = el('span', null, '（範例查詢，請換成你們的）'), sync = function () { t.hidden = inp.value !== EXAMPLE[which]; }; lab.appendChild(t); inp.addEventListener('input', sync); sync(); } // 換成別的查詢，這幾個字就拿掉
  function expr0(isDemo, many) { return S && !!S.demo === isDemo && !!S.multi === !!many && S.expr ? S.expr : isDemo ? EXAMPLE[many ? 'many' : 'one'] : ''; }
  function fileNames() { var n = form.files.concat(form.dir === 'low' ? form.succ : []).map(function (f) { return f.name; }); return n.slice(0, 2).join('、') + (n.length > 2 ? '…（共 ' + n.length + ' 個檔）' : ''); }
  function pinOf(own, texts) { var key = function (l) { return JSON.stringify(Object.keys(l).sort().map(function (k) { return [k, l[k]]; })); }; return { labels: own, all: M.peek(texts).filter(function (l) { return key(l) !== key(own); }) }; }
  function runMany(q) {
    var texts = form.files.map(function (f) { return f.obj || f.text; }), isDemo = form.demo, old = S && S.multi ? S : {}; lock(true); progress(0, '讀取資料');
    return later().then(simTable).then(function (t) { q.opts.sim = t; q.opts.strategies = window.BacktestStrategies; return later(); }).then(function () { return M.analyseAsync(E, texts, q.opts, function (p) { progress(p.fraction, p.text); }); })
      .then(function (res) { S = { from: fileNames(), multi: true, res: res, shown: SHOW, open: {}, demo: isDemo, expr: expr0(isDemo, true), middle: old.demo ? '' : old.middle || '', pick: 'current' }; return later(); })
      .then(function () { lock(false); progress(null); drawMany(); $('try-out').scrollIntoView({ block: 'start' }); })
      .catch(function (e) { lock(false); progress(null); S = null; shown($('try-out'), false); fail(e); });
  }
  function first(res) { var ids = res.sets.map(function (s) { return s.id; }); return res.custom ? 'custom' : ids.indexOf('current') >= 0 ? 'current' : ids.indexOf('suggest') >= 0 ? 'suggest' : ids[0]; }
  function rowOf(res, tag) { return (res.menu ? res.menu.rows : []).concat(res.menuReal ? res.menuReal.rows : []).filter(function (r) { return r.tag === tag; })[0]; }
  /* 換標記，或把「模擬裡有漏抓」的放回來：規則不用重跑，菜單會重排。選好的那一組照規則找，不照代號找 */
  function redo(key) {
    if (busy) return Promise.resolve(); lock(true); var old = rowOf(S.res, S.pick), rules = old && JSON.stringify(old.rules), tier = /^[TF]\d/.test(S.pick) ? JSON.stringify(B.pick(S.res, S.pick).rules) : null; S.say = '';
    return later().then(function () { return B.relabelAsync(S.res, B.parseLabels(S.labels), { simMissed: S.simMissed }); }).then(function (res) {
      res.notes = res.notes.concat(S.extra); S.res = res; if (S.pair) { S.pair[S.at] = res; B.setPair(S.pair); }
      if (old) { var tags = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8'].filter(function (t) { var r = rowOf(res, t); return r && JSON.stringify(r.rules) === rules; }); if (tags.length) S.pick = tags[0]; else { S.pick = first(res); S.say = '候選規則集已重排，原本那一組不在表上，改看「' + B.pick(res, S.pick).name + '」。'; } }
      if (tier && JSON.stringify(B.pick(res, S.pick).rules) !== tier) S.say = '標記改變了告警次數，「' + S.pick + '」現在是另一組規則。';
      lock(false); draw(key);
    }).catch(function (e) { lock(false); draw(key); fail(e); });
  }

  /* ---------- 圖：同一個 Chart，換掉提示的說法 ---------- */
  function chartData(id) { // chartSeries → Chart 要的樣子。一格一分鐘就一個點；格子更大時，每格放最低、最高兩個點
    var c = B.chartSeries(S.res, Math.min(S.res.cx.n, MOST), id), two = c.bucketMin > 1, per = two ? c.bucketMin / 2 : 1, x = new Float64Array(c.points.length * (two ? 2 : 1)), at = function (m) { return m / per; };
    c.points.forEach(function (p, i) { if (two) { x[2 * i] = p.min === null ? NaN : p.min; x[2 * i + 1] = p.max === null ? NaN : p.max; } else x[i] = p.mean === null ? NaN : p.mean; });
    return { per: per, data: c, sc: { n: x.length, step: per * 60, t0: c.t0 + (c.tzMin - 480) * 60, limit: c.limit, meta: { unit: '', short: '序列', limitWord: S.res.direction === 'low' ? '下限' : '界限' }, series: { main: x }, // Chart 用台北時間寫刻度，所以先把時差加進去
      incidents: c.incidents.map(function (q) { return { no: q.no, onset: at(q.lookFrom), impact: q.noticed === null ? -1 : at(q.noticed), end: at(q.end) }; }) }, eps: c.alerts.map(function (a) { return { start: at(a.start), end: at(a.end), kind: a.kind }; }) };
  }
  function tipLines(i) {
    var o = this.o, sc = o.sc, t = A.timeParts(sc, i), v = sc.series.main[i], out = [t.md + ' ' + t.hm, v !== v ? '沒有資料' : '數值：' + A.fmtVal(v, '')];
    o.lanes[0].eps.forEach(function (e) { if (i >= e.start && i < e.end) out.push('告警中' + (e.kind === 'fa' ? '（沒有事故紀錄）' : '')); });
    sc.incidents.forEach(function (c) { if (i >= c.onset && i <= c.end) out.push('事故 #' + c.no + (c.impact < 0 ? '' : i < c.impact ? '：尚未發現' : '：已發現')); });
    if (i * o.per < o.from) out.push('僅作為基線，不評估'); return out;
  }
  function plot(chart, d, a, b) { chart.set({ sc: d.sc, per: d.per, from: d.data.scoreFrom, i0: Math.floor(a / d.per), i1: Math.ceil(b / d.per), lanes: [{ label: '告警', full: '此規則集', color: '--s2', eps: d.eps }] }); }
  function newChart(h, label) { var box = el('div', 'chartbox'), cv = el('canvas'), tip = el('div', 'tip'); cv.setAttribute('height', h); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', label); box.appendChild(cv); box.appendChild(tip); var c = new A.Chart(cv, tip, false); c.tipLines = tipLines; c.box = box; return c; }
  function range(d) { // 看哪一段：整段，或一件事故前後
    var c = d.data.incidents.filter(function (q) { return 'i' + q.no === S.zoom; })[0]; if (!c) return [0, d.data.minutes - 1];
    var len = (c.noticed === null ? c.end : c.noticed) - c.lookFrom, pad = Math.max(90, Math.round(len * 0.3)); return [c.lookFrom - pad, c.end + pad];
  }

  /* ---------- 規則的名字 ---------- */
  function ruleName(r) {
    switch (r.method) {
      case 'static': return r.params.thr === S.res.limit ? '靜態門檻（保底，Strategy 1）' : '靜態門檻（Strategy 1）';
      case 'ratio_base': return '偏離基線（Strategy 2）'; case 'ratio_nojump': return '偏離基線（倍數，Strategy 2）'; case 'sigma_nojump': return '偏離基線（sigma，Strategy 2）';
      case 'slope': return '趨勢斜率（Strategy 3）'; case 'floor_rise': return '低點上移（Strategy 4）';
      case 'ratio_height': return '偏離基線＋絕對高度（Strategy 5+7）';
      case 'silence_timer': return r.params.D ? '無訊號計時（你定義的時間）' : '無訊號計時（驟降或歸零用）'; case 'success_share': return '成功 ÷ 交易'; case 'low_ratio': return '低於基線（驟降或歸零用）'; case 'floor_line': case 'success_rate': return '靜態下限'; default: return E.METHODS[r.method] ? E.METHODS[r.method].name : '靜態下限';
    }
  }

  /* ---------- 把報告畫出來 ---------- */
  function block(id, title, out) { // out：可以帶走
    var s = el('section', 'card pad try-b'), h = el('h3', null, title); s.id = 'try-b-' + id; h.appendChild(el('span', 'try-tag' + (out ? ' out' : ''), out ? '可攜出' : '留在本機')); s.appendChild(h); return s;
  }
  function group(blocks) { var g = [], cur; blocks.forEach(function (b) { if (b.h) g.push(cur = { id: b.id, title: b.h, items: [] }); else cur.items.push(b); }); return g; }
  function para(s) { return rich(el('p', s.indexOf('**') === 0 ? 'rep-nt' : 'small'), s); } // 整段粗體的是提醒，放進框裡
  function bullets(l) { var u = el('ul', 'list try-l'); l.forEach(function (t) { u.appendChild(rich(el('li'), t)); }); return u; }
  function fold(id, title, node) { var d = el('details', 'more'), s = el('summary', null, title); d.open = !!S.open[id]; d.addEventListener('toggle', function () { S.open[id] = d.open; }); d.appendChild(s); d.appendChild(node); return d; }

  /* 一張表的樣子：第一欄是名字，中間是數字，其他的字放最後一格。手機上最後一格換到下一行，不用橫向捲 */
  var L = { // 數字是欄位的順序，要和 core.js、multi.js 的表一起改
    like: { label: function (r) { return r[0]; }, cols: [1, 2, 3], more: function (r) { return [r[4]]; } },
    now: { cols: [2, 4, 5, 6], more: function (r) { return [r[1], (r[3] === '—' ? '' : '對應到事故的 ' + r[3] + ' 次；') + '隨機命中約 ' + r[7] + ' 件']; } },
    menu: { cols: [2, 3, 5, 6], more: function (r) { return [r[1], '真實每件：' + r[7] + '；隨機命中 ' + r[8] + ' 件' + (r[4] ? '。模擬中誤報每 14 天 ' + r[4] + ' 次' : '')]; } },
    real: { cols: [2, 3, 4, 7], more: function (r) { return [r[1], '每件：' + r[5] + '；隨機命中 ' + r[6] + ' 件']; } },
    /* 好幾個單位一起看 */
    levels: { cols: [2, 4, 6, 7], more: function (r) { return [r[8] === '—' ? null : '對應到事故的 ' + r[3] + ' 次；隨機命中約 ' + r[8] + ' 件' + (r[9] === '—' ? '' : '；兩層都偵測到 ' + r[9]), r[1] + ' 個單位；無事故紀錄的，每個單位最少／中間／最多 ' + r[5] + ' 次']; } },
    minc: { cols: [1, 2, 3], more: function (r) { return ['和靜態門檻比：' + r[4] + '。中間層：' + r[5], r[11] + '。' + (r[10] === '1 個' ? '' : r[10] + '。') + '隨機命中機率：最細層 ' + r[8] + '、中間 ' + r[9], '最細層：' + r[6], '中間層：' + r[7]]; } },
    picks: { cols: [2, 4, 6, 7], more: function (r) { return [r[1], '每個單位最少／最多 ' + r[3] + ' 次；中間層告警 ' + r[5] + ' 次' + (r[8] === '—' ? '' : '；隨機命中 ' + r[8] + ' 件') + (r[9] ? '；突波濾除啟動 70% 以上時間的單位 ' + r[9] : '')]; } },
    units: { cols: [2, 3, 4], more: function (r) { return [r[6] === '—' ? null : '事故，' + (S.res.direction === 'low' ? S.res.levelRows[0].rows[0].name : '基線規則') + '：' + r[6] + '。靜態門檻：' + r[7], r[1] + '；最像「' + r[5].replace('，', '」，') + '；資料 ' + r[8] + '；' + r[9] + (r[10] ? '；突波濾除啟動中 ' + r[10] : '')]; } },
    together: { cols: [1, 2, 3], more: function (r) { return [null, r[5] + '；持續 ' + r[4] + ' 分鐘']; } },
    incidents: { cols: [1, 3, 4], more: function (r) { return ['和靜態門檻比：' + r[5] + '。第一次告警：' + r[2], r[6], '隨機命中機率：' + r[7]]; } },
    mfa: { cols: [2, 3, 4], more: function (r) { return [r[1], r[5]]; } },
    /* 過低：使用者自己定的時間、交易量和成功量一起看 */
    react: { cols: [1, 3, 4], more: function (r) { return [r[5] === '—' ? null : r[5], (r[2] === '—' ? '' : '對應到事故的 ' + r[2] + ' 次；') + '規則：' + r[6]]; } },
    slots: { cols: [1, 2, 3], more: function () { return []; } }, tryMins: { cols: [1, 2, 3, 4], more: function () { return []; } }, times: { cols: [1, 2], more: function (r) { return [r[4], r[3]]; } },
    cunits: { cols: [2, 4, 5], more: function (r) { return ['歷史裡，平時最長的無訊號時間／會告警：' + ['平日白天', '平日夜間', '週末'].map(function (w, i) { return w + ' ' + r[7 + i].replace('／', ' 分／') + (/／/.test(r[7 + i]) ? ' 次' : ''); }).join('、'), r[1] + (r[6] === '—' ? '' : '；' + r[6]) + '；評估的這幾天，最短 ' + r[10] + '就沒有無事故紀錄的告警']; } },
    pairWho: { cols: [], more: function (r) { return ['看起來：' + r[2], '有告警的規則：' + r[1]]; } },
    alerts: { cols: [1, 2, 4], more: function (r) { return [r[3], r[5]]; } }
  };
  L.mmenu = L.picks; L.pairRules = L.react;
  /* 各策略的比較、三級告警上限的候選。欄位順序見 flat()；好幾個單位時多兩欄：全部加總、最多的單位 */
  function realOf(t, r, k) { return r[k] === '—' ? '沒有事故紀錄' : t.head[k].split('：')[0] + '：' + t.head[k].split('：')[1].split('／').map(function (w, i) { return w + ' ' + r[k].split('／')[i]; }).join('、') + '；隨機命中 ' + r[k + 1] + ' 件'; } // k：真實事故那一欄
  function faOf(v) { var m = /（(.*)）/.exec(v); return m ? '模擬誤報：' + m[1] : ''; }
  function flat(b) { return { table: b.table + (S.multi ? 'M' : ''), title: b.table === 'strat' ? '各策略在這份資料上的結果' : '三級告警上限的候選', picks: b.picks, head: [b.table === 'strat' ? '策略' : '級別'].concat(b.head.slice(2)), rows: b.rows.map(function (r) { return [(r[0] === '—' ? '' : r[0] + ' ') + r[1].replace(/\*\*/g, '')].concat(r.slice(2)); }) }; }
  /* ---------- 結論、三級告警上限、各策略：先看結論，數字在中間，細的收起來。數字都來自 res.strategies，和命令列印的是同一份 ---------- */
  var f1 = B.parts.f1, BS = function () { return S.res.stratBy || S.res.st.by; }, REASON = { far: '和模擬差太遠，不排名', none: '沒有一組全部符合', version: '版本不同，不能比', same: '沒有比基線規則多', noise: '差距在雜訊範圍內', seeds: '不是三批種子都過', regimes: '不是每一種情境都過' };
  function whole(v) { return Number.isInteger(v) ? String(v) : f1(v); }
  function chip(text, cls) { return el('span', 'try-chip' + (cls ? ' ' + cls : ''), text); }
  function detail(id, title, nodes) { var d = fold(id, title, el('div')); d.className = 'try-d'; nodes.forEach(function (n) { if (n) d.lastChild.appendChild(n); }); return d; }
  function bar(q) { var w = el('span', 'try-bar'), i = el('i'); w.setAttribute('aria-hidden', 'true'); i.style.width = Math.max(0, Math.min(100, q.early / q.n * 100)).toFixed(1) + '%'; w.appendChild(i); return w; } // 只是幫忙看長短，旁邊一定有數字
  function move(from, to) { return to === null ? from : from + ' → ' + to; } // 基線規則 → 候選；維持的只有一個數字
  function simOf(r, k) { return r.sim ? f1(r.sim[k]) : '—'; }
  function earlyOf(a, b) { return a.sim ? move(whole(a.sim.early), b && whole(b.sim.early)) + '／' + a.sim.n : '—'; }
  function goTo(id) { var n = $(id); if (!n) return; n.scrollIntoView({ block: 'start' }); n.setAttribute('tabindex', '-1'); n.focus({ preventScroll: true }); }
  function partOf(t, id) { var p = t.parts.filter(function (q) { return q[0] === id; })[0]; return p ? p[1] : ''; }
  /* 小卡上的字：維持的寫原因；列出來的，好處和代價都寫。基線規則自己超過上限的也要寫，不然「≤ 1 次，基線規則不變」會被看成「有做到 ≤ 1 次」 */
  function cardLines(t, a) {
    var b = t.best, l = [], over = partOf(t, 'over'); if (t.keep) l.push(REASON[t.reason]); else {
      l.push('模擬提前 ' + earlyOf(a, b)); if (t.noticed) l.push('多提前的 ' + whole(t.gain) + ' 件' + (t.noticed >= t.gain - 1e-6 ? '，' : '裡，至少 ' + whole(t.noticed) + ' 件') + (S.multi ? '在模擬的基線規則裡會 notify' : '基線規則已經會 notify'));
      l.push('代價：這份資料無事故紀錄的告警 ' + move(f1(a.per), f1(b.per)) + '；模擬誤報（三批最高）' + move(simOf(a, 'top'), simOf(b, 'top')) + (S.multi ? '，最差的情境 ' + move(simOf(a, 'worst'), simOf(b, 'worst')) : '')); if (b.early < a.early) l.push('真實事故提前偵測變少：' + move(a.early, b.early) + ' 件'); if (partOf(t, 'silent')) l.push(partOf(t, 'silent')); }
    if (over) l.push(over); return l;
  }
  var LEGEND = '基線＝本專案的基線規則；底色＝目前檢視的那一列';
  /* 最上面那一塊。每張小卡跳到三級表的那一列 */
  function nowBlock() {
    var st = S.res.strategies; if (!st) return null; var s = block('now2', '結論'), a = st.refs[0], g = el('div', 'try-tiers'), foot = el('p', 'try-foot');
    s.appendChild(rich(el('p', 'small'), '**基線規則**：' + (S.multi ? '每 14 天 ' : '這份資料每 14 天有 ') + f1(a.per) + ' 次無事故紀錄的告警' + (S.multi ? '（' + st.units + ' 個單位平均，合計 ' + f1(a.total) + ' 次）' : '') + (st.n ? '，真實事故提前偵測 ' + a.early + '/' + st.n + ' 件。' : '。沒有事故紀錄。')));
    st.tiers.forEach(function (t) {
      var b = el('button', 'try-tier' + (t.keep ? ' here' : '')), top = el('span', 'try-tier-h'); b.type = 'button'; top.appendChild(el('b', null, t.name)); top.appendChild(el('span', null, '≤ ' + (+t.budget) + ' 次')); top.appendChild(t.keep ? chip(BS().KEPT, 'here') : chip('要你決定', 'ask')); b.appendChild(top);
      b.appendChild(el('strong', null, t.keep ? BS().keepWord(t) : t.best.names.join('＋'))); cardLines(t, a).forEach(function (x) { b.appendChild(el('small', null, x)); }); b.addEventListener('click', function () { goTo('try-tier-' + t.code); }); g.appendChild(b);
    }); s.appendChild(g); foot.appendChild(el('b', null, '不是建議採用。先影子上線，由人決定。')); foot.appendChild(txt(' 上限是每 14 天無事故紀錄的告警次數。這裡只比基線規則和候選，沒有和你們現在線上的告警比。'));
    if (st.reminders.length) { var r = el('button', 'try-pick', '先看 ' + st.reminders.length + ' 則提醒'); r.type = 'button'; r.addEventListener('click', function () { goTo('try-rem'); }); foot.appendChild(r); } s.appendChild(foot); return s;
  }
  /* 兩張表的骨架：一列一個 tr；每一格帶著欄名，手機上欄名寫在數字上面 */
  function frame(t, cls, heads) { var w = el('div', 'tablewrap'), tb = el('table', 'ut try-t ' + cls + (S.multi ? '' : ' sel')), tr = el('tr'), th = el('thead'), body = el('tbody'); heads.forEach(function (h, i) { var c = el('th', h === '備註和規則' ? 'd' : i > (cls === 'tiers' ? 1 : 0) ? 'n' : null, h); c.scope = 'col'; tr.appendChild(c); }); th.appendChild(tr); tb.appendChild(th); tb.appendChild(body); tb.setAttribute('aria-label', demoWords(t.title)); w.appendChild(tb); return { box: w, body: body, heads: heads }; }
  function cell(lines, head) { var d = el('td', 'n'); if (head) d.setAttribute('data-l', demoWords(head)); lines.forEach(function (x, i) { if (x) d.appendChild(typeof x === 'string' ? el(i ? 'small' : 'span', null, x) : x); }); return d; }
  function nameCell(row, text, i, o, pick) { // 可以點的（單條序列）：點了換成看那一組
    var h = el('th'); h.scope = 'row'; if (!o.act || !pick) { h.appendChild(document.createTextNode(text)); return h; }
    var act = o.act(i), b = el('button', 'try-pick', text), on = o.on(i); b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.dataset.key = o.key + i; h.appendChild(b); if (on) row.className += ' on'; row.className += ' tap'; row.addEventListener('click', function (e) { if (busy || (e.target.closest('button,details') && e.target !== b)) return; act('' + o.key + i); }); return h;
  }
  function realLines(a, b) { var one = function (r) { return [r.early, r.caught - r.early, r.lit, r.silent]; }, x = one(a), y = b && one(b); return ['提前', '有告警、不算提前', '更早已在告警', '未告警'].map(function (w, i) { return w + ' ' + move(x[i], y ? y[i] : null); }); }
  function tierTable(t, o) {
    var st = S.res.strategies, a = st.refs[0], many = !!S.multi, heads = ['級別', '結果', '模擬提前', '無事故紀錄的告警' + (many ? '（平均）' : ''), '模擬誤報（三批最高）'].concat(many ? ['最多的單位／最差的情境'] : [], ['真實事故']), f = frame(t, 'tiers', heads), k = many ? 8 : 6;
    st.tiers.forEach(function (q, i) {
      var r = t.rows[i], b = q.keep ? null : q.best, x = b || a, row = el('tr', 'try-r'), under = el('tr', 'try-u'), d = el('td'), show = q.keep ? [q.reason, 'over'] : ['silent', 'ask', 'gain', 'over'], part = function (inside) { return q.parts.filter(function (p) { return (show.indexOf(p[0]) >= 0) === inside; }).map(function (p) { return p[1] + '。'; }); }, notes = st.remarksOf(q), adopted = notes.filter(function (n) { return n.length > 30; });
      row.id = 'try-tier-' + q.code; row.appendChild(nameCell(row, q.code + ' ' + q.name + ' ≤ ' + (+q.budget) + ' 次', i, o, t.picks && t.picks[i])); var res = el('td', 'try-res'); res.setAttribute('data-l', heads[1]); res.appendChild(el('b', null, q.keep ? BS().keepWord(q) : r[1].replace(/\*\*/g, ''))); if (q.keep) { res.className += ' here'; res.appendChild(chip(BS().KEPT, 'here')); } else res.appendChild(chip('要你決定', 'ask')); row.appendChild(res);
      row.appendChild(cell([earlyOf(a, b), x.sim ? bar(x.sim) : null, x.sim ? r[k - 2] : null], heads[2])); row.appendChild(cell([move(f1(a.per), b && f1(b.per))], heads[3])); row.appendChild(cell([move(simOf(a, 'top'), b && simOf(b, 'top'))], heads[4]));
      if (many) row.appendChild(cell([move(BS().worstOf(a), b && BS().worstOf(b)), x.sim ? '情境：' + move(simOf(a, 'worst'), b && simOf(b, 'worst')) + '（' + x.sim.worstIn + '，' + x.sim.worstUnits + ' 個單位）' : null], heads[5]));
      row.appendChild(st.n ? cell([el('span', 'try-real')].map(function (w) { realLines(a, b).forEach(function (v) { w.appendChild(el('span', null, v)); }); return w; }), '真實事故（共 ' + st.n + ' 件）') : cell(['沒有事故紀錄'], '真實事故')); f.body.appendChild(row);
      d.colSpan = heads.length; if (row.classList.contains('on')) under.className += ' on'; var say = el('p', 'try-say'); part(true).forEach(function (v, z) { say.appendChild(el(/^要你決定|^有 \d+ 件真實/.test(v) ? 'b' : 'span', null, v)); }); if (say.firstChild) d.appendChild(say);
      var line = el('div', 'try-line'); notes.filter(function (n) { return n.length <= 30; }).forEach(function (n) { line.appendChild(chip(n)); });
      line.appendChild(detail('tier' + q.code, '看細節', [el('p', null, r[0].replace(/^T\d /, '')), adopted.length ? el('p', null, adopted.join('、')) : null, part(false).length ? el('p', null, part(false).join('')) : null, el('p', null, r[2] + '。' + (many ? '全部單位加總 ' + r[4] + ' 次。' : '') + realOf(t, r, k)), x.sim ? el('p', null, t.head[k - 1] + '（調校種子）：' + r[k - 1]) : null])); d.appendChild(line); under.appendChild(d); f.body.appendChild(under);
    }); return f.box;
  }
  /* 各策略：現行、對照組固定在最上面，其他照代號，不照分數排。先只放三級表列出來的，其他按一下才出來 */
  function stratTable(t, o) {
    var st = S.res.strategies, all = st.refs.concat(st.families), many = !!S.multi, cols = many ? [2, 4, 5, 7] : [2, 3, 5], k = many ? 8 : 6, f = frame(t, 'strat' + (many ? 'M' : '') + ' n' + cols.length, [t.head[0]].concat(cols.map(function (c) { return t.head[c] + (c === k - 1 ? '（調校那批）' : ''); }), ['備註和規則'])), listed = [], hide = [], w = el('div', 'try-more');
    st.tiers.forEach(function (q) { if (!q.keep) listed = listed.concat(q.best.families); });
    all.forEach(function (q, i) {
      var r = t.rows[i], row = el('tr'), d = el('td', 'd'), rem = el('div', 'try-line'), long = []; if (q.id === 'adopted') row.className = 'here'; var name = nameCell(row, r[0], i, o, t.picks && t.picks[i]); if (q.id === 'adopted') name.appendChild(chip('基線', 'here')); row.appendChild(name);
      cols.forEach(function (c) { row.appendChild(cell([String(r[c]).replace(/（一般.*）/, ''), c === k - 3 && q.sim ? bar(q.sim) : null], f.heads[cols.indexOf(c) + 1])); });
      if (q.left) d.appendChild(el('span', null, r[r.length - 1])); else { q.remarks.forEach(function (n) { if (n.length > 30) long.push(n); else rem.appendChild(chip(n)); }); long.forEach(function (n) { d.appendChild(el('span', null, n)); }); d.appendChild(rem); rem.appendChild(detail('rule' + i, '規則', [el('small', null, r[1] + '。' + (many ? '全部單位加總 ' + r[3] + ' 次。' : '') + '模擬中漏報 ' + r[k - 2] + ' 件。' + faOf(r[k - 1]) + '。' + realOf(t, r, k))])); }
      row.appendChild(d); if (i >= st.refs.length && listed.indexOf(q.family) < 0 && !(o.on && o.on(i))) hide.push(row); f.body.appendChild(row);
    });
    var n = st.families.length, b = button('', null, function () { S.allStrat = !S.allStrat; turn(); say.textContent = S.allStrat ? '已顯示全部 ' + n + ' 種策略。' : '已收起，剩 ' + (n - hide.length) + ' 種策略。'; }), say = el('span', 'small muted'); b.id = 'try-all'; f.box.id = 'try-strat-t'; b.setAttribute('aria-controls', 'try-strat-t'); say.setAttribute('role', 'status');
    function turn() { hide.forEach(function (r) { r.hidden = !S.allStrat; }); b.textContent = S.allStrat ? '收起其他策略' : '顯示全部 ' + n + ' 種策略'; b.setAttribute('aria-expanded', S.allStrat ? 'true' : 'false'); }
    turn(); if (o.act) w.appendChild(el('p', 'small', LEGEND)); w.appendChild(f.box); w.appendChild(el('p', 'small', '告警較少的不一定列進三級表：要三批模擬種子都多提前超過 ' + st.margin.incidents + ' 件。三級表的誤報取三批最高的。')); if (hide.length) { var p = el('p', 'try-foot'); p.appendChild(b); p.appendChild(say); w.appendChild(p); } return w;
  }
  function stratCard(s, id, items, o) { // 兩種模式共用
    var keep = items.filter(function (b) { return b.p && b.p.indexOf('**「沒有更好的候選') === 0; }), why = items.filter(function (b) { return b.why; }).map(function (b) { return b.p; }); // 結論那一塊已經寫了，這裡收進「怎麼挑出來的」
    items.forEach(function (b) { var t; if (keep.indexOf(b) >= 0 || b.why) return;
      if (b.p) s.appendChild(para(b.p)); else if (isStrat(b)) { t = flat(b); if (id === 'suggest') s.appendChild(el('p', 'small', '上限是每 14 天幾次。' + (S.multi ? '這份資料和模擬誤報，每個單位平均都要在上限以內；最多的單位、最差的情境，都要在上限的 3 倍以內。' : '這份資料和模擬誤報，都要在上限以內。') + '箭頭是「基線規則 → 候選」。' + (S.multi ? '' : LEGEND + '。'))); s.appendChild((id === 'strat' ? stratTable : tierTable)(t, o(t, b.table))); }
      else if (b.remind) { t = reminders(b.list); t.id = 'try-rem'; s.appendChild(t); } else s.appendChild(fold(id, id === 'strat' ? '怎麼讀這張表' : '怎麼挑出來的', bullets(keep.map(function (q) { return q.p; }).concat(why, b.list))));
    });
  }
  function isStrat(b) { return /^(strat|suggest)M?$/.test(b.table); }
  function reminders(l) { var w = el('div', 'try-rem'); w.appendChild(el('b', null, '看之前先注意')); w.appendChild(bullets(l.map(function (t) { return t.replace(/\*\*/g, ''); }))); return w; }
  function drawTable(t, o) { // o：{ act 每一列第一格按了做什麼, on 哪一列是選中的, key, after 每一列最後再加的東西, most }
    var isMenu = t.table === 'menu' || t.table === 'menuReal', kind = isMenu ? t.head.length === 9 ? 'menu' : 'real' : t.table, f = L[kind], cols = f.cols.filter(function (c) { return c < t.head.length; }), tb = el('table', 'ut try-t n' + cols.length + ' ' + kind), th = el('thead'), tr = el('tr'), body = el('tbody');
    [0].concat(cols).forEach(function (c) { var h = el('th', c ? 'n' : null, t.head[c]); h.scope = 'col'; tr.appendChild(h); }); var hm = el('th', 'd', t.table === 'like' ? '意思' : /^(react|pairRules)$/.test(t.table) ? '每一件：什麼時候告警' : t.table === 'pairWho' ? '看起來；有告警的規則' : t.table === 'times' ? '對到什麼、時段' : '規則和細節'); hm.scope = 'col'; var bare = /^(slots|tryMins)$/.test(t.table); if (!bare) tr.appendChild(hm); th.appendChild(tr); tb.appendChild(th); tb.setAttribute('aria-label', demoWords(t.title));
    t.rows.slice(0, o.most || t.rows.length).forEach(function (r, i) {
      var row = el('tr'), h = el('th'), act = o.act && (!t.picks || t.picks[i]) ? o.act(i) : null; h.scope = 'row';
      if (act) { var on = o.on(i), b = el('button', 'try-pick', String(r[0]).replace(/\*\*/g, '')); b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.dataset.key = o.key + i; h.appendChild(b); if (on) row.className = 'on'; row.classList.add('tap'); row.addEventListener('click', function (e) { if (busy || (e.target.closest('button,details') && e.target !== b)) return; act('' + o.key + i); }); }
      else rich(h, String(r[0])); row.appendChild(h);
      cols.forEach(function (c) { var m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d)$/.exec(r[c]), n = el('td', 'n', m ? null : r[c]); if (m) { n.appendChild(el('span', 'nb', m[1])); n.appendChild(document.createTextNode(' ')); n.appendChild(el('span', 'nb', m[2])); } row.appendChild(n); }); // 日期和時間各自不斷行
      var d = el('td', 'd'); f.more.call(t, t.rows[i]).forEach(function (s, k) { if (s) d.appendChild(kind === 'now' && !k ? detail('now' + i, '規則', [el('span', null, s)]) : el(k ? 'small' : 'span', null, s)); }); if (o.after) d.appendChild(o.after(i)); if (!bare) row.appendChild(d); body.appendChild(row);
    }); tb.appendChild(body); var w = el('div', 'tablewrap'); w.appendChild(tb); return w;
  }

  /* 自己定了時間的話，第一句就回答它；再說一次這是用誰的資料算的 */
  function isSay(b) { return b.p && /^\*\*(交易量：|成功量：)?你定的 \d+ 分鐘/.test(b.p); }
  function answer(head, bs) { if (!S.demo && S.from) head.appendChild(el('p', 'small', '這是用你匯入的資料算的：' + S.from + '。')); bs.filter(isSay).forEach(function (b) { head.appendChild(para(b.p)); }); }
  /* 交易量、成功量一起看：最上面一塊是對照，下面一次看一條 */
  function pairBlock() {
    var g = group(B.parts.pairBlocks(S.pair, { inside: true }))[0], s = block('pair', '交易量和成功量：哪一條規則偵測到哪一件'), tabs = el('div', 'tabs scroll'), l = [].concat.apply([], g.items.map(function (b) { return b.list || []; })), loud = function (t) { return t.indexOf('**弱點') === 0; };
    g.items.forEach(function (b) { if (b.table) { b.title = g.title; s.appendChild(drawTable(b, {})); } else if (b.p && !isSay(b)) s.appendChild(b.p === B.parts.SENT0 ? el('p', 'small', b.p) : para(b.p)); }); s.appendChild(bullets(l.filter(loud))); s.appendChild(fold('pair', '怎麼讀這兩張表', bullets(l.filter(function (t) { return !loud(t); }))));
    s.appendChild(el('p', 'small muted', '下面一次看一條，要看哪一條：')); tabs.id = 'try-pair-tabs'; tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', '下面看哪一條'); ['交易量', '成功量', '成功 ÷ 交易'].forEach(function (w, i) { var b = button(w, null, function () { if (busy || S.at === i) return; S.kept[S.at] = { labels: S.labels, pick: S.pick }; var k = S.kept[i] || { labels: S.firstLabels, pick: first(S.pair[i]) }; S.at = i; S.res = S.pair[i]; S.labels = k.labels; S.pick = k.pick; S.zoom = 'all'; S.shown = S.res.custom ? FEW : SHOW; S.look = null; S.say = ''; draw('pair' + i); }); b.dataset.key = 'pair' + i; b.setAttribute('aria-pressed', S.at === i ? 'true' : 'false'); tabs.appendChild(b); }); s.appendChild(tabs); return s;
  }

  function choose(id, key) { S.pick = id; S.shown = S.res.custom ? FEW : SHOW; S.look = null; S.say = ''; draw(key); }
  function sets(t, key) { return { key: key, act: function (i) { return function (k) { choose(t.picks[i], k); }; }, on: function (i) { return t.picks[i] === S.pick; } }; }

  function chartBlock(p, d) {
    var s = block('chart', p ? '目前檢視：' + p.name : '資料'); if (S.say) s.appendChild(el('p', 'rep-nt', S.say));
    if (p) { var u = el('ul', 'list try-l'); p.rules.forEach(function (r) { var li = el('li'); li.appendChild(el('b', null, ruleName(r))); li.appendChild(document.createTextNode('：' + B.sayRule(r) + (E.tierOf(r) === 'notify' ? '（僅 notify，不計入下方）' : ''))); u.appendChild(li); }); s.appendChild(u); }
    if (d.data.incidents.length) { var z = el('div', 'tabs scroll'); z.setAttribute('role', 'group'); z.setAttribute('aria-label', '檢視區間'); [['all', '全部']].concat(d.data.incidents.map(function (q) { return ['i' + q.no, '事故 #' + q.no]; })).forEach(function (q) { var b = button(q[1], null, function () { zoom(q[0]); }); b.dataset.zoom = q[0]; b.setAttribute('aria-pressed', S.zoom === q[0] ? 'true' : 'false'); z.appendChild(b); }); s.appendChild(z); }
    main = newChart(window.matchMedia('(max-width:820px)').matches ? 210 : 300, '序列、界限、事故和告警'); s.appendChild(main.box);
    var g = el('div', 'legend'); g.innerHTML = '<span><i class="lg-line"></i>匯入的資料</span>' + (S.res.limit ? '<span><i class="lg-lim"></i>' + (S.res.direction === 'low' ? '下限' : '界限') + '</span>' : '') + '<span><i class="lg-band"></i>事故：回看起點到結束</span><span><i class="lg-imp"></i>發現的時間</span><span><i class="lanekey" style="background:var(--s2)"></i>告警，對應到事故</span><span><i class="lanekey" style="border:1.5px solid var(--s2)"></i>告警，沒有事故紀錄</span>'; s.appendChild(g); return s;
  }
  function zoom(k) { S.zoom = k; each(document.querySelectorAll('#try-out [data-zoom]'), function (b) { b.setAttribute('aria-pressed', b.dataset.zoom === k ? 'true' : 'false'); }); var r = range(S.d); plot(main, S.d, r[0], r[1]); }

  /* 沒有事故紀錄的告警：看圖、標記 */
  function alertsBlock(s, g, p) {
    var a = p.ev.alerts, t0 = S.res.cx.s.t0, per = p.ev; g.items.forEach(function (b) {
      if (!b.table) { s.appendChild(b.list ? bullets(b.list) : para(b.p)); return; }
      s.appendChild(el('p', 'try-count', '計為誤報 ' + per.fa + ' 次，每 14 天 ' + per.per14d.toFixed(1) + ' 次。確認非事故 ' + per.confirmedFine + '、確認有問題 ' + per.foundProblem + '、未標記 ' + per.unlabelled + '。'));
      small = newChart(130, '選取的告警前後'); var cap = el('p', 'small muted'); s.appendChild(cap); s.appendChild(small.box); small.cap = cap;
      var most = Math.min(a.length, S.shown), look = function (i) { S.look = i; peek(); };
      s.appendChild(drawTable(b, { key: 'a', most: most, on: function (i) { return S.look === i; }, act: function (i) { return function () { look(i); each(s.querySelectorAll('tbody tr'), function (r, k) { r.classList.toggle('on', k === i); r.querySelector('.try-pick').setAttribute('aria-pressed', k === i ? 'true' : 'false'); }); }; },
        after: function (i) { var x = a[i], w = el('div', 'try-lab'); [['fine', '非事故'], ['problem', '有問題']].forEach(function (q) { var n = button(q[1], null, function () { mark(x, q[0], i, t0); }); n.dataset.key = 'l' + i + q[0]; n.setAttribute('aria-pressed', x.label === q[0] ? 'true' : 'false'); w.appendChild(n); }); return w; } }));
      if (a.length > most) s.appendChild(button('還有 ' + (a.length - most) + ' 次，再列出 ' + Math.min(SHOW, a.length - most) + ' 次', null, function () { S.shown += SHOW; draw('a' + (most - 1)); }));
      s.appendChild(el('p', 'small muted', '「有問題」不再計為誤報，但也不計入偵測率。要計入，請寫進「過去的事故」再重新計算。關閉分頁後，標記會消失。'));
    });
  }
  function peek() { if (!small) return; var a = B.pick(S.res, S.pick).ev.alerts[S.look], m = a.start.minute, pad = Math.max(180, a.durationMin); small.cap.textContent = '第 ' + (S.look + 1) + ' 次：' + a.start.local + ' 開始，持續 ' + a.durationMin + ' 分鐘。點選其他列可切換。'; plot(small, S.d, Math.max(0, m - pad), Math.min(S.d.data.minutes - 1, m + a.durationMin + pad)); }
  function mark(x, label, i, t0) { // 再按一次就取消。和這一次重疊的舊標記先拿掉
    var a = t0 + x.start.minute * 60, b = a + x.durationMin * 60, off = x.label === label;
    S.labels = S.labels.filter(function (l) { return !(l.start < b && l.end >= a); }); if (!off) S.labels.push({ start: a, end: b, label: label }); S.look = i; redo('l' + i + label);
  }

  /* 現行的規則照原樣寫；細看的別組，名字帶著代號、severity 是 shadow、標頭寫明是候選 */
  function promText(res, id, make) { var P = B.parts, own = P.isAdopted(res, id), q = make(own ? {} : { tag: P.pickTag(id), severity: 'shadow' }); return { notes: q.notes, text: (own ? '# 序列 A\n' + P.pageHead(res, '', true) : P.headOf(res, id)) + q.notes.map(function (n) { return '# ' + n + '\n'; }).join('') + q.yaml }; }
  function loudNote(n) { var P = B.parts; return n === P.PINNOTE || n === P.PINNED || n === P.RAWNOTE; } // 這幾則一定要看到，不收起來
  var PROMSAY = '輸入後才會產生內容。基線規則以外的，都只記錄（shadow），不是建議採用。這一頁不能加 --tag，要加的話用命令列。語法已檢查；這一份沒有在 Prometheus 上執行過。';
  function promBlock(p) {
    var s = block('promql', 'PromQL（' + p.name + '）'), f = el('div', 'field'), lab = el('label', null, '指標或查詢，結果須剛好一條序列'), inp = el('input'), say = el('ul', 'list try-l'), pre = el('pre'), cp = button('複製 PromQL', null, function () { A.copyText(cp, pre.textContent); });
    inp.type = 'text'; inp.id = 'try-expr'; inp.placeholder = 'sum(queue_depth{app="x"})'; inp.spellcheck = false; inp.setAttribute('autocomplete', 'off'); inp.value = S.expr; lab.htmlFor = 'try-expr'; exampleTag(lab, inp, 'one'); f.appendChild(lab); f.appendChild(inp); s.appendChild(f);
    if (S.res.kind === 'success') { lab.textContent = '交易量的查詢，結果須剛好一條序列'; var f2 = el('div', 'field'), l2 = el('label', null, '成功量的查詢，標籤要和交易量一樣'), i2 = el('input'); i2.type = 'text'; i2.id = 'try-expr2'; i2.spellcheck = false; i2.setAttribute('autocomplete', 'off'); i2.value = S.expr2 || ''; l2.htmlFor = i2.id; f2.appendChild(l2); f2.appendChild(i2); s.appendChild(f2); i2.addEventListener('input', function () { S.expr2 = i2.value; fill(); }); } s.appendChild(say); s.appendChild(pre); var more2 = el('ul', 'list try-l'), box = el('div', 'try-more'); box.appendChild(more2); box.appendChild(el('p', 'small muted', PROMSAY));
    function fill() { S.expr = inp.value; say.innerHTML = ''; more2.innerHTML = ''; pre.hidden = cp.hidden = true; if (!S.expr.trim() || (S.res.kind === 'success' && !(S.expr2 || '').trim())) return; try { var q = promText(S.res, p.id, function (o) { return B.promql(S.res, p.rules, S.expr, Object.assign({ success: S.expr2, pin: S.at === 1 ? S.pin2 : S.pin, successPin: S.pin2 }, S.at === 1 ? { tag: 'Succ' + (o.tag || ''), severity: o.severity } : o)); }); q.notes.forEach(function (n) { (loudNote(n) ? say : more2).appendChild(el('li', null, n)); }); pre.textContent = q.text; pre.hidden = cp.hidden = false; } catch (e) { say.appendChild(el('li', null, e.message)); } }
    pre.className = 'try-pre' + (S.demo ? ' try-pre-p' : ''); inp.addEventListener('input', fill); fill();
    var row = el('div', 'try-pf'); row.appendChild(cp); row.appendChild(fold('prom', '規則檔的說明', box)); s.appendChild(row); toRules = function () { var line = pre.textContent.slice(0, Math.max(0, pre.textContent.indexOf('- alert:'))).split('\n').length - 2, all = pre.textContent.split('\n').length; if (S.demo) pre.scrollTop = Math.floor(pre.scrollHeight * line / all); }; return s;
  }
  function summaryBlock() {
    var s = block('summary', '摘要', true), md = demoWords(S.multi ? M.summary(S.res).markdown : B.summary(S.pair || S.res, S.pair ? S.pair.map(function (r, i) { return i === S.at ? S.pick : S.kept[i] && S.kept[i].pick; }) : [S.pick]).markdown), pre = el('pre', 'try-pre' + (S.demo && !S.multi ? ' try-pre-s' : ''), md), w = el('div', 'tabs'), cp = button('複製摘要', null, function () { A.copyText(cp, md); });
    s.appendChild(el('p', 'small', '只有數字和規則，沒有指標名稱、標籤、日期、原始數值。攜出前請再檢查一次。')); s.appendChild(pre); w.appendChild(cp);
    w.appendChild(button('下載 summary.md', null, function () { var u = URL.createObjectURL(new Blob([md], { type: 'text/markdown' })), a = el('a'); a.href = u; a.download = 'summary.md'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000); })); s.appendChild(w); return s;
  }
  /* ---------- 好幾個單位一起看：先總覽，細節都收起來 ---------- */
  function shown(out, on) { if (out.hidden === on) $('try-stages').open = !on; out.hidden = !on; } // 三段驗證那一塊：有結果就收成一行，沒有結果就打開。自己打開的，重畫時不動
  function drawMany() {
    var out = $('try-out'), res = S.res, gs = group(M.report(res, { inside: true, page: true, maxAlerts: Infinity })), by = {}, frag = document.createDocumentFragment(); main = small = null; gs.forEach(function (g) { by[g.id] = g; });
    var head = el('div', 'sec-head'); head.appendChild(el('h2', null, '結果：' + by.top.title)); head.appendChild(el('p', 'muted', (S.demo ? '這是模擬資料，僅供示範。' : '') + '只有頁尾的「摘要」可攜出，其他都留在本機。')); answer(head, by.top.items); frag.appendChild(head); var now = nowBlock(); if (now) frag.appendChild(now);
    var tableOf = function (g, more) { var t = g.items.filter(function (b) { return b.table; })[0]; t.title = g.title; return drawTable(t, more || {}); }, list = function (g) { return [].concat.apply([], g.items.map(function (b) { return b.list || []; })); }, loud = function (t) { return t.indexOf('**') === 0; };
    var s = block('levels', by.levels.title), notes = list(by.top), l = list(by.levels), n = res.levelRows.length; notes.filter(loud).forEach(function (t) { s.appendChild(para(t)); }); s.appendChild(tableOf(by.levels)); var bad = l.slice(0, n).filter(function (t) { return t.indexOf('沒有一個雜訊大到') < 0; }), fine = l.slice(0, n).filter(function (t) { return bad.indexOf(t) < 0; }); if (bad.length) s.appendChild(bullets(bad)); var ps = by.levels.items.filter(function (b) { return b.p; }).map(function (b) { return b.p; }); s.appendChild(fold('how', '計算方式與讀取結果', bullets(ps.filter(function (t) { return !loud(t); }).concat(fine, l.slice(n), notes.filter(function (t) { return !loud(t); }))))); ps.filter(loud).forEach(function (t) { s.appendChild(para(t)); }); frag.appendChild(s);
    if (by.incidents) { s = block('incidents', by.incidents.title); var inc = list(by.incidents), said = function (t) { return /page 用最細層|^\*\*.*比，\d+ 件裡：|^\*\*事故 #/.test(t); }; s.appendChild(tableOf(by.incidents)); s.appendChild(bullets(inc.filter(said))); s.appendChild(fold('minc', '怎麼讀這張表', bullets(inc.filter(function (t) { return !said(t); })))); frag.appendChild(s); }
    if (by.custom) { s = block('custom', by.custom.title); by.custom.items.forEach(function (b) { if (b.p) s.appendChild(para(b.p)); else if (b.table) { b.title = by.custom.title; s.appendChild(drawTable(b, {})); } }); s.appendChild(fold('custom', '怎麼讀這兩張表', bullets(list(by.custom)))); frag.appendChild(s); }
    if (by.picks) { s = block('picks', by.picks.title); var pk = el('div', 'try-more'), tip = by.picks.items.filter(function (b) { return b.p && b.p.indexOf('**挑候選看') === 0; })[0]; if (tip) pk.appendChild(el('p', 'small', tip.p.split('**')[2])); pk.appendChild(tableOf(by.picks)); pk.appendChild(bullets(list(by.picks))); s.appendChild(bullets((tip ? ['**' + tip.p.split('**')[1] + '**'] : []).concat(by.picks.items.filter(function (b) { return b.table; })[0].rows.map(function (r) { return '**' + r[0].replace(/\*\*/g, '') + '**：無事故紀錄的告警共 ' + r[2] + ' 次（每 14 天），真實事故提前偵測 ' + r[7] + (r[8] === '—' ? '' : '，隨機命中 ' + r[8] + ' 件'); })))); s.appendChild(fold('picks', '看這張表和說明', pk)); frag.appendChild(s); }
    ['strat', 'suggest'].forEach(function (id) { if (!by[id]) return; s = block(id, by[id].title); stratCard(s, id, by[id].items, function () { return {}; }); frag.appendChild(s); });
    s = block('more', '細節'); var box = function (id, title, nodes) { var w = el('div', 'try-more'); nodes.forEach(function (q) { if (q) w.appendChild(q); }); s.appendChild(fold(id, title, w)); };
    if (by.menu) box('menu', by.menu.title, [tableOf(by.menu)].concat(by.menu.items.filter(function (b) { return b.p; }).map(function (b) { return para(b.p); }), [bullets(list(by.menu))]));
    box('units', '每個單位（' + (res.units.length + res.mids.length) + ' 個）', [tableOf(by.units)]); var a = res.alerts.length;
    box('together', by.together.title + '（' + a + ' 次）', [bullets(list(by.together)), a ? tableOf(by.together, { most: S.shown }) : null, a > S.shown ? button('還有 ' + (a - S.shown) + ' 次，再列 ' + Math.min(SHOW, a - S.shown) + ' 次', null, function () { var y = window.scrollY; S.shown += SHOW; drawMany(); window.scrollTo(0, y); }) : null]);
    if (by.alerts) box('mfa', '已告警，但沒有事故紀錄（請人標記）', by.alerts.items.map(function (b) { if (b.table) b.title = by.alerts.title; return b.table ? drawTable(b, {}) : para(b.p); }));
    box('off', by.off.title, [bullets(list(by.off))]); if (res.direction !== 'low') box('promql', S.demo && S.expr === EXAMPLE.many ? 'PromQL：已填範例查詢，點開看輸出' : 'PromQL：共用一份規則，保留全部標籤', [promMany()]); frag.appendChild(s);
    frag.appendChild(summaryBlock()); out.innerHTML = ''; out.appendChild(frag); shown(out, true);
  }
  function promMany() {
    var w = el('div', 'try-more'), res = S.res, say = el('ul', 'list try-l'), pre = el('pre', 'try-pre'), cp = button('複製 PromQL', null, function () { A.copyText(cp, pre.textContent); }), field = function (id, label, hint, key) { var f = el('div', 'field'), lab = el('label', null, label), i = el('input'); i.type = 'text'; i.id = id; i.placeholder = hint; i.spellcheck = false; i.setAttribute('autocomplete', 'off'); i.value = S[key]; i.addEventListener('input', function () { S[key] = i.value; fill(); }); lab.htmlFor = id; if (key === 'expr') exampleTag(lab, i, 'many'); f.appendChild(lab); f.appendChild(i); w.appendChild(f); };
    field('try-expr', '最細層的查詢，每個單位一條序列', 'sum by (' + res.levels.join(', ') + ') (queue_depth)', 'expr'); if (res.how.given) field('try-expr2', '中間層的查詢', '結果須為中間層，每個一條序列', 'middle');
    var f = el('div', 'field'), lab = el('label', null, '選擇規則集'), sel = el('select'), m = res.menu; sel.id = 'try-mpick'; lab.htmlFor = sel.id; [['current', '基線規則']].concat(m ? m.rows.map(function (r) { return [r.tag, '候選 ' + r.tag]; }).concat((m.picks || []).map(function (r) { return [r.tag, r.tag]; })) : [], res.strategies ? res.strategies.codes.map(function (c) { return [c, res.strategies.find(c).name.replace(/^(?!F\d)/, c + ' ')]; }) : []).forEach(function (q) { var o = el('option', null, q[1]); o.value = q[0]; sel.appendChild(o); }); sel.value = S.pick; sel.addEventListener('change', function () { S.pick = sel.value; fill(); }); f.appendChild(lab); f.appendChild(sel); w.appendChild(f);
    function fill() { say.innerHTML = ''; pre.hidden = cp.hidden = true; if (!S.expr.trim()) return; try { var q = promText(res, S.pick, function (o) { return M.promql(res, S.expr, { middle: S.middle, pick: S.pick, tag: o.tag, severity: o.severity }); }); q.notes.forEach(function (n) { say.appendChild(el('li', null, n)); }); pre.textContent = q.text; pre.hidden = cp.hidden = false; } catch (e) { say.appendChild(el('li', null, e.message)); } }
    w.appendChild(say); w.appendChild(pre); w.appendChild(cp); fill(); w.appendChild(el('p', 'small muted', PROMSAY)); return w;
  }
  function missBox(id) { // 菜單下面的開關
    var m = S.res[id], q = m && m.simMissed; if (!q || !q.count) return null; var w = el('div', 'switch'), l = el('label'), c = el('input'); c.type = 'checkbox'; c.checked = S.simMissed; c.dataset.key = 'miss-' + id;
    c.addEventListener('change', function () { S.simMissed = c.checked; redo('miss-' + id); }); l.appendChild(c); l.appendChild(document.createTextNode('也列出模擬中有漏報的組合')); w.appendChild(l); return w;
  }

  function draw(key) { // 整份重畫。key：剛剛按的那個，重畫後留在畫面上同一個高度
    var out = $('try-out'), old = key && out.querySelector('[data-key="' + key + '"]'), y = old ? old.getBoundingClientRect().top : null, res = S.res, p = res.sets.length ? B.pick(res, S.pick) : null, gs = group(B.report(res, { inside: true, page: true, pick: p ? S.pick : undefined, maxAlerts: Infinity })), frag = document.createDocumentFragment(); S.d = chartData(p ? S.pick : undefined); main = small = null;
    var head = el('div', 'sec-head'), h2 = el('h2', null, '結果'); head.appendChild(h2); head.appendChild(el('p', 'muted', (S.demo ? '這是模擬資料，僅供示範。' : '') + '只有頁尾的「摘要」可攜出，其他都留在本機。')); answer(head, S.pair ? B.parts.pairBlocks(S.pair, { inside: true }) : gs.length ? gs[0].items : []); frag.appendChild(head); var concl = nowBlock(); if (concl) frag.appendChild(concl); if (S.pair) frag.appendChild(pairBlock());
    gs.forEach(function (g) {
      var s = block(g.id, g.id === 'top' ? '讀取結果：' + g.title.replace(/^\S{1,3} A：/, '') : g.title);
      if (g.id === 'alerts') alertsBlock(s, g, p); else if (g.id === 'strat' || g.id === 'suggest') { stratCard(s, g.id, g.items, sets); s.insertBefore(el('p', 'small muted', '點選一列，圖和下方明細會切換到該組。'), s.querySelector('.tablewrap') && s.children[1]); }
      else { var fresh = true; g.items.forEach(function (b) {
        if (b.p && b.p.indexOf('「全部告警」') === 0) s.appendChild(fold('now', '怎麼讀這張表', para(b.p))); else if (isSay(b)) return; else if (b.p) s.appendChild(para(b.p));
        else if (b.table === 'times') s.appendChild(fold('times', '什麼時候告警（' + S.res.sets.filter(function (q) { return q.id === 'custom'; })[0].ev.engine.episodes.length + ' 次）', drawTable(b, {})));
        else if (b.table === 'like' || b.table === 'menu') { if (b.table === 'menu') { var ab = b.rows.filter(function (r) { return /^[A-H]$/.test(r[0].replace(/\*\*/g, '')); }), z = ab[ab.length - 1]; if (z) s.appendChild(el('p', 'small', ab[0][0] + (ab.length > 1 ? ' 到 ' + z[0] : '') + '：' + [2, 3].map(function (c) { return b.head[c] + ' ' + ab[0][c] + (ab.length > 1 ? ' 到 ' + z[c] : ''); }).join('；') + '。')); } s.appendChild(fold('t-' + b.table, b.table === 'like' ? '看四項比較' : '看整張表（' + b.rows.length + ' 列）', drawTable(b, b.picks ? sets(b, b.table) : {}))); }
        else if (g.id === 'custom' && b.list) s.appendChild(fold('custom', '怎麼讀這幾張表', bullets(b.list)));
        else if (g.id === 'incidents' && b.list) { var loud = b.list.filter(function (t) { return t.indexOf('**') === 0; }); if (loud.length) s.appendChild(bullets(loud)); s.appendChild(fold('inc', '怎麼讀這張表', bullets(b.list.filter(function (t) { return t.indexOf('**') !== 0; })))); }
        else if (b.table) s.appendChild(drawTable(b, b.table === 'incidents' ? { key: 'i', on: function () { return false; }, act: function (i) { return function () { zoom('i' + p.ev.incidents[i].no); $('try-b-chart').scrollIntoView({ block: 'start' }); }; } } : b.picks ? sets(b, b.table) : {}));
        else if (g.id === 'menu' || g.id === 'menuReal') { var keep = b.list.filter(function (t, i) { return i === 0 || /(放進來|納入)比|「漏.? n 件」|「約」|不在取捨線上/.test(t); }), rest = b.list.filter(function (t) { return keep.indexOf(t) < 0; }); s.appendChild(bullets(keep)); var c = missBox(g.id); if (c) s.appendChild(c); s.appendChild(fold(g.id, '排序與判讀方式', bullets(rest))); }
        else s.appendChild(bullets(b.list));
        if (b.table && b.picks && fresh && g.id !== 'custom') { fresh = false; s.insertBefore(el('p', 'small muted', '點選一列，圖和下方明細會切換到該組。' + (g.id === 'now' && S.res.direction !== 'low' && S.res.sets.every(function (q) { return q.id !== 'baseline' || q.real; }) ? '「基線規則」是本站使用的規則集，不是現行設定。' : '')), s.lastChild); }
      }); }
      frag.appendChild(s); if (g.id === 'top') frag.appendChild(chartBlock(p, S.d));
    });
    if (p) frag.appendChild(promBlock(p)); frag.appendChild(summaryBlock());
    out.innerHTML = ''; out.appendChild(frag); shown(out, true); if (toRules) toRules(); zoom(S.d.data.incidents.some(function (q) { return 'i' + q.no === S.zoom; }) ? S.zoom : 'all');
    if (small) { if (S.look === null) S.look = 0; peek(); var on = out.querySelectorAll('#try-b-alerts tbody tr')[S.look]; if (on) { on.classList.add('on'); on.querySelector('.try-pick').setAttribute('aria-pressed', 'true'); } }
    var now = key && out.querySelector('[data-key="' + key + '"]'); if (now) { window.scrollBy(0, now.getBoundingClientRect().top - y); now.focus({ preventScroll: true }); }
  }

  /* ---------- 接線 ---------- */
  window.TryView = { show: function (res, demo) { S = { multi: !!res.multi, extra: [], res: res, pick: res.multi ? 'current' : first(res), labels: [], simMissed: false, zoom: 'all', shown: SHOW, look: null, expr: '', middle: '', open: {}, demo: !!demo }; S.expr = demo ? EXAMPLE[res.multi ? 'many' : 'one'] : ''; if (res.multi) drawMany(); else draw(); } }; // 自我檢查用：直接畫一份算好的結果
  var badge = document.querySelector('.badge'), badgeText = badge.textContent;
  function route() { var here = location.hash.slice(1) === HOME; badge.textContent = here ? '工具可用，尚未以真實資料驗證' : badgeText; if (here) { simTable(); if (main && S) { main.draw(); if (small) small.draw(); } } }
  window.addEventListener('hashchange', route); route();
  window.addEventListener('resize', function () { [main, small].forEach(function (c) { if (c && c.c.offsetParent) c.draw(); }); });
  if (location.protocol !== 'file:') $('try-hosted').hidden = false;
  each(document.querySelectorAll('#try-form [data-dir]'), function (b) { b.addEventListener('click', function () { setDir(b.getAttribute('data-dir')); }); });
  $('try-data').addEventListener('change', function () { readAll(this).then(function (f) { setFiles(f); }).catch(function (e) { fail(new B.BacktestError('檔案打不開：' + e.message)); }); });
  $('try-succ').addEventListener('change', function () { readAll(this).then(function (f) { form.succ = f; if (S) S.stale = true; }).catch(function (e) { fail(new B.BacktestError('檔案打不開：' + e.message)); }); });
  $('try-incf').addEventListener('change', function () { readAll(this).then(function (f) { if (f[0]) $('try-inc').value = f[0].text; }); });
  $('try-form').addEventListener('submit', function (e) { e.preventDefault(); run(); });
  $('try-demo').addEventListener('click', demo); $('try-demo2').addEventListener('click', demoMany); $('try-series').addEventListener('change', showMulti);
})();
