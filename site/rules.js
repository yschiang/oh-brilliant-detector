/* 規則組。分數不寫死在這裡，頁面載入時用 engine.js 現場算。 */
window.EVAL_SEEDS = (function () { var a = []; for (var s = 101; s <= 120; s++) a.push(s); return a; })(); // 設計規則時沒用過的 20 組資料

window.RULESETS = {
  baseline: {
    label: '現在的做法（固定門檻）',
    rules: {
      queue_steady: [{ method: 'static', params: { thr: 4000, forMin: 5 } }],
      queue_zigzag: [{ method: 'static', params: { thr: 4000, forMin: 5 } }],
      memory: [{ method: 'static', params: { thr: 90, forMin: 5 } }],
      cpu: [{ method: 'static', params: { thr: 85, forMin: 10 } }],
      latency: [{ method: 'static', params: { thr: 30, forMin: 5 } }]
    }
  },
  A: {
    label: '方案 A（Fable）',
    rules: {
      queue_steady: [{ method: 'static', params: { thr: 1000, forMin: 30 } }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 } }],
      queue_zigzag: [{ method: 'static', params: { thr: 1000, forMin: 100 } }],
      memory: [{ method: 'static', params: { thr: 65, forMin: 45 } }],
      cpu: [{ method: 'ratio_base', params: { winMin: 30, ratio: 1.2, forMin: 60 } }],
      latency: [{ method: 'gradual', params: { thr: 19, jump: 1.5, lookMin: 15, forMin: 2 } }]
    }
  },
  B: {
    label: '方案 B（Opus 5.6）',
    rules: {
      queue_steady: [{ method: 'static', params: { thr: 1000, forMin: 90 } }, { method: 'slope', params: { winMin: 10, perHour: 1000, forMin: 15 } }],
      queue_zigzag: [{ method: 'static', params: { thr: 1000, forMin: 90 } }, { method: 'predict', params: { winMin: 10, aheadMin: 20, limit: 5000, forMin: 10 } }],
      memory: [{ method: 'static', params: { thr: 70, forMin: 45 } }],
      cpu: [{ method: 'static', params: { thr: 70, forMin: 20 } }],
      latency: [{ method: 'static', params: { thr: 17, forMin: 10 } }, { method: 'slope', params: { winMin: 5, perHour: 20, forMin: 6 } }]
    }
  },
  merged: {
    label: '新做法（合併版）',
    rules: {
      queue_steady: [{ method: 'ratio_base', params: { winMin: 5, ratio: 1.5, forMin: 45 } }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 } }],
      queue_zigzag: [{ method: 'floor_rise', params: { winMin: 60, rise: 250, forMin: 20 } }],
      memory: [{ method: 'ratio_base', params: { winMin: 5, ratio: 1.1, forMin: 45 } }],
      cpu: [{ method: 'ratio_base', params: { winMin: 10, ratio: 1.15, forMin: 30 } }],
      latency: [{ method: 'ratio_nojump', params: { winMin: 3, ratio: 1.35, jump: 1.7, lookMin: 15, forMin: 2 } }]
    }
  }
};
window.STRESS_LEVEL = 1.15; // 壓力測試：平常水位高 15%

/* 實驗室切換手法時用的起始參數 */
window.METHOD_DEFAULTS = {
  queue_steady: { static: { thr: 4000, forMin: 5 }, slope: { winMin: 10, perHour: 400, forMin: 15 }, predict: { winMin: 15, aheadMin: 240, limit: 5000, forMin: 15 }, ratio_base: { winMin: 5, ratio: 1.5, forMin: 45 }, spc: { pointMin: 10, nPoints: 4, k: 2 }, floor_rise: { winMin: 60, rise: 250, forMin: 20 } },
  queue_zigzag: { static: { thr: 4000, forMin: 5 }, slope: { winMin: 120, perHour: 300, forMin: 30 }, predict: { winMin: 180, aheadMin: 240, limit: 5000, forMin: 10 }, ratio_base: { winMin: 5, ratio: 2, forMin: 90 }, spc: { pointMin: 15, nPoints: 6, k: 2 }, floor_rise: { winMin: 60, rise: 250, forMin: 20 } },
  memory: { static: { thr: 90, forMin: 5 }, slope: { winMin: 120, perHour: 0.5, forMin: 60 }, predict: { winMin: 60, aheadMin: 1440, limit: 98, forMin: 60 }, ratio_base: { winMin: 5, ratio: 1.1, forMin: 45 }, spc: { pointMin: 10, nPoints: 6, k: 1 }, floor_rise: { winMin: 120, rise: 2, forMin: 20 } },
  cpu: { static: { thr: 85, forMin: 10 }, slope: { winMin: 120, perHour: 2, forMin: 60 }, predict: { winMin: 60, aheadMin: 240, limit: 92, forMin: 30 }, ratio_base: { winMin: 10, ratio: 1.15, forMin: 30 }, spc: { pointMin: 10, nPoints: 4, k: 1 }, floor_rise: { winMin: 120, rise: 5, forMin: 20 } },
  latency: { static: { thr: 30, forMin: 5 }, slope: { winMin: 60, perHour: 3, forMin: 30 }, predict: { winMin: 60, aheadMin: 120, limit: 30, forMin: 15 }, burn: { longMin: 60, shortMin: 5, factor: 2, forMin: 0 }, ratio_base: { winMin: 5, ratio: 1.3, forMin: 15 }, spc: { pointMin: 5, nPoints: 4, k: 2 }, floor_rise: { winMin: 60, rise: 3, forMin: 10 } }
};

