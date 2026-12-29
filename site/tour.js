/* 導覽模式：一步一步帶人玩一遍「玩」那一層。
 * 它不碰引擎，也不碰頁面內部的狀態。每一步只做使用者自己也做得到的事：換頁、選下拉選單、按按鈕。
 * 所以頁面改版時，只要元件的 id 還在，導覽就不會壞。
 */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function pick(id, value) { var s = $(id); if (!s || s.value === value) return; s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); }
  function press(id) { var b = $(id); if (b) b.click(); }
  function median(on) { var c = $('lab-med3'); if (c && !c.disabled && c.checked !== on) c.click(); }

  /* 每一步：去哪一區、把什麼框起來、說什麼。enter 是進到這一步時先幫忙擺好的狀態；act 是那顆「幫我做」的按鈕 */
  var STEPS = [
    { hash: 'play-rules', target: function () { return document.querySelector('#pats .pat'); },
      title: '先看一次事故',
      body: '框起來的這張圖，是一次模擬的事故。▲ 是動態基線規則的告警時間，■ 是靜態門檻的告警時間，紅色虛線是使用者開始受影響的時間。▲ 離紅線越遠，值班人員越有時間處理。圖下兩行是各自提前多久。' },
    { hash: 'play-tune', target: function () { return document.querySelector('.lab-live'); },
      enter: function () { pick('lab-sc', 'latency'); pick('lab-profile', 'daily'); press('lab-preset-new'); },
      title: '參數調校（Tuning）：三個指標',
      body: '「提前偵測」是主指標：前置時間（lead time，告警比使用者受影響早多久）至少 ' + window.Engine.TARGET.minLead + ' 分鐘的事故數；有漏報才變紅。「14 天誤報」是成本指標，越少越好。「前置時間（最慢 10%）」在前兩項相同時才比。數字旁邊是與動態基線規則（Dynamic baseline）的差異：綠色是改善，紅色是退步。動態基線規則以自身基線為主，另有靜態門檻保底；目前載入的就是它，所以都顯示「＝基線規則」。異常型態是 Latency。' },
    { hash: 'play-tune', target: function () { return $('lab-preset-old'); },
      title: '載入靜態門檻，比較差異',
      body: '靜態門檻（Static threshold）只看固定值：回應時間超過 30 秒，持續 5 分鐘才告警。這個門檻由本站設定，作為對照組，不是取自實際系統。按下面的按鈕載入。',
      act: { label: '載入靜態門檻', run: function () { press('lab-preset-old'); }, target: function () { return document.querySelector('.lab-live'); },
        after: '看三個指標旁邊的紅字，就是與動態基線規則的差異。提前偵測大幅下降：每件事故都有告警，但多半在使用者受影響之後。誤報也增加：靜態門檻會對瞬間變慢又恢復的突波告警。' } },
    { hash: 'play-tune', target: function () { return $('lab-profile'); },
      title: '換條件：Memory，週末流量較低',
      body: '實際系統的平日和週末流量常常不同。按下面的按鈕，切換到 Memory、週末流量為平日 70%，並載入動態基線規則。',
      act: { label: '套用設定', run: function () { pick('lab-sc', 'memory'); press('lab-preset-new'); pick('lab-profile', 'weekend'); median(true); }, target: function () { return document.querySelector('.lab-live'); },
        after: '目前是 Memory、週末流量較低、動態基線規則。記下三個指標的數值。下一步會關掉基線的一項保護。' } },
    { hash: 'play-tune', target: function () { return document.querySelector('#room-tune .switch'); },
      enter: function () { $('lab-adv').open = true; pick('lab-sc', 'memory'); pick('lab-profile', 'weekend'); },
      title: '關閉「基線取中位數」',
      body: '這個選項在規則表下方的「進階」。基線（baseline）是歷史同時段的值，預設取前 1、7、14 天的中位數。關閉後，只取前 1 天。',
      act: { label: '關閉這個選項', run: function () { median(false); }, target: function () { return document.querySelector('.lab-live'); },
        after: '提前偵測變紅，表示有漏報；誤報也增加。原因是週一以週日為基線，週日流量低，所以週一整天都像偏高，規則持續誤報；告警一直沒解除，真正的事故就沒有新的告警。這就是取中位數的理由。' } },
    { hash: 'play-tune', target: function () { var one = window.matchMedia('(max-width:820px)').matches && $('p-ratio'); return one ? one.parentNode : $('lab-params'); }, // 手機只框要拉的那一條，說明框才不會蓋住它
      enter: function () { median(true); var b = document.querySelector('#lab-rules [data-main] .rl-b'); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); },
      title: '自行調整參數',
      body: '已恢復取中位數，並展開一條規則。框起來的是參數。試試「相對基線倍數」：調低較敏感，前置時間變長，但誤報風險較高；調高則相反。三個指標和圖表會即時更新，這條規則的最先告警件數和誤報數也是。要復原，按「目前規則集」旁的「還原」。' },
    { hash: 'play-redteam', target: function () { return $('rt-verdict') && $('rt-verdict').parentNode; },
      title: '對抗測試（Red team）',
      body: '共 ' + window.Engine.REDTEAM.MEMBERS.length + ' 種手法，各有容易、中等、困難三個強度。有的是事故，有的是看似異常、其實非事故的干擾案例。這一頁需要幾秒計算。完成後，框起來的地方是結論：基線規則被測出哪些問題、改了什麼、代價是什麼。再往下，可看各測試案例的走勢，以及五組規則集的結果。' },
    { hash: 'play-score', target: function () { return $('rep-main'); },
      title: '評估報告：先看結論',
      body: '框起來的是結論：在模擬資料上，基線規則有沒有通過本站自訂的合格標準，以及主指標和誤報。它不代表可以上線。每項取七種資料情境中最差的。下面的表依序是：必要條件（每件都要告警）、主指標（提前偵測率）、誤報、合格標準、同分時比較。主指標越高越好；誤報是成本指標，只列次數，不影響合格。再往下是各資料情境的結果，以及測試案例、計算方式和限制。導覽到這裡結束。要再看一次，回到「模擬」最上面按「操作導覽」。' }
  ];

  var card = null, idx = -1, focused = null, timer = null;
  function calm() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
  function focus(node) {
    if (focused) focused.classList.remove('tour-focus');
    focused = node || null;
    if (!focused) return;
    focused.classList.add('tour-focus');
    focused.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
  }
  function build() {
    card = el('div', 'tour'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', '導覽');
    var head = el('div', 'tour-head'), count = el('span', 'tour-count'), close = el('button', 'tour-x', '結束導覽');
    close.type = 'button'; close.addEventListener('click', end);
    var more = el('button', 'tour-x tour-more', '看全文'); more.type = 'button'; // 手機：說明先只露兩行，才不會蓋住後面的結果
    more.addEventListener('click', function () { full(!card.classList.contains('full')); });
    head.appendChild(count); head.appendChild(more); head.appendChild(close); card.appendChild(head);
    var title = el('h3', 'tour-title'), body = el('p', 'tour-body'); body.setAttribute('aria-live', 'polite');
    card.appendChild(title); card.appendChild(body);
    var act = el('button', 'btn tour-act'); act.type = 'button'; card.appendChild(act);
    var nav = el('div', 'tour-nav'), prev = el('button', 'btn', '上一步'), next = el('button', 'btn tour-next', '下一步');
    prev.type = 'button'; next.type = 'button';
    prev.addEventListener('click', function () { go(idx - 1); }); next.addEventListener('click', function () { if (idx >= STEPS.length - 1) end(); else go(idx + 1); });
    nav.appendChild(prev); nav.appendChild(next); card.appendChild(nav);
    document.body.appendChild(card);
    card._ = { count: count, title: title, body: body, act: act, prev: prev, next: next, more: more };
  }
  function full(on) { card.classList.toggle('full', on); card._.more.textContent = on ? '收短' : '看全文'; card._.more.setAttribute('aria-expanded', on ? 'true' : 'false'); }
  function say(text) { // 手機先露整句：前面幾句在兩行左右，其餘按「看全文」。桌機兩段都看得到
    var u = card._, parts = text.match(/[^。]+。(?:）)?|[^。]+$/g), n = 1, lead;
    while (n < parts.length && parts.slice(0, n + 1).join('').length <= 50) n++;
    lead = parts.slice(0, n).join(''); u.body.textContent = lead;
    if (n < parts.length) u.body.appendChild(el('span', 'tour-rest', parts.slice(n).join('')));
    u.more.hidden = n >= parts.length;
  }
  function show(step) {
    var u = card._; full(false);
    u.count.textContent = '導覽 ' + (idx + 1) + ' / ' + STEPS.length;
    u.title.textContent = step.title; say(step.body);
    u.prev.disabled = idx === 0; u.next.textContent = idx === STEPS.length - 1 ? '結束' : '下一步';
    if (step.act) {
      u.act.hidden = false; u.act.textContent = step.act.label;
      u.act.onclick = function () {
        step.act.run(); u.act.hidden = true; say(step.act.after);
        clearTimeout(timer); timer = setTimeout(function () { focus(step.act.target ? step.act.target() : step.target()); }, 350);
      };
    } else { u.act.hidden = true; u.act.onclick = null; }
  }
  function go(i) {
    if (i < 0 || i >= STEPS.length) return;
    idx = i; var step = STEPS[i];
    if (!card) build();
    document.body.classList.add('touring');
    show(step);
    var moved = location.hash.slice(1) !== step.hash;
    if (moved) location.hash = step.hash;
    clearTimeout(timer);
    // 換區之後，頁面要一點時間把那一區做出來。等一下再擺狀態、再框重點
    timer = setTimeout(function () {
      if (idx !== i) return;
      if (step.enter) step.enter();
      timer = setTimeout(function () { if (idx === i) focus(step.target()); }, step.enter ? 350 : 60);
    }, moved ? 350 : 30);
  }
  function end() {
    clearTimeout(timer); idx = -1; focus(null);
    document.body.classList.remove('touring');
    if (card) { card.parentNode.removeChild(card); card = null; }
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-tour]') : null;
    if (t) { ev.preventDefault(); go(0); }
  });
  window.Tour = { start: function () { go(0); }, end: end, steps: STEPS.length };
})();
