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
  var ALERT_NAME = { queue_steady: 'QueueBuildingUp', queue_zigzag: 'QueueBuildingUp', // 同一個指標、同一份規則，告警名稱也一樣
    memory: 'MemoryCreeping', cpu: 'CpuCreeping', latency: 'LatencyDrifting' };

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
  var scoreRules = E.scoreRules, AB = E.ABLATION; // 有通知規則的，成績多一個 notice；其他欄位只看叫人的規則
  function tiered(rules) { return E.ofTier(rules, 'notify').length > 0; }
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
    var g = { w: w, h: h, ml: this.o.ml || (this.compact ? 40 : 50), mr: 12, mt: (this.compact ? 26 : 12) + lanes * 15, mb: 24 };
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
    if (sc.limit != null) { // 「試」可以沒有極限
    var ly = Math.round(Y(sc.limit)) + 0.5;
    x2.beginPath(); x2.moveTo(g.ml, ly); x2.lineTo(g.ml + g.pw, ly); x2.stroke(); x2.setLineDash([]);
    x2.fillStyle = ink2; x2.textAlign = 'left'; x2.textBaseline = 'bottom';
    x2.font = '11px ' + css('--f-body');
    x2.fillText((sc.meta.limitWord || '極限') + ' ' + fmtVal(sc.limit, sc.meta.unit), g.ml + 4, ly - 3);
    } else x2.setLineDash([]);
    // 指標線：每個像素欄取最小和最大，才不會把突波畫丟
    x2.strokeStyle = css('--s1'); x2.lineWidth = this.compact ? 1.75 : 1.5; x2.lineJoin = 'round'; x2.beginPath();
    var cols = Math.floor(g.pw), per = span / cols, pen = false; // pen：NaN（沒有資料）的地方，筆要抬起來
    if (per <= 1) { for (i = i0; i <= i1; i++) { if (x[i] !== x[i]) { pen = false; continue; } if (!pen) x2.moveTo(X(i), Y(x[i])); else x2.lineTo(X(i), Y(x[i])); pen = true; } }
    else {
      for (var cx = 0; cx < cols; cx++) {
        var a0 = i0 + Math.floor(cx * per), a1 = Math.min(i1, i0 + Math.floor((cx + 1) * per)), mn = Infinity, mx = -Infinity;
        for (i = a0; i <= a1; i++) { if (x[i] < mn) mn = x[i]; if (x[i] > mx) mx = x[i]; }
        var px = g.ml + cx + 0.5; if (mn === Infinity) { pen = false; continue; }
        if (!pen) x2.moveTo(px, Y(mn)); else x2.lineTo(px, Y(mn));
        x2.lineTo(px, Y(mx)); pen = true;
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
    var i = Math.round(this._i0 + (mx - g.ml) / g.pw * this._span), lines = this.tipLines(i);
    this.tip.innerHTML = ''; var tip = this.tip;
    lines.forEach(function (s) { tip.appendChild(el('div', null, s)); });
    tip.style.display = 'block';
    var tw = tip.offsetWidth, left = mx + 12; if (left + tw > g.w) left = mx - tw - 12;
    tip.style.left = Math.max(0, left) + 'px'; tip.style.top = (g.mt + 6) + 'px';
  };
  Chart.prototype.tipLines = function (i) { // 「試」那一頁會換成自己的說法
    var o = this.o, sc = o.sc, t = timeParts(sc, i);
    var lines = [t.md + ' ' + t.hm, sc.meta.short.split(' ')[0] + '：' + fmtVal(sc.series.main[i], sc.meta.unit)];
    (o.lanes || []).forEach(function (ln) {
      ln.eps.forEach(function (e) { if (i >= e.start && i < e.end) lines.push(ln.full + '：叫了' + (e.kind === 'fa' ? '（亂叫）' : '')); });
    });
    sc.incidents.forEach(function (inc, k) { if (i >= inc.onset && i <= inc.end) lines.push('事故 ' + (k + 1) + '：' + (i < inc.impact ? '使用者還沒感覺' : '使用者已經有感')); });
    return lines;
  };
  function niceStep(raw) {
    var p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
  }

  /* ---------- 複製到剪貼簿：新的方法不行就用舊的，都不行就請人手動選 ---------- */
  function copyText(btn, text, failMsg) {
    var old = btn.dataset.label || (btn.dataset.label = btn.textContent);
    function ok() { btn.textContent = '已複製'; setTimeout(function () { btn.textContent = old; }, 1500); }
    function legacy() {
      try { var ta = el('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
        document.body.appendChild(ta); ta.select(); var done = document.execCommand('copy'); document.body.removeChild(ta); return done; } catch (e) { return false; }
    }
    function fail() { if (legacy()) ok(); else btn.textContent = failMsg || '複製不了，請手動選取'; }
    try { navigator.clipboard.writeText(text).then(ok, fail); } catch (e) { fail(); }
  }

  /* ---------- PromQL 文字 ---------- */
  function rulePromql(scId, rule, idx, total, tier) {
    var m = E.METHODS[rule.method], p = rule.params;
    var M = m.ratio ? 'txn_duration_seconds' : PROM_MAIN[scId];
    var le = rule.series === 'bad30' ? '30' : '15';
    var name = ALERT_NAME[scId] + (total > 1 ? (idx + 1) : '');
    var expr = m.promql(p, M, { le: le, alert: name });
    function block(s) { return '\n  expr: |\n' + s.split('\n').map(function (l) { return '    ' + l; }).join('\n'); }
    var out = (m.records ? (rule.method === 'sigma_nojump' ? '# sigma：最近 3 天平常自己抖多大。先算好、存起來（recording rule），每分鐘掃 3 天\n' : '# 倍數先算好、存起來（recording rule）\n') + m.records(p, M).map(function (r) { return '- record: ' + r.record + block(r.expr) + '\n'; }).join('') + (rule.method === 'sigma_nojump' ? '' : '# ALERTS 是 Prometheus 自己記的「現在哪些告警在叫」。叫了之後，掉到 ' + p.clear + ' 倍以下才解除\n') : '') + '- alert: ' + name + block(expr);
    if (p.forMin) out += '\n  for: ' + p.forMin + 'm';
    if (p.keepMin) out += '\n  keep_firing_for: ' + p.keepMin + 'm';
    if (tier) out += '\n  labels:\n    severity: ' + tier; // 分兩層的才寫
    return out;
  }
  function rulesPromql(scId, rules) {
    var usesBurn = rules.some(function (r) { return E.METHODS[r.method].ratio; });
    var head = scId !== 'latency' ? '' : usesBurn ? '# histogram 要有 le="15" 這一格，才算得出「超過 15 秒的比例」\n'
      : '# txn:p95_seconds 是 recording rule：\n#   histogram_quantile(0.95, sum by (le) (rate(txn_duration_seconds_bucket[5m])))\n';
    return head + rules.map(function (r, i) { return rulePromql(scId, r, i, rules.length, tiered(rules) ? E.tierOf(r) : ''); }).join('\n\n');
  }
  function ruleSentence(rule, sc) { return ruleCore(rule, sc) + (rule.params.keepMin ? '；叫了之後至少亮 ' + Math.round(rule.params.keepMin / 60) + ' 小時' : ''); }
  function namedRule(rule, meta) { return AB.nameOf(rule, meta.id) + '：' + ruleSentence(rule, { meta: meta }); } // 固定的名字在前，說明在後
  function mainIdx(scId, rules) { // 調規則時先選為這個模式寫的那條，不是保底那條
    for (var i = 0; i < rules.length; i++) if (!AB.isNet(rules[i], scId) && AB.own(rules[i], scId)) return i;
    return 0;
  }
  function overBase(p) { // 「平常」的定義寫在第 1 站最上面
    var b = p.base === 'med3' ? '平常' : p.base === 'w1' ? '上週同一天' : '昨天同時段'; return p.ratio >= 2 ? '超過' + b + '的 ' + p.ratio + ' 倍' : '比' + b + '高出 ' + Math.round((p.ratio - 1) * 100) + '%';
  }
  function ruleCore(rule, sc) {
    var p = rule.params, u = sc.meta.unit, f = p.forMin ? '，撐 ' + p.forMin + ' 分鐘' : '';
    switch (rule.method) {
      case 'static': return '高過 ' + fmtVal(p.thr, u) + f + '就叫';
      case 'slope': return '最近 ' + p.winMin + ' 分鐘的走勢是每小時漲超過 ' + fmtVal(p.perHour, u) + f + '就叫';
      case 'predict': return '照最近 ' + p.winMin + ' 分鐘的走勢，' + fmtDur(p.aheadMin) + '後會超過 ' + fmtVal(p.limit, u) + f + '就叫';
      case 'burn': return '超過 ' + (rule.series === 'bad30' ? 30 : 15) + ' 秒的比例，在 ' + p.longMin + ' 分鐘和 ' + p.shortMin + ' 分鐘兩個視窗都高過 ' + Math.round(p.factor * (p.budget || 0.05) * 100) + '%' + f + '就叫';
      case 'ratio_base': return overBase(p) + f + '就叫';
      case 'ratio_height': return overBase(p) + '，也高過 ' + fmtVal(p.height, u) + f + '就叫；掉到平常的 ' + p.clear + ' 倍以下才解除';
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
      var ar = firstStart(sr), ab = firstStart(sb), nt = null; if (sr.notice) sr.notice.episodes.forEach(function (e) { if (e.kind === 'hit' && e.inc === pick && nt === null) nt = e.start; }); // 通知層第一次通知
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
      var rp = el('p', 'rule'), two = tiered(rec), pageRs = E.ofTier(rec, 'page'); rp.appendChild(el('b', null, two ? '叫人：' : '規則：')); // 保底每個指標都有，寫在這一站最上面，不重複
      var main = pageRs.filter(function (r) { return !AB.isNet(r, meta.id); });
      function names(l) { return l.map(function (r) { return AB.nameOf(r, meta.id); }).join('、'); }
      rp.appendChild(document.createTextNode((two ? names(main) : main.map(function (r) { return namedRule(r, meta); }).join('；')) + '。')); // 分兩層的條數多，這裡只列名字，全句在下面的細節
      if (two) { rp.appendChild(el('br')); rp.appendChild(el('b', null, '通知' + (nt !== null ? '（早 ' + fmtLead((inc.impact - nt) * sc.step / 60) + '）' : '') + '：')); rp.appendChild(document.createTextNode(names(E.ofTier(rec, 'notify')) + '。')); }
      card.appendChild(rp);
      var pq = rulesPromql(meta.id, rec), row = el('div', 'tabs'), b = el('button', 'btn', '去調規則'), cp = el('button', 'btn', '複製規則'); b.type = 'button'; cp.type = 'button';
      b.addEventListener('click', function () { pickScenario(meta.id); location.hash = 'play-tune'; });
      cp.addEventListener('click', function () { copyText(cp, pq, '複製不了，請點開下面手動選取'); });
      row.appendChild(b); row.appendChild(cp); card.appendChild(row); row.className = 'tabs pat-act';
      var dt = el('details', 'more'), pre = el('pre'); pre.textContent = pq;
      dt.appendChild(el('summary', null, two ? '細節' : 'PromQL'));
      if (two) { var ul = el('ul', 'list small'); rec.forEach(function (r) { ul.appendChild(el('li', null, (E.tierOf(r) === 'notify' ? '通知｜' : '叫人｜') + namedRule(r, meta))); }); dt.appendChild(ul); }
      dt.appendChild(pre); row.appendChild(dt); // 跟按鈕同一排，打開才佔一整列
      host.appendChild(card);
      var ch = new Chart(cv, tip, true);
      ch.set({ sc: sc, i0: i0, i1: i1, marks: [{ i: ab, shape: 'sq', color: '--s3' }, { i: ar, shape: 'tri', color: '--s2' }] });
      miniCharts.push(ch);
    });
  }

  /* ---------- 看懂：六種模式的小走勢，加上不在主要評量裡的三種示意圖 ---------- */
  var SPARK = { w: 88, h: 28, pts: 96 }; // 設計尺寸記在這裡，不從 canvas 的屬性讀回來
  function silence() { // 只是示意圖：正常起伏，掉到 0，不回來。引擎裡沒有這種題目，也沒有上限可以畫
    var x = [], k;
    for (k = 0; k < SPARK.pts; k++) x.push(k < 58 ? 10 + 1.5 * Math.sin(k * 0.45) + 1.1 * Math.sin(k * 1.3 + 1) : Math.max(0, 10 - (k - 57) * 3.5));
    return { series: { main: x }, limit: null, color: '--ink-2' };
  }
  function errorsLike(rare) { // 也是示意圖：錯誤數平常就有、後來變多；或平常幾乎是 0、後來變密集。不是考題的資料
    var x = [], k;
    for (k = 0; k < SPARK.pts; k++) x.push(rare ? (k < 58 ? (k === 13 || k === 41 ? 1 : 0) : (k % 5 === 1 || k % 7 === 2 ? 1 + k % 3 : 0)) : (k < 58 ? 5 : 11) + 1.6 * Math.sin(k * 1.9) + 1.3 * Math.sin(k * 0.8 + 1));
    if (!rare) x.push(0); // 讓圖從 0 畫起，才看得出平常不是 0
    return { series: { main: x }, limit: null, color: '--ink-2' };
  }
  function drawSpark(c, sc, i0, i1) {
    var dpr = window.devicePixelRatio || 1, w = SPARK.w, h = SPARK.h, x = sc.series.main, v = [], k, i;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + 'px'; c.style.height = h + 'px';
    for (k = 0; k < SPARK.pts; k++) { // 每一格取平均
      var a = i0 + Math.floor((i1 - i0) * k / SPARK.pts), b = Math.max(a + 1, i0 + Math.floor((i1 - i0) * (k + 1) / SPARK.pts)), sum = 0;
      for (i = a; i < b; i++) sum += x[i];
      v.push(sum / (b - a));
    }
    var lim = sc.limit !== null, hi = Math.max(lim ? sc.limit : 0, Math.max.apply(null, v)), lo = Math.min.apply(null, v);
    function Y(q) { return h - 2 - (q - lo) / (hi - lo) * (h - 4); }
    var x2 = c.getContext('2d'); x2.setTransform(dpr, 0, 0, dpr, 0, 0); x2.clearRect(0, 0, w, h);
    if (lim) {
      x2.globalAlpha = 0.55; x2.setLineDash([4, 3]); x2.strokeStyle = css('--ink-2'); x2.lineWidth = 1;
      x2.beginPath(); x2.moveTo(0, Y(sc.limit)); x2.lineTo(w, Y(sc.limit)); x2.stroke(); x2.setLineDash([]); x2.globalAlpha = 1;
    }
    x2.strokeStyle = css(sc.color || '--s1'); x2.lineWidth = 1.5; x2.lineJoin = 'round'; x2.beginPath();
    v.forEach(function (q, j) { var px = 1 + j / (SPARK.pts - 1) * (w - 2); if (j) x2.lineTo(px, Y(q)); else x2.moveTo(px, Y(q)); });
    x2.stroke();
  }
  function jumpMember() { return E.REDTEAM.MEMBERS.filter(function (m) { return m.id === 'jump'; })[0]; }
  function buildSparks() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-spark]'), function (c) {
      var kind = c.getAttribute('data-spark');
      if (kind === 'silence' || kind.indexOf('errors') === 0) { var q = kind === 'silence' ? silence() : errorsLike(kind === 'errors_rare'), t = { c: c, draw: function () { drawSpark(c, q, 0, SPARK.pts); } }; t.draw(); miniCharts.push(t); return; }
      var id = kind, sc = id === 'jump' ? E.REDTEAM.build(jumpMember(), 1, window.REDTEAM_SEEDS[0])[0] : getSim(id, SEEDS[0]), inc = sc.incidents[0], run = inc.impact - inc.onset;
      var i0 = Math.max(0, inc.onset - (id === 'cpu' ? 2880 : Math.round(run * 0.5))); // CPU 往前多看兩天，才看得到日夜起伏
      var i1 = Math.min(inc.end, inc.impact + Math.max(3, Math.round(run * 0.08)));
      if (id === 'jump') { i0 = inc.onset - 40; i1 = inc.end + 30; } // 看得到跳上去，也看得到回來
      var s = { c: c, draw: function () { drawSpark(c, sc, i0, i1); } };
      s.draw(); miniCharts.push(s);
    });
  }
  function fillPlan() { // 作法那張表裡的數字，從程式帶入
    var v = { reset: E.TARGET.resetMin, hold: E.TARGET.limitHoldMin, jump: E.TARGET.jumpAlertMin, lead: E.TARGET.minLead, members: E.REDTEAM.MEMBERS.length, seeds: window.REDTEAM_SEEDS.length };
    Array.prototype.forEach.call(document.querySelectorAll('[data-fill]'), function (s) { s.textContent = v[s.getAttribute('data-fill')]; });
  }

  /* ---------- 自動搜尋的結果：數字全部來自 search-results.js（由 optimizer 的結果檔產生） ---------- */
  var SR = window.SEARCH, VERDICT = { yes: ['✓', '做得到', 'ok-t'], barely: ['△', '勉強', ''], no: ['✕', '做不到', 'no-t'] };
  var SEARCH_FA = 1; // 搜尋是用誤報預算 1 次跑的（和 optimize.js 的 SEARCH_FA 一樣）。現在不判誤報，只有講搜尋的那幾句會用到
  function int(v) { return v.toLocaleString('en-US'); }
  var SEARCH_LINE = { M0: '有叫到', M2: '誤報', M3: '解除時間', M4: '跳高反應時間' }; // 合不合格看的四條線，和 optimize.js 的 gate 一樣。M1 是分數，不在裡面
  function lineName(no) { return SEARCH_LINE[no]; }
  function byVerdict(v) { return SR.metrics.filter(function (m) { return m.verdict === v; }); }
  function searchResult() { // 一句話的結果，由結論代碼組出來
    return Object.keys(VERDICT).filter(function (v) { return byVerdict(v).length; }).map(function (v) {
      return byVerdict(v).map(function (m) { return m.name; }).join('、') + ' ' + (v === 'no' ? '只調參數' : '') + VERDICT[v][1];
    }).join('；') + '。';
  }
  function sideNote(who, a) { // 驗收資料上哪幾條線沒過；有叫到寫漏幾次
    return who + (a.fails.length ? a.fails.map(function (f) { return f === 'M0' ? '漏 ' + (a.M0[1] - a.M0[0]) + '/' + a.M0[1] + ' 次' : lineName(f) + '沒過'; }).join('、') : '合格');
  }
  function m1p(a) { var k = a.M1[0], n = a.M1[1]; return k === n ? '100%' : Math.min(99.9, Math.round(k / n * 1000) / 10).toFixed(1) + '%'; } // 和取捨曲線同一種寫法
  function m1(a) { return a.M1[0] + '/' + a.M1[1] + '（' + m1p(a) + '）'; }
  function m5(v) { return !isFinite(v) ? '有漏抓' : (v > 0 ? '早 ' : '晚 ') + Math.abs(v) + ' 分鐘'; }
  function buildSearch() {
    var fill = { total: int(SR.totals.evaluated), minutes: (SR.totals.seconds / 60).toFixed(1), result: searchResult(), fa: SEARCH_FA };
    Array.prototype.forEach.call(document.querySelectorAll('[data-search]'), function (s) { s.textContent = fill[s.getAttribute('data-search')]; });
    $('search-h').textContent = '程式怎麼調：試了 ' + fill.total + ' 組，' + Object.keys(VERDICT).filter(function (v) { return byVerdict(v).length; })
      .map(function (v, i) { return byVerdict(v).length + ' 個' + (i ? '' : '指標') + VERDICT[v][1]; }).join('、');
    var ns = SR.metrics.map(function (m) { return m.datasets.tuning; }), nv = SR.metrics.map(function (m) { return m.datasets.acceptance; });
    function span(a) { return Math.min.apply(null, a) + '–' + Math.max.apply(null, a); }
    $('search-data').textContent = '每個指標用 ' + span(ns) + ' 組資料調，另外 ' + span(nv) + ' 組驗收；驗收資料選完才看。';
    var heads = ['指標', '試了幾組', '幾組合格', '結論', '選中的參數', '提早抓到，和人工版比（驗收）'], tb = tableHead($('search-t'), heads);
    $('search-t').querySelector('th:nth-child(5)').appendChild(el('small', null, '沒有合格的，列最接近的'));
    $('search-t').querySelector('th:nth-child(6)').appendChild(el('small', null, '下面兩行：最慢一成早多久、合不合格'));
    SR.metrics.forEach(function (m) {
      var tr = el('tr'), c0 = el('th', null, m.name), v = VERDICT[m.verdict], a = m.chosen.acceptance, h = m.hand.acceptance; c0.scope = 'row'; tr.appendChild(c0);
      [['num', int(m.evaluated)], ['num', int(m.feasible)], ['sv ' + v[2], v[0] + ' ' + v[1]]].forEach(function (x, i) { var td = el('td', x[0], x[1]); td.setAttribute('data-l', heads[i + 1]); tr.appendChild(td); });
      var p = el('td', 'sp'); p.setAttribute('data-l', m.feasible ? '選中的' : '最接近的'); m.chosen.rules.forEach(function (r) { p.appendChild(el('span', null, r)); }); tr.appendChild(p);
      var c = el('td', 'sp'); c.setAttribute('data-l', '驗收，提早抓到');
      c.appendChild(el('span', null, m1p(a) + '；人工版 ' + m1p(h))); c.appendChild(el('small', null, '最慢一成' + m5(a.M5) + '；人工版' + m5(h.M5))); c.appendChild(el('small', null, sideNote('這組', a) + '；' + sideNote('人工版', h))); tr.appendChild(c);
      tb.appendChild(tr);
    });
    byVerdict('no').forEach(function (m) {
      var p = SR.probes[m.id], t = m.name + '：' + m.conflict.map(function (c) { return c.map(lineName).join('和') + '沒有一組同時過'; }).join('；');
      if (p && p.feasible && p.needsStatic) t += '；加一條較低的固定門檻就有合格的（驗收也' + (p.chosen.acceptance.fails.length ? '不' : '') + '合格），提早抓到 ' + m1(p.chosen.acceptance) + '，但最慢一成的提早時間從 ' + m.hand.acceptance.M5 + ' 分鐘掉到 ' + p.chosen.acceptance.M5 + ' 分鐘';
      else if (p && !p.feasible) t += '；另外試了 ' + int(p.evaluated) + ' 組，也沒有';
      $('search-why').appendChild(el('li', null, t + '。'));
    });
    byVerdict('barely').forEach(function (m) {
      var a = m.chosen.acceptance, t = m.name + '：' + int(m.evaluated) + ' 組只有 ' + int(m.feasible) + ' 組合格，提早抓到最多 ' + m1(m.chosen.tuning);
      if (a.fails.length) t += '；選中的那組' + sideNote('驗收', a) + (a.fails.indexOf('M2') >= 0 ? '（' + a.M2 + ' 次）' : '');
      $('search-why').appendChild(el('li', null, t + '。'));
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-open-search]'), function (a) { // 換到第 4 站之後，打開那一段
      a.addEventListener('click', function () { setTimeout(function () { $('search').open = true; $(a.getAttribute('data-open-search') || 'search').scrollIntoView(); }, 60); });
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
      { i: inc.onset, color: '--ink-2', text: '開始飄，還在規格內。' },
      { i: inc.impact, color: '--crit', text: '超出規格，使用者有感。' }
    ];
    if (an !== null) steps.push({ i: an, color: '--s2', text: '新做法叫，' + (an < inc.impact ? '早 ' : '晚 ') + gap(an) + '。' });
    if (ao !== null) steps.push({ i: ao, color: '--s3', text: '現在的做法叫，' + (ao < inc.impact ? '早 ' : '晚 ') + gap(ao) + '。' });
    steps.sort(function (a, b) { return a.i - b.i; });
    var ol = $('hero-steps'), day = timeParts(sc, steps[0].i).md; ol.innerHTML = '';
    steps.forEach(function (st, k) {
      st.n = k + 1;
      var li = el('li'), dot = el('span', 'dot', '' + st.n), t = timeParts(sc, st.i);
      dot.style.background = 'var(' + st.color + ')';
      li.appendChild(dot); li.appendChild(el('span', 't num', (t.md === day ? '' : t.md + ' ') + t.hm)); li.appendChild(el('span', null, st.text));
      ol.appendChild(li);
    });
    var big = an === null ? '這一次新做法沒抓到。' : '新做法比使用者早 ' + gap(an) + '。';
    big += ao === null ? '現在的做法沒叫。' : (ao < inc.impact ? '現在的做法只早 ' + gap(ao) + '。' : '現在的做法晚 ' + gap(ao) + '。');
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
    card.appendChild(el('h3', null, rang(sr) ? '沒事的時候，新做法也叫了' : '沒事的時候，不叫'));
    card.appendChild(el('p', null, '同一個 queue，也是忽上忽下，但谷底沒抬高。在這裡叫，就算亂叫。'));
    var box = el('div', 'chartbox'), cv = el('canvas'), tip = el('div', 'tip');
    cv.setAttribute('height', '170'); cv.setAttribute('aria-label', '良性的忽上忽下，沒有事故');
    box.appendChild(cv); box.appendChild(tip); card.appendChild(box);
    var res = el('div', 'res');
    res.appendChild(el('span', null, '▲ 新做法')); res.appendChild(el('span', 'num', (rang(sr) ? '叫了（亂叫）' : '沒叫 ✓') + (sr.notice && rang(sr.notice) ? '，只通知' : '')));
    res.appendChild(el('span', 'muted', '■ 現在的做法')); res.appendChild(el('span', 'num muted', rang(sb) ? '叫了（亂叫）' : '沒叫 ✓'));
    card.appendChild(res);
    $('pats').appendChild(card);
    var ch = new Chart(cv, tip, true); ch.set({ sc: sc, i0: i0, i1: i1, marks: [] }); miniCharts.push(ch);
  }

  /* ---------- 排隊計算：一次只做一小塊，而且只算畫面上正在看的那一區 ---------- */
  var layer = '', room = '', lastRoom = 'rules', jobs = [], running = false;
  function addJob(j) { jobs.push(j); kick(); }
  function kick() {
    if (running) return;
    var ready = jobs.filter(function (q) { return q.wanted(); }), j = ready.filter(function (q) { return !q.low; })[0] || ready[0]; if (!j) return; // low：整份重算，讓別的先做
    running = true;
    setTimeout(function () {
      var t0 = performance.now(), more = true;
      while (more && performance.now() - t0 < 24) more = j.step();
      running = false;
      if (!more) { jobs.splice(jobs.indexOf(j), 1); j.done(); }
      kick();
    }, 0);
  }

  /* ---------- 成績 ---------- */
  function tally(raw, keys) { // raw[k][模式] = 逐組分數 → 各模式、各類事故、合計
    var out = { by: {}, kind: {}, total: {} };
    E.SCENARIOS.forEach(function (m) {
      out.by[m.id] = {}; out.kind[m.id] = {}; keys.forEach(function (k) { out.by[m.id][k] = E.aggregate(raw[k][m.id]); });
      if (raw.merged) raw.merged[m.id].forEach(function (s) { s.incidents.forEach(function (r) {
        var o = out.kind[m.id][r.kind] || (out.kind[m.id][r.kind] = { leads: [], runways: [] });
        o.leads.push(r.caught ? r.lead : -Infinity); o.runways.push(r.runway);
      }); });
      Object.keys(out.kind[m.id]).forEach(function (kd) {
        var o = out.kind[m.id][kd], up = function (a, b) { return a - b; }; o.leads.sort(up); o.runways.sort(up);
        o.minLead = o.leads[0]; o.medLead = o.leads[Math.floor((o.leads.length - 1) / 2)]; o.minRunway = o.runways[0]; o.n = o.leads.length;
      });
    });
    keys.forEach(function (k) { out.total[k] = E.aggregate(E.SCENARIOS.reduce(function (l, m) { return l.concat(raw[k][m.id]); }, [])); });
    return out;
  }
  function scoreJob(opt, keys, wanted, done) { // 20 組資料 × 5 種狀況，一次一組，資料用完就丟
    var raw = {}, list = [], pos = 0;
    keys.forEach(function (k) { raw[k] = {}; E.SCENARIOS.forEach(function (m) { raw[k][m.id] = []; }); });
    E.SCENARIOS.forEach(function (m) { SEEDS.forEach(function (s) { list.push([m.id, s]); }); });
    addJob({ wanted: wanted,
      step: function () {
        var id = list[pos][0], sc = E.simulate(id, list[pos][1], opt);
        keys.forEach(function (k) { raw[k][id].push(scoreRules(sc, RS[k].rules[id])); });
        return ++pos < list.length;
      },
      done: function () { done(tally(raw, keys)); } });
  }
  /* ---------- 規則判斷：誰先叫、每條規則的功與過。打開這一區才算，圖先畫好，表後補 ---------- */
  var abl = null;
  function ensureAblation() {
    if (abl) return;
    abl = AB.create(RS.merged.rules, SEEDS, window.REDTEAM_SEEDS);
    var shown = false;
    addJob({ wanted: function () { return room === 'rules' || room === 'score'; },
      step: function () {
        var more = abl.step();
        if (!shown && abl.done() >= abl.nFirst) { shown = true; renderCoverage(); }
        $('abl-h').textContent = '每條規則的功與過：計算中 ' + Math.round(abl.done() / abl.total * 100) + '%';
        return more;
      },
      done: function () { AR = abl.result(); renderAblation(AR); renderReport(); } });
  }
  function tableHead(t, labels) {
    t.innerHTML = ''; var h = el('thead'), r = el('tr'), b = el('tbody');
    labels.forEach(function (x) { var c = el('th', null, x); c.scope = 'col'; r.appendChild(c); });
    h.appendChild(r); t.appendChild(h); t.appendChild(b); return b;
  }
  function renderCoverage() { // 每種模式，每種規則單獨看，誰最常最早叫
    var used = AB.KINDS.filter(function (k) { return E.SCENARIOS.some(function (m) { return RS.merged.rules[m.id].some(function (r) { return AB.kindOf(r, m.id) === k; }); }); });
    var tb = tableHead($('cov'), ['模式', '最常先叫人的規則（次數）']);
    E.SCENARIOS.map(function (m) { return [m.id, m.short]; }).concat([['jump', jumpMember().name]]).forEach(function (q) {
      var w = abl.first[q[0]], top = Math.max.apply(null, w.rules.map(function (r) { return r.first; })), tr = el('tr'), c0 = el('th', null, q[1]); c0.scope = 'row'; tr.appendChild(c0);
      var td = el('td'), win = w.rules.filter(function (r) { return r.first === top; }); // 名字太長，一種規則一欄放不下，所以只列最常先叫的
      td.appendChild(document.createTextNode(win.map(function (r) { return r.kind.full; }).join('、') + ' ')); td.appendChild(el('span', 'num', top + '/' + w.n));
      tr.appendChild(td); tb.appendChild(tr);
    });
    var ul = $('cov-kinds'); ul.innerHTML = '';
    used.forEach(function (k) { var li = el('li'); li.appendChild(el('b', null, k.full)); li.appendChild(document.createTextNode('：' + k.what)); ul.appendChild(li); });
    if (tiered(RS.merged.rules.queue_steady)) { var t8 = el('li'); t8.appendChild(el('b', null, 'Strategy 8 分級')); t8.appendChild(document.createTextNode('：Queue 分叫人、通知兩層')); ul.appendChild(t8); }
  }
  function renderAblation(a) {
    function n1(v) { return v.toFixed(v && Math.abs(v) < 0.1 ? 2 : 1); }
    function row(tb, name, sub, r) {
      var tr = el('tr'), c0 = el('th', null, name), c2 = el('td', 'num', n1(r.solo) + ' 次'), d = -r.fa; c0.scope = 'row'; if (sub) c0.appendChild(el('small', null, sub)); tr.appendChild(c0);
      tr.appendChild(el('td', 'num', r.lost + ' 次')); c2.appendChild(el('small', null, '拿掉它 ' + (d > 0 ? '+' : d < 0 ? '−' : '±') + n1(Math.abs(d)))); tr.appendChild(c2);
      tr.appendChild(el('td', r.bad ? 'no-t' : '', (r.bad ? '✕ ' : '') + r.tag)); tb.appendChild(tr);
    }
    var head = ['少了它，會漏', '它誤報／14 天', '判定'], bad = a.rows.filter(function (r) { return r.bad; }), idle = a.rows.filter(function (r) { return r.lost === 0 && !r.bad; });
    var tb = tableHead($('abl-t'), ['規則'].concat(head));
    a.rows.forEach(function (r) { row(tb, r.name, r.full, r); });
    if (a.notices.length) { // 通知層：同一張表，自己一段
      var hr = el('tr', 'abl-nt'); ['通知層', '少提早通知', '沒事時通知／14 天', '判定'].forEach(function (x) { var c = el('th', null, x); c.scope = 'col'; hr.appendChild(c); }); tb.appendChild(hr);
      a.notices.forEach(function (r) { row(tb, r.name, r.full, r); });
    }
    var td = tableHead($('abl-d'), ['種類'].concat(head));
    a.kinds.forEach(function (k) { row(td, k.kind.full, '用在 ' + k.used + ' 個指標', k); });
    $('abl-h').textContent = '每條規則的功與過：' + (a.notices.length ? '叫人的 ' : '') + a.rows.length + ' 條裡，' + bad.length + ' 條只有誤報' + (idle.length ? '，' + idle.length + ' 條還沒用到' : '');
    $('abl-share').textContent = 'Queue 叫人的規則一起掛在同一個指標上：忽上忽下的資料每 14 天誤報 ' + a.share.fa.toFixed(1) + ' 次（分開算時 ' + a.share.own.toFixed(1) + ' 次）。';
    var x = a.ex[0], y = a.ex[1];
    $('abl-ex').textContent = '取捨的例子：Latency 的 Strategy 1 保底門檻，撐 ' + x.hold + ' 分鐘就叫，每 14 天誤報 ' + x.fa.toFixed(1) + ' 次；撐 ' + y.hold + ' 分鐘，' + y.fa.toFixed(1) + ' 次。只停 12 分鐘的跳高，兩種各抓到 ' + x.early + '/' + x.n + ' 和 ' + y.early + '/' + y.n + '。';
    $('abl-note').textContent = '整組在評量報告那 ' + a.sum.holdSets + ' 組資料上誤報 ' + a.sum.holdFa + ' 次，在紅隊的誘餌和正常題上 ' + a.sum.quietFa + ' 次。' +
      (idle.length ? '「沒用到」：在這批題上，拿掉也沒差。直接跳起來的題目只出在 Latency，其他指標的 Strategy 1 保底門檻還沒考到。' : '') + (idle.some(function (r) { return r.rule.method === 'ratio_nojump'; }) ? 'Latency 用倍數量的那條，在這裡（基準型態）沒用到，雜訊大的時候才補得上慢的。' : '');
  }
  var S = null, mainAsked = false, baseAsked = false, cmpAsked = false, cond = 'normal', CMP = ['merged', 'mergedD1', 'A', 'B'];
  /* 總成績：先用存好的（site/regime-results.js），一打開就有。存的和頁面上的規則、種子、型態對不起來，才現場算 */
  var O = null, R = null, RG = null, fresh = ''; // O：總成績 { merged, baseline }；R：每種型態的成績 { counts, rows }；RG：正在跑的工作；fresh：'stored' 存好的、'live' 這台裝置算的
  function use(data, from) { R = data; fresh = from; O = {}; KEYS.forEach(function (k) { O[k] = E.overall(R.rows[k]); }); renderGoals(); renderReport(); }
  function ensureMain() {
    if (mainAsked) return; mainAsked = true;
    var q = window.REGIME_RESULTS, key = E.REDTEAM.regimeKey({ merged: RS.merged.rules, baseline: RS.baseline.rules }, SEEDS, window.REDTEAM_SEEDS);
    if (q && q.key === key) use(E.REDTEAM.regimeUnpack(JSON.stringify(q.data)), 'stored'); else compute();
  }
  function compute() { // 在這台裝置上算。有存好的就拿來比
    if (RG) return;
    var had = fresh === 'stored' ? JSON.stringify(window.REGIME_RESULTS.data) : '', nDone = 0;
    RG = E.REDTEAM.regimeJob({ merged: RS.merged.rules, baseline: RS.baseline.rules }, SEEDS, window.REDTEAM_SEEDS);
    $('rep-run').disabled = true;
    addJob({ low: true, wanted: function () { return layer === 'understand' || room === 'score'; },
      step: function () {
        var more = RG.step(), n = RG.rows.merged.length; progress(RG.done() / RG.total);
        if (!R && more && n > nDone) { nDone = n; renderRegimes(); } // 沒有存好的可看：做完一種，先填一列
        return more;
      },
      done: function () {
        var text = E.REDTEAM.regimePack(RG), same = had && JSON.stringify(JSON.parse(text)) === had; RG = null;
        $('rep-run').disabled = false; $('rep-run-s').textContent = !had ? '算完了' : same ? '算完：和存好的一樣 ✓' : '和存好的不一樣，已換新';
        if (!same) use(E.REDTEAM.regimeUnpack(text), 'live');
      } });
  }
  function progress(p) {
    var pc0 = Math.floor(p * 100) + '%', t = '計算中… ' + pc0 + '（' + E.REGIMES.length + ' 種資料型態，做完 ' + RG.rows.merged.length + ' 種）';
    function put(id, x) { if ($(id).textContent !== x) $(id).textContent = x; }
    put('rep-run-s', '計算中 ' + pc0); if (!R) { put('goals-foot', t); put('rep-ctl', t); }
  }
  function ensureBase() { // 第 2、3 節要用的基準型態明細：打開那一節才算
    if (baseAsked) return; baseAsked = true;
    scoreJob({}, KEYS, function () { return room === 'score'; }, function (r) { S = r; S.cond = {}; renderScore(); renderCompare(); });
  }
  function ensureCompare() { // 委員會比較和壓力測試：打開「打分數」才算
    if (cmpAsked) return; cmpAsked = true;
    var want = function () { return room === 'score' && !!S; };
    scoreJob({}, ['mergedD1', 'A', 'B'], want, function (r) {
      E.SCENARIOS.forEach(function (m) { Object.keys(r.by[m.id]).forEach(function (k) { S.by[m.id][k] = r.by[m.id][k]; }); });
      Object.keys(r.total).forEach(function (k) { S.total[k] = r.total[k]; });
      S.cmp = true; renderCompare();
    });
    (window.CONDITIONS || []).forEach(function (c) { scoreJob(c.opt, CMP, want, function (r) { S.cond[c.key] = r; renderCompare(); }); });
  }
  /* ---------- 評量指標：看懂的現況表和評量報告都從這一份清單畫，數字和過不過關只算一次 ---------- */
  var KEYS = ['merged', 'baseline'], WHO = { merged: '新做法', baseline: '現在的做法' }, AR = null; // AR：功與過那張表的結果
  function nb(s) { return s.replace(/ /g, '\u00a0'); }
  function ruleCount(k) { // 同一個指標上的同一條規則只算一條
    var seen = {}; E.SCENARIOS.forEach(function (m) { RS[k].rules[m.id].forEach(function (r) { seen[m.metric + JSON.stringify(r)] = 1; }); }); return Object.keys(seen).length;
  }
  function tierCount(k, tier) { // 某一層有幾條，同樣只算一次
    var seen = {}; E.SCENARIOS.forEach(function (m) { E.ofTier(RS[k].rules[m.id], tier).forEach(function (r) { seen[m.metric + JSON.stringify(r)] = 1; }); }); return Object.keys(seen).length;
  }
  function badRules() { return AR.rows.filter(function (r) { return r.bad; }).length; }
  /* 看懂的現況表和報告的 M0–M5 都是總成績：每一項取最差的資料型態（E.overall） */
  function sum(k) { return O && O[k]; }
  function at(w) { return w.same ? '都一樣' : w.row.regime.name; } // 最差的是哪一種資料型態
  var T = E.TARGET, METRICS = [ // get 回傳 { v 結果, d 樣本數或補充, ok 要判合不合格的才有 }；還沒算完回傳 null。M1–M5 的編號和 optimize.js 一樣，M0 是後來加的底線
    { no: 'M0', name: '有叫到率', role: '底線', def: '事故期間到結束後 ' + E.TAIL_MIN + ' 分鐘內有告警，晚叫也算', thr: '100%', short: '100%，晚叫也算',
      get: function (k) { var t = sum(k); return t && { v: pc(t.caught.v), d: at(t.caught), ok: t.fails.indexOf('M0') < 0 }; } },
    { no: 'M1', name: '提早抓到率', role: '主要分數', def: '至少早使用者有感 ' + T.minLead + ' 分鐘就叫的比例', thr: '越高越好', short: '越高越好',
      cap: function () { var t = sum('merged'); return t && t.main.row.neverEarly ? '最多 ' + pc(t.main.row.maxRecall) : ''; }, // 有些事故從開始到有感太短，不可能提早
      get: function (k) { var t = sum(k); return t && { v: pc(t.main.v), d: at(t.main), low: '下限 ' + pc(t.main.row.recallLo) }; } },
    { no: 'M2', name: '誤報', role: '代價', def: '每 14 天，不在事故期間的告警；最差的模式算。只列次數，不判合不合格', thr: '越少越好', short: '14 天幾次，越少越好',
      get: function (k) { var t = sum(k); return t && { v: faNum(t.faClean.v) + ' 次', d: t.faClean.v ? at(t.faClean) + ' ' + t.faClean.row.faClean.metric : '都一樣' }; } },
    { no: 'M3', name: '解除時間', role: '過關線', def: '事故結束到告警關閉；看最慢的一成', thr: '≤ ' + T.resetMin + ' 分鐘', short: '最慢的一成 ≤ ' + T.resetMin + ' 分鐘',
      get: function (k) { var t = sum(k); return t && { v: fmtDur(t.reset.v), d: at(t.reset), ok: t.fails.indexOf('M3') < 0 }; } },
    { no: 'M4', name: '跳高反應時間', role: '過關線', def: '直接跳過極限時，從開始到叫；看最慢的一次', thr: '≤ ' + T.jumpAlertMin + ' 分鐘', short: '≤ ' + T.jumpAlertMin + ' 分鐘',
      get: function (k) { var t = sum(k); return t && { v: t.jump.v === Infinity ? '沒叫' : fmtDur(t.jump.v), d: at(t.jump), ok: t.fails.indexOf('M4') < 0 }; } },
    { no: 'M5', name: '提早時間', role: '平手時', def: '最慢的一成早多久；期望最慢一次早 ' + T.minLead + ' 分鐘', thr: '越早越好', short: '看最慢的一成',
      get: function (k) { var t = sum(k); return t && { v: leadWord(t.lead.v), d: at(t.lead) }; } },
    { no: 'M6', name: '功', role: '取捨', def: '拿掉這條，會多漏幾次', thr: '> 0', abl: true,
      get: function (k) { return k !== 'merged' ? { v: '—' } : AR && { v: AR.rows.filter(function (r) { return r.lost > 0; }).length + '/' + AR.rows.length + ' 條', d: '功 > 0' }; } },
    { no: 'M7', name: '過', role: '取捨', def: '這條帶來幾次誤報', thr: '越少越好', abl: true,
      get: function (k) { return k !== 'merged' ? { v: '—' } : AR && { v: badRules() + '/' + AR.rows.length + ' 條', d: '只有誤報' }; } },
    { no: 'M8', name: '誤差範圍', role: '參考', def: '提早抓到率有 95% 把握的最低值', thr: '與 M1 一起列出',
      get: function (k) { var t = sum(k); return t && { v: pc(t.main.row.recallLo), d: 'n = ' + t.main.row.n }; } }
  ];
  function faNum(v) { return v >= 100 ? '' + Math.round(v) : v.toFixed(1); }
  function verdictOf(k) { // 合格 = 底線守住、兩條過關線都過；主要分數和誤報沒有線，不在這裡判
    var bad = METRICS.filter(function (m) { var r = m.get(k); return r && r.ok === false; });
    return { pass: !bad.length, word: bad.length ? '不合格' : '合格', bad: bad };
  }
  function badge(ok) { return el('span', 'bdg ' + (ok ? 'ok' : 'no'), ok ? '✓ 通過' : '✕ 未通過'); }
  function renderGoals() { // 還沒算完時先把列畫出來
    var tb = $('goals');
    tb.innerHTML = '';
    var th = el('thead'), hr = el('tr'), bd = el('tbody');
    ['項目', WHO.merged, WHO.baseline].forEach(function (x) { var c = el('th', null, x); c.scope = 'col'; hr.appendChild(c); }); th.appendChild(hr); tb.appendChild(th); tb.appendChild(bd);
    METRICS.slice(0, 6).forEach(function (m) {
      var main = m.role === '主要分數', tr = el('tr', main ? 'main' : null), c0 = el('th'); c0.scope = 'row';
      c0.appendChild(el('span', 'gt', m.role)); c0.appendChild(el('b', null, m.name)); c0.appendChild(el('small', null, m.cap && m.cap() ? m.cap() + '；' + m.short : m.short)); tr.appendChild(c0);
      KEYS.forEach(function (k) {
        var td = el('td'), r = m.get(k); td.appendChild(el('span', 'gv num', r ? r.v : '計算中'));
        if (r && main) td.appendChild(el('small', null, r.low));
        else if (r) { if (r.ok !== undefined) td.appendChild(badge(r.ok)); }
        tr.appendChild(td);
      });
      bd.appendChild(tr);
    });
    if (!O) return;
    var v = verdictOf('merged');
    $('goals-src').textContent = fresh === 'stored' ? '存好的成績' : '這台裝置剛算的';
    $('goals-verdict').textContent = '結論：' + v.word + '。七種資料型態裡最差的。';
    var win = function (get, up) { return E.REGIMES.filter(function (_, i) { var a = get(R.rows.merged[i]), b = get(R.rows.baseline[i]); return up ? a > b : a < b; }).length + '/' + E.REGIMES.length; }, fw = O.merged.faClean, fi = R.rows.merged.indexOf(fw.row);
    $('plan-found').textContent = '結果：提早抓到 ' + win(function (r) { return r.recall; }, true) + ' 種型態較多；誤報 ' + win(function (r) { return r.faClean.v; }) + ' 種較少，最差「' + fw.row.regime.name + '」' + faNum(fw.v) + '，對照組 ' + faNum(R.rows.baseline[fi].faClean.v) + ' 次。';
    $('goals-foot').textContent = v.pass ? '都是模擬資料。' : '未通過：' + v.bad.map(function (m) { return m.name; }).join('、') + '。';
  }
  function pill(a) { // 單一狀況：只看有叫到、解除時間
    var why = []; if (!a.passCaught) why.push('漏抓'); if (!a.passReset) why.push('解除時間');
    var b = badge(!why.length); if (why.length) b.textContent += '：' + why.join('、'); return b;
  }
  function gridHead(t, labels) {
    t.innerHTML = ''; var h = el('thead'), r = el('tr'); r.appendChild(el('th', null, '狀況'));
    labels.forEach(function (x) { r.appendChild(el('th', null, x)); }); h.appendChild(r); t.appendChild(h);
    var b = el('tbody'); t.appendChild(b); return b;
  }
  /* ---------- 評量報告 ---------- */
  function pc(v) { return v === null ? '—' : Math.floor(v * 100 + 1e-9) + '%'; } // 無條件捨去，99.6% 不寫成 100%
  function leadWord(v) { return v > 0 ? '早 ' + fmtLead(v) : fmtLead(v); }
  function metricRows(table, list) { // 桌機是一般的表；手機由 CSS 排成一塊一塊，欄位一樣
    var hd = el('thead'), hr = el('tr'), bd = el('tbody'), lv = '';
    table.innerHTML = '';
    ['編號', '指標', '角色', '定義', '門檻', WHO.merged, WHO.baseline].forEach(function (x, i) { var c = el('th', i > 4 ? 'r' : null, x); c.scope = 'col'; hr.appendChild(c); });
    hd.appendChild(hr); table.appendChild(hd); table.appendChild(bd);
    list.forEach(function (m) {
      var level = m.abl ? '每條規則（只用基準型態算）' : m.no === 'M8' ? '可信度' : '整組規則';
      if (level !== lv) { lv = level; var g = el('tr', 'lvl'), gc = el('th', null, level); gc.colSpan = 7; gc.scope = 'rowgroup'; g.appendChild(gc); bd.appendChild(g); }
      var n = m.get('merged'), tr = el('tr', 'mt' + (n && n.ok === false ? ' fail' : '') + (m.role === '主要分數' ? ' obj' : '')), nm = el('th', 'm-name', m.name); nm.scope = 'row';
      tr.appendChild(el('td', 'm-no num', m.no)); tr.appendChild(nm);
      var ro = el('td', 'm-role'); ro.appendChild(el('span', m.role === '主要分數' ? 'goal' : n && n.ok !== undefined ? 'gate' : '', m.role)); tr.appendChild(ro);
      var df = el('td', 'm-def', m.def + (m.cap && m.cap() ? '；' + m.cap() : '')); tr.appendChild(df);
      if (m.abl) { var a = el('a', null, '逐條看'); a.href = '#play-rules'; a.addEventListener('click', function () { setTimeout(function () { $('abl').open = true; $('abl').scrollIntoView(); }, 60); }); df.appendChild(document.createTextNode('　')); df.appendChild(a); }
      tr.appendChild(el('td', 'm-thr', m.thr));
      KEYS.forEach(function (k) {
        var r = m.get(k), td = el('td', 'm-v ' + (k === 'merged' ? 'new' : 'old'));
        td.appendChild(el('span', 'm-lab', WHO[k])); td.appendChild(el('span', 'v num', r ? r.v : '計算中'));
        if (r && r.ok !== undefined) td.appendChild(badge(r.ok));
        if (r && r.d) td.appendChild(el('span', 'd', r.d));
        tr.appendChild(td);
      });
      bd.appendChild(tr);
    });
  }
  /* 分資料型態那張表：一種型態一列，最後兩列是總成績和平均。每一欄最差的格子有底色，總成績就是把那些格子抄下來 */
  function renderRegimes() {
    var t = $('rg-t'), hd = el('thead'), h1 = el('tr'), h2 = el('tr'), bd = el('tbody'), rows = (R || RG || { rows: { merged: [], baseline: [] } }).rows; t.innerHTML = '';
    var c0 = el('th', null, '資料型態'); c0.rowSpan = 2; c0.scope = 'col'; h1.appendChild(c0);
    KEYS.forEach(function (k) { var c = el('th', 'g ' + k, WHO[k]); c.colSpan = 4; c.scope = 'colgroup'; h1.appendChild(c); ['提早抓到', '誤報', '解除（分）', '合格'].forEach(function (x, i) { var q = el('th', i ? '' : 'g', x); q.scope = 'col'; h2.appendChild(q); }); });
    hd.appendChild(h1); hd.appendChild(h2); t.appendChild(hd); t.appendChild(bd);
    function mins(v) { return v === null ? '—' : '' + Math.round(v); }
    function line(cls, name, cells) { // cells(k) 回傳 [提早抓到, 誤報, 解除, 合格]，每格 { t, bad 這欄最差的, top 誤報最差的（只加粗，不標紅）, ok }
      var tr = el('tr', cls), th = el('th', null, name); th.scope = 'row'; tr.appendChild(th);
      KEYS.forEach(function (k) { (cells(k) || [{ t: '…' }, { t: '…' }, { t: '…' }, { t: '…' }]).forEach(function (c, i) {
        var td = el('td', 'num' + (i ? '' : ' g') + (c.bad ? ' w' : c.top ? ' wt' : ''), c.t); if (c.ok !== undefined) { td.className = c.ok ? 'ok-t' : 'no-t'; td.setAttribute('aria-label', c.ok ? '合格' : '不合格'); } tr.appendChild(td);
      }); }); bd.appendChild(tr);
    }
    function worst(w, r) { return !!w && !w.same && w.row === r; }
    E.REGIMES.forEach(function (g, i) {
      line(O && worst(O.merged.main, rows.merged[i]) ? 'worst' : null, g.name, function (k) {
        var r = rows[k][i], o = O && O[k]; return r && [{ t: pc(r.recall), bad: o && worst(o.main, r) }, { t: faNum(r.faClean.v), top: o && worst(o.faClean, r) }, { t: mins(r.p90Reset), bad: o && worst(o.reset, r) }, { t: r.pass ? '✓' : '✕', ok: r.pass }];
      });
    });
    line('tot', '總成績（最差）', function (k) { var o = O && O[k]; return o && [{ t: pc(o.main.v) }, { t: faNum(o.faClean.v) }, { t: mins(o.reset.v) }, { t: o.pass ? '✓' : '✕', ok: o.pass }]; });
    line('avg', '平均（參考）', function (k) { var o = O && O[k]; return o && [{ t: pc(o.mean.recall) }, { t: faNum(o.mean.faClean) }, { t: mins(o.mean.reset) }, { t: o.nPass + '/' + E.REGIMES.length }]; });
  }
  function noisyNote() { // 一直亂叫的型態，提早抓到率會被灌水
    return R.rows.merged.filter(function (r) { return r.faClean.v >= 20; }).map(function (r) { return '「' + r.regime.name + '」的提早抓到率 ' + pc(r.recall) + '，不是好消息：' + r.faClean.metric + ' 的規則在那裡一直亂叫，14 天約 ' + Math.round(r.faClean.v) + ' 次，有些只是碰巧叫在事故前面。'; }).join('');
  }
  function overNote() { // 有些「沒事」的資料，在這種型態下真的超過極限。那是事故，不算進誤報，但要說出來。題目兩邊一樣，所以看一邊就好
    var n = R.rows.merged.reduce(function (t, r) { return t + r.over; }, 0);
    return (n ? '有 ' + n + ' 組「沒事」的題目其實超過極限 ' + T.limitHoldMin + ' 分鐘以上，照定義是事故，不算誤報。' : '') + '合格不看誤報；比好壞，先看提早抓到和誤報。';
  }
  function renderReport() {
    metricRows($('m-main'), METRICS.slice(0, 6)); metricRows($('m-more'), METRICS.slice(6)); renderRegimes();
    if (!O) return;
    renderNotes(); $('rep-src').textContent = fresh === 'stored' ? '存好的成績，最下面可以重算' : '這台裝置剛算的';
    var v = verdictOf('merged'), host = $('rep-main'), m = O.merged.main; host.innerHTML = ''; $('rep-ctl').hidden = true; // 那一行只用來寫進度。對照組的結論在最上面和表裡
    host.classList.toggle('ok', v.pass); host.classList.toggle('no', !v.pass); // 不整個蓋掉：導覽的框也掛在這個 class 上
    host.appendChild(el('b', 'rep-big', '結論：' + v.word));
    host.appendChild(el('span', 'n', '主要分數 ' + pc(m.v) + '，誤報 ' + faNum(O.merged.faClean.v) + ' 次'));
    host.appendChild(el('span', 'f', '每一項各取七種資料型態裡最差的。' + (v.pass ? '' : '未通過：' + v.bad.map(function (x) { return nb(x.no + ' ' + x.name); }).join('、') + '。')));
    var nt = $('rep-nt'), q = O.merged.notice; nt.hidden = !q; nt.innerHTML = '';
    if (q) { // 通知層：另外報告，不進結論
      nt.appendChild(el('b', null, '通知層')); nt.appendChild(document.createTextNode('（另計')); nt.appendChild(el('span', 'wide', '，只有 Queue，不影響結論')); nt.appendChild(document.createTextNode('）：提早通知 ')); nt.appendChild(el('b', 'num', pc(q.rate.v))); nt.appendChild(document.createTextNode('；沒事時每 14 天 ')); nt.appendChild(el('b', 'num', q.worst.v.toFixed(1) + ' 次'));
    }
    $('m-more-h').textContent = 'M6–M8' + (AR ? '：' + badRules() + '/' + AR.rows.length + ' 條規則只有誤報' : '：逐條計算中');
    $('rg-over').textContent = overNote(); $('rep-noisy').textContent = noisyNote();
  }
  function renderNotes() { // 最上面三行，和第 1 節
    var t = R.rows.merged[0], days = (E.N - E.HIST) / E.DAY, dl = $('rep-meta'); dl.innerHTML = '';
    [['新做法', '一組規則，' + (t.notice ? '叫人 ' + tierCount('merged', 'page') + ' 條、通知 ' + tierCount('merged', 'notify') + ' 條' : '共 ' + ruleCount('merged') + ' 條')], ['現在的做法', '固定門檻 ' + ruleCount('baseline') + ' 條，對照組' + (O ? '：' + verdictOf('baseline').word : '')],
      ['資料', E.REGIMES.length + ' 種資料型態，每種 ' + t.n + ' 次事故＋' + t.nJump + ' 次跳高題']]
      .forEach(function (x) { dl.appendChild(el('dt', null, x[0])); dl.appendChild(el('dd', null, x[1])); });
    var R1 = window.REDTEAM_SEEDS, ul = $('rep-regimes'); ul.innerHTML = '';
    E.REGIMES.forEach(function (g) { var li = el('li'); li.appendChild(el('b', null, g.name)); li.appendChild(document.createTextNode('：' + g.what + '。')); ul.appendChild(li); });
    ul = $('rep-scope'); ul.innerHTML = '';
    ['每種型態都考一樣的題目，一次只改一件事。以下是每一種的題目。',
      '慢變：' + E.SCENARIOS.map(function (m) { return m.short + ' ' + R.counts[m.id] + ' 次'; }).join('、') + '。每種模式 ' + SEEDS.length + ' 組資料，每組 ' + days + ' 天，設計規則時沒用過（種子 ' + SEEDS[0] + '–' + SEEDS[SEEDS.length - 1] + '）。',
      '直接跳起來：' + t.nJump + ' 次，只出在 Latency（紅隊題，' + E.REDTEAM.LEVEL_NAMES[0] + '和' + E.REDTEAM.LEVEL_NAMES[1] + '，種子 ' + R1[0] + '–' + R1[R1.length - 1] + '）。只用來算 M4。',
      '誤報看三種「沒事」：事故題的空檔、紅隊的誘餌（三個強度）、完全正常的資料。取最差的一種。照定義已經是事故的，不算。',
      '同一個指標上的規則一起評量。兩種 Queue 模式是同一個指標，共用同一份規則。'].forEach(function (x) { ul.appendChild(el('li', null, x)); });
    ul = $('rep-defs'); ul.innerHTML = ''; // 手機的表放不下定義，放在這裡
    METRICS.slice(0, 6).forEach(function (m) { var li = el('li'); li.appendChild(el('b', null, m.no + ' ' + m.name)); li.appendChild(document.createTextNode('：' + m.def + '。' + (m.cap && m.cap() ? m.cap() + '，因為有些事故從開始到有感太短。' : ''))); ul.appendChild(li); });
    ul = $('rep-how'); ul.innerHTML = '';
    ['兩次告警間隔 ' + E.MERGE_MIN + ' 分鐘內，算同一次。',
      '告警在事故開始之後、結束後 ' + E.TAIL_MIN + ' 分鐘之內出現，算有叫到這次事故；其他都算誤報。事故開始前就一直在叫的，不算叫到。至少早使用者有感 ' + T.minLead + ' 分鐘叫的，才計入提早抓到率；更晚的算晚叫。' + (t.neverEarly ? '基準型態有 ' + t.neverEarly + ' 次從開始到有感不到 ' + T.minLead + ' 分鐘，不可能提早。' : ''),
      '一種型態合格 = 有叫到率 100%，兩條過關線都過。比好壞：先看有沒有叫到，再比提早抓到率；一樣高，誤報少的排前面，再比提早時間。',
      '總成績 = 每一項都取最差的資料型態。七種都合格，才算合格。',
      t.notice ? '以上只看叫人的規則。通知層只有 Queue 有，另外算，不影響結論。叫人或通知，有一個至少早 ' + T.minLead + ' 分鐘，就算提早通知。數字也是取最差的資料型態。' : '',
      '只算後 ' + days + ' 天；前 ' + E.HIST / E.DAY + ' 天給規則學「平常」。',
      '調規則和驗收用不同的資料。例外：第 4 站讓你試調，分數用的就是驗收資料。'].filter(Boolean).forEach(function (x) { ul.appendChild(el('li', null, x)); });
    ul = $('rep-limits'); ul.innerHTML = ''; window.COPY.limits.forEach(function (x) { ul.appendChild(el('li', null, x)); });
  }
  function renderDetail() { // 第 2 節：基準型態
    var t = S.total.merged;
    $('rs-4').textContent = '提早時間的分布：' + (t.bins[3] + t.bins[4]) + '/' + t.n + ' 次早 1 小時以上';
    $('rs-5').textContent = '五種狀況，新做法 ' + E.SCENARIOS.filter(function (m) { return pill(S.by[m.id].merged).classList.contains('ok'); }).length + '/' + E.SCENARIOS.length + ' 種通過';
    renderLeadBars(KEYS, WHO);
  }
  function renderLeadBars(keys, names) {
    // 每一次事故早了多久
    var BIN = ['比使用者晚，或沒抓到', '早不到 ' + T.minLead + ' 分鐘', '早 ' + T.minLead + ' 到 60 分鐘', '早 1 到 4 小時', '早超過 4 小時'], lb = $('leadbars'); lb.innerHTML = '';
    keys.forEach(function (k) {
      var t = S.total[k], row = el('div', 'lbar'), bar = el('div', 'lbar-b'); bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', names[k] + '：' + BIN.map(function (b, i) { return b + ' ' + t.bins[i] + ' 次'; }).join('，'));
      row.appendChild(el('span', 'lbar-n', names[k]));
      t.bins.forEach(function (c, i) { if (!c) return; var s = el('i', 'b' + i); s.style.flexGrow = c; s.title = BIN[i] + '：' + c + ' 次'; bar.appendChild(s); });
      row.appendChild(bar); lb.appendChild(row);
    });
    var tw = el('div', 'tablewrap'), tb = el('table', 'lbar-t'), th = el('thead'), hr = el('tr'), bd = el('tbody');
    ['早了多久', '新做法', '現在的做法'].forEach(function (x) { hr.appendChild(el('th', null, x)); }); th.appendChild(hr); tb.appendChild(th);
    BIN.forEach(function (b, i) {
      var tr = el('tr'), c0 = el('th'), sw = el('i', 'sw b' + i); c0.appendChild(sw); c0.appendChild(document.createTextNode(b)); tr.appendChild(c0);
      keys.forEach(function (k) { tr.appendChild(el('td', 'num', S.total[k].bins[i] + ' 次')); }); bd.appendChild(tr);
    });
    tb.appendChild(bd); tw.appendChild(tb);
    var dt = el('details', 'more'); dt.appendChild(el('summary', null, '看每一段各有幾次')); dt.appendChild(tw); lb.appendChild(dt);
  }
  function renderScore() {
    renderDetail();
    var tb = gridHead($('score-table'), ['新做法', '現在的做法']);
    E.SCENARIOS.forEach(function (m) {
      var tr = el('tr'); tr.appendChild(el('th', null, m.short));
      ['merged', 'baseline'].forEach(function (k) {
        var a = S.by[m.id][k], td = el('td'), pd = el('div'); pd.appendChild(pill(a)); td.appendChild(pd);
        [['提早抓到', a.early + '/' + a.n], ['最慢早', fmtLead(a.minLead)], ['通常早', fmtLead(a.medLead)], ['誤報', a.faPer14d.toFixed(1) + ' 次']].concat(a.notice ? [['提早通知', a.notice.early + '/' + a.notice.n], ['通知', a.notice.per14d.toFixed(1) + ' 次']] : []).forEach(function (p) {
          var d = el('div', 'kv'); d.appendChild(el('i', null, p[0])); d.appendChild(el('span', 'num', p[1])); td.appendChild(d);
        });
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    var la = S.by.latency.merged; // 這段文字的 passCatch 是問「每一次都在有感之前叫嗎」，不是「至少早 minLead 分鐘」
    $('score-note').textContent = window.SCORE_NOTE ? window.SCORE_NOTE({ by: { latency: { merged: { passLead: la.passLead, passCatch: la.minLead > 0 } } }, kind: S.kind }, fmtLead) : '';
    var cn = $('cpu-note'); cn.innerHTML = ''; window.COPY.cpuNotes.forEach(function (x) { cn.appendChild(el('li', null, x)); });
  }
  function condList() { return [{ key: 'normal', name: '一般的資料' }, { key: 'level', name: '平常水位高 15%' }, { key: 'weekend', name: '週末流量七成' }]; }
  function renderCompare() {
    var host = $('cond-tabs'); host.innerHTML = '';
    condList().forEach(function (c) {
      var b = el('button', 'btn', c.name); b.type = 'button'; b.setAttribute('aria-pressed', cond === c.key ? 'true' : 'false');
      b.addEventListener('click', function () { cond = c.key; renderCompare(); host.querySelector('[aria-pressed="true"]').focus({ preventScroll: true }); }); host.appendChild(b);
    });
    var r = !S ? null : cond === 'normal' ? (S.cmp ? S : null) : S.cond[cond];
    var tb = gridHead($('cmp-table'), ['新做法', '舊版，只跟昨天比', '方案 A', '方案 B']);
    if (!r) { var w = el('tr'), d0 = el('td', 'muted', '計算中…'); d0.colSpan = 5; w.appendChild(d0); tb.appendChild(w); }
    else E.SCENARIOS.forEach(function (m) {
      var tr = el('tr'); tr.appendChild(el('th', null, m.short));
      CMP.forEach(function (k) {
        var a = r.by[m.id][k], td = el('td', 'num');
        td.appendChild(el('span', a.passCaught ? '' : 'no-t', a.early + '/' + a.n));
        td.appendChild(el('span', '', fmtLead(a.minLead)));
        td.appendChild(el('span', '', a.faPer14d.toFixed(1) + ' 次')); tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    var ul = $('committee-why'); ul.innerHTML = '';
    if (S && S.cond.level && S.cond.weekend) window.COPY.committeeWhy(S, fmtLead).forEach(function (x) { ul.appendChild(el('li', null, x)); });
  }

  /* ---------- 區塊三：實驗室 ---------- */
  var st = { sc: 'queue_steady', seedIdx: 0, rules: clone(RS.merged.rules.queue_steady), sel: mainIdx('queue_steady', RS.merged.rules.queue_steady), zoom: 'all', profile: 'daily' };
  var labChart, tradeCache = {}, tradePts = null, aggTimer = null, labAgg = null, lastAgg = null;

  function methodsFor(scId) {
    return Object.keys(E.METHODS).filter(function (m) { return (!E.METHODS[m].ratio || E.SC_BY_ID[scId].hasRatio) && (DEF[scId][m] || E.METHODS[m].defaults); });
  }
  function defaultsFor(scId, m) { return clone(DEF[scId][m] || E.METHODS[m].defaults(E.SC_BY_ID[scId])); }
  function pickScenario(id) { // 還沒進實驗室時，只換狀態，不計算
    st.sc = id; st.rules = clone(RS.merged.rules[id]); st.sel = mainIdx(id, st.rules); st.zoom = 'all'; if (labChart) setScenario(id); else snapshot();
  }
  function setScenario(id) { st.sc = id; st.rules = clone(RS.merged.rules[id]); st.sel = mainIdx(id, st.rules); st.zoom = 'all'; $('lab-sc').value = id; buildLabControls(); recompute(); snapshot(); }

  function buildLabControls() {
    var meta = E.SC_BY_ID[st.sc];
    $('lab-what').textContent = meta.what + ' 也混了一些沒事的狀況：' + meta.benignWhat + '。';
    var chips = $('lab-rules'), two = tiered(st.rules); chips.innerHTML = '';
    st.rules.forEach(function (r, i) {
      var b = el('button', 'btn', (i + 1) + ' ' + (two ? (E.tierOf(r) === 'notify' ? '通知｜' : '叫人｜') : '') + AB.nameOf(r, st.sc)); b.type = 'button';
      b.setAttribute('aria-pressed', i === st.sel ? 'true' : 'false');
      b.addEventListener('click', function () { st.sel = i; buildLabControls(); });
      chips.appendChild(b);
      if (i === st.sel) setTimeout(function () { chips.scrollLeft = b.offsetLeft - chips.offsetLeft - 40; }, 0); // 手機上標籤排成一列，選到的要看得到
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
    $('lab-idea').textContent = (E.tierOf(rule) === 'notify' ? '這條只通知，不叫人。改它，只會動到通知的數字。' : '') + E.METHODS[rule.method].idea;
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
      if (Math.abs((val - mn) / stp - Math.round((val - mn) / stp)) > 1e-6) stp = niceStep(ps.step * scale); // 還是對不齊（例如 92 的 1%），改用整齊的一格，數字才不會變成 74.998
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
    labChart.set({ sc: sc, i0: zr[0], i1: zr[1], ml: 66, lanes: [{ label: '你的規則', full: '你的規則', eps: s.episodes, color: '--s2' }].concat(s.notice ? [{ label: '通知層', full: '通知層', eps: s.notice.episodes, color: '--ink-2' }] : [], [{ label: '現在的做法', full: '現在的做法', eps: sb.episodes, color: '--s3' }]) });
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
    clearTimeout(aggTimer); labDirty = true;
    aggTimer = setTimeout(function () { purgeSims(st.sc, st.profile); if (room !== 'tune') return; labDirty = false; labAgg = aggRules(st.sc, st.rules, st.profile); renderTiles(s, labAgg); drawTrade(); }, 220);
  }
  var labBase = {}; // 現在的做法在同一批資料上的成績，算過就記著
  function baseAgg() { var k = st.sc + st.profile; if (!(k in labBase)) labBase[k] = aggRules(st.sc, RS.baseline.rules[st.sc], st.profile); return labBase[k]; }
  function beatsBase(a) { var b = baseAgg(); if (a.early !== b.early) return a.early > b.early; if (a.faPer14d !== b.faPer14d) return a.faPer14d < b.faPer14d; return a.p10Lead > b.p10Lead; } // 和報告同一個順序：提早抓到 → 誤報少 → 最慢一成早多久。全部一樣不算贏
  function renderTiles(s, agg) { // 大字是 20 組資料的分數，小字是圖上這一組。拉滑桿時舊分數先留著，算好再換
    var host = $('lab-tiles'), T = E.TARGET; host.innerHTML = '';
    if (agg) lastAgg = { key: st.sc + st.profile, a: agg };
    var a = agg || (lastAgg && lastAgg.key === st.sc + st.profile ? lastAgg.a : null);
    host.style.opacity = agg ? 1 : 0.6;
    if (agg) host.classList.toggle('win', !!(a.passCaught && a.passReset && beatsBase(a))); // 黃框 = 合格（全部叫到、解除夠快），而且比現在的做法好（順序同報告）
    function tile(k, v, sub, ok) { var t = el('div', 'tile' + (ok === undefined ? ' obj' : agg ? (ok ? ' ok' : ' no') : '')); t.appendChild(el('span', 'k', k)); t.appendChild(el('span', 'v', v)); t.appendChild(el('span', 's', sub)); host.appendChild(t); }
    // 順序和評量報告一樣：主要分數（漏抓才變紅）、誤報（只列次數，不標紅綠）、平手才比的提早時間。分兩層的，小字寫通知層
    var nt = a && a.notice, late = a && !a.passReset && a.p90Reset !== null;
    tile('提早抓到', a ? a.early + '/' + a.n : '…', a && a.miss ? '漏 ' + a.miss + ' 次' : nt ? '加通知 ' + nt.early + '/' + nt.n  : '至少早 ' + T.minLead + ' 分', a && !a.passCaught ? false : undefined);
    tile('14 天誤報', a ? a.faPer14d.toFixed(1) + ' 次' : '…', nt ? '通知 ' + nt.per14d.toFixed(1) + ' 次' : '越少越好');
    tile('最慢一成早', a ? fmtLead(a.p10Lead) : '…', late ? '解除要 ' + fmtDur(a.p90Reset) : '平手才比', late ? false : undefined);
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
    if (!labChart || room !== 'tune' || !labAgg) return; // 沒開實驗室、分數還沒算好，就先不畫
    var c = $('lab-trade'), w = c.clientWidth || 400, h = c._h || (c._h = +c.getAttribute('height')), dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.height = h + 'px';
    var x2 = c.getContext('2d'); x2.setTransform(dpr, 0, 0, dpr, 0, 0); x2.clearRect(0, 0, w, h);
    var ml = 64, mr = 14, mt = 12, mb = 38, pw = w - ml - mr, ph = h - mt - mb;
    var y0 = ty(-150), y1 = ty(3200), x1 = tx(30);
    function X(v) { return ml + tx(v) / x1 * pw; }
    function Y(v) { return mt + ph - (ty(Math.max(-150, Math.min(3200, v))) - y0) / (y1 - y0) * ph; }
    var ink2 = css('--ink-2'), line = css('--line'), meta = E.SC_BY_ID[st.sc];
    x2.font = '11px ' + css('--f-body'); x2.strokeStyle = line; x2.lineWidth = 1; x2.fillStyle = ink2;
    x2.textAlign = 'right'; x2.textBaseline = 'middle';
    TY.forEach(function (v, i) { var yy = Math.round(Y(v)) + 0.5; x2.beginPath(); x2.moveTo(ml, yy); x2.lineTo(ml + pw, yy); x2.stroke(); x2.fillText(TYL[i], ml - 6, yy); });
    x2.textAlign = 'center'; x2.textBaseline = 'top';
    TX.forEach(function (v) { x2.fillText('' + v, X(v), mt + ph + 6); });
    x2.fillText('每 14 天亂叫幾次 → 越右越吵', ml + pw / 2, mt + ph + 21);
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
    if (bs) { x2.textAlign = 'left'; x2.fillText('現在的做法 ' + fmtVal(bs.thr, meta.unit), X(bs.fa) + 10, PY(bs) + 12); }
    if (hi !== bs && (!bs || Math.abs(PY(hi) - PY(bs)) + Math.abs(X(hi.fa) - X(bs.fa)) > 40)) { x2.textAlign = 'left'; x2.fillText('門檻 ' + fmtVal(hi.thr, meta.unit), X(hi.fa) + 8, PY(hi) + 12); }
    tradePts = pts.map(function (p) { return { x: X(p.fa), y: PY(p), text: '固定門檻 ' + fmtVal(p.thr, meta.unit) + '：最慢' + (p.lead > 0 ? '提早 ' : ' ') + fmtLead(p.lead) + '，亂叫 ' + p.fa.toFixed(1) + ' 次' }; });
    if (labAgg) {
      var px = X(labAgg.faPer14d), py = labAgg.minLead === -Infinity ? miss : Y(labAgg.minLead);
      x2.fillStyle = css('--s2'); x2.strokeStyle = surface; x2.lineWidth = 2; x2.beginPath();
      x2.moveTo(px, py - 10); x2.lineTo(px + 9, py + 6); x2.lineTo(px - 9, py + 6); x2.closePath(); x2.stroke(); x2.fill();
      x2.fillStyle = css('--ink'); x2.textAlign = px > ml + pw - 80 ? 'right' : 'left'; x2.font = '600 12px ' + css('--f-body');
      x2.fillText('你的規則', px + (x2.textAlign === 'right' ? -12 : 12), py - 2);
      tradePts.push({ x: px, y: py, text: '你的規則：最慢' + (labAgg.minLead > 0 ? '提早 ' : ' ') + fmtLead(labAgg.minLead) + '，亂叫 ' + labAgg.faPer14d.toFixed(1) + ' 次' });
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
  function labH() { try { return window.matchMedia('(max-width:820px)').matches ? 190 : 320; } catch (e) { return 320; } }
  function redrawAll() { // 藏起來的圖量不到寬度，只重畫看得到的
    if (labChart) labChart.h = labH();
    miniCharts.concat(labChart ? [labChart] : []).forEach(function (c) { if (c.c.offsetParent) c.draw(); }); drawTrade();
  }

  /* ---------- 四層和四個區：全部由網址的 # 決定 ---------- */
  var LAYERS = ['understand', 'play', 'try', 'use'], ROOMS = ['rules', 'redteam', 'score', 'tune'], built = {}, labDirty = false;
  var OPEN = {
    understand: function () { // 成績先出來；圖分兩次畫，不會卡一整段
      if (!built.hero) { built.hero = 1; renderGoals(); setTimeout(buildSparks, 0); setTimeout(buildHero, 30); } ensureMain(); },
    rules: function () { if (!built.rules) { built.rules = 1; buildPatterns(); buildBenignCard(); } ensureAblation(); },
    redteam: function () { window.RedteamView.open(); },
    score: function () { ensureMain(); renderReport(); renderCompare(); },
    tune: function () { if (!built.tune) { built.tune = 1; labChart = new Chart($('lab-chart'), $('lab-tip'), false); labChart.h = labH(); buildLabControls(); recompute(); } else if (labDirty) recompute(); }
  };
  function route(first) {
    var h = location.hash.slice(1), m = /^play-(\w+)$/.exec(h);
    layer = h === 'use' || h === 'try' ? h : h === 'play' || (m && ROOMS.indexOf(m[1]) >= 0) ? 'play' : 'understand';
    room = layer !== 'play' ? '' : m ? m[1] : lastRoom; if (room) lastRoom = room;
    LAYERS.forEach(function (v) { $('view-' + v).hidden = v !== layer; });
    ROOMS.forEach(function (r) { $('room-' + r).hidden = r !== room; });
    function mark(attr, val) { Array.prototype.forEach.call(document.querySelectorAll('[' + attr + ']'), function (a) { if (a.getAttribute(attr) === val) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }); }
    mark('data-layer', layer); mark('data-room', room);
    var rl = room && document.querySelector('.rooms [data-room="' + room + '"]'); // 往下滑之後四站的列會不見，所以最上面也寫
    $('where').textContent = '模擬' + (rl ? ' ' + (ROOMS.indexOf(room) + 1) + '/' + ROOMS.length + ' ' + rl.textContent : '');
    if (first !== true) { // 換層或換區：從那一頁的最上面開始看，導覽列還在
      var top = document.querySelector('.layers-in').parentNode; window.scrollTo(0, Math.min(window.scrollY, top.previousElementSibling.offsetHeight));
    }
    if (OPEN[room || layer]) OPEN[room || layer]();
    redrawAll(); kick();
  }
  /* 表裡的 [n]：打開最下面的參考文獻，捲到那一筆，亮一下。不改網址的 #，所以不會換頁，也不會多一筆「上一頁」 */
  function bindCompare() { // 換到「打分數」之後，打開第 6 段，選好那個條件
    Array.prototype.forEach.call(document.querySelectorAll('[data-open-cmp]'), function (a) {
      a.addEventListener('click', function () { setTimeout(function () { cond = a.getAttribute('data-open-cmp'); renderCompare(); $('how-picked').open = true; $('cond-tabs').scrollIntoView(); }, 60); });
    });
  }
  function bindRefs() {
    var lit = null, timer = null;
    document.querySelector('table.plan').addEventListener('click', function (e) {
      var a = e.target.closest('a[data-ref]'); if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var li = $('ref-' + a.getAttribute('data-ref')); if (!li) return;
      e.preventDefault(); $('refs').open = true;
      if (lit) lit.classList.remove('hit');
      clearTimeout(timer); lit = li; li.classList.add('hit'); timer = setTimeout(function () { li.classList.remove('hit'); }, 2500);
      li.focus({ preventScroll: true });
      li.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    });
  }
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
      var m = $('lab-method').value; var old = st.rules[st.sel]; st.rules[st.sel] = { method: m, params: defaultsFor(st.sc, m) }; if (old.tier) st.rules[st.sel].tier = old.tier; /* 換手法，不換層 */ buildLabControls(); recompute(); snapshot();
    });
    $('lab-profile').value = st.profile;
    $('lab-profile').addEventListener('change', function () { st.profile = $('lab-profile').value; st.zoom = 'all'; recompute(); snapshot(); });
    $('lab-med3').addEventListener('change', function () {
      var on = $('lab-med3').checked;
      st.rules.forEach(function (r) { if (usesBase(r)) r.params.base = on ? 'med3' : 'd1'; });
      buildLabControls(); recompute(); snapshot();
    });
    $('lab-preset-new').addEventListener('click', function () { st.rules = clone(RS.merged.rules[st.sc]); st.sel = mainIdx(st.sc, st.rules); buildLabControls(); recompute(); snapshot(); });
    $('lab-preset-old').addEventListener('click', function () { st.rules = clone(RS.baseline.rules[st.sc]); st.sel = 0; buildLabControls(); recompute(); snapshot(); });
    $('lab-seed').addEventListener('click', function () { st.seedIdx = (st.seedIdx + 1) % SEEDS.length; st.zoom = 'all'; recompute(); snapshot(); });
    ['lab-copy', 'lab-copy2'].forEach(function (id) {
      $(id).addEventListener('click', function () { copyText($(id), $('lab-promql').textContent, '複製不了，請到最下面手動選取'); });
    });
    $('lab-trade').addEventListener('mousemove', tradeHover);
    $('lab-trade').addEventListener('mouseleave', function () { $('trade-tip').style.display = 'none'; });
    $('caveats').innerHTML = ''; window.COPY.caveats.forEach(function (x) { $('caveats').appendChild(el('li', null, x)); });
    $('rep-run').addEventListener('click', compute);
    $('rep-base').addEventListener('toggle', function () { if (this.open) { ensureBase(); ensureAblation(); } }); // 打開才算
    $('how-picked').addEventListener('toggle', function () { if (this.open) { ensureBase(); ensureCompare(); } });
    fillPlan(); buildSearch(); $('how-changed').textContent = window.COPY.changed;
    bindRefs(); bindCompare();
    window.addEventListener('hashchange', route);
    route(true);
    var rt = null;
    window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(redrawAll, 120); });
    try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redrawAll); } catch (e) { /* 舊瀏覽器 */ }
    new MutationObserver(redrawAll).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawAll);
    snapshot();
  }
  window.APP = { searchFa: SEARCH_FA, E: E, RS: RS, $: $, el: el, css: css, Chart: Chart, fmtDur: fmtDur, fmtVal: fmtVal, copyText: copyText, timeParts: timeParts, fmtLead: fmtLead, ruleSentence: ruleSentence, namedRule: namedRule, addJob: addJob,
    addChart: function (c) { miniCharts.push(c); }, redraw: function () { redrawAll(); }, inRoom: function (r) { return room === r; } };
  window.APP_BOOT = function () {
    if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(start);
    else start((window.claude && window.claude.hot && window.claude.hot.data) || {});
  };
})();
