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
  mergedD1: {
    label: '合併版，沒開取中間值',
    rules: {
      queue_steady: [{ method: 'ratio_base', params: { base: 'd1', winMin: 5, ratio: 1.5, forMin: 45 } }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 } }],
      queue_zigzag: [{ method: 'floor_rise', params: { winMin: 60, rise: 250, forMin: 20 } }],
      memory: [{ method: 'ratio_base', params: { base: 'd1', winMin: 5, ratio: 1.1, forMin: 45 } }],
      cpu: [{ method: 'ratio_base', params: { base: 'd1', winMin: 10, ratio: 1.15, forMin: 30 } }],
      latency: [{ method: 'ratio_nojump', params: { base: 'd1', winMin: 3, ratio: 1.35, jump: 1.7, lookMin: 15, forMin: 2 } }]
    }
  },
  mergedV1: {
    label: '新做法，紅隊考之前',
    rules: {
      queue_steady: [{ method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.5, forMin: 45 } }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 } }],
      queue_zigzag: [{ method: 'floor_rise', params: { winMin: 60, rise: 250, forMin: 20 } }],
      memory: [{ method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.1, forMin: 45 } }],
      cpu: [{ method: 'ratio_base', params: { base: 'med3', winMin: 10, ratio: 1.15, forMin: 30 } }],
      latency: [{ method: 'ratio_nojump', params: { base: 'med3', winMin: 3, ratio: 1.35, jump: 1.7, lookMin: 15, forMin: 2 } }]
    }
  },
  /* 現在的建議。跟 mergedV1 只差三個地方，都是紅隊打出來之後改的：
   *   queue_zigzag：看谷底的視窗 60 → 90 分鐘（要比良性起伏的一輪還長），抬高量 250 → 400
   *   cpu：加 keep_firing_for 24 小時（在門檻附近一下叫一下不叫的，併成一次）
   *   latency：回頭看有沒有瞬跳的時間 15 → 30 分鐘 */
  merged: {
    label: '新做法（合併版）',
    rules: {
      queue_steady: [{ method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.5, forMin: 45 } }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 } }],
      queue_zigzag: [{ method: 'floor_rise', params: { winMin: 90, rise: 400, forMin: 10 } }],
      memory: [{ method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.1, forMin: 45 } }],
      cpu: [{ method: 'ratio_base', params: { base: 'med3', winMin: 10, ratio: 1.15, forMin: 30, keepMin: 1440 } }],
      latency: [{ method: 'ratio_nojump', params: { base: 'med3', winMin: 3, ratio: 1.35, jump: 1.7, lookMin: 30, forMin: 2 } }]
    }
  }
};
/* 紅隊對防守隊：哪幾組規則下場、用哪幾組資料考（這幾組在調規則時沒用過；調的時候用 401 起的） */
window.REDTEAM_TEAMS = ['baseline', 'A', 'B', 'mergedV1', 'merged'];
window.REDTEAM_SEEDS = [301, 302, 303, 304, 305, 306, 307, 308];
/* 壓力測試：同一批事故，換一種條件再考一次 */
window.CONDITIONS = [
  { key: 'level', title: '壓力測試一：平常水位高 15%', opt: { level: 1.15 } },
  { key: 'weekend', title: '壓力測試二：週末流量只有平日七成', opt: { profile: 'weekend' } }
];