/* ---------- 說明文字。數字從現場算出來的分數帶入，不寫死。 ---------- */
window.SCORE_NOTE = function (S, fmt) {
  var L = S.by.latency.merged, k = S.kind.latency;
  if (L.pass || !k.fast) return '';
  return 'Latency 有一項沒過關，原因是物理上做不到。「一小時內衝上去」的那種事故，從開始變慢到掉出規格，最短只有 ' + fmt(k.fast.minRunway) +
    '。要分得出它和瞬間突波，至少得看幾分鐘，所以提早不了 15 分鐘。這一類共 ' + k.fast.n + ' 次，' + (L.passCatch ? '每一次都在掉出規格之前叫' : '有幾次叫得比掉出規格晚') +
    '，最慢提早 ' + fmt(k.fast.minLead) + '、中位 ' + fmt(k.fast.medLead) + '。慢慢飄的最慢提早 ' + fmt(k.slow.minLead) + '，先跳一階的最慢提早 ' + fmt(k.step.minLead) + '。';
};
window.COMMITTEE_LEAD = '兩個方案各自設計，互相看不到對方。方案 A 是 Fable 做的，方案 B 是 Opus 5.6 做的。我當主工程師：用同一個裁判、同一批兩邊都沒看過的資料打分數，再加一次壓力測試，最後把兩邊好的地方合起來。';
window.COMMITTEE_WHY = function (S, fmt) {
  var st = S.stress.by.latency, f = function (a) { return a.faPer14d.toFixed(1); };
  return [
    '兩個方案不約而同選了同一招：把線放低，但要撐得比任何一次良性突波都久才叫。這是最簡單的做法，在正常資料上四種狀況都過關。',
    '壓力測試是把平常水位調高 15%，模擬換到一個比較忙的系統。手訂的線在 latency 上就失效了：誤報從幾乎沒有，變成方案 A 每 14 天 ' + f(st.A) + ' 次、方案 B ' + f(st.B) + ' 次。合併版是 ' + f(st.merged) + ' 次。提早抓到的次數，A 是 ' + st.A.early + '/' + st.A.n + '，B 是 ' + st.B.early + '/' + st.B.n + '，合併版是 ' + st.merged.early + '/' + st.merged.n + '。',
    '合併版留下「撐久一點」，把手訂的線換成「跟昨天同時段比」。每個系統自己跟自己比，不用一個一個訂門檻。你們系統很多、每個的尺度都不一樣，這點最重要。',
    'Latency 用方案 A 想出來的新招「排除瞬跳」：瞬間跳高的是突波，慢慢爬上來的才是事故。接上「跟昨天比」之後，一條規則就夠，等待時間從 10 分鐘縮到 2 分鐘。',
    'Queue 一直堆的第二條規則（正在快速往上衝就叫）用方案 A 的參數，最慢的那一次提早得比較多。方案 B 的報告把「哪裡脆弱」講得最清楚，壓力測試就是照它的提醒做的。',
    'Queue 忽上忽下改用「谷底抬高」：不看峰，看谷。一條規則，不用手訂線。代價是誤報比兩個方案多一點，但還在目標內。'
  ];
};
window.CAVEATS = function (S, fmt) {
  return [
    '資料是我設計的模擬資料。它證明的是方法和算分數的機制，不是你們的系統。真的證明要等第二階段放進你們 14 天的資料。',
    '三個目標是我先訂的：每次都提早抓到、最慢也提早 15 分鐘、每種 pattern 14 天最多誤報 1 次。初期想放寬誤報（例如一週兩三次）可以，改一個數字就好。',
    '「現在的做法」那條固定門檻是我照慣例訂的：放在極限的八到九成，高過平常的突波。你們實際的門檻可能不一樣。',
    '「跟昨天同時段比」有弱點。昨天同一個時間如果剛好有突波或事故，今天的基準會被墊高，反應會變慢。平日和假日差很多的系統，要改成跟上週同一天比。',
    '「排除瞬跳」假設突波是一分鐘內跳上去的。真實的 p95 如果用 5 分鐘視窗算，突波會被抹成慢慢爬，這招會變弱。這一點要用真資料確認。',
    'Queue 的兩種規則會打架。「一直堆」的規則放到平常就忽上忽下的 queue 上會一直誤報。每個 queue 要先看它平常是哪一種。',
    '模擬資料裡沒有的東西：資料斷線、服務重啟、平日假日差異、同一個原因同時觸發好幾條告警。',
    '平日和週末流量差很多的系統，「跟昨天同時段比」會在週一亂叫。我在副本上試過，改成「昨天、上週、上上週取中間值」可以解決，但還沒放進這一版。',
    'PromQL 的語法用 parser 檢查過，還沒在真的 Prometheus 上跑過。'
  ];
};
