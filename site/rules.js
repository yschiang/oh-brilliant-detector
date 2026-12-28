/* 規則組。分數不寫死在這裡，頁面載入時用 engine.js 現場算。 */
window.EVAL_SEEDS = (function () { var a = []; for (var s = 101; s <= 120; s++) a.push(s); return a; })(); // 設計規則時沒用過的 20 組資料

window.RULESETS = {
  baseline: {
    label: '靜態門檻（對照組）',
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
    label: '合併版，基線未取中位數',
    rules: {
      queue_steady: [{ method: 'ratio_base', params: { base: 'd1', winMin: 5, ratio: 1.5, forMin: 45 } }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 } }],
      queue_zigzag: [{ method: 'floor_rise', params: { winMin: 60, rise: 250, forMin: 20 } }],
      memory: [{ method: 'ratio_base', params: { base: 'd1', winMin: 5, ratio: 1.1, forMin: 45 } }],
      cpu: [{ method: 'ratio_base', params: { base: 'd1', winMin: 10, ratio: 1.15, forMin: 30 } }],
      latency: [{ method: 'ratio_nojump', params: { base: 'd1', winMin: 3, ratio: 1.35, jump: 1.7, lookMin: 15, forMin: 2 } }]
    }
  },
  mergedV1: {
    label: '基線規則，對抗測試前',
    rules: {
      queue_steady: [{ method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.5, forMin: 45 } }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 } }],
      queue_zigzag: [{ method: 'floor_rise', params: { winMin: 60, rise: 250, forMin: 20 } }],
      memory: [{ method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.1, forMin: 45 } }],
      cpu: [{ method: 'ratio_base', params: { base: 'med3', winMin: 10, ratio: 1.15, forMin: 30 } }],
      latency: [{ method: 'ratio_nojump', params: { base: 'med3', winMin: 3, ratio: 1.35, jump: 1.7, lookMin: 15, forMin: 2 } }]
    }
  },
  /* 現在的建議，和 rules/merged.json 一樣。是一組規則，各管一種模式，成績看整組。
   * 每個指標的第一條是 Strategy 1 保底門檻：超過極限撐 10 分鐘就叫（門檻 = 該指標的極限，10 = Engine.TARGET.limitHoldMin），抓直接跳起來的。
   * Queue 用 Strategy 8 分兩層：沒寫 tier 的是叫人，tier: 'notify' 是通知。叫人那三條來自 optimizer/results-queue.probe.json；通知那三條是 rules/hand-v1.json 的規則。
   * 2026-12-27 照 experiments/tradeoff/ 換了兩處的參數：Latency 的 Strategy 2、CPU 的 Strategy 5+7。Queue 通知也試過放寬，沒有採用，原因在 experiments/tradeoff/candidate-package.NOTE.md。
   * 2026-12-28 照 experiments/both/（G3）換了 Latency：兩條一起用，用倍數量的管慢的，用 sigma 量的管快的，任一條叫就叫。
   * 換之前的留在 rules/merged-2026-12-27.json 和 rules/merged-2026-12-26.json；更早、換成 Strategy 之前的是 rules/hand-v1.json。
   * 兩種 queue 模式是同一個指標，上線時規則會掛在一起，所以這裡用同一份清單，互相誤叫的也算進去。 */
  merged: {
    label: '動態基線規則（合併版）',
    rules: {
      queue_steady: [{ method: 'static', params: { thr: 5000, forMin: 10 } }, { method: 'static', params: { thr: 4600, forMin: 0 } }, { method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 4, forMin: 120 } }, { method: 'floor_rise', params: { winMin: 60, rise: 800, forMin: 10 } }, { method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.5, forMin: 45 }, tier: 'notify' }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 }, tier: 'notify' }, { method: 'floor_rise', params: { winMin: 90, rise: 400, forMin: 10 }, tier: 'notify' }],
      queue_zigzag: [{ method: 'static', params: { thr: 5000, forMin: 10 } }, { method: 'static', params: { thr: 4600, forMin: 0 } }, { method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 4, forMin: 120 } }, { method: 'floor_rise', params: { winMin: 60, rise: 800, forMin: 10 } }, { method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.5, forMin: 45 }, tier: 'notify' }, { method: 'slope', params: { winMin: 5, perHour: 2400, forMin: 10 }, tier: 'notify' }, { method: 'floor_rise', params: { winMin: 90, rise: 400, forMin: 10 }, tier: 'notify' }],
      memory: [{ method: 'static', params: { thr: 98, forMin: 10 } }, { method: 'ratio_base', params: { base: 'med3', winMin: 5, ratio: 1.1, forMin: 45 } }],
      cpu: [{ method: 'static', params: { thr: 92, forMin: 10 } }, { method: 'ratio_height', params: { base: 'med3', winMin: 30, ratio: 1.12, height: 75, forMin: 5, clear: 1.1 } }],
      latency: [{ method: 'static', params: { thr: 30, forMin: 10 } }, { method: 'ratio_nojump', params: { base: 'med3', winMin: 1, ratio: 1.4, jump: 1.5, lookMin: 15, forMin: 10 } }, { method: 'sigma_nojump', params: { base: 'med3', winMin: 3, sigma: 4.5, jump: 1.4, lookMin: 30, forMin: 0 } }]
    }
  }
};
/* 前一版（2026-12-27）和現在不一樣的部分，和 rules/merged-2026-12-27.json 一樣。只給「試」列一行比較用 */
window.PREV_RULES = {
  latency: [{ method: 'static', params: { thr: 30, forMin: 10 } }, { method: 'ratio_nojump', params: { base: 'med3', winMin: 1, ratio: 1.15, jump: 1.7, lookMin: 60, forMin: 15 } }]
};
/* 紅隊對防守隊：哪幾組規則下場、用哪幾組資料考（這幾組在調規則時沒用過；調的時候用 401 起的） */
window.REDTEAM_TEAMS = ['baseline', 'A', 'B', 'mergedV1', 'merged'];
window.REDTEAM_SEEDS = [301, 302, 303, 304, 305, 306, 307, 308];
/* 壓力測試：同一批事故，換一種條件再考一次 */
window.CONDITIONS = [
  { key: 'level', title: '壓力測試一：基線水位高 15%', opt: { level: 1.15 } },
  { key: 'weekend', title: '壓力測試二：週末流量低', opt: { profile: 'weekend' } }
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
  if (L.passLead || !k.fast) return '';
  var early = function (v) { return (v > 0 ? '提前 ' : '') + fmt(v); }; // fmt 遇到負的會自己寫「晚」
  return 'Latency 最短的前置時間不到 ' + window.Engine.TARGET.minLead + ' 分鐘：「一小時內陡升」的事故，從開始變慢到超出規格，最短只有 ' + fmt(k.fast.minRunway) +
    '。這一類共 ' + k.fast.n + ' 次，' + (L.passCatch ? '每一次都在超出規格之前告警' : '有幾次在超出規格之後才告警') +
    '，最慢' + early(k.fast.minLead) + '、中位數' + early(k.fast.medLead) + '。緩慢漂移的最慢提前 ' + fmt(k.slow.minLead) + '，突升後漂移的最慢提前 ' + fmt(k.step.minLead) + '。';
};
