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
      title: '先看一次事故長什麼樣',
      body: '框起來的這張圖，是一次模擬的事故。▲ 是新做法叫人的時間，■ 是現在的做法叫人的時間，紅色虛線是使用者開始受影響的時間。▲ 離紅線越遠，值班的人越有時間處理。圖下面兩行字，寫的就是各早了多久。' },
    { hash: 'play-tune', target: function () { return document.querySelector('.lab-live'); },
      enter: function () { pick('lab-sc', 'latency'); pick('lab-profile', 'daily'); press('lab-preset-new'); },
      title: '這裡是實驗室。先認得三個分數',
      body: '框起來的三格就是成績。第一格是主要分數：幾次事故裡，有幾次至少比使用者早 ' + window.Engine.TARGET.minLead + ' 分鐘叫；有漏抓才變紅。第二格：14 天誤報幾次，超出預算（' + window.Engine.TARGET.faPer14d + ' 次）變紅。第三格：最慢的一成早多久，平手才比。我先幫你選好了「回應時間慢慢飄」這種狀況，規則用的是新做法。' },
    { hash: 'play-tune', target: function () { return $('lab-preset-old'); },
      title: '換成現在的做法，看分數掉多少',
      body: '現在的做法是：回應時間超過 30 秒才叫。按下面的按鈕，把規則換成它。',
      act: { label: '幫我換成現在的做法', run: function () { press('lab-preset-old'); }, target: function () { return document.querySelector('.lab-live'); },
        after: '看最上面。第一格掉到底：每次都有叫到，但幾乎都晚了。第二格變紅：超出誤報預算。現在的做法要等數字超過線才叫，那時候使用者已經受影響，所以很少比使用者早。瞬間變慢一下又恢復的，它反而會叫，所以誤報也變多。' } },
    { hash: 'play-tune', target: function () { return $('lab-profile'); },
      title: '換一種狀況：Memory，而且週末流量比較低',
      body: '真實的系統，平日和週末的流量常常不一樣。按下面的按鈕，我幫你換成 Memory、週末流量只有平日七成，規則換回新做法。',
      act: { label: '幫我設定好', run: function () { pick('lab-sc', 'memory'); press('lab-preset-new'); pick('lab-profile', 'weekend'); median(true); }, target: function () { return document.querySelector('.lab-live'); },
        after: '現在是 Memory、週末流量較低、規則是新做法。看三格分數，記一下現在的樣子。下一步要把新做法的一個保護關掉。' } },
    { hash: 'play-tune', target: function () { return document.querySelector('#room-tune .switch'); },
      enter: function () { pick('lab-sc', 'memory'); pick('lab-profile', 'weekend'); },
      title: '關掉「取中間值」，看會怎樣',
      body: '新做法是拿數字跟「平常」比。平常怎麼算？拿昨天、上週、上上週同一個時間的三個數字，取中間那個。關掉它，就變成只跟昨天比。',
      act: { label: '幫我關掉', run: function () { median(false); }, target: function () { return document.querySelector('.lab-live'); },
        after: '前兩格都變紅：有事故沒叫到，誤報也超出預算。原因是星期一拿星期日當「平常」，星期日流量低，所以星期一整天看起來都偏高，規則就亂叫；它一直亮著，真的出事時反而沒有新的告警。這就是要取中間值的原因。' } },
    { hash: 'play-tune', target: function () { return $('lab-params'); },
      enter: function () { median(true); },
      title: '換你自己拉',
      body: '我把「取中間值」開回來了。框起來的每個滑桿，都是這條規則的一個設定。試試「高出幾倍」：往左拉，規則變敏感，會早一點叫，但比較容易誤報；往右拉則相反。看上面第三格和圖，會馬上跟著變。拉壞了沒關係，按「換回新做法」就復原。' },
    { hash: 'play-redteam', target: function () { return $('rt-verdict') && $('rt-verdict').parentNode; },
      title: '紅隊：專門出題考規則',
      body: '紅隊有 ' + window.Engine.REDTEAM.MEMBERS.length + ' 個隊員，每個只會一招，各有好抓、普通、刁鑽三個強度。有的是真的出事，有的是看起來可怕其實沒事的誘餌。這一頁要等幾秒才算完。算完後，框起來的地方是結論：新做法被考出哪些毛病、改了什麼、代價是什麼。再往下，可以看每一題的線，還有五個防守隊的總分。' },
    { hash: 'play-score', target: function () { return $('rep-main'); },
      title: '評量報告：先看結論',
      body: '框起來的是結論：新做法合不合格、哪幾項沒過，還有主要分數。算的是七種資料型態裡最差的。下面的表照順序看：底線（每件都要叫到）、主要分數（誤報預算內的提早抓到率）、過關線、平手時比什麼。主要分數沒有及格線，越高越好；超出誤報預算就不拿來比。再往下是每種資料型態的成績，還有題目、算法和限制。導覽到這裡結束。想再看一次，回到「玩」最上面按「帶我玩一遍」。' }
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
    head.appendChild(count); head.appendChild(close); card.appendChild(head);
    var title = el('h3', 'tour-title'), body = el('p', 'tour-body'); body.setAttribute('aria-live', 'polite');
    card.appendChild(title); card.appendChild(body);
    var act = el('button', 'btn tour-act'); act.type = 'button'; card.appendChild(act);
    var nav = el('div', 'tour-nav'), prev = el('button', 'btn', '上一步'), next = el('button', 'btn tour-next', '下一步');
    prev.type = 'button'; next.type = 'button';
    prev.addEventListener('click', function () { go(idx - 1); }); next.addEventListener('click', function () { if (idx >= STEPS.length - 1) end(); else go(idx + 1); });
    nav.appendChild(prev); nav.appendChild(next); card.appendChild(nav);
    document.body.appendChild(card);
    card._ = { count: count, title: title, body: body, act: act, prev: prev, next: next };
  }
  function show(step) {
    var u = card._;
    u.count.textContent = '導覽 ' + (idx + 1) + ' / ' + STEPS.length;
    u.title.textContent = step.title; u.body.textContent = step.body;
    u.prev.disabled = idx === 0; u.next.textContent = idx === STEPS.length - 1 ? '結束' : '下一步';
    if (step.act) {
      u.act.hidden = false; u.act.textContent = step.act.label;
      u.act.onclick = function () {
        step.act.run(); u.act.hidden = true; u.body.textContent = step.act.after;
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
