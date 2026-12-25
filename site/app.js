/* 頁面邏輯。所有數字都用 engine.js 現場算，沒有寫死的分數。 */
(function () {
  'use strict';
  var E = window.Engine, RS = window.RULESETS, SEEDS = window.EVAL_SEEDS, DEF = window.METHOD_DEFAULTS;
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  var KIND = {
    queue_steady: { slow: '慢慢堆', medium: '中速堆', fast: '很快就堆滿' },
    queue_zigzag: { slow: '谷底慢慢抬高', quick: '谷底抬得快' },
    memory: { slow: '慢慢漏', fast: '漏得快' },
    cpu: { creep: '慢慢墊高', step: '先跳一階再爬' },
    latency: { slow: '慢慢飄', step: '先跳一階再爬', fast: '一小時內衝上去' }
  };
  var PROM_MAIN = { queue_steady: 'queue_depth', queue_zigzag: 'queue_depth', memory: 'memory_used_percent', cpu: 'cpu_used_percent', latency: 'txn:p95_seconds' };
  var ALERT_NAME = { queue_steady: 'QueueBuildingUp', queue_zigzag: 'QueueFloorRising', memory: 'MemoryCreeping', cpu: 'CpuCreeping', latency: 'LatencyDrifting' };

  /* ---------- 文字格式 ---------- */
  function fmtDur(min) {
    var a = Math.abs(min);
    if (a >= 2880) return (a / 1440).toFixed(1) + ' 天';
    if (a >= 90) return (a / 60).toFixed(1) + ' 小時';
    return Math.round(a) + ' 分鐘';
  }
  function fmtLead(v) {
    if (v === null || v === undefined) return '—';
    if (v === -Infinity) return '漏抓';
    if (v <= 0) return '晚 ' + fmtDur(v);
    return fmtDur(v);
  }
  function fmtVal(v, unit) {
    var s = Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-US') : (Math.round(v * 10) / 10).toString();
    return s + ' ' + unit;
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function timeParts(sc, i) {
    var d = new Date((sc.t0 + i * sc.step + 8 * 3600) * 1000);
    return { md: (d.getUTCMonth() + 1) + '/' + d.getUTCDate(), hm: pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()), h: d.getUTCHours(), m: d.getUTCMinutes() };
  }

  /* ---------- 模擬資料快取 ---------- */
  var simCache = {};
  function getSim(id, seed, profile) {
    var k = id + ':' + seed + ':' + (profile || 'daily');
    return simCache[k] || (simCache[k] = E.simulate(id, seed, { profile: profile || 'daily' }));
  }
  function purgeSims(keepId, keepProfile) { // 手機記憶體有限：只留實驗室正在用的那一組，和各狀況的第一組（小圖要用）
    Object.keys(simCache).forEach(function (k) {
      var p = k.split(':');
      if (!((p[0] === keepId && p[2] === keepProfile) || (+p[1] === SEEDS[0] && p[2] === 'daily'))) delete simCache[k];
    });
  }
  function scoreRules(sc, rules) { return E.score(sc, E.evalRules(sc, rules)); }
  function aggRules(id, rules, profile) { return E.aggregate(SEEDS.map(function (s) { return scoreRules(getSim(id, s, profile), rules); })); }

  /* ---------- 時間序列圖（canvas） ---------- */
  function Chart(canvas, tip, compact) {
    this.c = canvas; this.tip = tip; this.compact = compact; this.o = null;
    this.h = +canvas.getAttribute('height'); // 先記下設計高度。之後改 canvas.height 會連屬性一起改，不能再回頭讀
    var self = this;
    canvas.addEventListener('mousemove', function (ev) { self.hover(ev); });
    canvas.addEventListener('mouseleave', function () { self.hx = null; self.draw(); if (self.tip) self.tip.style.display = 'none'; });
  }
  Chart.prototype.set = function (o) { this.o = o; this.draw(); };
  Chart.prototype.geom = function () {
    var w = this.c.clientWidth || 600, h = this.h;
    var lanes = (this.o.lanes || []).length;
    var g = { w: w, h: h, ml: this.compact ? 40 : 50, mr: 12, mt: (this.compact ? 26 : 12) + lanes * 15, mb: 24 };
    g.pw = w - g.ml - g.mr; g.ph = h - g.mt - g.mb; return g;
  };
  Chart.prototype.draw = function () {
    var o = this.o; if (!o) return;
    var c = this.c, g = this.geom(), dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(g.w * dpr) || c.height !== Math.round(g.h * dpr)) { c.width = Math.round(g.w * dpr); c.height = Math.round(g.h * dpr); }
    c.style.height = g.h + 'px';
    var x2 = c.getContext('2d'); x2.setTransform(dpr, 0, 0, dpr, 0, 0); x2.clearRect(0, 0, g.w, g.h);
    var sc = o.sc, x = sc.series.main, i0 = Math.max(0, o.i0), i1 = Math.min(sc.n - 1, o.i1), span = Math.max(1, i1 - i0);
    var ink2 = css('--ink-2'), line = css('--line'), ink = css('--ink');
    var yMax = sc.limit * 1.12, i;
    for (i = i0; i <= i1; i++) if (x[i] > yMax) yMax = x[i];
    yMax *= 1.04;
    function X(k) { return g.ml + (k - i0) / span * g.pw; }
    function Y(v) { return g.mt + g.ph - Math.max(0, Math.min(yMax, v)) / yMax * g.ph; }
    this._X = X; this._i0 = i0; this._span = span; this._g = g;
    x2.font = '11px ' + css('--f-mono'); x2.textBaseline = 'middle';

    // 事故期間（灰底）
    x2.fillStyle = css('--band');
    sc.incidents.forEach(function (inc) {
      if (inc.end < i0 || inc.onset > i1) return;
      var a = X(Math.max(i0, inc.onset)), b = X(Math.min(i1, inc.end));
      x2.fillRect(a, g.mt, Math.max(2, b - a), g.ph);
    });
    // 橫格線和 y 軸刻度
    x2.strokeStyle = line; x2.lineWidth = 1; x2.fillStyle = ink2; x2.textAlign = 'right';
    var step = niceStep(yMax / 4);
    for (var v = 0; v <= yMax; v += step) {
      var yy = Math.round(Y(v)) + 0.5;
      x2.beginPath(); x2.moveTo(g.ml, yy); x2.lineTo(g.ml + g.pw, yy); x2.stroke();
      x2.fillText(v >= 1000 ? (v / 1000) + 'k' : '' + v, g.ml - 6, yy);
    }
    // x 軸刻度
    x2.textAlign = 'center'; x2.textBaseline = 'top';
    var mins = span * sc.step / 60, opts = [15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320, 5760, 10080], tick = opts[opts.length - 1], maxTicks = Math.max(4, Math.floor(g.pw / 62));
    for (i = 0; i < opts.length; i++) if (mins / opts[i] <= maxTicks) { tick = opts[i]; break; }
    var tp = Math.round(tick * 60 / sc.step), first = Math.ceil(i0 / tp) * tp;
    for (i = first; i <= i1; i += tp) {
      var t = timeParts(sc, i), lab = tick >= 1440 ? t.md : (t.h === 0 && t.m === 0 ? t.md : t.hm);
      x2.fillStyle = ink2; x2.fillText(lab, X(i), g.mt + g.ph + 6);
    }
    // 極限線
    x2.setLineDash([5, 4]); x2.strokeStyle = ink2; x2.lineWidth = 1.5;
    var ly = Math.round(Y(sc.limit)) + 0.5;
    x2.beginPath(); x2.moveTo(g.ml, ly); x2.lineTo(g.ml + g.pw, ly); x2.stroke(); x2.setLineDash([]);
    x2.fillStyle = ink2; x2.textAlign = 'left'; x2.textBaseline = 'bottom';
    x2.font = '11px ' + css('--f-body');
    x2.fillText((sc.meta.limitWord || '極限') + ' ' + fmtVal(sc.limit, sc.meta.unit), g.ml + 4, ly - 3);
    // 指標線：每個像素欄取最小和最大，才不會把突波畫丟
    x2.strokeStyle = css('--s1'); x2.lineWidth = this.compact ? 1.75 : 1.5; x2.lineJoin = 'round'; x2.beginPath();
    var cols = Math.floor(g.pw), per = span / cols;
    if (per <= 1) { for (i = i0; i <= i1; i++) { if (i === i0) x2.moveTo(X(i), Y(x[i])); else x2.lineTo(X(i), Y(x[i])); } }
    else {
      for (var cx = 0; cx < cols; cx++) {
        var a0 = i0 + Math.floor(cx * per), a1 = Math.min(i1, i0 + Math.floor((cx + 1) * per)), mn = Infinity, mx = -Infinity;
        for (i = a0; i <= a1; i++) { if (x[i] < mn) mn = x[i]; if (x[i] > mx) mx = x[i]; }
        var px = g.ml + cx + 0.5;
        if (cx === 0) x2.moveTo(px, Y(mn)); else x2.lineTo(px, Y(mn));
        x2.lineTo(px, Y(mx));
      }
    }
    x2.stroke();
    // 使用者有感（紅色虛線）
    var crit = css('--crit');
    sc.incidents.forEach(function (inc) {
      if (inc.impact < i0 || inc.impact > i1) return;
      var px = Math.round(X(inc.impact)) + 0.5;
      x2.setLineDash([4, 3]); x2.strokeStyle = crit; x2.lineWidth = 2;
      x2.beginPath(); x2.moveTo(px, g.mt); x2.lineTo(px, g.mt + g.ph); x2.stroke(); x2.setLineDash([]);
    });
    // 告警列（實驗室用）：實心 = 抓到事故，空心 = 誤報
    (o.lanes || []).forEach(function (ln, li) {
      var y0 = 10 + li * 15, col = css(ln.color);
      x2.fillStyle = ink2; x2.textAlign = 'right'; x2.textBaseline = 'middle'; x2.font = '11px ' + css('--f-body');
      x2.fillText(ln.label, g.ml - 6, y0 + 5);
      ln.eps.forEach(function (e) {
        if (e.end < i0 || e.start > i1) return;
        var a = X(Math.max(i0, e.start)), b = X(Math.min(i1, e.end)), w = Math.max(4, b - a);
        if (e.kind === 'hit') { x2.fillStyle = col; x2.fillRect(a, y0, w, 10); }
        else { x2.strokeStyle = col; x2.lineWidth = 1.5; x2.strokeRect(a + 0.75, y0 + 0.75, Math.max(5, w) - 1.5, 8.5); }
      });
    });
    // 標記（小圖用）：▲ 建議規則、■ 固定門檻
    var surface = css('--surface');
    (o.marks || []).forEach(function (m) {
      if (m.i == null || m.i < i0 || m.i > i1) return;
      var px = X(m.i), py = Y(x[m.i]), col = css(m.color);
      x2.fillStyle = col; x2.strokeStyle = surface; x2.lineWidth = 2; x2.beginPath();
      if (m.shape === 'tri') { x2.moveTo(px, py - 8); x2.lineTo(px + 7, py + 5); x2.lineTo(px - 7, py + 5); x2.closePath(); }
      else if (m.shape === 'num') x2.arc(px, py, 11, 0, 6.3);
      else x2.rect(px - 5.5, py - 5.5, 11, 11);
      x2.stroke(); x2.fill();
      if (m.shape === 'num') { x2.fillStyle = surface; x2.font = '600 13px ' + css('--f-mono'); x2.textAlign = 'center'; x2.textBaseline = 'middle'; x2.fillText('' + m.n, px, py + 0.5); }
    });
    // 小圖頂端的文字：使用者有感
    if (this.compact && !o.noImpactLabel) {
      x2.font = '11.5px ' + css('--f-body'); x2.textBaseline = 'top';
      sc.incidents.forEach(function (inc) {
        if (inc.impact < i0 || inc.impact > i1) return;
        var px = X(inc.impact); x2.fillStyle = crit; x2.textAlign = px > g.ml + g.pw - 70 ? 'right' : 'left';
        x2.fillText('使用者有感', px + (x2.textAlign === 'right' ? -5 : 5), 6);
      });
    }
    // 滑鼠十字線
    if (this.hx != null) {
      var hi = Math.round(i0 + (this.hx - g.ml) / g.pw * span);
      if (hi >= i0 && hi <= i1) {
        var hx = X(hi);
        x2.strokeStyle = ink2; x2.lineWidth = 1; x2.beginPath(); x2.moveTo(hx + 0.5, g.mt); x2.lineTo(hx + 0.5, g.mt + g.ph); x2.stroke();
        x2.fillStyle = css('--s1'); x2.strokeStyle = surface; x2.lineWidth = 2; x2.beginPath(); x2.arc(hx, Y(x[hi]), 4, 0, 6.3); x2.stroke(); x2.fill();
      }
    }
  };
  Chart.prototype.hover = function (ev) {
    var o = this.o; if (!o) return;
    var r = this.c.getBoundingClientRect(), g = this._g, mx = ev.clientX - r.left;
    if (mx < g.ml || mx > g.ml + g.pw) { this.hx = null; this.draw(); if (this.tip) this.tip.style.display = 'none'; return; }
    this.hx = mx; this.draw();
    var sc = o.sc, i = Math.round(this._i0 + (mx - g.ml) / g.pw * this._span), t = timeParts(sc, i);
    var lines = [t.md + ' ' + t.hm, sc.meta.short.split(' ')[0] + '：' + fmtVal(sc.series.main[i], sc.meta.unit)];
    (o.lanes || []).forEach(function (ln) {
      ln.eps.forEach(function (e) { if (i >= e.start && i < e.end) lines.push(ln.full + '：叫了' + (e.kind === 'fa' ? '（誤報）' : '')); });
    });
    sc.incidents.forEach(function (inc, k) { if (i >= inc.onset && i <= inc.end) lines.push('事故 ' + (k + 1) + '：' + (i < inc.impact ? '使用者還沒感覺' : '使用者已經有感')); });
    this.tip.innerHTML = ''; var tip = this.tip;
    lines.forEach(function (s) { tip.appendChild(el('div', null, s)); });
    tip.style.display = 'block';
    var tw = tip.offsetWidth, left = mx + 12; if (left + tw > g.w) left = mx - tw - 12;
    tip.style.left = Math.max(0, left) + 'px'; tip.style.top = (g.mt + 6) + 'px';
  };
  function niceStep(raw) {
    var p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
  }

  /* ---------- PromQL 文字 ---------- */
  function rulePromql(scId, rule, idx, total) {
    var m = E.METHODS[rule.method], p = rule.params;
    var M = m.ratio ? 'txn_duration_seconds' : PROM_MAIN[scId];
    var le = rule.series === 'bad30' ? '30' : '15';
    var expr = m.promql(p, M, { le: le });
    var name = ALERT_NAME[scId] + (total > 1 ? (idx + 1) : '');
    var out = '- alert: ' + name + '\n  expr: |\n' + expr.split('\n').map(function (l) { return '    ' + l; }).join('\n');
    if (p.forMin) out += '\n  for: ' + p.forMin + 'm';
    if (p.keepMin) out += '\n  keep_firing_for: ' + p.keepMin + 'm';
    return out;
  }
  function rulesPromql(scId, rules) {
    var usesBurn = rules.some(function (r) { return E.METHODS[r.method].ratio; });
    var head = scId !== 'latency' ? '' : usesBurn ? '# histogram 要有 le="15" 這一格，才算得出「超過 15 秒的比例」\n'
      : '# txn:p95_seconds 是 recording rule：\n#   histogram_quantile(0.95, sum by (le) (rate(txn_duration_seconds_bucket[5m])))\n';
    return head + rules.map(function (r, i) { return rulePromql(scId, r, i, rules.length); }).join('\n\n');
  }
  function ruleSentence(rule, sc) {
    var p = rule.params, u = sc.meta.unit, f = p.forMin ? '，撐 ' + p.forMin + ' 分鐘' : '';
    switch (rule.method) {
      case 'static': return '高過 ' + fmtVal(p.thr, u) + f + '就叫';
      case 'slope': return '最近 ' + p.winMin + ' 分鐘的走勢是每小時漲超過 ' + fmtVal(p.perHour, u) + f + '就叫';
      case 'predict': return '照最近 ' + p.winMin + ' 分鐘的走勢，' + fmtDur(p.aheadMin) + '後會超過 ' + fmtVal(p.limit, u) + f + '就叫';
      case 'burn': return '超過 ' + (rule.series === 'bad30' ? 30 : 15) + ' 秒的比例，在 ' + p.longMin + ' 分鐘和 ' + p.shortMin + ' 分鐘兩個視窗都高過 ' + Math.round(p.factor * (p.budget || 0.05) * 100) + '%' + f + '就叫';
      case 'ratio_base': return '比' + (p.base === 'med3' ? '平常（昨天、上週、上上週取中間值）' : p.base === 'w1' ? '上週同一天' : '昨天同時段') + '高出 ' + Math.round((p.ratio - 1) * 100) + '%' + f + '就叫';
      case 'spc': return '連續 ' + p.nPoints + ' 點（每點 ' + p.pointMin + ' 分鐘）都比昨天同時段高出 ' + p.k + 'σ 就叫';
      case 'floor_rise': return '這 ' + p.winMin + ' 分鐘的最低點，比前 ' + p.winMin + ' 分鐘的最低點高出 ' + fmtVal(p.rise, u) + f + '就叫';
      default: return (E.METHODS[rule.method].sentence ? E.METHODS[rule.method].sentence(p, sc) : E.METHODS[rule.method].name);
    }
  }

  /* ---------- 區塊一：五種 pattern 的小圖 ---------- */
  var miniCharts = [];
  function buildPatterns() {
    var host = $('pats'); host.innerHTML = '';
    E.SCENARIOS.forEach(function (meta) {
      var sc = getSim(meta.id, SEEDS[0]);
      var rec = RS.merged.rules[meta.id], base = RS.baseline.rules[meta.id];
      var sr = scoreRules(sc, rec), sb = scoreRules(sc, base);
      // 示意用：優先挑慢慢來的那一次事故
      var order = ['slow', 'creep', 'medium', 'step', 'quick', 'fast'], pick = 0, best = 99;
      sc.incidents.forEach(function (inc, k) { var r = order.indexOf(inc.kind); if (r >= 0 && r < best) { best = r; pick = k; } });
      var inc = sc.incidents[pick], run = inc.impact - inc.onset;
      function firstStart(s) { var f = null; s.episodes.forEach(function (e) { if (e.kind === 'hit' && e.inc === pick && f === null) f = e.start; }); return f; }
      var ar = firstStart(sr), ab = firstStart(sb);
      var i0 = inc.onset - Math.max(60, Math.round(run * 0.25)), i1 = Math.max(inc.impact, ab || 0) + Math.max(40, Math.round(run * 0.12));
      var card = el('div', 'card pat');
      card.appendChild(el('h3', null, meta.title));
      card.appendChild(el('p', null, meta.what));
      var box = el('div', 'chartbox'), cv = el('canvas'), tip = el('div', 'tip');
      cv.setAttribute('height', '170'); cv.setAttribute('aria-label', meta.title + '：一次事故的走勢和告警時間');
      box.appendChild(cv); box.appendChild(tip); card.appendChild(box);
      var res = el('div', 'res');
      res.appendChild(el('span', null, '▲ 新做法')); res.appendChild(el('span', 'num', '提早 ' + fmtLead(sr.incidents[pick].lead)));
      res.appendChild(el('span', 'muted', '■ 現在的做法')); res.appendChild(el('span', 'num muted', (sb.incidents[pick].lead > 0 ? '提早 ' : '') + fmtLead(sb.incidents[pick].lead)));
      card.appendChild(res);
      var rp = el('p', 'rule'); rp.appendChild(el('b', null, '規則：'));
      rp.appendChild(document.createTextNode(rec.map(function (r) { return ruleSentence(r, sc); }).join('；或 ') + '。'));
      card.appendChild(rp);
      var b = el('button', 'btn', '到實驗室調這條規則'); b.type = 'button';
      b.addEventListener('click', function () { setScenario(meta.id); $('lab').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      card.appendChild(b);
      host.appendChild(card);
      var ch = new Chart(cv, tip, true);
      ch.set({ sc: sc, i0: i0, i1: i1, marks: [{ i: ab, shape: 'sq', color: '--s3' }, { i: ar, shape: 'tri', color: '--s2' }] });
      miniCharts.push(ch);
    });
  }

  function buildHero() {
    var sc = getSim('latency', SEEDS[0]), sr = scoreRules(sc, RS.merged.rules.latency), sb = scoreRules(sc, RS.baseline.rules.latency);
    var pick = 0; sc.incidents.forEach(function (inc, k) { if (inc.kind === 'slow') pick = k; });
    var inc = sc.incidents[pick], mins = sc.step / 60;
    function firstStart(s) { var f = null; s.episodes.forEach(function (e) { if (e.kind === 'hit' && e.inc === pick && f === null) f = e.start; }); return f; }
    var an = firstStart(sr), ao = firstStart(sb), run = inc.impact - inc.onset;
    function gap(i) { return fmtDur(Math.abs(inc.impact - i) * mins); }
    var steps = [
      { i: inc.onset, color: '--ink-2', text: '開始變慢。還在規格內，沒有人發現。' },
      { i: inc.impact, color: '--crit', text: '掉出規格，使用者開始受影響。' }
    ];
    if (an !== null) steps.push({ i: an, color: '--s2', text: '新做法叫人。' + (an < inc.impact ? '比使用者早 ' + gap(an) + '。' : '比使用者晚 ' + gap(an) + '。') });
    if (ao !== null) steps.push({ i: ao, color: '--s3', text: '現在的做法這時才叫。' + (ao < inc.impact ? '只比使用者早 ' + gap(ao) + '。' : '比使用者晚了 ' + gap(ao) + '。') });
    steps.sort(function (a, b) { return a.i - b.i; });
    var ol = $('hero-steps'); ol.innerHTML = '';
    steps.forEach(function (st, k) {
      st.n = k + 1;
      var li = el('li'), dot = el('span', 'dot', '' + st.n), t = timeParts(sc, st.i);
      dot.style.background = 'var(' + st.color + ')';
      li.appendChild(dot); li.appendChild(el('span', 't num', t.md + ' ' + t.hm)); li.appendChild(el('span', null, st.text));
      ol.appendChild(li);
    });
    var big = an === null ? '這一次新做法沒抓到。' : '新做法比使用者早 ' + gap(an) + '知道。';
    big += ao === null ? '現在的做法沒叫。' : (ao < inc.impact ? '現在的做法只早 ' + gap(ao) + '。' : '現在的做法晚了 ' + gap(ao) + '才叫。');
    $('hero-big').textContent = big;
    var last = Math.max(inc.impact, ao === null ? 0 : ao, an === null ? 0 : an);
    var ch = new Chart($('hero-chart'), $('hero-tip'), true);
    ch.set({ sc: sc, i0: inc.onset - Math.max(60, Math.round(run * 0.18)), i1: last + Math.max(45, Math.round(run * 0.15)), noImpactLabel: true,
      marks: steps.map(function (st) { return { i: st.i, shape: 'num', n: st.n, color: st.color }; }) });
    miniCharts.push(ch);
  }

  function buildBenignCard() {
    var meta = E.SC_BY_ID.queue_zigzag, sc = getSim(meta.id, SEEDS[0]);
    var sr = scoreRules(sc, RS.merged.rules[meta.id]), sb = scoreRules(sc, RS.baseline.rules[meta.id]);
    var b = sc.benign[0], len = b.end - b.start, i0 = b.start - 120, i1 = b.end + 120;
    function rang(s) { return s.episodes.some(function (e) { return e.start < i1 && e.end > i0; }); }
    var card = el('div', 'card pat');
    card.appendChild(el('h3', null, '沒事的時候，不叫'));
    card.appendChild(el('p', null, '同一個 queue，也是忽上忽下，但上去多少就下來多少，谷底沒抬高。這種不該叫人。'));
    var box = el('div', 'chartbox'), cv = el('canvas'), tip = el('div', 'tip');
    cv.setAttribute('height', '170'); cv.setAttribute('aria-label', '良性的忽上忽下，沒有事故');
    box.appendChild(cv); box.appendChild(tip); card.appendChild(box);
    var res = el('div', 'res');
    res.appendChild(el('span', null, '▲ 新做法')); res.appendChild(el('span', 'num', rang(sr) ? '叫了（誤報）' : '沒叫 ✓'));
    res.appendChild(el('span', 'muted', '■ 現在的做法')); res.appendChild(el('span', 'num muted', rang(sb) ? '叫了（誤報）' : '沒叫 ✓'));
    card.appendChild(res);
    var p = el('p', 'rule'); p.textContent = '每種 pattern 的資料裡都混了這類狀況：短暫突波、批次灌量、忽上忽下。誤報就是在這些地方叫出來的次數。';
    card.appendChild(p);
    $('pats').appendChild(card);
    var ch = new Chart(cv, tip, true); ch.set({ sc: sc, i0: i0, i1: i1, marks: [] }); miniCharts.push(ch);
  }

  /* ---------- 區塊二：成績單 ---------- */
  function pill(a) {
    var s = el('span', 'pill ' + (a.pass ? 'ok' : 'no'));
    if (a.pass) { s.textContent = '✓ 過關'; return s; }
    var why = []; if (!a.passCatch) why.push('有的比使用者晚'); else if (!a.passLead) why.push('早得不夠'); if (!a.passFa) why.push('誤報多');
    s.textContent = '✕ ' + why.join('・'); return s;
  }
  function cells(tr, a) {
    function td(text) { var d = el('td', 'n', text); tr.appendChild(d); return d; }
    var p = el('td', 'sep'); p.appendChild(pill(a)); tr.appendChild(p);
    td(a.early + ' / ' + a.n); td(fmtLead(a.minLead)); td(fmtLead(a.medLead)); td(a.faPer14d.toFixed(1));
  }
  function scorePass(opt, keys, wantKinds, done) { // 跑一種條件：20 組資料 × 5 種狀況。資料用完就丟
    var out = { by: {}, raw: {}, kind: {}, total: {} }, si = 0;
    keys.forEach(function (k) { out.raw[k] = []; });
    (function next() {
      if (si >= E.SCENARIOS.length) { keys.forEach(function (k) { out.total[k] = E.aggregate(out.raw[k]); }); return done(out); }
      var id = E.SCENARIOS[si++].id, per = {};
      keys.forEach(function (k) { per[k] = []; });
      out.kind[id] = {};
      SEEDS.forEach(function (seed) {
        var sc = E.simulate(id, seed, opt);
        keys.forEach(function (k) {
          var s1 = scoreRules(sc, RS[k].rules[id]); per[k].push(s1);
          if (wantKinds && k === 'merged') s1.incidents.forEach(function (r) {
            var o = out.kind[id][r.kind] || (out.kind[id][r.kind] = { leads: [], runways: [] });
            o.leads.push(r.caught ? r.lead : -Infinity); o.runways.push(r.runway);
          });
        });
      });
      out.by[id] = {};
      keys.forEach(function (k) { out.by[id][k] = E.aggregate(per[k]); out.raw[k] = out.raw[k].concat(per[k]); });
      Object.keys(out.kind[id]).forEach(function (kd) {
        var o = out.kind[id][kd]; o.leads.sort(function (a, b) { return a - b; }); o.runways.sort(function (a, b) { return a - b; });
        o.minLead = o.leads[0]; o.medLead = o.leads[Math.floor((o.leads.length - 1) / 2)]; o.minRunway = o.runways[0]; o.n = o.leads.length;
      });
      setTimeout(next, 0);
    })();
  }
  function computeScores() {
    var keys = Object.keys(RS), conds = window.CONDITIONS || [], S = null, ci = 0;
    scorePass({}, keys, true, function (normal) {
      S = normal; S.cond = {};
      renderScores(S); // 主表和頁首的數字先出來
      (function nextCond() {
        if (ci >= conds.length) { renderCommittee(S); renderCaveats(S); return; }
        var c = conds[ci++];
        scorePass(c.opt, keys, false, function (r) { S.cond[c.key] = r; setTimeout(nextCond, 0); });
      })();
    });
  }
  function renderScores(S) {
    var t = $('score-table'); t.innerHTML = '';
    var th = el('thead'), r1 = el('tr'), r2 = el('tr');
    r1.appendChild(el('th', null, ''));
    var g1 = el('th', 'grp sep', RS.merged.label); g1.colSpan = 5; r1.appendChild(g1);
    var g2 = el('th', 'grp sep', RS.baseline.label); g2.colSpan = 5; r1.appendChild(g2);
    r2.appendChild(el('th', null, 'Pattern'));
    for (var q = 0; q < 2; q++) ['過關了嗎', '比使用者早發現', '最慢早多久', '通常早多久', '誤報/14 天'].forEach(function (h, i) { r2.appendChild(el('th', i === 0 ? 'sep' : 'n', h)); });
    th.appendChild(r1); th.appendChild(r2); t.appendChild(th);
    var tb = el('tbody');
    E.SCENARIOS.forEach(function (meta) {
      var tr = el('tr'); tr.appendChild(el('td', null, meta.short));
      cells(tr, S.by[meta.id].merged); cells(tr, S.by[meta.id].baseline); tb.appendChild(tr);
    });
    t.appendChild(tb);
    var b = S.total.baseline, m = S.total.merged;
    $('hl-catch').textContent = Math.round(m.early / m.n * 100) + '%';
    $('hl-catch-old').textContent = '現在的做法 ' + Math.round(b.early / b.n * 100) + '%';
    $('hl-lead').textContent = fmtLead(m.medLead);
    $('hl-lead-old').textContent = '現在的做法 ' + fmtLead(b.medLead);
    $('hl-fa').textContent = m.faPer14d.toFixed(1) + ' 次';
    $('hl-fa-old').textContent = '現在的做法 ' + b.faPer14d.toFixed(1) + ' 次';
    $('hl-head').textContent = '離目標多遠：' + m.n + ' 次模擬事故加起來的結果';
    $('hl-foot').textContent = '大字是新做法，小字是現在的做法（固定門檻）。這 ' + m.n + ' 次事故分成 5 種狀況，設計新做法的時候沒用過，所以分數不是湊出來的。';
    $('score-note').textContent = window.SCORE_NOTE ? window.SCORE_NOTE(S, fmtLead) : '';
  }
  function cmpTable(t, keys, by, total) {
    t.innerHTML = '';
    var th = el('thead'), r1 = el('tr'), r2 = el('tr'); r1.appendChild(el('th', null, ''));
    keys.forEach(function (k) { var g = el('th', 'grp sep', RS[k].label); g.colSpan = 3; r1.appendChild(g); });
    r2.appendChild(el('th', null, 'Pattern'));
    keys.forEach(function () { ['比使用者早發現', '最慢早多久', '誤報/14 天'].forEach(function (h, i) { r2.appendChild(el('th', 'n' + (i === 0 ? ' sep' : ''), h)); }); });
    th.appendChild(r1); th.appendChild(r2); t.appendChild(th);
    var tb = el('tbody');
    E.SCENARIOS.concat([null]).forEach(function (meta) {
      var tr = el('tr', meta ? '' : 'total'); tr.appendChild(el('td', null, meta ? meta.short : '合計'));
      keys.forEach(function (k) {
        var a = meta ? by[meta.id][k] : total[k];
        tr.appendChild(el('td', 'n sep', a.early + ' / ' + a.n)); tr.appendChild(el('td', 'n', fmtLead(a.minLead)));
        tr.appendChild(el('td', 'n', a.faPer14d.toFixed(1)));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
  }
  function renderCommittee(S) {
    var keys = ['A', 'B', 'mergedD1', 'merged'].filter(function (k) { return RS[k]; });
    if (keys.length < 3) { $('committee').style.display = 'none'; return; }
    $('committee-lead').textContent = window.COMMITTEE_LEAD || '';
    var host = $('committee-tables'); host.innerHTML = '';
    function block(title, r) {
      var h = el('h3', null, title); h.style.fontSize = '14.5px'; host.appendChild(h);
      var w = el('div', 'tablewrap'), t = el('table', 'cmp'); t.setAttribute('aria-label', title);
      w.appendChild(t); host.appendChild(w); cmpTable(t, keys, r.by, r.total);
    }
    block('正常的資料：每天流量差不多', S);
    (window.CONDITIONS || []).forEach(function (c) { if (S.cond[c.key]) block(c.title, S.cond[c.key]); });
    var ul = $('committee-why'); ul.innerHTML = '';
    (window.COMMITTEE_WHY ? window.COMMITTEE_WHY(S, fmtLead) : []).forEach(function (x) { ul.appendChild(el('li', null, x)); });
  }
  function renderCaveats(S) {
    var ul = $('caveats'); ul.innerHTML = '';
    (window.CAVEATS ? window.CAVEATS(S, fmtLead) : []).forEach(function (s) { ul.appendChild(el('li', null, s)); });
  }

  /* ---------- 區塊三：實驗室 ---------- */
  var st = { sc: 'queue_steady', seedIdx: 0, rules: clone(RS.merged.rules.queue_steady), sel: 0, zoom: 'all', profile: 'daily' };
  var labChart, tradeCache = {}, tradePts = null, aggTimer = null, labAgg = null;

  function methodsFor(scId) {
    return Object.keys(E.METHODS).filter(function (m) { return (!E.METHODS[m].ratio || E.SC_BY_ID[scId].hasRatio) && (DEF[scId][m] || E.METHODS[m].defaults); });
  }
  function defaultsFor(scId, m) { return clone(DEF[scId][m] || E.METHODS[m].defaults(E.SC_BY_ID[scId])); }
  function setScenario(id) { st.sc = id; st.rules = clone(RS.merged.rules[id]); st.sel = 0; st.zoom = 'all'; $('lab-sc').value = id; buildLabControls(); recompute(); snapshot(); }

  function buildLabControls() {
    var meta = E.SC_BY_ID[st.sc];
    $('lab-what').textContent = meta.what + ' 也混了一些沒事的狀況：' + meta.benignWhat + '。';
    var chips = $('lab-rules'); chips.innerHTML = '';
    st.rules.forEach(function (r, i) {
      var b = el('button', 'btn', '規則 ' + (i + 1) + '：' + E.METHODS[r.method].name); b.type = 'button';
      b.setAttribute('aria-pressed', i === st.sel ? 'true' : 'false');
      b.addEventListener('click', function () { st.sel = i; buildLabControls(); });
      chips.appendChild(b);
    });
    if (st.rules.length < 2) {
      var add = el('button', 'btn', '＋ 加一條'); add.type = 'button';
      add.addEventListener('click', function () { st.rules.push({ method: 'static', params: defaultsFor(st.sc, 'static') }); st.sel = st.rules.length - 1; buildLabControls(); recompute(); snapshot(); });
      chips.appendChild(add);
    } else {
      var rm = el('button', 'btn', '移除這條'); rm.type = 'button';
      rm.addEventListener('click', function () { st.rules.splice(st.sel, 1); st.sel = 0; buildLabControls(); recompute(); snapshot(); });
      chips.appendChild(rm);
    }
    syncMed3();
    var rule = st.rules[st.sel], ms = $('lab-method'); ms.innerHTML = '';
    methodsFor(st.sc).forEach(function (m) { var o = el('option', null, E.METHODS[m].name); o.value = m; ms.appendChild(o); });
    ms.value = rule.method;
    $('lab-idea').textContent = E.METHODS[rule.method].idea;
    var host = $('lab-params'); host.innerHTML = '';
    E.METHODS[rule.method].params.forEach(function (ps) {
      if (ps.options) { // 下拉式參數（例如「跟誰比」）
        var fo = el('div', 'field'), lo = el('label', null, ps.label), so = el('select');
        lo.setAttribute('for', 'p-' + ps.k); so.id = 'p-' + ps.k;
        ps.options.forEach(function (op) { var o = el('option', null, op[1]); o.value = op[0]; so.appendChild(o); });
        so.value = rule.params[ps.k] || ps.options[0][0];
        so.addEventListener('change', function () { rule.params[ps.k] = so.value; syncMed3(); recompute(); snapshot(); });
        fo.appendChild(lo); fo.appendChild(so); host.appendChild(fo); return;
      }
      var scale = ps.rel === 'limit' ? meta.limit : 1, mn = ps.min * scale, mx = ps.max * scale, stp = ps.step * scale, val = rule.params[ps.k];
      if (val === undefined) val = mn; // 舊規則沒有這個參數時，當成最小值
      if (val < mn) mn = val; if (val > mx) mx = val;
      var f = el('div', 'field'), lab = el('label'), out = el('output'), inp = el('input');
      lab.setAttribute('for', 'p-' + ps.k); lab.appendChild(el('span', null, ps.label)); lab.appendChild(out);
      for (var h = 0; h < 5 && Math.abs((val - mn) / stp - Math.round((val - mn) / stp)) > 1e-6; h++) stp = stp / (h % 2 ? 5 : 2);
      inp.type = 'range'; inp.id = 'p-' + ps.k; inp.min = mn; inp.max = mx; inp.step = stp; inp.value = val;
      function show() { out.textContent = (Math.round(+inp.value * 1000) / 1000).toLocaleString('en-US'); }
      show();
      inp.addEventListener('input', function () { rule.params[ps.k] = +inp.value; show(); recompute(); snapshot(); });
      f.appendChild(lab); f.appendChild(inp); host.appendChild(f);
    });
  }

  function usesBase(r) { return E.METHODS[r.method].params.some(function (ps) { return ps.k === 'base'; }); }
  function syncMed3() { // 開關的狀態跟著規則走
    var rs = st.rules.filter(usesBase), box = $('lab-med3');
    box.disabled = !rs.length;
    box.checked = rs.length > 0 && rs.every(function (r) { return r.params.base === 'med3'; });
    $('lab-med3-note').textContent = rs.length ? (box.checked ? '開：跟昨天、上週、上上週比，取中間那個。' : '關：只跟一個時間點比（預設是昨天）。') : '這條規則沒有「跟平常比」，開關用不到。';
  }
  function buildZoom(sc) {
    var host = $('lab-zoom'); host.innerHTML = '';
    function add(key, label) {
      var b = el('button', 'btn', label); b.type = 'button'; b.setAttribute('aria-pressed', st.zoom === key ? 'true' : 'false');
      b.addEventListener('click', function () { st.zoom = key; recompute(); snapshot(); }); host.appendChild(b);
    }
    add('all', '14 天全覽');
    sc.incidents.forEach(function (inc, k) { add('i' + k, '事故 ' + (k + 1) + '：' + KIND[sc.id][inc.kind]); });
    add('b0', '沒事的狀況');
  }
  function zoomRange(sc) {
    if (st.zoom === 'all') return [sc.scoreFrom || 0, sc.n - 1];
    var k = +st.zoom.slice(1);
    if (st.zoom[0] === 'i' && sc.incidents[k]) { var inc = sc.incidents[k], run = inc.impact - inc.onset; return [inc.onset - Math.max(90, Math.round(run * 0.3)), inc.end + 120]; }
    if (st.zoom[0] === 'b' && sc.benign.length) { var b = sc.benign[Math.floor(sc.benign.length / 2)], len = b.end - b.start; return [b.start - Math.max(90, len), b.end + Math.max(90, len)]; }
    return [sc.scoreFrom || 0, sc.n - 1];
  }

  function recompute() {
    var sc = getSim(st.sc, SEEDS[st.seedIdx], st.profile), base = RS.baseline.rules[st.sc];
    var s = scoreRules(sc, st.rules), sb = scoreRules(sc, base), zr = zoomRange(sc);
    buildZoom(sc);
    labChart.set({ sc: sc, i0: zr[0], i1: zr[1], lanes: [{ label: '規則', full: '你的規則', eps: s.episodes, color: '--s2' }, { label: '現在', full: '現在的做法', eps: sb.episodes, color: '--s3' }] });
    renderTiles(s, null);
    var list = $('lab-incs'); list.innerHTML = '';
    s.incidents.forEach(function (r, k) {
      var d = el('div');
      d.appendChild(el('span', null, '事故 ' + (k + 1) + '（' + KIND[sc.id][r.kind] + '，從開始到有感 ' + fmtDur(r.runway) + '）'));
      d.appendChild(el('span', 'num', '你的規則：' + (r.caught ? (r.lead > 0 ? '提早 ' : '') + fmtLead(r.lead) : '漏抓')));
      var rb = sb.incidents[k];
      d.appendChild(el('span', 'num muted', '現在的做法：' + (rb.caught ? (rb.lead > 0 ? '提早 ' : '') + fmtLead(rb.lead) : '漏抓')));
      list.appendChild(d);
    });
    $('lab-promql').textContent = rulesPromql(st.sc, st.rules);
    clearTimeout(aggTimer);
    aggTimer = setTimeout(function () { purgeSims(st.sc, st.profile); labAgg = aggRules(st.sc, st.rules, st.profile); renderTiles(s, labAgg); drawTrade(); }, 220);
  }
  function renderTiles(s, agg) {
    var host = $('lab-tiles'); host.innerHTML = '';
    function tile(k, v, sub) { var t = el('div', 'tile'); t.appendChild(el('span', 'k', k)); t.appendChild(el('span', 'v', v)); t.appendChild(el('span', 's', sub)); host.appendChild(t); }
    var a = agg ? '20 組資料：' : '20 組資料：計算中';
    tile('比使用者早發現', s.early + ' / ' + s.n, a + (agg ? agg.early + ' / ' + agg.n : ''));
    tile('最慢早多久', fmtLead(s.minLead), a + (agg ? fmtLead(agg.minLead) : ''));
    tile('誤報', s.fa + ' 次', a + (agg ? '每 14 天 ' + agg.faPer14d.toFixed(1) + ' 次' + (agg.pass ? '  ✓ 過關' : '  ✕ 沒過關') : ''));
  }

  /* ---------- 取捨圖：提早 vs 誤報 ---------- */
  function tradeSweep(scId) {
    var ck = scId + ':' + st.profile; if (tradeCache[ck]) return tradeCache[ck];
    var meta = E.SC_BY_ID[scId], base = RS.baseline.rules[scId][0], pts = [];
    for (var f = 0.4; f <= 1.0001; f += 0.05) {
      var thr = Math.round(meta.limit * f * 10) / 10, a = aggRules(scId, [{ method: 'static', params: { thr: thr, forMin: base.params.forMin } }], st.profile);
      pts.push({ thr: thr, fa: a.faPer14d, lead: a.minLead, isBase: Math.abs(thr - base.params.thr) < 1e-6 });
    }
    return (tradeCache[ck] = pts);
  }
  var TY = [-60, 0, 15, 60, 240, 1440], TYL = ['晚 1 小時', '剛好', '15 分', '1 小時', '4 小時', '1 天'], TX = [0, 1, 3, 6, 12, 24];
  function ty(v) { return Math.asinh(v / 20); }
  function tx(v) { return Math.sqrt(Math.min(30, v)); }
  function drawTrade() {
    var c = $('lab-trade'), w = c.clientWidth || 400, h = c._h || (c._h = +c.getAttribute('height')), dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.height = h + 'px';
    var x2 = c.getContext('2d'); x2.setTransform(dpr, 0, 0, dpr, 0, 0); x2.clearRect(0, 0, w, h);
    var ml = 64, mr = 14, mt = 12, mb = 38, pw = w - ml - mr, ph = h - mt - mb;
    var y0 = ty(-150), y1 = ty(3200), x1 = tx(30);
    function X(v) { return ml + tx(v) / x1 * pw; }
    function Y(v) { return mt + ph - (ty(Math.max(-150, Math.min(3200, v))) - y0) / (y1 - y0) * ph; }
    var ink2 = css('--ink-2'), line = css('--line'), meta = E.SC_BY_ID[st.sc];
    x2.fillStyle = css('--good-soft'); x2.fillRect(X(0), Y(3200), X(1) - X(0), Y(15) - Y(3200));
    x2.font = '11px ' + css('--f-body'); x2.fillStyle = css('--good-ink'); x2.textAlign = 'left'; x2.textBaseline = 'top'; x2.fillText('過關區', X(0) + 4, Y(3200) + 4);
    x2.strokeStyle = line; x2.lineWidth = 1; x2.fillStyle = ink2;
    x2.textAlign = 'right'; x2.textBaseline = 'middle';
    TY.forEach(function (v, i) { var yy = Math.round(Y(v)) + 0.5; x2.beginPath(); x2.moveTo(ml, yy); x2.lineTo(ml + pw, yy); x2.stroke(); x2.fillText(TYL[i], ml - 6, yy); });
    x2.textAlign = 'center'; x2.textBaseline = 'top';
    TX.forEach(function (v) { x2.fillText('' + v, X(v), mt + ph + 6); });
    x2.fillText('誤報（每 14 天幾次）→ 越右越吵', ml + pw / 2, mt + ph + 21);
    var pts = tradeSweep(st.sc), miss = Y(-150);
    function PY(p) { return p.lead === -Infinity || p.lead === null ? miss : Y(p.lead); }
    x2.strokeStyle = css('--s3'); x2.lineWidth = 2; x2.beginPath();
    pts.forEach(function (p, i) { if (i === 0) x2.moveTo(X(p.fa), PY(p)); else x2.lineTo(X(p.fa), PY(p)); }); x2.stroke();
    var surface = css('--surface');
    pts.forEach(function (p) {
      x2.fillStyle = css('--s3'); x2.strokeStyle = surface; x2.lineWidth = 2; x2.beginPath(); x2.arc(X(p.fa), PY(p), p.isBase ? 6 : 3.5, 0, 6.3); x2.stroke(); x2.fill();
    });
    x2.fillStyle = css('--ink'); x2.textBaseline = 'middle';
    var lo = pts[0], hi = pts[pts.length - 1], bs = pts.filter(function (p) { return p.isBase; })[0];
    x2.textAlign = X(lo.fa) > ml + pw - 90 ? 'right' : 'left';
    x2.fillText('門檻 ' + fmtVal(lo.thr, meta.unit), X(lo.fa) + (x2.textAlign === 'right' ? -8 : 8), PY(lo) - 10);
    if (bs) { x2.textAlign = 'left'; x2.fillText('現在的門檻 ' + fmtVal(bs.thr, meta.unit), X(bs.fa) + 10, PY(bs) + 12); }
    if (hi !== bs && (!bs || Math.abs(PY(hi) - PY(bs)) + Math.abs(X(hi.fa) - X(bs.fa)) > 40)) { x2.textAlign = 'left'; x2.fillText('門檻 ' + fmtVal(hi.thr, meta.unit), X(hi.fa) + 8, PY(hi) + 12); }
    tradePts = pts.map(function (p) { return { x: X(p.fa), y: PY(p), text: '固定門檻 ' + fmtVal(p.thr, meta.unit) + '：最慢' + (p.lead > 0 ? '提早 ' : ' ') + fmtLead(p.lead) + '，誤報 ' + p.fa.toFixed(1) + ' 次' }; });
    if (labAgg) {
      var px = X(labAgg.faPer14d), py = labAgg.minLead === -Infinity ? miss : Y(labAgg.minLead);
      x2.fillStyle = css('--s2'); x2.strokeStyle = surface; x2.lineWidth = 2; x2.beginPath();
      x2.moveTo(px, py - 10); x2.lineTo(px + 9, py + 6); x2.lineTo(px - 9, py + 6); x2.closePath(); x2.stroke(); x2.fill();
      x2.fillStyle = css('--ink'); x2.textAlign = px > ml + pw - 80 ? 'right' : 'left'; x2.font = '600 12px ' + css('--f-body');
      x2.fillText('你的規則', px + (x2.textAlign === 'right' ? -12 : 12), py - 2);
      tradePts.push({ x: px, y: py, text: '你的規則：最慢' + (labAgg.minLead > 0 ? '提早 ' : ' ') + fmtLead(labAgg.minLead) + '，誤報 ' + labAgg.faPer14d.toFixed(1) + ' 次' });
    }
  }
  function tradeHover(ev) {
    var c = $('lab-trade'), tip = $('trade-tip'); if (!tradePts) return;
    var r = c.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top, best = null, bd = 400;
    tradePts.forEach(function (p) { var d = (p.x - mx) * (p.x - mx) + (p.y - my) * (p.y - my); if (d < bd) { bd = d; best = p; } });
    if (!best) { tip.style.display = 'none'; return; }
    tip.textContent = best.text; tip.style.display = 'block';
    var tw = tip.offsetWidth, left = best.x + 12; if (left + tw > c.clientWidth) left = best.x - tw - 12;
    tip.style.left = Math.max(0, left) + 'px'; tip.style.top = Math.max(0, best.y - 34) + 'px';
  }

  /* ---------- 啟動 ---------- */
  function snapshot() { try { if (window.claude && window.claude.hot) window.claude.hot.snapshot(function () { return { sc: st.sc, seedIdx: st.seedIdx, rules: st.rules, sel: st.sel, zoom: st.zoom, profile: st.profile }; }); } catch (e) { /* 沒有也沒關係 */ } }
  function redrawAll() { miniCharts.forEach(function (c) { c.draw(); }); if (labChart) labChart.draw(); drawTrade(); }
  function start(saved) {
    if (saved && saved.sc && E.SC_BY_ID[saved.sc] && Array.isArray(saved.rules) && saved.rules.length && saved.rules.every(function (r) { return E.METHODS[r.method]; })) {
      st.sc = saved.sc; st.rules = saved.rules; st.sel = Math.min(saved.sel | 0, saved.rules.length - 1); st.zoom = saved.zoom || 'all'; st.seedIdx = Math.min(saved.seedIdx | 0, SEEDS.length - 1);
      if (['daily', 'flat', 'weekend'].indexOf(saved.profile) >= 0) st.profile = saved.profile;
    }
    var sel = $('lab-sc');
    E.SCENARIOS.forEach(function (m) { var o = el('option', null, m.title); o.value = m.id; sel.appendChild(o); });
    sel.value = st.sc;
    sel.addEventListener('change', function () { setScenario(sel.value); });
    $('lab-method').addEventListener('change', function () {
      var m = $('lab-method').value; st.rules[st.sel] = { method: m, params: defaultsFor(st.sc, m) }; buildLabControls(); recompute(); snapshot();
    });
    $('lab-profile').value = st.profile;
    $('lab-profile').addEventListener('change', function () { st.profile = $('lab-profile').value; st.zoom = 'all'; recompute(); snapshot(); });
    $('lab-med3').addEventListener('change', function () {
      var on = $('lab-med3').checked;
      st.rules.forEach(function (r) { if (usesBase(r)) r.params.base = on ? 'med3' : 'd1'; });
      buildLabControls(); recompute(); snapshot();
    });
    $('lab-preset-new').addEventListener('click', function () { st.rules = clone(RS.merged.rules[st.sc]); st.sel = 0; buildLabControls(); recompute(); snapshot(); });
    $('lab-preset-old').addEventListener('click', function () { st.rules = clone(RS.baseline.rules[st.sc]); st.sel = 0; buildLabControls(); recompute(); snapshot(); });
    $('lab-seed').addEventListener('click', function () { st.seedIdx = (st.seedIdx + 1) % SEEDS.length; st.zoom = 'all'; recompute(); snapshot(); });
    $('lab-copy').addEventListener('click', function () {
      var b = $('lab-copy');
      try { navigator.clipboard.writeText($('lab-promql').textContent).then(function () { b.textContent = '已複製'; setTimeout(function () { b.textContent = '複製'; }, 1500); }, function () { b.textContent = '請手動選取複製'; }); }
      catch (e) { b.textContent = '請手動選取複製'; }
    });
    $('lab-trade').addEventListener('mousemove', tradeHover);
    $('lab-trade').addEventListener('mouseleave', function () { $('trade-tip').style.display = 'none'; });
    labChart = new Chart($('lab-chart'), $('lab-tip'), false);
    buildHero();
    buildPatterns();
    buildBenignCard();
    Array.prototype.forEach.call(document.querySelectorAll('[data-go]'), function (b) {
      b.addEventListener('click', function () { var t = $(b.getAttribute('data-go')); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    });
    buildLabControls();
    recompute();
    setTimeout(computeScores, 30);
    var rt = null;
    window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(redrawAll, 120); });
    try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redrawAll); } catch (e) { /* 舊瀏覽器 */ }
    new MutationObserver(redrawAll).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawAll);
    snapshot();
  }
  if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(start);
  else start((window.claude && window.claude.hot && window.claude.hot.data) || {});
})();
