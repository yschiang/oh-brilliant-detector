/* 頁面邏輯。所有數字都用 engine.js 現場算，沒有寫死的分數。 */
(function () {
  'use strict';
  var E = window.Engine, RS = window.RULESETS, SEEDS = window.EVAL_SEEDS, DEF = window.METHOD_DEFAULTS;
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  var KIND = { // 事故的類型，只有「參數調校」用
    queue_steady: { slow: '緩慢堆積', medium: '中速堆積', fast: '快速堆積' },
    queue_zigzag: { slow: '低點緩升', quick: '低點快升' },
    memory: { slow: '緩慢洩漏', fast: '快速洩漏' },
    cpu: { creep: '緩升', step: '突升後緩升' },
    latency: { slow: '緩慢漂移', step: '突升後漂移', fast: '一小時內陡升' }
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
    if (v === -Infinity) return '漏報';
    if (v <= 0) return '落後 ' + fmtDur(v);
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
    if (!o.limitWord) x2.fillText((sc.meta.limitWord || '界限') + ' ' + fmtVal(sc.limit, sc.meta.unit), g.ml + 4, ly - 3);
    } else x2.setLineDash([]);
    if (o.hl) { // 指到一條規則：它叫的那幾段，整條畫黃底
      x2.save(); x2.fillStyle = css('--pop'); x2.globalAlpha = 0.55;
      o.hl.eps.forEach(function (e) { if (e.end < i0 || e.start > i1) return; var a = X(Math.max(i0, e.start)), w = Math.max(6, X(Math.min(i1, e.end)) - a); x2.fillRect(a, g.mt, w, g.ph); });
      x2.restore();
    }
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
    if (o.limitWord && sc.limit != null) { // 「參數調校」：界限的字蓋在線上面，加白邊，才不會被指標線劃過
      x2.textAlign = 'left'; x2.textBaseline = 'bottom'; x2.font = '11px ' + css('--f-body'); x2.strokeStyle = css('--surface'); x2.lineWidth = 4; x2.lineJoin = 'round'; x2.fillStyle = ink2;
      var lt = o.limitWord + ' ' + fmtVal(sc.limit, sc.meta.unit), lyy = Math.round(Y(sc.limit)) + 0.5; x2.strokeText(lt, g.ml + 4, lyy - 3); x2.fillText(lt, g.ml + 4, lyy - 3);
    }
    // 告警列（實驗室用）：實心 = 抓到事故，空心 = 誤報
    (o.lanes || []).forEach(function (ln, li) {
      var y0 = 10 + li * 15, col = css(ln.color);
      x2.fillStyle = ink2; x2.textAlign = 'right'; x2.textBaseline = 'middle'; x2.font = '11px ' + css('--f-body');
      x2.fillText(ln.label, g.ml - 6, y0 + 5);
      function bars(eps) { eps.forEach(function (e) {
        if (e.end < i0 || e.start > i1) return;
        var a = X(Math.max(i0, e.start)), b = X(Math.min(i1, e.end)), w = Math.max(4, b - a);
        if (e.kind === 'hit') { x2.fillStyle = col; x2.fillRect(a, y0, w, 10); }
        else { x2.strokeStyle = col; x2.lineWidth = 1.5; x2.strokeRect(a + 0.75, y0 + 0.75, Math.max(5, w) - 1.5, 8.5); }
      }); }
      if (o.hl) { x2.globalAlpha = 0.18; bars(ln.eps); x2.globalAlpha = 1; if (li === o.hl.lane) bars(o.hl.eps); } else bars(ln.eps);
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
        var px = X(inc.impact); x2.fillStyle = crit; x2.textAlign = px > g.ml + g.pw - 80 ? 'right' : 'left';
        x2.fillText('使用者受影響', px + (x2.textAlign === 'right' ? -5 : 5), 6);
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
      ln.eps.forEach(function (e) { if (i >= e.start && i < e.end) lines.push(ln.full + '：告警中' + (e.kind === 'fa' ? '（誤報）' : '')); });
    });
    sc.incidents.forEach(function (inc, k) { if (i >= inc.onset && i <= inc.end) lines.push('事故 ' + (k + 1) + '：' + (i < inc.impact ? '使用者尚未受影響' : '使用者已受影響')); });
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
  function ruleSentence(rule, sc) { return ruleCore(rule, sc) + (rule.params.keepMin ? '；告警後至少維持 ' + Math.round(rule.params.keepMin / 60) + ' 小時' : ''); }
  function namedRule(rule, meta) { return AB.nameOf(rule, meta.id) + '：' + ruleSentence(rule, { meta: meta }); } // 固定的名字在前，說明在後
  function mainIdx(scId, rules) { // 為這個模式寫的那條，不是保底那條。導覽要打開的就是它
    for (var i = 0; i < rules.length; i++) if (!AB.isNet(rules[i], scId) && AB.own(rules[i], scId)) return i;
    return 0;
  }
  function overBase(p) { // 「平常」的定義寫在第 1 站最上面
    var b = p.base === 'med3' ? '基線' : p.base === 'w1' ? '前 7 天同時段' : '前 1 天同時段'; return p.ratio >= 2 ? '超過' + b + '的 ' + p.ratio + ' 倍' : '高於' + b + ' ' + Math.round((p.ratio - 1) * 100) + '%';
  }
  function ruleCore(rule, sc) {
    var p = rule.params, u = sc.meta.unit, f = p.forMin ? '，持續 ' + p.forMin + ' 分鐘' : '';
    switch (rule.method) {
      case 'static': return '超過 ' + fmtVal(p.thr, u) + f + '就告警';
      case 'slope': return '最近 ' + p.winMin + ' 分鐘的斜率超過每小時 ' + fmtVal(p.perHour, u) + f + '就告警';
      case 'predict': return '依最近 ' + p.winMin + ' 分鐘的斜率，' + fmtDur(p.aheadMin) + '後會超過 ' + fmtVal(p.limit, u) + f + '就告警';
      case 'burn': return '超過 ' + (rule.series === 'bad30' ? 30 : 15) + ' 秒的比例，在 ' + p.longMin + ' 分鐘和 ' + p.shortMin + ' 分鐘兩個視窗都超過 ' + Math.round(p.factor * (p.budget || 0.05) * 100) + '%' + f + '就告警';
      case 'ratio_base': return overBase(p) + f + '就告警';
      case 'ratio_height': return overBase(p) + '，也高於 ' + fmtVal(p.height, u) + f + '就告警；低於基線的 ' + p.clear + ' 倍才解除';
      case 'spc': return '連續 ' + p.nPoints + ' 點（每點 ' + p.pointMin + ' 分鐘）都高於前 1 天同時段 ' + p.k + 'σ 就告警';
      case 'floor_rise': return '這 ' + p.winMin + ' 分鐘的低點，比前 ' + p.winMin + ' 分鐘的低點高出 ' + fmtVal(p.rise, u) + f + '就告警';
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
      res.appendChild(el('span', null, '▲ 基線規則')); res.appendChild(el('span', 'num', (sr.incidents[pick].lead > 0 ? '提前 ' : '') + fmtLead(sr.incidents[pick].lead)));
      res.appendChild(el('span', 'muted', '■ 靜態門檻')); res.appendChild(el('span', 'num muted', (sb.incidents[pick].lead > 0 ? '提前 ' : '') + fmtLead(sb.incidents[pick].lead)));
      card.appendChild(res);
      var rp = el('p', 'rule'), two = tiered(rec), pageRs = E.ofTier(rec, 'page'); rp.appendChild(el('b', null, two ? 'page：' : '規則：')); // 保底每個指標都有，寫在這一站最上面，不重複
      var main = pageRs.filter(function (r) { return !AB.isNet(r, meta.id); });
      function names(l) { return l.map(function (r) { return AB.nameOf(r, meta.id); }).join('、'); }
      rp.appendChild(document.createTextNode((two ? names(main) : main.map(function (r) { return namedRule(r, meta); }).join('；')) + '。')); // 分兩層的條數多，這裡只列名字，全句在下面的細節
      if (two) { rp.appendChild(el('br')); rp.appendChild(el('b', null, 'notify' + (nt !== null ? '（提前 ' + fmtLead((inc.impact - nt) * sc.step / 60) + '）' : '') + '：')); rp.appendChild(document.createTextNode(names(E.ofTier(rec, 'notify')) + '。')); }
      card.appendChild(rp);
      var pq = rulesPromql(meta.id, rec), row = el('div', 'tabs'), b = el('button', 'btn', '參數調校'), cp = el('button', 'btn', '複製規則'); b.type = 'button'; cp.type = 'button';
      b.addEventListener('click', function () { pickScenario(meta.id); location.hash = 'play-tune'; });
      cp.addEventListener('click', function () { copyText(cp, pq, '複製不了，請點開下面手動選取'); });
      row.appendChild(b); row.appendChild(cp); row.appendChild(el('small', 'pat-warn', '僅模擬，先影子上線')); card.appendChild(row); row.className = 'tabs pat-act';
      var dt = el('details', two ? 'more two' : 'more'), pre = el('pre'); pre.textContent = pq;
      dt.appendChild(el('summary', null, two ? '細節與 PromQL' : 'PromQL'));
      if (two) { var ul = el('ul', 'list small'); rec.forEach(function (r) { ul.appendChild(el('li', null, (E.tierOf(r) === 'notify' ? 'notify｜' : 'page｜') + namedRule(r, meta))); }); dt.appendChild(ul); }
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
  var SR = window.SEARCH, VERDICT = { yes: ['✓', '可達成', 'ok-t'], barely: ['△', '勉強達成', ''], no: ['✕', '無法達成', 'no-t'] };
  var SEARCH_FA = 1; // 搜尋是用誤報預算 1 次跑的（和 optimize.js 的 SEARCH_FA 一樣）。現在不判誤報，只有講搜尋的那幾句會用到
  function int(v) { return v.toLocaleString('en-US'); }
  function byVerdict(v) { return SR.metrics.filter(function (m) { return m.verdict === v; }); }
  function searchResult() { // 一句話的結果，由結論代碼組出來
    return Object.keys(VERDICT).filter(function (v) { return byVerdict(v).length; }).map(function (v) {
      return byVerdict(v).map(function (m) { return m.name; }).join('、') + { yes: ' 可達成當時的合格條件', barely: ' 勉強達成', no: ' 僅調整參數無法達成' }[v];
    }).join('；') + '。';
  }
  function m1p(a) { var k = a.M1[0], n = a.M1[1]; return k === n ? '100%' : Math.min(99.9, Math.round(k / n * 1000) / 10).toFixed(1) + '%'; } // 和取捨曲線同一種寫法
  function m1(a) { return a.M1[0] + '/' + a.M1[1] + '（' + m1p(a) + '）'; }
  function m5(v) { return !isFinite(v) ? '有漏報' : (v < 0 ? '−' : '') + Math.abs(v) + ' 分鐘'; }
  function proParam(t) { return t.replace('固定門檻 ', '靜態門檻 ').replace(/比平常 ([\d.]+) 倍/, '基線 $1 倍').replace('看走勢 每小時漲 ', '趨勢斜率 每小時 +').replace(/看谷底 (\d+) 分抬高 /, '$1 分鐘低點 +').replace(/、撐 (\d+) 分/, '、持續 $1 分鐘').replace(/、至少亮 (\d+) 分/, '、至少告警 $1 分鐘').replace(/、排除 (\d+) 分內瞬跳 ([\d.]+) 倍/, '、突波濾除 $1 分鐘內 $2 倍'); } // 結果檔裡的舊說法，顯示時換成這一頁的用語
  function buildSearch() {
    var fill = { total: int(SR.totals.evaluated), minutes: (SR.totals.seconds / 60).toFixed(1), result: searchResult(), fa: SEARCH_FA };
    Array.prototype.forEach.call(document.querySelectorAll('[data-search]'), function (s) { s.textContent = fill[s.getAttribute('data-search')]; });
    var VT = { yes: '可達成', barely: '勉強達成', no: '僅調整參數無法達成' }, LINE = { M0: '偵測率', M2: '誤報', M3: '告警解除時間', M4: '突升反應時間' };
    function side(who, a) { return who + (a.fails.length ? a.fails.map(function (f) { return f === 'M0' ? '漏報 ' + (a.M0[1] - a.M0[0]) + '/' + a.M0[1] + ' 件' : LINE[f] + '未通過'; }).join('、') : '合格'); }
    $('search-h').textContent = '參數搜尋結果：' + fill.total + ' 組，' + Object.keys(VERDICT).filter(function (v) { return byVerdict(v).length; })
      .map(function (v, i) { return byVerdict(v).length + ' 個' + (i ? '' : '指標') + VERDICT[v][1]; }).join('、');
    var ns = SR.metrics.map(function (m) { return m.datasets.tuning; }), nv = SR.metrics.map(function (m) { return m.datasets.acceptance; });
    function span(a) { return Math.min.apply(null, a) + '–' + Math.max.apply(null, a); }
    $('search-data').textContent = '每個指標用 ' + span(ns) + ' 組資料調校，另外 ' + span(nv) + ' 組驗收；選定後才看驗收資料。';
    var heads = ['指標', '搜尋組數', '合格組數', '結論', '選中的參數', '及時偵測率，與人工版比較（驗收）'], tb = tableHead($('search-t'), heads);
    $('search-t').querySelector('th:nth-child(5)').appendChild(el('small', null, '無合格組合時，列最接近的'));
    $('search-t').querySelector('th:nth-child(6)').appendChild(el('small', null, '下兩行：前置時間（最慢 10%）、是否合格'));
    SR.metrics.forEach(function (m) {
      var tr = el('tr'), c0 = el('th', null, m.name), v = VERDICT[m.verdict], a = m.chosen.acceptance, h = m.hand.acceptance; c0.scope = 'row'; tr.appendChild(c0);
      [['num', int(m.evaluated)], ['num', int(m.feasible)], ['sv ' + v[2], v[0] + ' ' + VT[m.verdict]]].forEach(function (x, i) { var td = el('td', x[0], x[1]); td.setAttribute('data-l', heads[i + 1]); tr.appendChild(td); });
      var p = el('td', 'sp'); p.setAttribute('data-l', m.feasible ? '選中的' : '最接近的'); m.chosen.rules.forEach(function (r) { p.appendChild(el('span', null, proParam(r))); }); tr.appendChild(p);
      var c = el('td', 'sp'); c.setAttribute('data-l', '驗收，及時偵測率');
      c.appendChild(el('span', null, m1p(a) + '；人工版 ' + m1p(h))); c.appendChild(el('small', null, '最慢 10%：' + m5(a.M5) + '；人工版 ' + m5(h.M5))); c.appendChild(el('small', null, side('此組', a) + '；' + side('人工版', h))); tr.appendChild(c);
      tb.appendChild(tr);
    });
    byVerdict('no').forEach(function (m) {
      var p = SR.probes[m.id], t = m.name + '：' + m.conflict.map(function (c) { return c.map(function (x) { return LINE[x]; }).join('與') + '無法同時通過'; }).join('；');
      if (p && p.feasible && p.needsStatic) t += '；加一條低於界限的靜態門檻就有合格組合（驗收也' + (p.chosen.acceptance.fails.length ? '不' : '') + '合格），及時偵測 ' + m1(p.chosen.acceptance) + '，但前置時間（最慢 10%）從 ' + m.hand.acceptance.M5 + ' 分鐘降到 ' + p.chosen.acceptance.M5 + ' 分鐘';
      else if (p && !p.feasible) t += '；另外試了 ' + int(p.evaluated) + ' 組，也沒有合格的';
      $('search-why').appendChild(el('li', null, t + '。'));
    });
    byVerdict('barely').forEach(function (m) {
      var a = m.chosen.acceptance, t = m.name + '：' + int(m.evaluated) + ' 組只有 ' + int(m.feasible) + ' 組合格，及時偵測最多 ' + m1(m.chosen.tuning);
      if (a.fails.length) t += '；選中的組合' + side('驗收', a) + (a.fails.indexOf('M2') >= 0 ? '（' + a.M2 + ' 次）' : '');
      $('search-why').appendChild(el('li', null, t + '。'));
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-open-search]'), function (a) { // 換到第 4 站之後，打開那一段
      a.addEventListener('click', function () { setTimeout(function () { $('search').open = true; $(a.getAttribute('data-open-search') || 'search').scrollIntoView(); }, 60); });
    });
  }

  /* ---------- 各策略評比：數字和結論的句子全部來自 strategy-results.js（tools/export_strategy_results.js 產生） ---------- */
  var ST = window.STRATEGY_RESULTS, stratId = 'queue', STRAT_G = { sets: '兩組規則', cand: '候選，不是建議', alone: '單獨使用：每種一組，調校時誤報 ≤ ' };
  function buildStrat() {
    var host = $('strat-tabs'), fill = { n: ST.families, scope: ST.families + ' 種 × ' + ST.metrics.length + ' 個指標', metrics: ST.metrics.length, lo: int(ST.settings[0]), hi: int(ST.settings[1]) };
    Array.prototype.forEach.call(document.querySelectorAll('[data-strat]'), function (s) { s.textContent = fill[s.getAttribute('data-strat')]; });
    $('strat-answer').textContent = ST.answer;
    ST.metrics.forEach(function (m) {
      var b = el('button', 'btn', m.name); b.type = 'button'; b.setAttribute('aria-controls', 'strat-t'); host.appendChild(b);
      b.addEventListener('click', function () { stratId = m.id; renderStrat(); });
    });
    renderStrat();
  }
  function renderStrat() {
    var m = ST.metrics.filter(function (x) { return x.id === stratId; })[0], t = $('strat-t'), last = null, heads = ['規則', '提前偵測', '提前偵測', '漏報', '誤報／14 天', '解除與突升'], subs = ['', '基準情境', '最差情境', '', '', '是否合格'];
    function pair(a, f) { return a.map(f || String).join(' → '); }
    function f2(x) { return x.toFixed(2); }
    function span(a) { return a.join('–'); }
    ST.metrics.forEach(function (x, i) { $('strat-tabs').children[i].setAttribute('aria-pressed', x.id === stratId ? 'true' : 'false'); });
    $('strat-key').textContent = m.name + '：這張表不是排名。順序：兩組規則、' + (m.rows.some(function (r) { return r.group === 'cand'; }) ? '候選、' : '') + '單獨使用的策略（照編號，沒有編號的在後面）。Strategy 編號＝偵測方法的編號。每批 ' + m.n + ' 件事故。每格是「驗收 → 最後一批」，都是選定後才產生的新資料。漏報、誤報取最差的情境；誤報含干擾案例。';
    var tb = tableHead(t, heads); t.setAttribute('aria-label', m.name + '：各策略評比'); // 手機把列改成格線，表格的角色要自己寫
    t.tHead.setAttribute('role', 'rowgroup'); t.tHead.rows[0].setAttribute('role', 'row'); tb.setAttribute('role', 'rowgroup');
    Array.prototype.forEach.call(t.tHead.rows[0].cells, function (c, i) { c.setAttribute('role', 'columnheader'); if (subs[i]) c.appendChild(el('small', null, subs[i])); });
    var b0 = m.rows[0];
    function whyNot(r) { // 提前偵測比基線規則多的列：把沒有換過去的原因寫在旁邊。數字都從這張表來
      var gain = 0, why = []; if (r === b0 || r.none) return ''; if (r.group === 'sets' && r.label.indexOf('基線規則') === 0) return 'notify 不呼叫值班'; // 就是基線規則自己，沒有「為何不換」
      ['base', 'worst'].forEach(function (k) { r[k].forEach(function (x, i) { gain = Math.max(gain, x - b0[k][i]); }); }); if (gain <= 0) return '';
      if (gain <= ST.noise) why.push('最多只多 ' + gain + ' 件，算雜訊');
      if (Math.max.apply(null, r.fa) > Math.max.apply(null, b0.fa)) why.push('誤報較多（基線規則 ' + pair(b0.fa, f2) + '）');
      if (r.badReset || (r.badStep && !r.stepScoring)) why.push([r.badReset && '解除', r.badStep && '突升'].filter(Boolean).join('、') + '不合格');
      if (r.group === 'cand') why.push('參數動一格就可能變差');
      var mixed = ['base', 'worst'].some(function (k) { return r[k].some(function (x, i) { return x < b0[k][i]; }); });
      return (mixed ? '有的格比基線規則多，但' : '提前偵測的件數較多，但') + why.join('；');
    }
    m.rows.forEach(function (r) {
      if (r.group !== last) { var g = el('tr', 'strat-g'), gh = el('th', null, STRAT_G[r.group] + (r.group === 'alone' ? ST.level : '')); g.setAttribute('role', 'row'); gh.setAttribute('role', 'rowheader'); gh.colSpan = 6; gh.scope = 'colgroup'; g.appendChild(gh); tb.appendChild(g); last = r.group; }
      var tr = el('tr'), th = el('th', null, r.label); tr.setAttribute('role', 'row'); th.scope = 'row'; th.setAttribute('role', 'rowheader'); if (r.unproven || r.left) th.appendChild(el('small', null, r.left || '尚未驗證，不能上線')); if (whyNot(r)) th.appendChild(el('small', 'strat-why', whyNot(r))); tr.appendChild(th);
      function cell(text, cls, sub) { var d = el('td', cls, text); d.setAttribute('role', 'cell'); if (sub) d.appendChild(el('small', null, sub)); tr.appendChild(d); return d; }
      if (r.none) { cell('沒有：調校時找不到符合的設定', 'none').colSpan = 5; tb.appendChild(tr); return; }
      cell(pair(r.base), 'n'); cell(pair(r.worst), 'n'); cell(pair(r.miss), 'n', r.scoring ? '（計分效果，見下）' : ''); cell(pair(r.fa, f2) + (r.over ? ' △' : ''), 'n');
      var bad = [r.badReset && '解除', r.badStep && '突升'].filter(Boolean).join('、');
      if (r.stepScoring && r.badStep && !r.badReset) cell(r.step.map(function (x) { return x.join('/'); }).join(' → '), 'v', '（計分效果，見下）'); // 不是真的沒過，不標紅
      else cell(bad ? '不合格：' + bad + (r.group === 'alone' ? (r.badStep ? ' ＊' : '') + (r.badReset ? ' ✕' : '') : '') : '合格', bad ? 'v no' : 'v'); tb.appendChild(tr);
    });
    var n = $('strat-notes'), q = m.rows.filter(function (r) { return r.group === 'cand'; })[0], ad = m.rows[0]; n.innerHTML = '';
    function named(k, f) { return m.rows.filter(function (r) { return r[k] && r !== ad; }).map(f || function (r) { return r.label.split('：')[0]; }).join('、'); }
    var real = named('real', function (r) { return r.label + ' ' + pair(r.miss); });
    n.appendChild(el('p', 'strat-say', m.say + ST.overall));
    n.appendChild(el('p', null, '△ 新資料的誤報超過 ' + ST.level + '。＊ 沒有保底，突升不合格。✕ 解除（最慢 10%）超過 ' + ST.resetMin + ' 分鐘，不合格。'));
    if (m.id === 'queue') n.appendChild(el('p', null, 'Q4 的 ' + q.fa[1] + '：困難的鋸齒剛好有 ' + q.fa[1] + ' 個高點，全部告警。不是每 14 天誤報 ' + q.fa[1] + ' 次。'));
    if (ad.scoring) n.appendChild(el('p', null, '基線規則漏報 ' + pair(ad.miss) + '、突升 ' + ad.step.map(function (x) { return x.join('/'); }).join(' → ') + '，是計分效果，不是漏報：告警在事故開始前 ' + ST.preAlert + ' 分鐘就響，一直響到事故結束。' + named('scoring') + ' 的漏報也一樣。所以漏報比較少，不能當成別的組合的優點。' + (real ? '真的漏報只有：' + real + '。' : '')));
    else if (real) n.appendChild(el('p', null, '真的漏報只有：' + real + '。'));
    n.appendChild(el('p', null, 'PromQL 已用乾淨的模擬資料抽幾組，在 Prometheus 上逐分鐘比過，和本站一樣。缺資料、剛啟用時和 Prometheus 會有出入（見回測工具的說明）。都沒有碰過真實資料。'));
    n.appendChild(el('p', null, '限制：全部是模擬；哪一種策略看起來好，跟著模擬的事故長相走；差 ' + ST.noise + ' 件以內視為雜訊；沒有任何一列是建議採用。'));
    n.appendChild(el('p', 'muted', '來源：「全策略搜尋」報告。每種 ' + int(ST.settings[0]) + ' 到 ' + int(ST.settings[1]) + ' 組設定。種子：調校 ' + span(ST.seeds.tuning) + '，驗收 ' + span(ST.seeds.check) + '，最後一批 ' + span(ST.seeds.final) + '。'));
  }

  function buildBaseQl() { // 概觀：一條採用中的 Strategy 2（Memory）。文字由引擎的 promql() 產生，不手打
    var id = 'memory', r = RS.merged.rules[id].filter(function (x) { return x.method === 'ratio_base'; })[0], p = r.params;
    $('ql-name').textContent = 'Memory ' + ruleSentence(r, { meta: E.SC_BY_ID[id] });
    $('ql-pre').textContent = E.METHODS[r.method].promql(p, PROM_MAIN[id]) + '\nfor: ' + p.forMin + 'm';
    $('ql-cap').textContent = '三行 offset 是前 1、7、14 天同時段的值，取中位數就是基線。最近 ' + p.winMin + ' 分鐘平均 ÷ 基線 > ' + p.ratio + '，代表高出超過 ' + Math.round((p.ratio - 1) * 100) + '%；for: ' + p.forMin + 'm 是規則檔的欄位，代表持續 ' + p.forMin + ' 分鐘才告警。';
  }
  function buildHero() {
    var sc = getSim('latency', SEEDS[0]), sr = scoreRules(sc, RS.merged.rules.latency), sb = scoreRules(sc, RS.baseline.rules.latency);
    var pick = 0; sc.incidents.forEach(function (inc, k) { if (inc.kind === 'slow') pick = k; });
    var inc = sc.incidents[pick], mins = sc.step / 60;
    function firstStart(s) { var f = null; s.episodes.forEach(function (e) { if (e.kind === 'hit' && e.inc === pick && f === null) f = e.start; }); return f; }
    var an = firstStart(sr), ao = firstStart(sb), run = inc.impact - inc.onset;
    function gap(i) { return fmtDur(Math.abs(inc.impact - i) * mins); }
    function at(i) { return timeParts(sc, i).hm; }
    function when(i) { return i === null ? '圖中：未告警。' : '圖中：' + at(i) + ' 告警，' + (i < inc.impact ? '提前 ' : '落後 ') + gap(i) + '。'; }
    $('hero-new').textContent = when(an); $('hero-old').textContent = when(ao);
    var sig = RS.merged.rules.latency.filter(function (r) { return r.params.sigma; })[0];
    $('hero-cap').textContent = at(inc.onset) + ' 開始漂移，' + at(inc.impact) + ' 超出規格。基線經平滑顯示' + (sig ? '；超出基線 ' + sig.params.sigma + ' 倍波動幅度（sigma，平時的上下跳動）時告警。' : '。');
    $('hero-big').textContent = (an === null ? '基線規則未偵測到；' : '基線規則' + (an < inc.impact ? '提前 ' : '落後 ') + gap(an) + '告警；') + (ao === null ? '靜態門檻未告警。' : '靜態門檻' + (ao < inc.impact ? '只提前 ' : '落後 ') + gap(ao) + '。');
    var last = Math.max(inc.impact, ao === null ? 0 : ao, an === null ? 0 : an);
    var ch = new Chart($('hero-chart'), $('hero-tip'), true);
    ch.draw = function () { Chart.prototype.draw.call(ch); heroLabels(ch, inc, an, ao, at); }; // 只有這張圖把名稱、時間和基線直接標在圖上
    ch.set({ sc: sc, i0: inc.onset - Math.max(60, Math.round(run * 0.18)), i1: last + Math.max(45, Math.round(run * 0.15)), noImpactLabel: true,
      marks: [{ i: an, shape: 'tri', color: '--s2' }, { i: ao, shape: 'sq', color: '--s3' }] });
    miniCharts.push(ch);
  }
  function heroLabels(ch, inc, an, ao, at) {
    var o = ch.o, sc = o.sc, x = sc.series.main, g = ch._g, X = ch._X, x2 = ch.c.getContext('2d'), day = Math.round(86400 / sc.step), i, k;
    var yMax = sc.limit * 1.12; for (i = o.i0; i <= Math.min(sc.n - 1, o.i1); i++) if (x[i] > yMax) yMax = x[i]; yMax *= 1.04; // 和 Chart.draw 同一把尺
    function Y(v) { return g.mt + g.ph - Math.max(0, Math.min(yMax, v)) / yMax * g.ph; }
    function mid(q) { var a = x[q - day], b = x[q - 7 * day], c = x[q - 14 * day]; return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)); }
    function text(s, px, py, color, align, bold) {
      x2.font = (bold ? '700 ' : '') + '12px ' + css('--f-body'); x2.textAlign = align || 'left'; x2.textBaseline = 'middle';
      x2.lineJoin = 'round'; x2.lineWidth = 4; x2.strokeStyle = css('--surface'); x2.strokeText(s, px, py); x2.fillStyle = css(color); x2.fillText(s, px, py);
    }
    if (o.i0 - 14 * day - 10 >= 0) { // 基線：前 1、7、14 天同時段的中位數。前後 10 分鐘平均，只為了看得清楚
      x2.strokeStyle = css('--ink-2'); x2.lineWidth = 2; x2.beginPath();
      for (i = o.i0; i <= Math.min(sc.n - 11, o.i1); i++) { var sum = 0; for (k = -10; k <= 10; k++) sum += mid(i + k); if (i === o.i0) x2.moveTo(X(i), Y(sum / 21)); else x2.lineTo(X(i), Y(sum / 21)); }
      x2.stroke(); text('基線', g.ml + g.pw - 4, Y(mid(o.i1 - 11)) + 16, '--ink-2', 'right');
    }
    text('使用者受影響 ' + at(inc.impact), X(inc.impact) + 4, 12, '--crit-ink', 'right');
    var end = g.ml + g.pw;
    function wide(s, bold) { x2.font = (bold ? '700 ' : '') + '12px ' + css('--f-body'); return x2.measureText(s).width; }
    if (an !== null) { // 窄螢幕：往右讓開「規格 30 秒」
      var pa = Math.max(X(an), g.ml + 8 + wide((sc.meta.limitWord || '界限') + ' ' + fmtVal(sc.limit, sc.meta.unit)) + wide(at(an) + ' 告警') / 2);
      text('基線規則', pa, Y(x[an]) - 34, '--ink', 'center', true); text(at(an) + ' 告警', pa, Y(x[an]) - 19, '--ink', 'center');
    }
    if (ao !== null) { // 窄螢幕：靠右對齊，不超出圖
      var w = wide(at(ao) + ' 告警'), pb = Math.min(X(ao) - 5, end - w);
      text('靜態門檻', pb, Y(x[ao]) + 19, '--ink', 'left', true); text(at(ao) + ' 告警', pb, Y(x[ao]) + 34, '--ink', 'left');
    }
  }

  function buildBenignCard() {
    var meta = E.SC_BY_ID.queue_zigzag, sc = getSim(meta.id, SEEDS[0]);
    var sr = scoreRules(sc, RS.merged.rules[meta.id]), sb = scoreRules(sc, RS.baseline.rules[meta.id]);
    var b = sc.benign[0], len = b.end - b.start, i0 = b.start - 120, i1 = b.end + 120;
    function rang(s) { return s.episodes.some(function (e) { return e.start < i1 && e.end > i0; }); }
    var card = el('div', 'card pat');
    card.appendChild(el('h3', null, rang(sr) ? '非事故時，基線規則也告警' : '非事故時，不告警'));
    card.appendChild(el('p', null, '同一個 Queue，也是鋸齒，但低點沒有上移。在這裡告警，就是誤報。'));
    var box = el('div', 'chartbox'), cv = el('canvas'), tip = el('div', 'tip');
    cv.setAttribute('height', '170'); cv.setAttribute('aria-label', '良性的鋸齒，沒有事故');
    box.appendChild(cv); box.appendChild(tip); card.appendChild(box);
    var res = el('div', 'res');
    res.appendChild(el('span', null, '▲ 基線規則')); res.appendChild(el('span', 'num', (rang(sr) ? '告警（誤報）' : '未告警 ✓') + (sr.notice && rang(sr.notice) ? '，僅 notify' : '')));
    res.appendChild(el('span', 'muted', '■ 靜態門檻')); res.appendChild(el('span', 'num muted', rang(sb) ? '告警（誤報）' : '未告警 ✓'));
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
        $('abl-h').textContent = '各規則的貢獻與誤報：計算中 ' + Math.round(abl.done() / abl.total * 100) + '%';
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
    var tb = tableHead($('cov'), ['異常型態', '最常最早 page 的規則（次數）']);
    E.SCENARIOS.map(function (m) { return [m.id, m.short]; }).concat([['jump', jumpMember().name]]).forEach(function (q) {
      var w = abl.first[q[0]], top = Math.max.apply(null, w.rules.map(function (r) { return r.first; })), tr = el('tr'), c0 = el('th', null, q[1]); c0.scope = 'row'; tr.appendChild(c0);
      var td = el('td'), win = w.rules.filter(function (r) { return r.first === top; }); // 名字太長，一種規則一欄放不下，所以只列最常先叫的
      td.appendChild(document.createTextNode(win.map(function (r) { return r.kind.full; }).join('、') + ' ')); td.appendChild(el('span', 'num', top + '/' + w.n));
      tr.appendChild(td); tb.appendChild(tr);
    });
    var ul = $('cov-kinds'); ul.innerHTML = '';
    used.forEach(function (k) { var li = el('li'); li.appendChild(el('b', null, k.full)); li.appendChild(document.createTextNode('：' + k.what)); ul.appendChild(li); });
    if (tiered(RS.merged.rules.queue_steady)) { var t8 = el('li'); t8.appendChild(el('b', null, 'Strategy 8 分級')); t8.appendChild(document.createTextNode('：Queue 分 page、notify 兩級')); ul.appendChild(t8); }
  }
  function renderAblation(a) {
    function n1(v) { return v.toFixed(v && Math.abs(v) < 0.1 ? 2 : 1); }
    function row(tb, name, sub, r) {
      var tr = el('tr'), c0 = el('th', null, name), c2 = el('td', 'num', n1(r.solo) + ' 次'), d = -r.fa; c0.scope = 'row'; if (sub) c0.appendChild(el('small', null, sub)); tr.appendChild(c0);
      tr.appendChild(el('td', 'num', r.lost + ' 次')); c2.appendChild(el('small', null, '移除後 ' + (d > 0 ? '+' : d < 0 ? '−' : '±') + n1(Math.abs(d)))); tr.appendChild(c2);
      tr.appendChild(el('td', r.bad ? 'no-t' : '', (r.bad ? '✕ ' : '') + r.tag)); tb.appendChild(tr);
    }
    var head = ['及時偵測減少', '單獨誤報／14 天', '判定'], bad = a.rows.filter(function (r) { return r.bad; }), idle = a.rows.filter(function (r) { return r.lost === 0 && !r.bad; });
    var tb = tableHead($('abl-t'), ['規則'].concat(head));
    a.rows.forEach(function (r) { row(tb, r.name, r.full, r); });
    if (a.notices.length) { // 通知層：同一張表，自己一段
      var hr = el('tr', 'abl-nt'); ['notify 規則', '提前 notify 減少', '非事故 notify／14 天', '判定'].forEach(function (x) { var c = el('th', null, x); c.scope = 'col'; hr.appendChild(c); }); tb.appendChild(hr);
      a.notices.forEach(function (r) { row(tb, r.name, r.full, r); });
    }
    var td = tableHead($('abl-d'), ['種類'].concat(head));
    a.kinds.forEach(function (k) { row(td, k.kind.full, '用在 ' + k.used + ' 個指標', k); });
    $('abl-h').textContent = '各規則的貢獻與誤報：' + (a.notices.length ? 'page 規則 ' : '規則 ') + a.rows.length + ' 條，' + bad.length + ' 條只有誤報' + (idle.length ? '，' + idle.length + ' 條未用到（移除沒差別）' : '');
    $('abl-share').textContent = 'Queue 的 page 規則一起用在同一個指標上：鋸齒資料每 14 天誤報 ' + a.share.fa.toFixed(1) + ' 次（分開計算時 ' + a.share.own.toFixed(1) + ' 次）。';
    var x = a.ex[0], y = a.ex[1];
    $('abl-ex').textContent = '取捨範例：Latency 的 Strategy 1 靜態門檻（保底），持續 ' + x.hold + ' 分鐘就告警，每 14 天誤報 ' + x.fa.toFixed(1) + ' 次；持續 ' + y.hold + ' 分鐘，' + y.fa.toFixed(1) + ' 次。只停 12 分鐘的突升，兩種各及時偵測 ' + x.early + '/' + x.n + ' 和 ' + y.early + '/' + y.n + '。';
    $('abl-note').textContent = '整組在評估報告的 ' + a.sum.holdSets + ' 組資料上誤報 ' + a.sum.holdFa + ' 次，在干擾案例和正常案例上 ' + a.sum.quietFa + ' 次。' +
      (idle.length ? '「未用到」：在這批案例上，移除也沒有差別。突升案例只用於 Latency，其他指標的靜態門檻（保底）尚未測試到。' : '') + (idle.some(function (r) { return r.rule.method === 'ratio_nojump'; }) ? 'Latency 用倍數的那條，在這裡（基準情境）未用到，雜訊大時才補得上緩慢的事故。' : '');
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
        $('rep-run').disabled = false; $('rep-run-s').textContent = !had ? '計算完成' : same ? '完成：和預先計算的一樣 ✓' : '和預先計算的不同，已更新';
        if (!same) use(E.REDTEAM.regimeUnpack(text), 'live');
      } });
  }
  function progress(p) {
    var pc0 = Math.floor(p * 100) + '%', t = '計算中… ' + pc0 + '（' + E.REGIMES.length + ' 種資料情境，已完成 ' + RG.rows.merged.length + ' 種）';
    function put(id, x) { if ($(id).textContent !== x) $(id).textContent = x; }
    put('rep-run-s', '計算中 ' + pc0); if (!R) { put('goals-foot', pc0 + '（' + E.REGIMES.length + ' 種資料情境，已完成 ' + RG.rows.merged.length + ' 種）'); put('rep-ctl', t); }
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
  var KEYS = ['merged', 'baseline'], WHO = { merged: '基線規則', baseline: '靜態門檻' }, AR = null; // AR：功與過那張表的結果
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
  function at(w) { return w.same ? '都相同' : w.row.regime.name; } // 最差的是哪一種資料型態
  var T = E.TARGET, METRICS = [ // get 回傳 { v 結果, d 樣本數或補充, ok 要判合不合格的才有 }；還沒算完回傳 null。M1–M5 的編號和 optimize.js 一樣，M0 是後來加的底線
    { no: 'M0', name: '偵測率', role: '必要條件', def: '事故期間到結束後 ' + E.TAIL_MIN + ' 分鐘內有告警，延遲告警也算', thr: '100%', short: '100%，延遲告警也算',
      get: function (k) { var t = sum(k); return t && { v: pc(t.caught.v), d: at(t.caught), ok: t.fails.indexOf('M0') < 0 }; } },
    { no: 'M1', name: '提前偵測率', role: '主指標', def: '至少早於使用者受影響 ' + T.minLead + ' 分鐘告警的比例', thr: '越高越好', short: '越高越好',
      cap: function () { var t = sum('merged'); return t && t.main.row.neverEarly ? '理論最高 ' + pc(t.main.row.maxRecall) : ''; }, // 有些事故從開始到有感太短，不可能提早
      get: function (k) { var t = sum(k); return t && { v: pc(t.main.v), d: at(t.main), low: '信賴下限 ' + pc(t.main.row.recallLo) }; } },
    { no: 'M2', name: '誤報', role: '成本指標', def: '每 14 天，不在事故期間的告警；取最差的案例。只列次數，不判定合格', thr: '越少越好', short: '14 天幾次，越少越好',
      get: function (k) { var t = sum(k); return t && { v: faNum(t.faClean.v) + ' 次', d: t.faClean.v ? at(t.faClean) + ' ' + t.faClean.row.faClean.metric : '都相同' }; } },
    { no: 'M3', name: '告警解除時間', role: '合格標準', def: '事故結束到告警解除；取最慢的一成', thr: '≤ ' + T.resetMin + ' 分鐘', short: '最慢的一成 ≤ ' + T.resetMin + ' 分鐘',
      get: function (k) { var t = sum(k); return t && { v: fmtDur(t.reset.v), d: at(t.reset), ok: t.fails.indexOf('M3') < 0 }; } },
    { no: 'M4', name: '突升反應時間', role: '合格標準', def: '突升超過界限時，從開始到告警；取最慢的一次', thr: '≤ ' + T.jumpAlertMin + ' 分鐘', short: '≤ ' + T.jumpAlertMin + ' 分鐘',
      get: function (k) { var t = sum(k); return t && { v: t.jump.v === Infinity ? '未告警' : fmtDur(t.jump.v), d: at(t.jump), ok: t.fails.indexOf('M4') < 0 }; } },
    { no: 'M5', name: '前置時間（最慢 10%）', role: '同分時比較', def: '最慢的一成提前多久；期望最慢一次提前 ' + T.minLead + ' 分鐘', thr: '越長越好', short: '取最慢的一成',
      get: function (k) { var t = sum(k); return t && { v: leadWord(t.lead.v), d: at(t.lead) }; } },
    { no: 'M6', name: '貢獻', role: '取捨', def: '移除這條，及時偵測減少幾次（及時＝提前 ' + T.minLead + ' 分鐘以上；突升為 ' + T.jumpAlertMin + ' 分鐘內告警）', thr: '> 0', abl: true,
      get: function (k) { return k !== 'merged' ? { v: '—' } : AR && { v: AR.rows.filter(function (r) { return r.lost > 0; }).length + '/' + AR.rows.length + ' 條', d: '貢獻 > 0' }; } },
    { no: 'M7', name: '誤報來源', role: '取捨', def: '這條單獨誤報幾次', thr: '越少越好', abl: true,
      get: function (k) { return k !== 'merged' ? { v: '—' } : AR && { v: badRules() + '/' + AR.rows.length + ' 條', d: '只有誤報' }; } },
    { no: 'M8', name: '信賴下限', role: '參考', def: '提前偵測率的 95% 信賴下限', thr: '與 M1 一起列出',
      get: function (k) { var t = sum(k); return t && { v: pc(t.main.row.recallLo), d: 'n = ' + t.main.row.n }; } }
  ];
  function faNum(v) { return v >= 100 ? '' + Math.round(v) : v.toFixed(1); }
  function verdictOf(k) { // 合格 = 底線守住、兩條過關線都過；主要分數和誤報沒有線，不在這裡判
    var bad = METRICS.filter(function (m) { var r = m.get(k); return r && r.ok === false; });
    return { pass: !bad.length, word: bad.length ? '不合格' : '合格', bad: bad };
  }
  function badge(ok) { return el('span', 'bdg ' + (ok ? 'ok' : 'no'), ok ? '✓ 通過' : '✕ 未通過'); }
  var GOAL_WORDS = { M0: ['必要條件', '偵測率'], M1: ['主指標', '提前偵測率'], M2: ['成本指標', '誤報'], M3: ['合格標準', '告警解除時間'], M4: ['合格標準', '突升反應時間'], M5: ['同分時比較', '前置時間（最慢 10%）'] }; // 概觀頁的用詞；報告那一頁還用 METRICS 的 role 和 name
  function goalWhy(m) { // 每一列的定義和判讀
    function ref(n) { return '<a class="ref" href="#ref-' + n + '" data-ref="' + n + '" aria-label="參考文獻 [' + n + ']">[' + n + ']</a>'; }
    return { M0: 'Recall。每件事故都必須告警，延遲告警與事故結束後 ' + E.TAIL_MIN + ' 分鐘內的告警也計入。標準 100%。',
      M1: '至少早於使用者受影響 ' + T.minLead + ' 分鐘告警的事故比例，越高越好；相同時才比誤報。只計 page（需要立即處理，呼叫值班），不計 notify（只通知）和突升。95% 信賴下限＝案例有限，保守估計至少這麼高。理論最高不到 100%，因其餘事故發展不到 ' + T.minLead + ' 分鐘；兩欄情境不同，所以<span class="nb">不同。' + ref(5) + '</span>',
      M2: 'False positive。每 14 天次數，取最差的測試案例，越少越好。誤報成本低，漏報與延遲偵測成本高；合格標準待真實資料再訂（2026-12-26 決定）。',
      M3: '事故結束後 ' + T.resetMin + ' 分鐘內解除告警。取最慢的一成。',
      M4: '突升後 ' + T.jumpAlertMin + ' 分鐘內告警。取最慢一次。',
      M5: '最慢的一成事故只早這麼多；主指標算的是早 ' + T.minLead + ' 分鐘以上的比例，兩者不衝突。再相同，選較簡單、參數較不敏感<span class="nb">者。' + ref(4) + '</span>' }[m.no];
  }
  function renderGoals() { // 還沒算完時先把列畫出來
    var tb = $('goals');
    tb.innerHTML = '';
    var th = el('thead'), hr = el('tr'), bd = el('tbody');
    [['指標'], ['基線規則', '以自身基線為主', '▲ '], ['靜態門檻', '對照組，本站自訂', '■ '], ['定義與判讀']].forEach(function (x, k) {
      var c = el('th', k === 3 ? 'g-why' : null); c.scope = 'col'; if (x[2]) c.appendChild(el('i', 'mk' + k, x[2])); c.appendChild(document.createTextNode(x[0])); if (x[1]) c.appendChild(el('small', null, x[1])); hr.appendChild(c);
    }); th.appendChild(hr); tb.appendChild(th); tb.appendChild(bd);
    METRICS.slice(0, 6).forEach(function (m) {
      var main = m.role === '主指標', tr = el('tr', main ? 'main' : null), c0 = el('th'); c0.scope = 'row';
      c0.appendChild(el('span', 'gt', GOAL_WORDS[m.no][0])); c0.appendChild(el('b', null, GOAL_WORDS[m.no][1])); tr.appendChild(c0);
      KEYS.forEach(function (k) {
        var td = el('td'), r = m.get(k); td.appendChild(el('span', 'gv num' + (r && r.v === '漏報' ? ' na' : ''), r ? r.v.replace('漏報', '無法計算（有漏報）') : '計算中'));
        if (r && main) { td.appendChild(el('small', null, r.d + '：')); td.appendChild(el('small', null, '95% ' + r.low)); td.appendChild(el('small', null, '理論最高 ' + pc(sum(k).main.row.maxRecall))); }
        else if (r) { if (r.ok !== undefined) td.appendChild(badge(r.ok)); }
        tr.appendChild(td);
      });
      var why = el('td', 'g-why'); why.innerHTML = goalWhy(m); tr.appendChild(why); // 固定的字，沒有外面來的內容
      bd.appendChild(tr);
    });
    if (!O) return;
    var v = verdictOf('merged');
    $('goals-src').textContent = fresh === 'stored' ? '預先計算的結果' : '本裝置即時計算';
    var a = O.merged, b = O.baseline, base = [R.rows.merged[0], R.rows.baseline[0]], PG = ST.pages.base, known = KEYS.every(function (k, i) { return PG[k].all[0] === base[i].early && PG[k].all[1] === base[i].n; }); // 不含 Latency 的數字是另外算好的（strategy-results.js 的 pages）；基準情境的總數對不起來就不寫
    var gap = base[0].early - base[1].early, rest = known ? PG.merged.rest[0] - PG.baseline.rest[0] : gap;
    $('goals-verdict').textContent = a.main.v > b.main.v && gap > 0 ? '基線規則提前偵測較多' + (rest < gap / 2 ? '，主要差在 Latency' : '') : '提前偵測：基線規則 ' + pc(a.main.v) + '，靜態門檻 ' + pc(b.main.v);
    renderMini(a, b, base, known ? PG : null);
    $('goals-why').firstChild.data = E.REGIMES.length + ' 種模擬情境' + (at(a.main) === at(b.main) ? '' : '；各取最差的情境、指標') + '。';
    $('goals-note').textContent = '每格取七種資料情境（regime，模擬的條件）中最差者，兩欄未必是同一種。';
    $('case-n').textContent = base[0].n;
    var win = function (get, up) { return E.REGIMES.filter(function (_, i) { var a = get(R.rows.merged[i]), b = get(R.rows.baseline[i]); return up ? a > b : a < b; }).length + '/' + E.REGIMES.length; };
    $('plan-found').textContent = '結果：提前偵測率在 ' + win(function (r) { return r.recall; }, true) + ' 種資料情境較高；誤報在 ' + win(function (r) { return r.faClean.v; }) + ' 種較少。';
    $('goals-foot').textContent = (v.pass ? '基線規則通過本站自訂的合格標準（不含誤報），不代表可以上線。' : '基線規則不合格，未通過：' + v.bad.map(function (m) { return GOAL_WORDS[m.no][1]; }).join('、') + '。');
  }
  function renderMini(a, b, base, pg) { // 概觀第一個畫面的小表：同一種情境的數字上下並排，不能跨欄相減
    var fw = [a, b].map(function (o) { return at(o.faClean) + '，' + o.faClean.row.faClean.metric; }), one = fw[0] === fw[1], h = el('thead'), r1 = el('tr'), r2 = el('tr'), bd = el('tbody'), t = $('goals-mini');
    var c0 = el('td', 'c0', '靜態門檻是對照組，本站自訂'); c0.rowSpan = 2; r1.appendChild(c0);
    [['提前偵測', '早 ' + T.minLead + ' 分鐘以上', 3], ['誤報', '每 14 天幾次', 2]].forEach(function (x) { var c = el('th', 'g', x[0]); c.colSpan = x[2]; c.scope = 'colgroup'; c.appendChild(el('small', null, x[1])); r1.appendChild(c); });
    [[['各自', '最差'], 1], [['基準', '情境']], [['基準情境，', '不含 Latency']], [one ? ['最差：'].concat(fw[0].split('，').map(function (s, i, a) { return i < a.length - 1 ? s + '，' : s; })) : ['各自', '最差'], 1], [['基準', '情境']]].forEach(function (x, i) { // 一段一段不拆開，窄的時候才換行
      var c = el('th', x[1] ? 'g' : null); c.scope = 'col'; x[0].forEach(function (s) { c.appendChild(el('span', 'nb', s)); c.appendChild(document.createElement('wbr')); }); r2.appendChild(c);
    });
    [[a, 'merged', '基線規則', '▲ '], [b, 'baseline', '靜態門檻', '■ ']].forEach(function (x, i) {
      var tr = el('tr'), th = el('th'); th.scope = 'row'; th.appendChild(el('i', 'mk' + (i + 1), x[3])); th.appendChild(document.createTextNode(x[2])); tr.appendChild(th);
      [pc(x[0].main.v), pc(base[i].recall), pg ? pc(pg[x[1]].rest[0] / pg[x[1]].rest[1]) : '—', faNum(x[0].faClean.v), faNum(base[i].faClean.v)].forEach(function (v, k) { tr.appendChild(el('td', k === 0 || k === 3 ? 'g num' : 'num', v)); });
      bd.appendChild(tr);
    });
    t.innerHTML = '<colgroup><col><col><col><col><col><col></colgroup>'; h.appendChild(r1); h.appendChild(r2); t.appendChild(h); t.appendChild(bd);
  }
  function pill(a) { // 單一狀況：只看有叫到、解除時間
    var why = []; if (!a.passCaught) why.push('漏報'); if (!a.passReset) why.push('解除時間');
    var b = badge(!why.length); if (why.length) b.textContent += '：' + why.join('、'); return b;
  }
  function gridHead(t, labels) {
    t.innerHTML = ''; var h = el('thead'), r = el('tr'); r.appendChild(el('th', null, '異常型態'));
    labels.forEach(function (x) { r.appendChild(el('th', null, x)); }); h.appendChild(r); t.appendChild(h);
    var b = el('tbody'); t.appendChild(b); return b;
  }
  /* ---------- 評量報告 ---------- */
  function pc(v) { return v === null ? '—' : Math.floor(v * 100 + 1e-9) + '%'; } // 無條件捨去，99.6% 不寫成 100%
  function leadWord(v) { return fmtLead(v); }
  function metricRows(table, list) { // 桌機是一般的表；手機由 CSS 排成一塊一塊，欄位一樣
    var hd = el('thead'), hr = el('tr'), bd = el('tbody'), lv = '';
    table.innerHTML = '';
    ['編號', '指標', '角色', '定義', '標準', WHO.merged, WHO.baseline].forEach(function (x, i) { var c = el('th', i > 4 ? 'r' : null, x); c.scope = 'col'; hr.appendChild(c); });
    hd.appendChild(hr); table.appendChild(hd); table.appendChild(bd);
    list.forEach(function (m) {
      var level = m.abl ? '各規則（只計算基準情境）' : m.no === 'M8' ? '可信度' : '整組規則';
      if (level !== lv) { lv = level; var g = el('tr', 'lvl'), gc = el('th', null, level); gc.colSpan = 7; gc.scope = 'rowgroup'; g.appendChild(gc); bd.appendChild(g); }
      var n = m.get('merged'), tr = el('tr', 'mt' + (n && n.ok === false ? ' fail' : '') + (m.role === '主指標' ? ' obj' : '')), nm = el('th', 'm-name', m.name); nm.scope = 'row';
      tr.appendChild(el('td', 'm-no num', m.no)); tr.appendChild(nm);
      var ro = el('td', 'm-role'); ro.appendChild(el('span', m.role === '主指標' ? 'goal' : n && n.ok !== undefined ? 'gate' : '', m.role)); tr.appendChild(ro);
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
    var c0 = el('th', null, '資料情境'); c0.rowSpan = 2; c0.scope = 'col'; h1.appendChild(c0);
    KEYS.forEach(function (k) { var c = el('th', 'g ' + k, WHO[k]); c.colSpan = 4; c.scope = 'colgroup'; h1.appendChild(c); ['提前偵測', '誤報', '解除（分）', '合格'].forEach(function (x, i) { var q = el('th', i ? '' : 'g', x); q.scope = 'col'; h2.appendChild(q); }); });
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
    line('tot', '總結果（最差）', function (k) { var o = O && O[k]; return o && [{ t: pc(o.main.v) }, { t: faNum(o.faClean.v) }, { t: mins(o.reset.v) }, { t: o.pass ? '✓' : '✕', ok: o.pass }]; });
    line('avg', '平均（參考）', function (k) { var o = O && O[k]; return o && [{ t: pc(o.mean.recall) }, { t: faNum(o.mean.faClean) }, { t: mins(o.mean.reset) }, { t: o.nPass + '/' + E.REGIMES.length }]; });
  }
  function noisyNote() { // 一直亂叫的型態，提早抓到率會被灌水
    return R.rows.merged.filter(function (r) { return r.faClean.v >= 20; }).map(function (r) { return '「' + r.regime.name + '」的提前偵測率 ' + pc(r.recall) + '，不可高估：' + r.faClean.metric + ' 的規則在該情境持續誤報，14 天約 ' + Math.round(r.faClean.v) + ' 次，部分只是隨機命中。'; }).join('');
  }
  function overNote() { // 有些「沒事」的資料，在這種型態下真的超過極限。那是事故，不算進誤報，但要說出來。題目兩邊一樣，所以看一邊就好
    var n = R.rows.merged.reduce(function (t, r) { return t + r.over; }, 0);
    return (n ? '有 ' + n + ' 組「非事故」案例超過界限 ' + T.limitHoldMin + ' 分鐘以上，依定義算事故。' : '') + '合格不看誤報；優劣先比提前偵測，再比誤報。';
  }
  function renderReport() {
    metricRows($('m-main'), METRICS.slice(0, 6)); metricRows($('m-more'), METRICS.slice(6)); renderRegimes();
    if (!O) return;
    renderNotes(); $('rep-src').textContent = fresh === 'stored' ? '預先計算的結果，頁尾可重算' : '本裝置即時計算';
    var v = verdictOf('merged'), host = $('rep-main'), m = O.merged.main; host.innerHTML = ''; $('rep-ctl').hidden = true; // 那一行只用來寫進度。對照組的結論在最上面和表裡
    host.classList.toggle('ok', v.pass); host.classList.toggle('no', !v.pass); // 不整個蓋掉：導覽的框也掛在這個 class 上
    var judged = METRICS.slice(0, 6).filter(function (x) { return x.get('merged').ok !== undefined; }); // 有判通過與否的幾項：M0、M3、M4
    host.appendChild(el('b', 'rep-big', v.pass ? '模擬裡 ' + judged.length + ' 項標準都通過，不代表可以上線' : '在模擬資料上' + v.word + '，不代表可以上線'));
    host.appendChild(el('span', 'n', '本站自訂：' + judged.map(function (x) { return x.name.replace('時間', ''); }).join('、') + '。'));
    host.appendChild(el('span', 'f', '誤報 ' + faNum(O.merged.faClean.v) + ' 次，沒有判定；主指標 ' + pc(m.v) + '。都取最差情境。' + (v.pass ? '' : '未通過：' + v.bad.map(function (x) { return nb(x.no + ' ' + x.name); }).join('、') + '。')));
    var nt = $('rep-nt'), q = O.merged.notice; nt.hidden = !q; nt.innerHTML = '';
    if (q) { // 通知層：另外報告，不進結論
      nt.appendChild(el('b', null, 'notify')); nt.appendChild(document.createTextNode('（另計')); nt.appendChild(el('span', 'wide', '，只有 Queue，不影響結論')); nt.appendChild(document.createTextNode('）：提前 notify ')); nt.appendChild(el('b', 'num', pc(q.rate.v))); nt.appendChild(document.createTextNode('；非事故每 14 天 ')); nt.appendChild(el('b', 'num', q.worst.v.toFixed(1) + ' 次'));
    }
    $('m-more-h').textContent = 'M6–M8' + (AR ? '：' + badRules() + '/' + AR.rows.length + ' 條規則只有誤報' : '：逐條計算中');
    $('rg-over').textContent = overNote();
    // 三頁的誤報數不同，在這裡一次講清楚。對抗測試、回測示範（Latency、雜訊 3 倍、三批種子裡最高的）的數字讀 strategy-results.js 的 pages，由 tools/export_strategy_results.js 算，--check 會對帳
    $('rep-fa3').textContent = '誤報為何各頁不同（都是每 14 天）：本頁 ' + faNum(O.merged.faClean.v) + ' 次是七種情境中最差的（' + at(O.merged.faClean) + '，' + O.merged.faClean.row.faClean.metric + '）；對抗測試 ' + faNum(ST.pages.redteam) + ' 次只看基準情境；回測示範 ' + faNum(ST.pages.demo) + ' 次只算 Latency（雜訊 3 倍）。'; $('rep-noisy').textContent = noisyNote();
  }
  function renderNotes() { // 最上面三行，和第 1 節
    var t = R.rows.merged[0], days = (E.N - E.HIST) / E.DAY, dl = $('rep-meta'); dl.innerHTML = '';
    [['基線規則', (t.notice ? 'page ' + tierCount('merged', 'page') + ' 條、notify ' + tierCount('merged', 'notify') + ' 條' : '共 ' + ruleCount('merged') + ' 條')], ['靜態門檻', '對照組，本站自訂（Latency 設在規格 ' + E.SC_BY_ID.latency.limit + ' 秒，無法提前）' + (O ? '；' + verdictOf('baseline').word : '')],
      ['資料', E.REGIMES.length + ' 種情境，各 ' + t.n + ' 事故＋' + t.nJump + ' 突升']]
      .forEach(function (x) { dl.appendChild(el('dt', null, x[0])); dl.appendChild(el('dd', null, x[1])); });
    var R1 = window.REDTEAM_SEEDS, ul = $('rep-regimes'); ul.innerHTML = '';
    E.REGIMES.forEach(function (g) { var li = el('li'); li.appendChild(el('b', null, g.name)); li.appendChild(document.createTextNode('：' + g.what + '。')); ul.appendChild(li); });
    ul = $('rep-scope'); ul.innerHTML = '';
    ['每種情境使用相同的測試案例，一次只改一個條件。以下是每一種的案例。',
      '緩慢劣化：' + E.SCENARIOS.map(function (m) { return m.short + ' ' + R.counts[m.id] + ' 次'; }).join('、') + '。每種異常型態 ' + SEEDS.length + ' 組資料，每組 ' + days + ' 天，設計規則時沒用過（種子 ' + SEEDS[0] + '–' + SEEDS[SEEDS.length - 1] + '）。',
      '突升：' + t.nJump + ' 次，只用於 Latency（對抗測試，' + E.REDTEAM.LEVEL_NAMES[0] + '和' + E.REDTEAM.LEVEL_NAMES[1] + '，種子 ' + R1[0] + '–' + R1[R1.length - 1] + '）。只用來計算 M4。',
      '誤報看三種非事故資料：事故案例的空檔、干擾案例（三個強度）、完全正常的資料。取最差的一種。依定義已是事故的，不算。',
      '同一個指標上的規則一起評估。兩種 Queue 異常型態是同一個指標，共用同一份規則。'].forEach(function (x) { ul.appendChild(el('li', null, x)); });
    ul = $('rep-defs'); ul.innerHTML = ''; // 手機的表放不下定義，放在這裡
    METRICS.slice(0, 6).forEach(function (m) { var li = el('li'); li.appendChild(el('b', null, m.no + ' ' + m.name)); li.appendChild(document.createTextNode('：' + m.def + '。' + (m.cap && m.cap() ? m.cap() + '，因為有些事故從開始到使用者受影響太短。' : ''))); ul.appendChild(li); });
    ul = $('rep-how'); ul.innerHTML = '';
    ['兩次告警間隔 ' + E.MERGE_MIN + ' 分鐘內，算同一次。',
      '告警在事故開始之後、結束後 ' + E.TAIL_MIN + ' 分鐘之內出現，算偵測到這次事故；其他都算誤報。事故開始前就持續的告警，不算偵測到。至少早於使用者受影響 ' + T.minLead + ' 分鐘的告警，才計入提前偵測率；更晚的是延遲告警。' + (t.neverEarly ? '基準情境有 ' + t.neverEarly + ' 次從開始到受影響不到 ' + T.minLead + ' 分鐘，無法提前。' : ''),
      '一種情境合格 = 偵測率 100%，兩項合格標準都通過。比較優劣：先看偵測率，再比提前偵測率；相同時，誤報少的在前，再比前置時間。',
      '總結果 = 每一項都取最差的資料情境。七種都合格，才算合格。',
      t.notice ? '以上只看 page 規則。notify 規則只有 Queue 有，另計，不影響結論。page 或 notify，任一個至少提前 ' + T.minLead + ' 分鐘，就算提前 notify。數字也取最差的資料情境。' : '',
      '只算後 ' + days + ' 天；前 ' + E.HIST / E.DAY + ' 天用來建立基線。',
      '調校和驗收使用不同的資料。例外：步驟 4「參數調校」的結果，用的就是驗收資料。'].filter(Boolean).forEach(function (x) { ul.appendChild(el('li', null, x)); });
    ul = $('rep-limits'); ul.innerHTML = ''; window.COPY.limits.forEach(function (x) { ul.appendChild(el('li', null, x)); });
  }
  function renderDetail() { // 第 2 節：基準型態
    var t = S.total.merged;
    $('rs-4').textContent = '前置時間的分布：' + (t.bins[3] + t.bins[4]) + '/' + t.n + ' 次在 1 小時以上';
    $('rs-5').textContent = '五種異常型態，基線規則 ' + E.SCENARIOS.filter(function (m) { return pill(S.by[m.id].merged).classList.contains('ok'); }).length + '/' + E.SCENARIOS.length + ' 種通過';
    renderLeadBars(KEYS, WHO);
  }
  function renderLeadBars(keys, names) {
    // 每一次事故早了多久
    var BIN = ['落後，或漏報', '提前不到 ' + T.minLead + ' 分鐘', '提前 ' + T.minLead + ' 到 60 分鐘', '提前 1 到 4 小時', '提前超過 4 小時'], lb = $('leadbars'); lb.innerHTML = '';
    keys.forEach(function (k) {
      var t = S.total[k], row = el('div', 'lbar'), bar = el('div', 'lbar-b'); bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', names[k] + '：' + BIN.map(function (b, i) { return b + ' ' + t.bins[i] + ' 次'; }).join('，'));
      row.appendChild(el('span', 'lbar-n', names[k]));
      t.bins.forEach(function (c, i) { if (!c) return; var s = el('i', 'b' + i); s.style.flexGrow = c; s.title = BIN[i] + '：' + c + ' 次'; bar.appendChild(s); });
      row.appendChild(bar); lb.appendChild(row);
    });
    var tw = el('div', 'tablewrap'), tb = el('table', 'lbar-t'), th = el('thead'), hr = el('tr'), bd = el('tbody');
    ['前置時間', '基線規則', '靜態門檻'].forEach(function (x) { hr.appendChild(el('th', null, x)); }); th.appendChild(hr); tb.appendChild(th);
    BIN.forEach(function (b, i) {
      var tr = el('tr'), c0 = el('th'), sw = el('i', 'sw b' + i); c0.appendChild(sw); c0.appendChild(document.createTextNode(b)); tr.appendChild(c0);
      keys.forEach(function (k) { tr.appendChild(el('td', 'num', S.total[k].bins[i] + ' 次')); }); bd.appendChild(tr);
    });
    tb.appendChild(bd); tw.appendChild(tb);
    var dt = el('details', 'more'); dt.appendChild(el('summary', null, '各區間的次數')); dt.appendChild(tw); lb.appendChild(dt);
  }
  function renderScore() {
    renderDetail();
    var tb = gridHead($('score-table'), ['基線規則', '靜態門檻']);
    E.SCENARIOS.forEach(function (m) {
      var tr = el('tr'); tr.appendChild(el('th', null, m.short));
      ['merged', 'baseline'].forEach(function (k) {
        var a = S.by[m.id][k], td = el('td'), pd = el('div'); pd.appendChild(pill(a)); td.appendChild(pd);
        [['提前偵測', a.early + '/' + a.n], ['最短前置', fmtLead(a.minLead)], ['前置中位數', fmtLead(a.medLead)], ['誤報', a.faPer14d.toFixed(1) + ' 次']].concat(a.notice ? [['提前 notify', a.notice.early + '/' + a.notice.n], ['notify', a.notice.per14d.toFixed(1) + ' 次']] : []).forEach(function (p) {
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
  function condList() { return [{ key: 'normal', name: '基準' }, { key: 'level', name: '基線水位高 15%' }, { key: 'weekend', name: '週末流量低' }]; }
  function renderCompare() {
    var host = $('cond-tabs'); host.innerHTML = '';
    condList().forEach(function (c) {
      var b = el('button', 'btn', c.name); b.type = 'button'; b.setAttribute('aria-pressed', cond === c.key ? 'true' : 'false');
      b.addEventListener('click', function () { cond = c.key; renderCompare(); host.querySelector('[aria-pressed="true"]').focus({ preventScroll: true }); }); host.appendChild(b);
    });
    var r = !S ? null : cond === 'normal' ? (S.cmp ? S : null) : S.cond[cond];
    var tb = gridHead($('cmp-table'), ['基線規則', '舊版，基線只取前 1 天', '方案 A', '方案 B']);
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
  /* st.rules 是表上的每一列，關掉的多一個 off: true。算分、PromQL 都只用開著的（active）。st.sel 是打開拉桿的那一列，-1 = 都收著 */
  var st = { sc: 'queue_steady', seedIdx: 0, rules: clone(RS.merged.rules.queue_steady), sel: -1, zoom: 'all', profile: 'daily', from: 'merged' }; // from：載入的是哪一組，「還原」回到它
  var labChart, tradeCache = {}, tradePts = null, aggTimer = null, labAgg = null, lastAgg = null, labStats = null;
  var hot = { over: -1, key: -1 }; // 滑鼠指到的列、鍵盤停在的列

  function methodsFor(scId) {
    return Object.keys(E.METHODS).filter(function (m) { return (!E.METHODS[m].ratio || E.SC_BY_ID[scId].hasRatio) && (DEF[scId][m] || E.METHODS[m].defaults); });
  }
  function defaultsFor(scId, m) { return clone(DEF[scId][m] || E.METHODS[m].defaults(E.SC_BY_ID[scId])); }
  function pickScenario(id) { // 還沒進實驗室時，只換狀態，不計算
    st.sc = id; st.from = 'merged'; st.rules = clone(RS.merged.rules[id]); st.sel = -1; st.zoom = 'all'; if (labChart) setScenario(id); else snapshot();
  }
  function setScenario(id) { st.sc = id; st.zoom = 'all'; $('lab-sc').value = id; startFrom('merged'); }
  function startFrom(set) { st.from = set; st.rules = clone(RS[set].rules[st.sc]); st.sel = -1; changed(); }
  function changed() { buildLabControls(); recompute(); snapshot(); } // 規則的條數、手法或開關變了：整張表重畫
  /* 突升保底：這一頁的分數不含突升，所以關掉保底，三個指標都不會變差。這裡直接看規則：有沒有一條 page 的靜態門檻，
   * 設在界限或更低、持續時間不超過 jumpAlertMin。數字一超過界限就一定過得了它，所以突升一定及時告警。 */
  function backstop(a) { // a：現在這組規則的成績。有漏報或解除不了，多半是告警一直亮著，突升來了也不會有新的告警
    var on = active().filter(function (r) { return E.tierOf(r) === 'page'; }), lim = E.SC_BY_ID[st.sc].limit, T = E.TARGET.jumpAlertMin;
    var cover = on.filter(function (r) { return r.method === 'static' && r.params.thr <= lim && (r.params.forMin || 0) <= T; }), net = cover.some(function (r) { return AB.isNet(r, st.sc); });
    var stuck = !!a && (!a.passCaught || !a.passReset); if (net || (cover.length && st.from === 'baseline' && (!stuck || isSet('baseline')))) return { ok: true };
    function low(l) { return l.filter(function (r) { return !r.off && E.tierOf(r) === 'page' && r.method === 'static' && r.params.thr < lim; }).length; }
    var offs = st.rules.filter(function (r) { return r.off && E.tierOf(r) === 'page' && r.method === 'static' && r.params.thr <= lim; }), offNet = offs.some(function (r) { return AB.isNet(r, st.sc); });
    var lowered = (low(st.rules) > low(RS[st.from].rules[st.sc]) || (st.from === 'baseline' && cover.length && cover[0].params.thr < RS.baseline.rules[st.sc][0].params.thr)) && !st.rules.some(function (r) { return AB.isNet(r, st.sc); }); // 界限上那一條不見了，比界限低的多了一條：是調低，不是關閉
    var was = offNet || (offs.length && !cover.length) ? '已關閉保底門檻' : cover.length ? (lowered ? '保底門檻已調低' : '保底門檻未生效') : '沒有有效的保底門檻', tail = '（本頁分數不含突升）';
    if (cover.length && stuck) return { ok: false, note: was + '：突升可能無法及時告警' + tail };
    if (cover.length) return { ok: true, note: was + (lowered && !offNet ? '：突升由靜態門檻（' : '：突升改由較低的靜態門檻（') + fmtVal(cover[0].params.thr, E.SC_BY_ID[st.sc].unit) + '）偵測' + tail };
    var maybe = on.some(function (r) { if (r.method === 'static') return false; if (r.method === 'gradual' || /_nojump$/.test(r.method)) return (r.params.lookMin || 0) + (r.params.forMin || 0) <= T; return (r.params.forMin || 0) + (r.params.winMin || 0) / 2 <= T; }); // 有突波濾除的，要等回看視窗過了才會告警
    return { ok: false, note: was + '：突升' + (maybe ? '可能' : '將') + '無法及時告警（本頁分數不含突升）' };
  }
  function active() { return st.rules.filter(function (r) { return !r.off; }).map(function (r) { var o = { method: r.method, params: r.params }; if (r.series) o.series = r.series; if (r.tier) o.tier = r.tier; return o; }); }

  /* 每條規則在每組資料上只判斷一次，記著。拉一條的拉桿，只有那一條要重算。算法和 E.scoreRules 一樣，只是拆開來存 */
  var fired = {}, setAgg = {};
  function ruleKey(r) { return r.method + (r.series || '') + JSON.stringify(r.params); }
  function fireOf(sc, r, key) {
    var k = sc.id + ':' + sc.profile, box = fired[k] || (fired[k] = {}), list = box[key] || (box[key] = {});
    return list[sc.seed] || (list[sc.seed] = { f: E.evalRule(sc, r), solo: null });
  }
  function soloOf(sc, hit) { return hit.solo || (hit.solo = E.score(sc, hit.f)); } // 只有這一條時的成績
  function scoreSet(sc, rules) {
    function tier(t) {
      var l = E.ofTier(rules, t), o = null;
      l.forEach(function (r, k) { var f = fireOf(sc, r, ruleKey(r)).f; if (!k) o = l.length > 1 ? f.slice() : f; else for (var i = 0; i < f.length; i++) o[i] |= f[i]; });
      return E.score(sc, o || new Uint8Array(sc.n));
    }
    var s = tier('page'); if (!tiered(rules)) return s;
    var q = tier('notify');
    s.notice = { n: s.n, early: s.incidents.filter(function (r, i) { return r.early || q.incidents[i].early; }).length, fa: q.fa, days: s.days, episodes: q.episodes };
    return s;
  }
  function aggSet(rules) { return E.aggregate(SEEDS.map(function (s) { return scoreSet(getSim(st.sc, s, st.profile), rules); })); }
  function refAgg(set) { var k = set + st.sc + st.profile; return setAgg[k] || (setAgg[k] = aggSet(RS[set].rules[st.sc])); } // 新做法、現在的做法在同一批資料上的成績，算過就記著
  function pruneFired() { // 只留表上的、新做法的、現在的做法的
    var here = st.sc + ':' + st.profile, keep = {};
    st.rules.concat(RS.merged.rules[st.sc], RS.baseline.rules[st.sc]).forEach(function (r) { keep[ruleKey(r)] = 1; });
    Object.keys(fired).forEach(function (k) { if (k !== here) delete fired[k]; else Object.keys(fired[k]).forEach(function (r) { if (!keep[r]) delete fired[k][r]; }); });
  }
  function ruleStats() { // 每條的功與過，和「規則判斷」那張表同一種算法：同一個等級裡誰最早叫（同一分鐘的都算）、只有它一條時誤報幾次
    var out = st.rules.map(function (r) { return r.off ? null : { first: 0, fa: 0, days: 0 }; }), keys = st.rules.map(ruleKey), n = 0;
    SEEDS.forEach(function (seed) {
      var sc = getSim(st.sc, seed, st.profile), solo = st.rules.map(function (r, k) { return r.off ? null : soloOf(sc, fireOf(sc, r, keys[k])); });
      solo.forEach(function (s, k) { if (s) { out[k].fa += s.fa; out[k].days += s.days; } });
      n += sc.incidents.length;
      sc.incidents.forEach(function (_, i) { ['page', 'notify'].forEach(function (t) {
        var best = Infinity;
        solo.forEach(function (s, k) { if (s && E.tierOf(st.rules[k]) === t && s.incidents[i].caught) best = Math.min(best, s.incidents[i].detect); });
        if (best < Infinity) solo.forEach(function (s, k) { if (s && E.tierOf(st.rules[k]) === t && s.incidents[i].caught && s.incidents[i].detect === best) out[k].first++; });
      }); });
    });
    return { n: n, rows: out };
  }

  /* ---- 規則表：一條一列 ---- */
  /* 這一頁的用語。引擎和規則種類（ablation.js）的名字，別頁也在用，所以只在這裡換 */
  var W = {
    method: { static: 'Strategy 1 靜態門檻', slope: 'Strategy 3 趨勢斜率', predict: '線性預測（predict_linear）', burn: 'Burn rate 雙視窗', ratio_base: 'Strategy 2 偏離基線', spc: 'SPC 連續點規則', floor_rise: 'Strategy 4 低點上移',
      gradual: '漸進升高（含突波濾除）', ratio_nojump: 'Strategy 2 偏離基線（倍數），含突波濾除', sigma_nojump: 'Strategy 2 偏離基線（sigma），含突波濾除', ratio_height: 'Strategy 5+7 偏離基線＋絕對高度' },
    kind: { net: '靜態門檻（保底）', line: '靜態門檻（低於界限）', base: '偏離基線', sigma: '偏離基線（sigma）', trend: '趨勢斜率', floor: '低點上移', height: '偏離基線＋絕對高度' },
    idea: { static: '指標超過固定值即告警。門檻設在界限是最後一道防線；設低一點，前置時間較長。',
      slope: '以線性回歸計算近期斜率，上升速度持續超過門檻即告警，與目前數值高低無關。',
      predict: '以近期斜率外推，預測在指定時間後超過界限即告警。',
      burn: '以長、短兩個視窗計算 error budget 的消耗速度。長視窗排除瞬間異常，短視窗確認異常仍在持續。',
      ratio_base: '與基線（baseline，歷史同時段的值）比較，超過指定倍數並持續一段時間即告警。取中位數最穩定，單日異常不會影響基線。',
      spc: '管制圖規則：以前 1 天同時段為中心線，連續 N 點高出 kσ 即告警。',
      floor_rise: '適用於鋸齒的指標：比較相鄰兩個視窗的最低值，低點上移超過門檻，代表持續累積。',
      gradual: '超過門檻，且回看視窗內沒有突波，才告警。',
      ratio_nojump: '超過基線指定倍數，且回看視窗內沒有突波（spike），才告警。',
      sigma_nojump: 'sigma 是指標近 3 天偏離基線的正常波動幅度。偏離超過指定的 sigma 數，且沒有突波（spike），才告警。',
      ratio_height: '同時超過基線倍數和絕對高度，並持續一段時間才告警；低於解除倍數才解除，避免在門檻附近反覆告警。' },
    param: { thr: '門檻', forMin: '持續時間（for，分鐘）', winMin: '平均視窗（分鐘）', perHour: '每小時增量門檻', aheadMin: '預測時距（分鐘）', limit: '界限（limit）', longMin: '長視窗（分鐘）', shortMin: '短視窗（分鐘）', factor: 'Burn rate 倍數', base: '基線取法',
      ratio: '相對基線倍數', keepMin: '最短告警時間（分鐘）', pointMin: '每點平均視窗（分鐘）', nPoints: '連續點數', k: '偏離基線的 sigma 數', rise: '低點上移量', jump: '突波濾除：倍數門檻', lookMin: '突波濾除：回看視窗（分鐘）', sigma: '偏離基線的 sigma 數', height: '絕對高度', clear: '解除倍數' },
    window: { slope: '斜率視窗（分鐘）', predict: '斜率視窗（分鐘）', floor_rise: '低點視窗（分鐘）' },
    base: { d1: '前 1 天同時段', w1: '前 7 天同時段', med3: '前 1、7、14 天的中位數' },
    what: { queue_steady: ['流入量大於消化量，長度持續上升，有快有慢。', '批次灌入，數分鐘內消化完'], queue_zigzag: ['反覆升降，但低點逐次上移。', '反覆升降，低點沒有上移'], memory: ['記憶體洩漏，數小時到一天多達到界限。', '大型工作暫時占用，十幾分鐘後釋放'],
      cpu: ['有日週期；事故時整體水位上移，直到日間尖峰滿載。', '短暫衝高，數分鐘內回落'], latency: ['回應時間變慢：緩慢漂移、突升後漂移，或一小時內陡升。', '瞬間變慢，數分鐘內恢復'] }
  };
  function paramName(r, ps) { return (ps.k === 'winMin' && W.window[r.method]) || W.param[ps.k] || ps.label; }
  function leadText(v) { return v === null || v === undefined ? '—' : v === -Infinity ? '漏報' : (v < 0 ? '−' : '') + fmtDur(v); } // 負的 = 使用者受影響之後才告警
  function plainName(r) { var k = AB.kindOf(r, st.sc); return k ? W.kind[k.id] + (r.method === 'ratio_nojump' ? '（倍數）' : '') : W.method[r.method] || E.METHODS[r.method].name; }
  function strategyNo(r) { var k = AB.kindOf(r, st.sc); return k ? '（' + k.no + '）' : ''; }
  function keyNumbers(r) { // 這條規則最要緊的兩三個數字
    var p = r.params, u = E.SC_BY_ID[st.sc].unit, than = p.base === 'med3' || !('base' in p) ? '基線' : p.base === 'w1' ? '前 7 天' : '前 1 天', o;
    function v(x) { return fmtVal(x, u).replace(' %', '%'); }
    switch (r.method) {
      case 'static': o = ['門檻 ' + v(p.thr)]; break;
      case 'gradual': o = ['門檻 ' + v(p.thr)]; break;
      case 'slope': o = ['每小時 +' + v(p.perHour)]; break;
      case 'predict': o = [fmtDur(p.aheadMin) + '後達 ' + v(p.limit)]; break;
      case 'burn': o = ['burn rate ' + p.factor + ' 倍', p.longMin + ' 與 ' + p.shortMin + ' 分鐘']; break;
      case 'spc': return '+' + p.k + 'σ · 連續 ' + p.nPoints + ' 點';
      case 'floor_rise': o = [p.winMin + ' 分鐘低點 +' + v(p.rise)]; break;
      case 'sigma_nojump': o = [than + ' +' + p.sigma + ' sigma']; break;
      default: o = [than + ' ' + Math.round(p.ratio * 1000) / 1000 + ' 倍'];
    }
    if (r.method === 'ratio_height') o.push('高於 ' + v(p.height));
    o.push('持續 ' + (p.forMin || 0) + ' 分鐘'); if (p.keepMin) o.push('至少告警 ' + fmtDur(p.keepMin));
    return o.join(' · ');
  }
  function buildLabControls() {
    var meta = E.SC_BY_ID[st.sc], host = $('lab-rules'), panel = $('lab-panel'), main = mainIdx(st.sc, st.rules), had = host.contains(document.activeElement) && document.activeElement, back = had && [had.getAttribute('data-f'), had.closest('[data-i]') && had.closest('[data-i]').getAttribute('data-i')];
    if (st.sel >= st.rules.length) st.sel = -1;
    $('lab-what').textContent = W.what[st.sc][0] + '另含非事故：' + W.what[st.sc][1] + '。';
    $('lab-stash').appendChild(panel); host.innerHTML = ''; hot.over = hot.key = -1;
    st.rules.forEach(function (r, i) {
      var tr = el('tr', 'rl-r'), td = el('td', 'rl-s'), sw = el('input'), th = el('th', 'rl-n'), b = el('button', 'rl-b'), t = el('td', 'rl-t');
      tr.setAttribute('data-i', i); if (i === main) tr.setAttribute('data-main', '');
      sw.type = 'checkbox'; sw.setAttribute('role', 'switch'); sw.setAttribute('data-f', 'sw'); sw.checked = !r.off;
      sw.addEventListener('change', function () { if (sw.checked) delete r.off; else r.off = true; changed(); });
      var lb = el('label'); lb.appendChild(sw); td.appendChild(lb); tr.appendChild(td);
      b.type = 'button'; b.setAttribute('data-f', 'open'); b.setAttribute('aria-expanded', i === st.sel ? 'true' : 'false');
      b.appendChild(el('b')); b.appendChild(el('span', 'rl-no')); b.appendChild(el('small')); b.appendChild(el('em', 'rl-net', '突升保底，本頁不計分'));
      th.scope = 'row'; th.appendChild(b); tr.appendChild(th);
      t.appendChild(el('span', E.tierOf(r) === 'notify' ? 'tier nt' : 'tier', E.tierOf(r) === 'notify' ? 'notify' : 'page')); tr.appendChild(t);
      tr.appendChild(el('td', 'n num')); tr.appendChild(el('td', 'n num'));
      tr.classList.toggle('off', !!r.off); tr.classList.toggle('on', i === st.sel);
      tr.addEventListener('click', function (ev) { if (ev.target.closest('.rl-s')) return; st.sel = st.sel === i ? -1 : i; buildLabControls(); fillStats(); if (st.sel >= 0) showPanel(); snapshot(); });
      host.appendChild(tr);
      if (i === st.sel) { var o = el('tr', 'rl-o'), c = el('td'); o.setAttribute('data-i', i); c.colSpan = 5; c.appendChild(panel); o.appendChild(c); host.appendChild(o); b.setAttribute('aria-controls', 'lab-panel'); }
      rowText(i);
    });
    $('lab-rm').hidden = st.rules.length < 2;
    if (back && back[1] !== null) { var to = host.querySelector('.rl-r[data-i="' + Math.min(+back[1], st.rules.length - 1) + '"] [data-f="' + (back[0] || 'open') + '"]'); if (to) to.focus({ preventScroll: true }); } // 重畫之後，鍵盤停在原來的地方
    syncMed3(); if (st.sel >= 0) buildPanel(meta); setHot();
  }
  function showPanel() { // 打開靠下面的列時，把拉桿捲進畫面。那一列本身要留在上面黏住的東西底下
    var top = rowOf(st.sel).getBoundingClientRect().top, bottom = $('lab-panel').getBoundingClientRect().bottom + 14, phone = window.matchMedia('(max-width:820px)').matches, live = document.querySelector('.lab-live');
    var stuck = document.querySelector('.layers').offsetHeight + (phone && getComputedStyle(live).position === 'sticky' ? live.offsetHeight + 8 : 8), by = Math.min(bottom - window.innerHeight, top - stuck);
    if (by > 0 || top < stuck) window.scrollBy({ top: top < stuck ? top - stuck : by, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  function rowOf(i) { return $('lab-rules').querySelector('.rl-r[data-i="' + i + '"]'); }
  function rowText(i) {
    var r = st.rules[i], tr = rowOf(i), b = tr.querySelector('.rl-b').children, name = plainName(r);
    b[0].textContent = name; b[1].textContent = strategyNo(r); b[2].textContent = keyNumbers(r); b[3].hidden = !(AB.isNet(r, st.sc) && E.tierOf(r) === 'page');
    tr.querySelector('input').setAttribute('aria-label', '啟用：' + name + '，' + keyNumbers(r));
  }
  function fa1(v) { return v > 0 && v < 0.1 ? v.toFixed(2) : v.toFixed(1); } // 不到 0.1 次就多寫一位，才不會和「0.0 次」分不出來
  function fillStats() { // 每條的功與過。拉桿還在動時，舊的先留著、變淡
    $('lab-rules').classList.toggle('wait', !labStats); var k = st.sc + st.profile; if (labStats) fillStats.last = { key: k, S: labStats }; var S = labStats || (fillStats.last && fillStats.last.key === k ? fillStats.last.S : null);
    $('lab-first-n').textContent = '共 ' + (S ? S.n : '…') + ' 件';
    st.rules.forEach(function (r, i) {
      var x = S && S.rows.length === st.rules.length && S.rows[i], c = rowOf(i).querySelectorAll('.n'), wait = labStats || r.off ? '—' : '…';
      c[0].textContent = x && !r.off ? x.first + ' 件' : wait; c[1].textContent = x && !r.off ? fa1(x.fa / x.days * 14) + ' 次' : wait;
      if (i === st.sel) $('lab-mine').textContent = r.off ? '已停用，不計分，也不寫入 PromQL。' : x ? '本條規則：最先告警件數 ' + x.first + '/' + S.n + '，誤報數 ' + fa1(x.fa / x.days * 14) + ' 次／14 天' : '計算中…';
    });
    var on = active().length; $('lab-count').textContent = on === st.rules.length ? on + ' 條' : '啟用 ' + on + '/' + st.rules.length + ' 條';
  }
  function setHot() { // 指到哪一條，圖上就只亮它叫的
    var touch = window.matchMedia('(hover:none)').matches, i = hot.over >= 0 ? hot.over : hot.key >= 0 ? hot.key : touch ? st.sel : -1, r = st.rules[i], say = $('lab-hl');
    Array.prototype.forEach.call($('lab-rules').children, function (tr) { tr.classList.toggle('hot', +tr.getAttribute('data-i') === i); });
    if (!labChart || !labChart.o) return;
    if (!r) { labChart.o.hl = null; say.textContent = '游標移到規則列，圖上會以黃底標示該規則的告警，其他淡化。'; labChart.draw(); return; }
    var sc = labChart.o.sc, eps = r.off ? [] : soloOf(sc, fireOf(sc, r, ruleKey(r))).episodes, bad = eps.filter(function (e) { return e.kind === 'fa'; }).length;
    labChart.o.hl = { eps: eps, lane: E.tierOf(r) === 'notify' ? 1 : 0 };
    say.textContent = plainName(r) + (r.off ? '：已停用。' : eps.length ? '：這 14 天告警 ' + eps.length + ' 次，其中誤報 ' + bad + ' 次。' : '：這 14 天沒有告警。');
    labChart.draw();
  }
  function labTip(i) { // 圖上的提示：這一分鐘的值、誰在告警、最先觸發的是哪幾條
    var o = this.o, sc = o.sc, t = timeParts(sc, i), lines = [t.md + ' ' + t.hm, sc.meta.short.split(' ')[0] + '：' + fmtVal(sc.series.main[i], sc.meta.unit)];
    o.lanes.forEach(function (ln) { ln.eps.forEach(function (e) { if (i < e.start || i >= e.end) return; lines.push(ln.full + '：告警中' + (e.kind === 'fa' ? '（誤報）' : '')); if (ln.who) lines.push('　最先告警：' + ln.who(e)); }); });
    sc.incidents.forEach(function (inc, k) { if (i >= inc.onset && i <= inc.end) lines.push('事故 ' + (k + 1) + '：' + (i < inc.impact ? '使用者尚未受影響' : '使用者已受影響')); });
    return lines;
  }
  function bindRows() {
    var host = $('lab-rules');
    function at(ev) { var tr = ev.target.closest && ev.target.closest('[data-i]'); return tr ? +tr.getAttribute('data-i') : -1; }
    host.addEventListener('pointerover', function (ev) { if (ev.pointerType === 'touch') return; var i = at(ev); if (i !== hot.over) { hot.over = i; setHot(); } });
    host.addEventListener('pointerleave', function () { if (hot.over >= 0) { hot.over = -1; setHot(); } });
    host.addEventListener('focusin', function (ev) { var i = ev.target.matches(':focus-visible') ? at(ev) : -1; if (i !== hot.key) { hot.key = i; setHot(); } });
    host.addEventListener('focusout', function (ev) { if (hot.key >= 0 && !host.contains(ev.relatedTarget)) { hot.key = -1; setHot(); } });
  }
  function buildPanel(meta) { // 打開的那一列：一句話說明、手法、拉桿
    var i = st.sel, rule = st.rules[i], ms = $('lab-method'); ms.innerHTML = '';
    methodsFor(st.sc).forEach(function (m) { var o = el('option', null, W.method[m] || E.METHODS[m].name); o.value = m; ms.appendChild(o); });
    ms.value = rule.method; $('lab-tier').value = E.tierOf(rule);
    $('lab-idea').textContent = (E.tierOf(rule) === 'notify' ? 'notify 規則：不 page，只影響 notify 的數字。' : '') + (W.idea[rule.method] || E.METHODS[rule.method].idea);
    var host = $('lab-params'); host.innerHTML = '';
    function moved() { rowText(i); recompute(); snapshot(); }
    E.METHODS[rule.method].params.forEach(function (ps) {
      if (ps.options) { // 下拉式參數（例如「跟誰比」）
        var fo = el('div', 'field'), lo = el('label', null, paramName(rule, ps)), so = el('select');
        lo.setAttribute('for', 'p-' + ps.k); so.id = 'p-' + ps.k;
        ps.options.forEach(function (op) { var o = el('option', null, W.base[op[0]] || op[1]); o.value = op[0]; so.appendChild(o); });
        so.value = rule.params[ps.k] || ps.options[0][0];
        so.addEventListener('change', function () { rule.params[ps.k] = so.value; syncMed3(); moved(); });
        fo.appendChild(lo); fo.appendChild(so); host.appendChild(fo); return;
      }
      var scale = ps.rel === 'limit' ? meta.limit : 1, mn = ps.min * scale, mx = ps.max * scale, stp = ps.step * scale, val = rule.params[ps.k];
      if (val === undefined) val = mn; // 舊規則沒有這個參數時，當成最小值
      if (val < mn) mn = val; if (val > mx) mx = val;
      var f = el('div', 'field'), lab = el('label'), out = el('output'), inp = el('input');
      lab.setAttribute('for', 'p-' + ps.k); lab.appendChild(el('span', null, paramName(rule, ps))); lab.appendChild(out);
      for (var h = 0; h < 5 && Math.abs((val - mn) / stp - Math.round((val - mn) / stp)) > 1e-6; h++) stp = stp / (h % 2 ? 5 : 2);
      if (Math.abs((val - mn) / stp - Math.round((val - mn) / stp)) > 1e-6) stp = niceStep(ps.step * scale); // 還是對不齊（例如 92 的 1%），改用整齊的一格，數字才不會變成 74.998
      inp.type = 'range'; inp.id = 'p-' + ps.k; inp.min = mn; inp.max = mx; inp.step = stp; inp.value = val;
      function show() { out.textContent = (Math.round(+inp.value * 1000) / 1000).toLocaleString('en-US'); }
      show();
      inp.addEventListener('input', function () { rule.params[ps.k] = +inp.value; show(); moved(); });
      f.appendChild(lab); f.appendChild(inp); host.appendChild(f);
    });
  }

  function usesBase(r) { return E.METHODS[r.method].params.some(function (ps) { return ps.k === 'base'; }); }
  function syncMed3() { // 開關的狀態跟著規則走
    var rs = st.rules.filter(usesBase), box = $('lab-med3');
    box.disabled = !rs.length;
    box.checked = rs.length > 0 && rs.every(function (r) { return r.params.base === 'med3'; });
    $('lab-med3-note').textContent = rs.length ? (box.checked ? '開：單日異常不影響基線。套用到所有使用基線的規則。' : '關：基線只取單一時段，預設為前 1 天。') : '目前沒有使用基線的規則。';
    $('lab-adv').querySelector('summary').textContent = '進階：基線取中位數' + (rs.length ? box.checked ? '（開）' : '（關）' : '');
  }
  function buildZoom(sc) {
    var host = $('lab-zoom'), had = host.contains(document.activeElement); host.innerHTML = '';
    function add(key, label) {
      var b = el('button', 'btn', label); b.type = 'button'; b.setAttribute('aria-pressed', st.zoom === key ? 'true' : 'false');
      b.addEventListener('click', function () { st.zoom = key; recompute(); snapshot(); }); host.appendChild(b);
    }
    add('all', '14 天總覽');
    sc.incidents.forEach(function (inc, k) { add('i' + k, '事故 ' + (k + 1) + '：' + KIND[sc.id][inc.kind]); });
    add('b0', '非事故'); if (had) host.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  }
  function zoomRange(sc) {
    if (st.zoom === 'all') return [sc.scoreFrom || 0, sc.n - 1];
    var k = +st.zoom.slice(1);
    if (st.zoom[0] === 'i' && sc.incidents[k]) { var inc = sc.incidents[k], run = inc.impact - inc.onset; return [inc.onset - Math.max(90, Math.round(run * 0.3)), inc.end + 120]; }
    if (st.zoom[0] === 'b' && sc.benign.length) { var b = sc.benign[Math.floor(sc.benign.length / 2)], len = b.end - b.start; return [b.start - Math.max(90, len), b.end + Math.max(90, len)]; }
    return [sc.scoreFrom || 0, sc.n - 1];
  }

  function recompute() {
    var sc = getSim(st.sc, SEEDS[st.seedIdx], st.profile), rules = active();
    var s = scoreSet(sc, rules), sb = scoreSet(sc, RS.baseline.rules[st.sc]), zr = zoomRange(sc);
    function who(tier) { return function (e) { return rules.filter(function (r) { return E.tierOf(r) === tier && fireOf(sc, r, ruleKey(r)).f[e.start]; }).map(plainName).join('、'); }; } // 圖上這次告警，是哪幾條先叫的
    buildZoom(sc);
    var limWord = sc.meta.limitWord ? '規格（SLO）' : '界限（limit）'; $('lab-lg-lim').textContent = limWord;
    labChart.o = { sc: sc, i0: zr[0], i1: zr[1], ml: 66, limitWord: limWord, lanes: [{ label: '目前規則集', full: '目前規則集', eps: s.episodes, color: '--s2', who: who('page') }].concat(s.notice ? [{ label: 'notify', full: 'notify', eps: s.notice.episodes, color: '--ink-2', who: who('notify') }] : [], [{ label: '靜態門檻', full: '靜態門檻', eps: sb.episodes, color: '--s3' }]) }; // 畫的事交給下面的 setHot()，只畫一次
    renderTiles(null); labStats = null; fillStats(); setHot(); syncPresets();
    var list = $('lab-incs'); list.innerHTML = '';
    s.incidents.forEach(function (r, k) {
      var d = el('div');
      d.appendChild(el('span', null, '事故 ' + (k + 1) + '（' + KIND[sc.id][r.kind] + '，開始到受影響 ' + fmtDur(r.runway) + '）'));
      d.appendChild(el('span', 'num', '前置時間：目前規則集 ' + (r.caught ? leadText(r.lead) : '漏報')));
      var rb = sb.incidents[k];
      d.appendChild(el('span', 'num muted', '靜態門檻 ' + (rb.caught ? leadText(rb.lead) : '漏報')));
      list.appendChild(d);
    });
    $('lab-promql').textContent = rules.length ? rulesPromql(st.sc, rules) : '# 沒有啟用的規則';
    clearTimeout(aggTimer); labDirty = true;
    aggTimer = setTimeout(function () { purgeSims(st.sc, st.profile); if (room !== 'tune') return; labDirty = false; labAgg = aggSet(rules); renderTiles(labAgg); labStats = ruleStats(); fillStats(); pruneFired(); drawTrade(); }, 220);
  }
  function isSet(set) { return JSON.stringify(st.rules) === JSON.stringify(RS[set].rules[st.sc]); }
  function syncPresets() { // 規則和哪一組一模一樣，哪一顆就亮。改過就都不亮，改寫「已修改 · 還原」
    var mod = !isSet(st.from); $('lab-mod').hidden = !mod; $('lab-mod').parentNode.classList.toggle('mod', mod); [['lab-preset-new', 'merged'], ['lab-preset-old', 'baseline']].forEach(function (x) { $(x[0]).setAttribute('aria-pressed', String(isSet(x[1]))); });
  }
  function beatsBase(a) { var b = refAgg('baseline'); if (a.early !== b.early) return a.early > b.early; if (a.faPer14d !== b.faPer14d) return a.faPer14d < b.faPer14d; return a.p10Lead > b.p10Lead; } // 和報告同一個順序：提早抓到 → 誤報少 → 最慢一成早多久。全部一樣不算贏
  /* 差多少。good：1 比較好、-1 比較差、0 一樣。t 寫在數字旁邊，say 給最上面那一句。page 和 notify 兩層都要比 */
  function sign(d) { return d > 0 ? '+' : d < 0 ? '−' : '±'; }
  function diffN(x, y) { var d = x - y, t = sign(d) + Math.abs(d) + (d ? ' 件' : ''); return { good: Math.sign(d), t: (d > 0 ? '▲ ' : '▼ ') + t, say: t }; }
  function diffF(x, y) { var raw = Math.abs(x - y) < 1e-9 ? 0 : x - y, d = raw && (Math.round((+fa1(x) - +fa1(y)) * 100) / 100 || raw), t = sign(d) + (d ? fa1(Math.abs(d)) : 0); /* 用看得到的兩個數字相減，讀的人對得起來 */ return { good: -Math.sign(d) || 0, t: (d > 0 ? '▲ ' : '▼ ') + t + ' 次', say: t }; }
  function diffLead(a, b) { var x = a.p10Lead, y = b.p10Lead; if (x === y || x === null || y === null) return { good: 0, t: '—', say: '±0' }; if (x === -Infinity) return { good: -1, t: '▼ 有漏報', say: '有漏報' }; if (y === -Infinity) return { good: 1, t: '▲ 無漏報', say: '無漏報' }; var t = (x > y ? '+' : '−') + fmtDur(x - y); return { good: Math.sign(x - y), t: (x > y ? '▲ ' : '▼ ') + t, say: t }; }
  function notifyOf(a) { return a.notice || { early: a.early, n: a.n, per14d: 0, none: true }; } // 沒有 notify 規則：兩層合起來就是 page 那一層
  function headline(a, b, own, bs) { // 最上面那一句。載入的就是基線規則時，跟自己比沒有意義，改跟靜態門檻比
    var two = a.notice || b.notice, x = notifyOf(a), y = notifyOf(b), e = diffN(a.early, b.early), f = diffF(a.faPer14d, b.faPer14d), l = diffLead(a, b), out = [];
    var t = (own ? '動態基線規則，與靜態門檻比' : (isSet('baseline') ? '靜態門檻' : '目前規則集') + '，與動態基線規則比') + (bs.ok ? '' : '（不含突升）') + '：' + (two ? 'page ' : '') + '提前偵測 ' + a.early + '/' + a.n + '（' + e.say + '）、14 天誤報 ' + fa1(a.faPer14d) + ' 次（' + f.say + '）';
    if (!e.good && !f.good && l.good) t += '、前置時間（最慢 10%）' + leadText(a.p10Lead) + '（' + l.say + '）';
    if (a.notice) t += '；含 notify 提前偵測 ' + x.early + '/' + x.n + '（' + diffN(x.early, y.early).say + '）' + (x.per14d || y.per14d ? '、notify 誤報 ' + fa1(x.per14d) + ' 次' + (b.notice ? '（' + diffF(x.per14d, y.per14d).say + '）' : '') : '') + (b.notice ? '' : own ? '' : '，基線規則沒有 notify 規則');
    else if (b.notice) t += '；沒有 notify 規則（基線規則含 notify ' + y.early + '/' + y.n + '）';
    out.push([t + '。', '']);
    if (a.miss) out.push(['漏報 ' + a.miss + ' 件。', 'bad']);
    if (!a.passReset && a.p90Reset !== null) out.push(['告警解除時間未通過（' + fmtDur(a.p90Reset) + '，合格標準 ' + E.TARGET.resetMin + ' 分鐘）。', 'bad']);
    if (bs.note) out.unshift([bs.note + '。', bs.ok ? 'fyi' : 'bad']);
    return out;
  }
  function renderTiles(agg) { // 20 組資料的分數。拉滑桿時舊分數先留著，算好再換
    var host = $('lab-tiles'), T = E.TARGET, say = $('lab-say'), warn = $('lab-warn'); host.innerHTML = '';
    if (agg) lastAgg = { key: st.sc + st.profile, a: agg };
    var a = agg || (lastAgg && lastAgg.key === st.sc + st.profile ? lastAgg.a : null), b = a && refAgg('merged'), bs = backstop(a);
    warn.hidden = !bs.note; warn.textContent = bs.note ? bs.note + '。' : ''; warn.classList.toggle('fyi', bs.ok);
    host.style.opacity = say.style.opacity = agg ? 1 : 0.6;
    if (agg) host.classList.toggle('win', !!(bs.ok && a.passCaught && a.passReset && beatsBase(a))); // 黃框 = 合格（無漏報、解除夠快、突升有保底），而且比靜態門檻好（順序同報告）
    function delta(d, cls) { return el('span', cls + (d.good > 0 ? ' up' : d.good < 0 ? ' dn' : ''), d.t); }
    function tile(k, v, bad, d, subs, tip) { // subs：[文字, 差多少, 要不要標紅]
      var t = el('div', 'tile' + (bad ? agg ? ' no' : '' : ' obj')), row = el('span', 'vd'), key = el('span', 'k'), sub = el('span', 's'); key.appendChild(k); if (tip) t.title = tip; t.appendChild(key); row.appendChild(el('span', 'v', v));
      if (d) row.appendChild(d.good ? delta(d, 'd') : el('span', 'd', d.flat || (bs.ok ? '＝基線規則' : '')));
      subs.forEach(function (x, i) { if (i) sub.appendChild(document.createTextNode(' · ')); sub.appendChild(el('span', x[2] ? 'dn' : '', x[0])); if (x[1] && x[1].good) { sub.appendChild(document.createTextNode(' ')); sub.appendChild(delta(x[1], 'ds')); } });
      t.appendChild(row); t.appendChild(sub); host.appendChild(t);
    }
    // 順序和評估報告一樣：主指標（漏報才變紅）、誤報（只列次數，不標紅綠）、同分才比的前置時間。差多少寫在旁邊，那裡才分紅綠。notify 那一層寫在小字，差多少也寫
    var two = a && (a.notice || b.notice), x = a && notifyOf(a), y = a && notifyOf(b), late = a && !a.passReset && a.p90Reset !== null, W1 = document.createTextNode('提前偵測'), W2 = document.createTextNode('14 天誤報'), W3 = el('span'), s1 = [], ld = a && diffLead(a, b);
    W3.appendChild(document.createTextNode('前置')); W3.appendChild(el('span', 'wide', '時間')); W3.appendChild(el('span', 'p10', '（最慢 10%）'));
    if (a && a.miss) s1.push(['漏報 ' + a.miss + ' 件', null, true]);
    if (two) s1.push([a.notice ? '含 notify ' + x.early + '/' + x.n : '沒有 notify', diffN(x.early, y.early)]);
    var de = a && diffN(a.early, b.early); if (de && !bs.ok && !de.good) de.flat = '不含突升';
    if (late && ld.good > 0) ld.good = 0; // 告警一直不解除，前置時間會虛長，不當成改善
    tile(W1, a ? a.early + '/' + a.n : '…', a && !a.passCaught, de, s1.length ? s1 : [['前置 ≥ ' + T.minLead + ' 分']], '告警比使用者受影響早 ' + T.minLead + ' 分鐘以上的事故數。大字只算 page');
    tile(W2, a ? fa1(a.faPer14d) + ' 次' : '…', false, a && diffF(a.faPer14d, b.faPer14d), two ? [a.notice ? ['notify ' + fa1(x.per14d) + ' 次', diffF(x.per14d, y.per14d)] : ['沒有 notify']] : [['越少越好']], '不在事故期間的告警次數（false positive）。大字只算 page');
    if (ld && !ld.good && ld.t !== '—') ld.flat = ld.t.replace(/^[▲▼] /, '');
    tile(W3, a ? leadText(a.p10Lead) : '…', false, ld, late ? [['解除 ' + fmtDur(a.p90Reset) + ' 未通過', null, true]] : [['同分時比較']], 'P10：把每件事故的前置時間由短到長排，第 10% 的那一件。負數（−）＝落後，使用者受影響之後才告警');
    if (!agg) return; // 最上面那一句，算好才換，不要一直閃
    var own = isSet('merged'), o = refAgg('baseline'), big = el('b'); say.innerHTML = '';
    headline(a, own ? o : b, own, bs).forEach(function (p) { big.appendChild(el('span', p[1], p[0])); });
    say.appendChild(big); if (!isSet('baseline')) say.appendChild(el('span', null, '靜態門檻' + (a.notice ? '（無 notify）' : '') + '：提前偵測 ' + o.early + '/' + o.n + '，誤報 ' + fa1(o.faPer14d) + ' 次。'));
    $('lab-from').textContent = '分數來自 ' + SEEDS.length + ' 組模擬資料、共 ' + a.n + ' 件事故；換一組只換圖和清單，不影響分數。';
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
  var TY = [-60, 0, 15, 60, 240, 1440], TYL = ['−1 小時', '0', '15 分鐘', '1 小時', '4 小時', '1 天'], TX = [0, 1, 3, 6, 12, 24];
  function ty(v) { return Math.asinh(v / 20); }
  function tx(v) { return Math.sqrt(Math.min(30, v)); }
  function drawTrade() {
    if (!labChart || room !== 'tune' || !labAgg) return; // 沒開實驗室、分數還沒算好，就先不畫
    var c = $('lab-trade'), w = c.clientWidth || 400, h = c._h || (c._h = +c.getAttribute('height')), dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.height = h + 'px';
    var x2 = c.getContext('2d'); x2.setTransform(dpr, 0, 0, dpr, 0, 0); x2.clearRect(0, 0, w, h);
    var ml = 64, mr = 14, mt = 12, mb = 38, pw = w - ml - mr, ph = h - mt - mb;
    var y0 = ty(-150), y1 = ty(3200), x1 = tx(30);
    function X(v) { return ml + 14 + tx(v) / x1 * (pw - 14); } // 0 往右移一點，記號才不會壓到左邊的刻度
    function Y(v) { return mt + ph - (ty(Math.max(-150, Math.min(3200, v))) - y0) / (y1 - y0) * ph; }
    var ink2 = css('--ink-2'), line = css('--line'), meta = E.SC_BY_ID[st.sc];
    x2.font = '11px ' + css('--f-body'); x2.strokeStyle = line; x2.lineWidth = 1; x2.fillStyle = ink2;
    x2.textAlign = 'right'; x2.textBaseline = 'middle';
    TY.forEach(function (v, i) { var yy = Math.round(Y(v)) + 0.5; x2.beginPath(); x2.moveTo(ml, yy); x2.lineTo(ml + pw, yy); x2.stroke(); x2.fillText(TYL[i], ml - 6, yy); });
    x2.textAlign = 'center'; x2.textBaseline = 'top';
    TX.forEach(function (v) { x2.fillText('' + v, X(v), mt + ph + 6); });
    x2.fillText('每 14 天誤報次數', ml + pw / 2, mt + ph + 21);
    var pts = tradeSweep(st.sc), miss = Y(-150);
    function PY(p) { return p.lead === -Infinity || p.lead === null ? miss : Y(p.lead); }
    x2.strokeStyle = css('--s3'); x2.lineWidth = 2; x2.beginPath();
    pts.forEach(function (p, i) { if (i === 0) x2.moveTo(X(p.fa), PY(p)); else x2.lineTo(X(p.fa), PY(p)); }); x2.stroke();
    var surface = css('--surface');
    pts.forEach(function (p) {
      x2.fillStyle = css('--s3'); x2.strokeStyle = surface; x2.lineWidth = 2; x2.beginPath(); x2.arc(X(p.fa), PY(p), p.isBase ? 6 : 3.5, 0, 6.3); x2.stroke(); x2.fill();
    });
    tradePts = pts.map(function (p) { return { x: X(p.fa), y: PY(p), text: '靜態門檻 ' + fmtVal(p.thr, meta.unit) + '：最短前置時間 ' + leadText(p.lead) + '，誤報 ' + p.fa.toFixed(1) + ' 次' }; });
    var bs = pts.filter(function (p) { return p.isBase; })[0], lo = pts[0], nw = refAgg('merged'), marks = [];
    function mark(a, name, solid) {
      var px = X(a.faPer14d), py = PY({ lead: a.minLead });
      x2.lineWidth = solid ? 2 : 2.5; x2.fillStyle = solid ? css('--s2') : surface; x2.strokeStyle = solid ? surface : css('--s2'); x2.beginPath();
      x2.moveTo(px, py - 10); x2.lineTo(px + 9, py + 6); x2.lineTo(px - 9, py + 6); x2.closePath(); if (solid) { x2.stroke(); x2.fill(); } else { x2.fill(); x2.stroke(); }
      marks.push({ x: px, y: py, t: name, b: solid });
      tradePts.push({ x: px, y: py, text: name + '：最短前置時間 ' + leadText(a.minLead) + '，誤報 ' + a.faPer14d.toFixed(1) + ' 次' });
    }
    var same = nw.faPer14d === labAgg.faPer14d && nw.minLead === labAgg.minLead;
    var ba = refAgg('baseline'), bp = { x: X(ba.faPer14d), y: PY({ lead: ba.minLead }), t: '靜態門檻 ' + fmtVal(RS.baseline.rules[st.sc][0].params.thr, meta.unit) + (w < 420 ? '' : '（對照組）') };
    if (!bs) { x2.fillStyle = css('--s3'); x2.strokeStyle = surface; x2.lineWidth = 2; x2.beginPath(); x2.arc(bp.x, bp.y, 6, 0, 6.3); x2.stroke(); x2.fill(); tradePts.push({ x: bp.x, y: bp.y, text: bp.t + '：最短前置時間 ' + leadText(ba.minLead) + '，誤報 ' + ba.faPer14d.toFixed(1) + ' 次' }); } // CPU 的 85% 不在綠線的刻度上，另外點
    if (!same) mark(nw, '動態基線規則', false);
    mark(labAgg, same ? '目前規則集＝動態基線規則' : '目前規則集', true); // 目前規則集最後畫，和別的點重疊也看得到
    marks.push(bp);
    marks.push({ x: X(lo.fa), y: PY(lo), t: '門檻 ' + fmtVal(lo.thr, meta.unit), soft: true });
    // 名字：一個一個找不壓到記號、綠線、別的名字的位置。放遠了就拉一條細線
    var boxes = pts.map(function (p) { return [X(p.fa) - 5, PY(p) - 5, X(p.fa) + 5, PY(p) + 5]; }).concat(marks.filter(function (m) { return !m.soft; }).map(function (m) { return [m.x - 10, m.y - 11, m.x + 10, m.y + 8]; }));
    pts.forEach(function (p, i) { if (!i) return; var q = pts[i - 1]; for (var k = 1; k < 8; k++) { var cx = X(q.fa) + (X(p.fa) - X(q.fa)) * k / 8, cy = PY(q) + (PY(p) - PY(q)) * k / 8; boxes.push([cx - 3, cy - 3, cx + 3, cy + 3]); } });
    var names = [];
    marks.sort(function (a, b) { return a.soft ? 1 : b.soft ? -1 : a.y - b.y; }).forEach(function (m, n) {
      x2.font = (m.b ? '700 ' : '') + '12px ' + css('--f-body'); var tw = x2.measureText(m.t).width, pick = null, dn = !m.soft && n && n === marks.length - 2 ? 1 : -1; // 最上面的往上找，最下面的往下找
      var tries = []; for (var d = 0; d < 13; d++) [[1, dn, 0], [-1, dn, 0.4], [1, -dn, 2], [-1, -dn, 2.4]].forEach(function (s) { tries.push([s[0], s[1], d, d + s[2]]); });
      tries.sort(function (a, b) { return a[3] - b[3]; }).some(function (s) {
        var d = s[2], lx = s[0] > 0 ? m.x + 14 : m.x - 12 - tw, ly = m.y + s[1] * d * 14, q = [lx - 2, ly - 8, lx + tw + 2, ly + 8];
        if (q[0] < ml || q[2] > w || q[1] < 0 || q[3] > mt + ph || boxes.some(function (o) { return q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]; })) return false;
        var far = d > 1, ex = s[0] > 0 ? lx - 3 : lx + tw + 3, sx = m.x + s[0] * 6, sy = m.y + (ly > m.y ? 8 : -10), path = [];
        if (far) for (var z = 0; z <= 12; z++) path.push([sx + (ex - sx) * z / 12, sy + (ly - sy) * z / 12]);
        if (path.some(function (p) { return names.some(function (o) { return p[0] > o[0] - 2 && p[0] < o[2] + 2 && p[1] > o[1] - 1 && p[1] < o[3] + 1; }); })) return false; // 細線不穿過別的名字
        pick = { path: path, x: lx, y: ly, q: q, far: d > 1, side: s[0] }; return true;
      });
      if (!pick) return; boxes.push(pick.q); names.push(pick.q); pick.path.forEach(function (p) { boxes.push([p[0] - 2, p[1] - 2, p[0] + 2, p[1] + 2]); });
      if (pick.far) { x2.strokeStyle = ink2; x2.lineWidth = 1; x2.beginPath(); x2.moveTo(m.x + pick.side * 6, m.y + (pick.y > m.y ? 8 : -10)); x2.lineTo(pick.side > 0 ? pick.x - 3 : pick.x + tw + 3, pick.y); x2.stroke(); }
      x2.fillStyle = m.soft ? ink2 : css('--ink'); x2.textAlign = 'left'; x2.textBaseline = 'middle'; x2.fillText(m.t, pick.x, pick.y);
    });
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
  function snapshot() { try { if (window.claude && window.claude.hot) window.claude.hot.snapshot(function () { return { sc: st.sc, seedIdx: st.seedIdx, rules: st.rules, sel: Math.max(0, st.sel), closed: st.sel < 0, from: st.from, zoom: st.zoom, profile: st.profile }; }); } catch (e) { /* 沒有也沒關係 */ } }
  function labH() { try { return window.matchMedia('(max-width:820px)').matches ? 180 : 240; } catch (e) { return 240; } }
  function folds() { // 桌機打開、手機收起來的段落。印著標題，點一下就打開
    var phone = window.matchMedia('(max-width:820px)').matches;
    Array.prototype.forEach.call(document.querySelectorAll('.ufold,.rg-fold'), function (d) { if (phone) d.open = false; d.addEventListener('toggle', function () { if (d.open) redrawAll(); }); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-goto]'), function (a) { a.addEventListener('click', function () { openUp($(a.getAttribute('data-goto'))); }); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-to]'), function (a) { a.addEventListener('click', function () { setTimeout(function () { var t = document.querySelector(a.getAttribute('data-to')); if (t) { openUp(t); t.scrollIntoView({ block: 'center' }); } }, 60); }); });
  }
  function openUp(n) { while ((n = n.parentElement)) if (n.tagName === 'DETAILS') n.open = true; }
  function redrawAll() { // 藏起來的圖量不到寬度，只重畫看得到的
    if (labChart) labChart.h = labH();
    miniCharts.concat(labChart ? [labChart] : []).forEach(function (c) { if (c.c.offsetParent) c.draw(); }); drawTrade();
  }

  /* ---------- 四層和四個區：全部由網址的 # 決定 ---------- */
  var LAYERS = ['understand', 'play', 'try', 'use'], ROOMS = ['rules', 'redteam', 'score', 'tune'], built = {}, labDirty = false;
  var OPEN = {
    understand: function () { // 成績先出來；圖分兩次畫，不會卡一整段
      if (!built.hero) { built.hero = 1; buildBaseQl(); renderGoals(); setTimeout(buildSparks, 0); setTimeout(buildHero, 30); } ensureMain(); },
    rules: function () { if (!built.rules) { built.rules = 1; buildPatterns(); buildBenignCard(); } ensureAblation(); },
    redteam: function () { window.RedteamView.open(); },
    score: function () { ensureMain(); renderReport(); renderCompare(); },
    tune: function () { if (!built.tune) { built.tune = 1; labChart = new Chart($('lab-chart'), $('lab-tip'), false); labChart.tipLines = labTip; labChart.h = labH(); buildLabControls(); recompute(); } else if (labDirty) recompute(); }
  };
  function route(first) {
    var h = location.hash.slice(1), m = /^play-(\w+)$/.exec(h);
    layer = h === 'use' || h === 'try' ? h : h === 'play' || (m && ROOMS.indexOf(m[1]) >= 0) ? 'play' : 'understand';
    room = layer !== 'play' ? '' : m ? m[1] : lastRoom; if (room) lastRoom = room;
    LAYERS.forEach(function (v) { $('view-' + v).hidden = v !== layer; });
    ROOMS.forEach(function (r) { $('room-' + r).hidden = r !== room; });
    function mark(attr, val) { Array.prototype.forEach.call(document.querySelectorAll('[' + attr + ']'), function (a) { if (a.getAttribute(attr) === val) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }); }
    mark('data-layer', layer); mark('data-room', room); document.body.classList.toggle('on-tune', room === 'tune'); // 調規則用寬版面
    var rl = room && document.querySelector('.rooms [data-room="' + room + '"]'); // 往下滑之後四站的列會不見，所以最上面也寫
    $('where').textContent = rl ? (ROOMS.indexOf(room) + 1) + '/' + ROOMS.length + ' ' + rl.textContent : 'Simulation';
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
    $('view-understand').addEventListener('click', function (e) {
      var a = e.target.closest('a[data-ref]'); if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var li = $('ref-' + a.getAttribute('data-ref')); if (!li) return;
      e.preventDefault(); openUp(li);
      if (lit) lit.classList.remove('hit');
      clearTimeout(timer); lit = li; li.classList.add('hit'); timer = setTimeout(function () { li.classList.remove('hit'); }, 2500);
      li.focus({ preventScroll: true });
      li.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    });
  }
  function bindToc() { // 「本頁目錄」：捲到那一節，不改網址的 #。黃色 = 目前位置
    var links = Array.prototype.slice.call(document.querySelectorAll('.toc a')), wait = false, pin = -1; // pin：剛點的那一節，照點的亮
    function here() {
      wait = false; if (layer !== 'understand') return;
      var on = 0, H = window.innerHeight, max = document.documentElement.scrollHeight - H, span = Math.min(H, max);
      var line = 140 + (span > 0 ? (H - 140) * Math.max(0, 1 - (max - window.scrollY) / span) : 0); // 快到頁尾時，判斷的線往下移，後面幾節才輪得到
      links.forEach(function (a, k) { if ($(a.getAttribute('data-goto')).getBoundingClientRect().top < line) on = k; });
      if (pin >= 0) on = pin;
      links.forEach(function (a, k) { if (k === on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    }
    ['wheel', 'touchmove', 'keydown', 'mousedown'].forEach(function (n) { window.addEventListener(n, function () { pin = -1; }, { passive: true }); });
    links.forEach(function (a, k) {
      a.addEventListener('click', function (e) {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault(); var t = $(a.getAttribute('data-goto')); t.focus({ preventScroll: true }); t.scrollIntoView(); pin = k; here();
      });
    });
    window.addEventListener('scroll', function () { if (!wait) { wait = true; requestAnimationFrame(here); } }, { passive: true });
    window.addEventListener('hashchange', here); here();
  }
  function start(saved) {
    if (saved && saved.sc && E.SC_BY_ID[saved.sc] && Array.isArray(saved.rules) && saved.rules.length && saved.rules.every(function (r) { return E.METHODS[r.method]; })) {
      st.sc = saved.sc; st.rules = saved.rules; st.from = saved.from === 'baseline' ? 'baseline' : 'merged'; st.sel = typeof saved.sel === 'number' && !saved.closed ? Math.min(saved.sel, saved.rules.length - 1) : -1; st.zoom = saved.zoom || 'all'; st.seedIdx = Math.min(saved.seedIdx | 0, SEEDS.length - 1);
      if (['daily', 'flat', 'weekend'].indexOf(saved.profile) >= 0) st.profile = saved.profile;
    }
    var sel = $('lab-sc');
    E.SCENARIOS.forEach(function (m) { var o = el('option', null, m.title); o.value = m.id; sel.appendChild(o); });
    sel.value = st.sc;
    sel.addEventListener('change', function () { setScenario(sel.value); });
    $('lab-method').addEventListener('change', function () {
      var m = $('lab-method').value; var old = st.rules[st.sel]; st.rules[st.sel] = { method: m, params: defaultsFor(st.sc, m) }; if (old.tier) st.rules[st.sel].tier = old.tier; /* 換手法，不換層 */ if (old.off) st.rules[st.sel].off = true; changed();
    });
    $('lab-profile').value = st.profile;
    $('lab-profile').addEventListener('change', function () { st.profile = $('lab-profile').value; st.zoom = 'all'; recompute(); snapshot(); });
    $('lab-med3').addEventListener('change', function () {
      var on = $('lab-med3').checked;
      st.rules.forEach(function (r) { if (usesBase(r)) r.params.base = on ? 'med3' : 'd1'; });
      changed();
    });
    $('lab-preset-new').addEventListener('click', function () { startFrom('merged'); });
    $('lab-preset-old').addEventListener('click', function () { startFrom('baseline'); });
    $('lab-add').addEventListener('click', function () { st.rules.push({ method: 'static', params: defaultsFor(st.sc, 'static') }); st.sel = st.rules.length - 1; changed(); showPanel(); });
    $('lab-rm').addEventListener('click', function () { st.rules.splice(st.sel, 1); st.sel = -1; changed(); });
    $('lab-undo').addEventListener('click', function () { startFrom(st.from); $(st.from === 'merged' ? 'lab-preset-new' : 'lab-preset-old').focus({ preventScroll: true }); });
    $('lab-tier').addEventListener('change', function () { var r = st.rules[st.sel]; if ($('lab-tier').value === 'notify') r.tier = 'notify'; else delete r.tier; changed(); });
    bindRows();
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
    folds(); fillPlan(); buildSearch(); buildStrat(); $('how-changed').textContent = window.COPY.changed;
    bindRefs(); bindCompare();
    window.addEventListener('hashchange', route);
    route(true); bindToc();
    var rt = null;
    window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(redrawAll, 120); });
    try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redrawAll); } catch (e) { /* 舊瀏覽器 */ }
    new MutationObserver(redrawAll).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawAll);
    snapshot();
  }
  window.APP = { proParam: proParam, searchFa: SEARCH_FA, E: E, RS: RS, $: $, el: el, css: css, Chart: Chart, fmtDur: fmtDur, fmtVal: fmtVal, copyText: copyText, timeParts: timeParts, fmtLead: fmtLead, ruleSentence: ruleSentence, namedRule: namedRule, addJob: addJob,
    addChart: function (c) { miniCharts.push(c); }, redraw: function () { redrawAll(); }, inRoom: function (r) { return room === r; } };
  window.APP_BOOT = function () {
    if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(start);
    else start((window.claude && window.claude.hot && window.claude.hot.data) || {});
  };
})();
