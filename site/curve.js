/* 「取捨曲線」：搜尋試過的每一組參數是一點，線上的點是同樣誤報下最好的那些。數字全部來自 search-results.js。 */
(function () {
  'use strict';
  var A = window.APP, $ = A.$, el = A.el, css = A.css, D = window.SEARCH.frontier, FA_LINE = A.E.TARGET.faPer14d, RESET_LINE = A.E.TARGET.resetMin;
  var NAMES = { queue: 'Queue', memory: 'Memory', cpu: 'CPU', latency: 'Latency' }, CAPS = [0.5, 1, 2, 3, 5];
  var REFS = [['hand', '人工版', '--s2', 'tri'], ['baseline', '現在的做法（固定門檻）', '--s3', 'sq'], ['search', '搜尋選中', '--ink', 'dia']];
  var XT = [0, 1, 2, 5, 10, 20, 30], RT = [[0, '0'], [10, '10 分'], [30, '30 分'], [60, '1 小時'], [360, '6 小時'], [1440, '1 天']], RMAX = 2200;
  var H = 310, HIT = 28; // H 是設計高度，不從 canvas 讀回來。HIT 是手指點得到的半徑
  var st = { id: 'queue', view: 'main', cap: FA_LINE, sel: 0 }, cv, hits = [];

  function unpack(a) { var o = {}; D.fields.forEach(function (k, i) { o[k] = Number(a[i]); }); return o; } // '-Infinity'（有漏抓）轉回數字
  function point(p, name) { return { name: name, params: p.params, rules: p.rules, t: unpack(p.tuning), a: unpack(p.acceptance) }; }
  var M = {}; D.metrics.forEach(function (m) {
    M[m.id] = { n: m.n, evaluated: m.evaluated, main: m.front.map(function (p) { return point(p); }), max: m.max, need: m.need, reset: m.reset && m.reset.map(function (p) { return point(p); }),
      refs: REFS.map(function (r) { var p = point(m.refs[r[0]], r[1]); p.color = r[2]; p.shape = r[3]; return p; }), cloud: m.cloud.map(function (c) { return { early: c[0], fa: c[1], reset: c[2] }; }) };
  });
  function cur() { return M[st.id]; }
  function isReset() { return st.view === 'reset'; }
  function front() { return isReset() ? cur().reset : cur().main; }
  function items() { return front().concat(cur().refs); } // 選取的編號：先線上的點，再三個參考點
  function same(p, q) { return p.t.fa === q.t.fa && (isReset() ? p.t.reset === q.t.reset : p.t.early === q.t.early); }

  /* ---------- 文字 ---------- */
  function share(k, n) { return k === n ? '100%' : Math.min(99.9, Math.round(k / n * 1000) / 10).toFixed(1) + '%'; } // 沒有全抓到，就不寫 100%
  function times(v) { return v.toFixed(2) + ' 次'; }
  function mins(v) { return Math.round(v).toLocaleString('en-US') + ' 分鐘'; }
  function lead(v) { return v === -Infinity ? '有漏抓' : v === 0 ? '剛好' : (v > 0 ? '早 ' : '晚 ') + mins(Math.abs(v)); }
  function best(cap) { // 上限以下最好的那一組。線上的點和三個參考點一起比（參考點可能不在搜尋範圍裡）。先比主要的，平手比誰早，再比誤報少
    var need = cur().need, all = items(), k = -1, main = function (t) { return isReset() ? -t.reset : t.early; };
    all.forEach(function (p, i) {
      if (p.t.fa > cap || (isReset() && p.t.early < need)) return;
      var q = k < 0 ? null : all[k].t, d = q && (main(p.t) - main(q) || p.t.lead - q.lead || q.fa - p.t.fa);
      if (!q || d > 0) k = i;
    });
    return k;
  }
  function capText() {
    var k = best(st.cap), n = cur().n.tuning, head = '誤報上限 ' + st.cap + ' 次：', all = items();
    if (k < 0) return head + '沒有一組做得到，最少也要 ' + times(Math.min.apply(null, all.filter(function (p) { return !isReset() || p.t.early >= cur().need; }).map(function (p) { return p.t.fa; }))) + '。';
    var t = all[k].t, late = t.caught - t.early, miss = n - t.caught, who = k >= front().length ? '這一組是' + all[k].name + '。' : '';
    if (isReset()) return head + '解除最快 ' + mins(t.reset) + '（提早抓到都有 ' + share(cur().need, n) + ' 以上）。' + who;
    return head + '最多提早抓到 ' + share(t.early, n) + '（' + t.early + '/' + n + '）' + (late ? '，另外 ' + share(late, n) + ' 晚一點才叫到' : '') + (miss ? '，' + share(miss, n) + ' 沒叫到' : '') + '。' + who;
  }
  function notes() { // 圖上看得到、但容易誤會的地方。由資料決定要不要寫
    var c = cur(), n = c.n.tuning, f = front(), b = c.refs[1], out = [];
    if (isReset()) {
      if (b.t.early < c.need) out.push('圖上只畫提早抓到 ' + share(c.need, n) + ' 以上的組，也就是搜尋時的預算（' + A.searchFa + ' 次）內最多能到的。現在的做法解除快，但只提早抓到 ' + share(b.t.early, n) + '，不能直接比。');
      return out;
    }
    if (c.max.tuning < n) out.push('這批題目最多只能到 ' + share(c.max.tuning, n) + '：有 ' + (n - c.max.tuning) + ' 次從開始到有感不到 ' + A.E.TARGET.minLead + ' 分鐘，不可能提早。');
    if (f.length === 1) out.push('線上只有 1 點：誤報最少的那組，也提早抓到 ' + share(f[0].t.early, n) + '。');
    c.refs.forEach(function (r) {
      var lose = f.filter(function (p) { return r.t.fa <= p.t.fa && r.t.early >= p.t.early && !same(r, p); }); if (!lose.length) return;
      var p = lose[lose.length - 1];
      out.push(r.name + '不在搜尋範圍裡，位置比線還好：提早抓到 ' + share(r.t.early, n) + '、誤報 ' + times(r.t.fa) + '。代價是叫得晚：最慢一成只' + lead(r.t.lead) + '，線上同樣抓到 ' + share(p.t.early, n) + ' 的' + lead(p.t.lead) + '。');
    });
    return out;
  }

  /* ---------- 圖 ---------- */
  function scales(w) {
    var c = cur(), pts = items(), g = { w: w, ml: isReset() ? 52 : 44, mr: 14, mt: 44, mb: 42 }, q = function (a, p) { a.sort(function (x, y) { return x - y; }); return a[Math.floor(p * (a.length - 1))]; };
    g.pw = w - g.ml - g.mr; g.ph = H - g.mt - g.mb;
    g.cloud = isReset() ? c.cloud.filter(function (p) { return p.early >= c.need; }) : c.cloud;
    var top = Math.max.apply(null, pts.map(function (p) { return p.t.fa; }).concat(isReset() ? [] : q(g.cloud.map(function (p) { return p.fa; }), 0.9)));
    g.xmax = [7, 13, 20, 30, 80].filter(function (v) { return v >= top; })[0];
    var low = Math.min.apply(null, pts.map(function (p) { return p.t.early; }).concat(q(c.cloud.map(function (p) { return p.early; }), 0.1))) / c.n.tuning * 100;
    g.ymin = Math.min(90, Math.floor(low / 10) * 10);
    g.X = function (v) { return g.ml + 16 + Math.sqrt(v / g.xmax) * (g.pw - 16); }; // 平方根：0 到 5 看得清楚
    g.Y = isReset() ? function (v) { return g.mt + (1 - Math.log(1 + v) / Math.log(1 + RMAX)) * (g.ph - 14); } : function (v) { return g.mt + (100 - v) / (100 - g.ymin) * g.ph; };
    g.py = function (t) { return isReset() ? g.Y(t.reset) : g.Y(t.early / c.n.tuning * 100); };
    g.inside = function (p) { return p.fa <= g.xmax && (isReset() || p.early / c.n.tuning * 100 >= g.ymin); };
    return g;
  }
  function shape(x2, kind, x, y, r) {
    x2.beginPath();
    if (kind === 'tri') { x2.moveTo(x, y - r); x2.lineTo(x + r, y + r * 0.8); x2.lineTo(x - r, y + r * 0.8); x2.closePath(); }
    else if (kind === 'sq') x2.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
    else if (kind === 'dia') { x2.moveTo(x, y - r * 1.25); x2.lineTo(x + r * 1.25, y); x2.lineTo(x, y + r * 1.25); x2.lineTo(x - r * 1.25, y); x2.closePath(); }
    else x2.arc(x, y, r, 0, 6.3);
  }
  function draw() {
    var w = cv.clientWidth; if (!w) return;
    var dpr = window.devicePixelRatio || 1, x2 = cv.getContext('2d'), c = cur(), f = front(), g = scales(w), ink = css('--ink'), ink2 = css('--ink-2'), surf = css('--surface'), body = '12px ' + css('--f-body');
    cv.width = Math.round(w * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + 'px';
    x2.setTransform(dpr, 0, 0, dpr, 0, 0); x2.clearRect(0, 0, w, H); x2.lineJoin = 'round';
    // 綠色區：抓到率沒有及格線，所以是預算線左邊一整條；看解除時間的時候是過關的那一塊
    var x0 = g.ml, x1 = g.X(FA_LINE), y0 = isReset() ? g.Y(RESET_LINE) : g.mt - 9, y1 = g.mt + g.ph;
    x2.fillStyle = css('--good-soft'); x2.fillRect(x0, y0, x1 - x0, y1 - y0);
    // 格線和刻度
    x2.strokeStyle = css('--line'); x2.lineWidth = 1; x2.font = body; x2.fillStyle = ink2; x2.textBaseline = 'middle'; x2.textAlign = 'right';
    var yt = RT; if (!isReset()) { yt = []; for (var v = 100, s = 100 - g.ymin > 40 ? 20 : 100 - g.ymin > 10 ? 10 : 5; v >= g.ymin; v -= s) yt.push([v, v + '%']); }
    yt.forEach(function (t) { var y = Math.round(g.Y(t[0])) + 0.5; x2.beginPath(); x2.moveTo(g.ml, y); x2.lineTo(g.ml + g.pw, y); x2.stroke(); x2.fillText(t[1], g.ml - 6, y); });
    x2.textAlign = 'center'; x2.textBaseline = 'top';
    XT.forEach(function (t) { if (t <= g.xmax) x2.fillText('' + t, g.X(t), g.mt + g.ph + 6); });
    x2.fillText('誤報（每 14 天，最差的模式；刻度不等距）', g.ml + g.pw / 2, g.mt + g.ph + 23);
    x2.textAlign = 'left'; x2.textBaseline = 'alphabetic'; x2.fillText(isReset() ? '解除時間（最慢一成，刻度不等距）' : '提早抓到率', 2, 13);
    var out = g.cloud.filter(function (p) { return !g.inside(p); }).length; // 圖外的要講
    x2.textAlign = 'right'; if (out) x2.fillText((isReset() ? '' : '灰點 ') + out + ' 個在圖外，沒畫', w - 2, 13);
    // 誤報預算
    x2.strokeStyle = ink2; x2.setLineDash([4, 4]); x2.beginPath(); x2.moveTo(Math.round(x1) + 0.5, g.mt - 9); x2.lineTo(Math.round(x1) + 0.5, g.mt + g.ph); x2.stroke(); x2.setLineDash([]);
    // 其他組
    x2.fillStyle = ink2; x2.globalAlpha = 0.28;
    g.cloud.forEach(function (p) { if (!g.inside(p)) return; x2.beginPath(); x2.arc(g.X(p.fa), g.py(p), 2.5, 0, 6.3); x2.fill(); });
    x2.globalAlpha = 1;
    // 線：上限放寬到下一點之前，最好的還是左邊那一點，所以畫成階梯
    x2.strokeStyle = css('--s1'); x2.lineWidth = 2; x2.beginPath();
    f.forEach(function (p, i) { var x = g.X(p.t.fa), y = g.py(p.t); if (i) { x2.lineTo(x, g.py(f[i - 1].t)); x2.lineTo(x, y); } else x2.moveTo(x, y); }); x2.stroke();
    // 選到的那一點，黃圈
    var all = items(), boxes = [];
    hits = all.map(function (p, i) { return { i: i, x: g.X(p.t.fa), y: g.py(p.t) }; });
    if (st.sel >= 0) { var h = hits[st.sel]; x2.fillStyle = css('--pop'); x2.strokeStyle = ink; x2.lineWidth = 1.5; x2.beginPath(); x2.arc(h.x, h.y, 14, 0, 6.3); x2.fill(); x2.stroke(); }
    // 參考點是空心的大記號；和線上的點重疊時，中間看得到那個點
    var groups = [];
    c.refs.forEach(function (r, k) {
      var q = hits[f.length + k], old = groups.filter(function (o) { return Math.abs(o.x - q.x) < 1 && Math.abs(o.y - q.y) < 1; })[0];
      if (old) old.names.push(r.name); else groups.push({ x: q.x, y: q.y, names: [r.name] });
      shape(x2, r.shape, q.x, q.y, 9); x2.fillStyle = surf; if (!old) x2.fill(); x2.strokeStyle = css(r.color); x2.lineWidth = 2.5; x2.stroke();
    });
    f.forEach(function (p, i) { x2.beginPath(); x2.arc(hits[i].x, hits[i].y, 4.5, 0, 6.3); x2.fillStyle = css('--s1'); x2.strokeStyle = surf; x2.lineWidth = 1.5; x2.stroke(); x2.fill(); });
    // 名字：找一個不壓到別人的位置
    hits.forEach(function (q, i) { var b = i === st.sel ? 15 : 10; boxes.push([q.x - b, q.y - b, q.x + b, q.y + b]);
      if (i && i < f.length) { var o = hits[i - 1]; boxes.push([o.x, o.y - 1, q.x, o.y + 1], [q.x - 1, Math.min(o.y, q.y), q.x + 1, Math.max(o.y, q.y)]); } }); // 線也不要壓到
    x2.font = '600 ' + body; x2.textBaseline = 'middle'; x2.textAlign = 'left';
    function place(x, y, text, tries) { // 太長的名字拆成兩行
      var rows = text.replace('（', '\n（').split('\n'), tw = Math.max.apply(null, rows.map(function (t) { return x2.measureText(t).width; })), th = rows.length * 8, pick = null;
      tries.some(function (t) {
        var lx = t[0] > 0 ? x + t[0] : t[0] < 0 ? x + t[0] - tw : x - tw / 2, ly = y + t[1] + (t[1] > 0 ? th - 8 : t[1] < 0 ? 8 - th : 0), b = [lx - 2, ly - th, lx + tw + 2, ly + th];
        if (b[0] < g.ml || b[2] > w || b[1] < 16 || b[3] > g.mt + g.ph || boxes.some(function (o) { return b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]; })) return false;
        pick = b; return true;
      });
      if (!pick) return;
      var gap = pick[1] > y ? pick[1] - y : pick[3] < y ? pick[3] - y : 0;
      if (Math.abs(gap) > 20) { x2.strokeStyle = ink2; x2.lineWidth = 1; x2.beginPath(); x2.moveTo(x, y + (gap > 0 ? 11 : -11)); x2.lineTo(x, y + gap); x2.stroke(); }
      x2.globalAlpha = 0.85; x2.fillStyle = surf; x2.fillRect(pick[0], pick[1], pick[2] - pick[0], th * 2); x2.globalAlpha = 1;
      x2.fillStyle = ink; rows.forEach(function (t, i) { x2.fillText(t, pick[0] + 2, pick[1] + 8 + i * 16); }); boxes.push(pick);
    }
    var tries = [[18, 0], [-18, 0], [14, 20], [-14, 20], [0, 24], [14, -20], [-14, -20]]; [40, 60, 80, 100].forEach(function (d) { tries.push([1, d], [0, d], [-1, d]); }); [40, 60, 80, 100].forEach(function (d) { tries.push([1, -d], [0, -d], [-1, -d]); });
    groups.sort(function (a, b) { return b.x - a.x; }).forEach(function (o) { place(o.x, o.y, o.names.join('、'), tries); });
    x2.font = body; x2.fillStyle = css('--good-ink'); x2.textAlign = 'left'; // 綠色區的字
    if (isReset()) { x2.fillText('過關區', x0 + 4, y0 + 10); } else { x2.fillText('預算內', x0 + 2, g.mt - 17); }
  }
  function near(ev) { // 最近的一點；同一個位置有好幾點時，再點一次換下一個
    var r = cv.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top, d = function (q) { return Math.hypot(q.x - mx, q.y - my); };
    var s = hits.filter(function (q) { return d(q) <= HIT; }).sort(function (a, b) { return d(a) - d(b) || a.i - b.i; }); if (!s.length) return -1;
    var tie = s.filter(function (q) { return Math.hypot(q.x - s[0].x, q.y - s[0].y) < 1; }), k = tie.map(function (q) { return q.i; }).indexOf(st.sel);
    return ev.type === 'click' ? tie[(k + 1) % tie.length].i : s[0].i;
  }
  function title(i) {
    var f = front(), p = items()[i], t = i < f.length ? '線上第 ' + (i + 1) + ' 點，共 ' + f.length + ' 點' : p.name, also = items().filter(function (q, k) { return k !== i && same(p, q); }).map(function (q) { return q.name || '線上的點'; });
    return t + (also.length ? '（同一個位置：' + also.join('、') + '）' : '');
  }
  function hover(ev) {
    var i = near(ev), tip = $('curve-tip'); if (i < 0) { tip.style.display = 'none'; return; }
    var p = items()[i], n = cur().n.tuning; tip.innerHTML = '';
    [title(i).replace(/（同.*/, '')].concat(p.params, ['提早抓到 ' + share(p.t.early, n) + '，誤報 ' + times(p.t.fa) + '，解除 ' + mins(p.t.reset), '點一下，下面看全部']).forEach(function (s) { tip.appendChild(el('div', null, s)); });
    tip.style.display = 'block'; var q = hits[i], tw = tip.offsetWidth, left = q.x + 18; if (left + tw > cv.clientWidth) left = q.x - tw - 18;
    tip.style.left = Math.max(0, left) + 'px'; tip.style.top = Math.max(0, Math.min(H - tip.offsetHeight, q.y + 16)) + 'px';
  }

  /* ---------- 面板 ---------- */
  function buttons(host, list, on, pick) {
    var focus = host.contains(document.activeElement); host.innerHTML = '';
    list.forEach(function (x) { var b = el('button', 'btn', x[1]); b.type = 'button'; b.setAttribute('data-v', x[0]); b.setAttribute('aria-pressed', String(x[0] === on)); b.addEventListener('click', function () { pick(x[0]); }); host.appendChild(b); });
    var a = focus && host.querySelector('[aria-pressed="true"]'); if (a) a.focus({ preventScroll: true });
  }
  function head(t, labels) { t.innerHTML = ''; var h = el('thead'), r = el('tr'), b = el('tbody'); labels.forEach(function (x) { var c = el('th', null, x); c.scope = 'col'; r.appendChild(c); }); h.appendChild(r); t.appendChild(h); t.appendChild(b); return b; }
  function params(host, p) { p.params.forEach(function (s) { host.appendChild(el('span', null, s)); }); return host; }
  function renderPoint() {
    var host = $('curve-point'), p = items()[st.sel], n = cur().n; host.hidden = !p; $('curve-say').textContent = st.cap === null ? '' : capText(); if (!p) return;
    $('curve-name').textContent = title(st.sel);
    var ps = $('curve-params'); ps.innerHTML = ''; params(ps, p); ps.appendChild(el('small', null, '共 ' + p.rules + ' 條規則' + (st.sel < front().length || p.rules > 1 ? '，含保底' : '，沒有保底')));
    var tb = head($('curve-detail'), ['', '調參', '驗收']);
    [['提早抓到', function (t, m) { return [share(t.early, m), t.early + '/' + m]; }], ['有叫到', function (t, m) { return [share(t.caught, m), t.caught + '/' + m]; }], ['誤報', function (t) { return [times(t.fa)]; }],
      ['解除', function (t) { return [mins(t.reset)]; }], ['提早多久', function (t) { return [lead(t.lead)]; }], ['F1', function (t) { return [t.f1.toFixed(3)]; }], ['F2', function (t) { return [t.f2.toFixed(3)]; }]].forEach(function (r) {
      var tr = el('tr'), th = el('th', null, r[0]); th.scope = 'row'; tr.appendChild(th); [r[1](p.t, n.tuning), r[1](p.a, n.acceptance)].forEach(function (x) { var td = el('td', 'num', x[0]); if (x[1]) td.appendChild(el('i', null, ' ' + x[1])); tr.appendChild(td); }); tb.appendChild(tr);
    });
  }
  function renderTable() {
    var f = front(), n = cur().n.tuning, tb = head($('curve-table'), ['誤報', '提早抓到率', '有叫到', '解除', '最慢一成提早', 'F1', 'F2', '規則數', '參數']);
    $('curve-table-h').textContent = '線上的點，列成表（' + f.length + ' 點，調參資料）';
    f.forEach(function (p) {
      var tr = el('tr'), t = p.t; [t.fa.toFixed(2), share(t.early, n) + '（' + t.early + '/' + n + '）', share(t.caught, n), mins(t.reset), lead(t.lead), t.f1.toFixed(3), t.f2.toFixed(3), p.rules].forEach(function (x) { tr.appendChild(el('td', 'num', '' + x)); });
      tr.appendChild(params(el('td', 'cp'), p)); tb.appendChild(tr);
    });
  }
  function select(i) { st.sel = i; st.cap = null; renderCaps(); renderPoint(); draw(); } // 自己點的，就不再是「上限選出來的」
  function setCap(c) { st.cap = c; st.sel = best(c); renderCaps(); renderPoint(); draw(); }
  function renderCaps() { buttons($('curve-caps'), CAPS.map(function (c) { return [c, c + ' 次']; }), st.cap, setCap); }
  function render() {
    buttons($('curve-metric'), D.metrics.map(function (m) { return [m.id, NAMES[m.id]]; }), st.id, function (id) { st.id = id; st.view = 'main'; render(); });
    var two = !!cur().reset; $('curve-views').hidden = !two;
    if (two) buttons($('curve-view'), [['main', '看抓到率'], ['reset', '看解除時間']], st.view, function (v) { st.view = v; render(); });
    if (two) $('curve-two').textContent = NAMES[st.id] + ' 卡在誤報和解除時間，不在抓到率，所以多一張圖。';
    $('curve-how').textContent = '每一點是一組參數；' + (isReset() ? '越左下越好；線上的點是「同樣誤報下解除最快」的那些。' : '越左上越好；線上的點是「同樣誤報下抓到最多」的那些。');
    $('curve-pass').textContent = isReset() ? '過關區' : '誤報預算內';
    cv.setAttribute('aria-label', NAMES[st.id] + (isReset() ? ' 誤報和解除時間的取捨曲線' : ' 誤報和提早抓到率的取捨曲線') + '，數字在下面的表');
    var ns = $('curve-notes'); ns.innerHTML = ''; notes().forEach(function (s) { ns.appendChild(el('p', null, s)); });
    $('curve-tip').style.display = 'none'; renderTable(); setCap(st.cap === null ? FA_LINE : st.cap);
  }
  function build() {
    cv = $('curve-chart'); cv.style.height = H + 'px'; A.addChart({ c: cv, draw: draw });
    cv.addEventListener('click', function (ev) { var i = near(ev); $('curve-tip').style.display = 'none'; if (i >= 0) select(i); }); // 手機點一下也會觸發滑鼠事件，提示框要收掉，不擋圖
    cv.addEventListener('mousemove', hover); cv.addEventListener('mouseleave', function () { $('curve-tip').style.display = 'none'; });
    [['curve-prev', -1], ['curve-next', 1]].forEach(function (x) { $(x[0]).addEventListener('click', function () { var n = items().length; select((st.sel + x[1] + n) % n); }); });
    $('search').addEventListener('toggle', draw); // 收起來的時候圖量不到寬度，打開才畫
    render();
  }
  build();
})();