/* 實驗室切換手法時用的起始參數 */
window.METHOD_DEFAULTS = {
  queue_steady: { static: { thr: 4000, forMin: 5 }, slope: { winMin: 10, perHour: 400, forMin: 15 }, predict: { winMin: 15, aheadMin: 240, limit: 5000, forMin: 15 }, ratio_base: { base: 'med3', winMin: 5, ratio: 1.5, forMin: 45 }, spc: { pointMin: 10, nPoints: 4, k: 2 }, floor_rise: { winMin: 90, rise: 400, forMin: 10 } },
  queue_zigzag: { static: { thr: 4000, forMin: 5 }, slope: { winMin: 120, perHour: 300, forMin: 30 }, predict: { winMin: 180, aheadMin: 240, limit: 5000, forMin: 10 }, ratio_base: { base: 'med3', winMin: 5, ratio: 2, forMin: 90 }, spc: { pointMin: 15, nPoints: 6, k: 2 }, floor_rise: { winMin: 60, rise: 250, forMin: 20 } },
  memory: { static: { thr: 90, forMin: 5 }, slope: { winMin: 120, perHour: 0.5, forMin: 60 }, predict: { winMin: 60, aheadMin: 1440, limit: 98, forMin: 60 }, ratio_base: { base: 'med3', winMin: 5, ratio: 1.1, forMin: 45 }, spc: { pointMin: 10, nPoints: 6, k: 1 }, floor_rise: { winMin: 120, rise: 2, forMin: 20 } },
  cpu: { static: { thr: 85, forMin: 10 }, slope: { winMin: 120, perHour: 2, forMin: 60 }, predict: { winMin: 60, aheadMin: 240, limit: 92, forMin: 30 }, ratio_base: { base: 'med3', winMin: 10, ratio: 1.15, forMin: 30 }, spc: { pointMin: 10, nPoints: 4, k: 1 }, floor_rise: { winMin: 120, rise: 5, forMin: 20 } },
  latency: { static: { thr: 30, forMin: 5 }, slope: { winMin: 60, perHour: 3, forMin: 30 }, predict: { winMin: 60, aheadMin: 120, limit: 30, forMin: 15 }, burn: { longMin: 60, shortMin: 5, factor: 2, forMin: 0 }, ratio_base: { base: 'med3', winMin: 5, ratio: 1.3, forMin: 15 }, spc: { pointMin: 5, nPoints: 4, k: 2 }, floor_rise: { winMin: 60, rise: 3, forMin: 10 } }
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
  var f = function (a) { return a.faPer14d.toFixed(1); }, out = [];
  out.push('兩個方案不約而同選了同一招：把線放低，但要撐得比任何一次良性突波都久才叫。這是最簡單的做法，在正常資料上四種狀況都過關。');
  if (S.cond.level) {
    var st = S.cond.level.by.latency;
    out.push('壓力測試一，把平常水位調高 15%，模擬換到一個比較忙的系統。手訂的線在 latency 上就失效了：誤報變成方案 A 每 14 天 ' + f(st.A) + ' 次、方案 B ' + f(st.B) + ' 次，合併版 ' + f(st.merged) + ' 次。');
  }
  out.push('所以合併版把手訂的線換成「跟自己平常比」。每個系統自己跟自己比，不用一個一個訂門檻。你們系統很多、尺度都不一樣，這點最重要。');
  if (S.cond.weekend) {
    var w = S.cond.weekend.total;
    out.push('壓力測試二，週末流量只有平日七成。只跟昨天比的版本就壞了：' + w.mergedD1.n + ' 次事故裡只有 ' + w.mergedD1.early + ' 次比使用者早發現，誤報也變多。原因是週一拿週日當基準，整天看起來都偏高。改成昨天、上週、上上週取中間值，就回到 ' + w.merged.early + ' 次。這個條件是你加的，它抓到一個真的問題。');
  }
  out.push('Latency 用方案 A 想出來的新招「排除瞬跳」：瞬間跳高的是突波，慢慢爬上來的才是事故。接上「跟平常比」之後，一條規則就夠，等待時間從 10 分鐘縮到 2 分鐘。');
  out.push('Queue 一直堆的第二條規則（正在快速往上衝就叫）用方案 A 的參數，最慢的那一次早得比較多。方案 B 的報告把「哪裡脆弱」講得最清楚，壓力測試就是照它的提醒做的。');
  out.push('Queue 忽上忽下改用「谷底抬高」：不看峰，看谷。一條規則，不用手訂線。代價是誤報比兩個方案多一點，但還在目標內。');
  return out;
};
window.CAVEATS = function (S, fmt) {
  return [
    '資料是我設計的模擬資料。它證明的是方法和算分數的機制，不是你們的系統。真的證明要等第二階段放進你們 14 天的資料。',
    '三個目標是我先訂的：每次都提早抓到、最慢也提早 15 分鐘、每種 pattern 14 天最多誤報 1 次。初期想放寬誤報（例如一週兩三次）可以，改一個數字就好。',
    '「現在的做法」那條固定門檻是我照慣例訂的：放在極限的八到九成，高過平常的突波。你們實際的門檻可能不一樣。',
    '「取中間值」也有弱點。連假、歲修這種，過去三次都沒有參考價值。流量如果永久變了一階（例如新機台進來），它要兩三週才追得上。飄得很慢、慢到好幾週的，會被當成新的正常。',
    '取中間值要用到兩週前的資料。所以每組模擬資料前面多放了 14 天的正常資料當基準，只有後 14 天打分數。第二階段也要匯出至少 4 週，14 天不夠。',
    '「排除瞬跳」假設突波是一分鐘內跳上去的。真實的 p95 如果用 5 分鐘視窗算，突波會被抹成慢慢爬，這招會變弱。這一點要用真資料確認。',
    'Queue 的兩種規則會打架。「一直堆」的規則放到平常就忽上忽下的 queue 上會一直誤報。每個 queue 要先看它平常是哪一種。',
    '模擬資料裡沒有的東西：資料斷線、服務重啟、平日假日差異、同一個原因同時觸發好幾條告警。',
    '週末的模擬很簡單，就是整天打七折。真實的平日假日差異會更複雜，哪些系統有這種型態，要用你們的資料確認。',
    'PromQL 的語法用 parser 檢查過，還沒在真的 Prometheus 上跑過。'
  ];
};
