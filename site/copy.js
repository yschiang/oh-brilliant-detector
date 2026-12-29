/* 這一版自己寫的說明文字。分數一律由參數 S 帶入，不寫死。 */
window.COPY = {
  changed: '第一次：CPU 改用偏離基線＋絕對高度（Strategy 5+7）；Queue 分 page、notify 兩級。第二次：Latency、CPU 更換參數，誤報減少、解除變慢。第三次：Latency 增加一條用波動幅度（sigma）的規則（Strategy 2），快速劣化也能提前告警；代價：雜訊大時少提前偵測 4 件，Prometheus 計算量增加。',
  cpuNotes: ['流量永久上移後，這條規則會持續告警約 7 天。', '基線水位改變的影響，見「依資料情境」的表。'],
  committeeWhy: function (S, fmt) {
    var f = function (a) { return a.faPer14d.toFixed(1); }, out = [], L = S.cond.level, W = S.cond.weekend;
    out.push('兩個方案選了同一種方法：降低門檻，但持續時間要比突波長才告警。這是最簡單的做法。');
    if (L) {
      out.push('基線水位調高 15%，等於換到較繁忙的系統。人工訂的門檻在 Latency（回應時間）上就失效：方案 A 每 14 天誤報 ' + f(L.by.latency.A) + ' 次，方案 B ' + f(L.by.latency.B) + ' 次，基線規則 ' + f(L.by.latency.merged) + ' 次。');
      out.push('所以 Memory、Latency 改以自身基線為主，不必逐一訂門檻。CPU 和 Queue 還有固定的門檻，換系統須重訂。');
      var T = window.Engine.TARGET, most = window.Engine.SCENARIOS.reduce(function (w, m) { return L.by[m.id].merged.faPer14d > L.by[w.id].merged.faPer14d ? m : w; }), weak = window.Engine.SCENARIOS.filter(function (m) { return !L.by[m.id].merged.passLead; });
      if (L.by[most.id].merged.fa) out.push('基線規則在這個條件下，誤報最多的是 ' + most.short + '，每 14 天 ' + f(L.by[most.id].merged) + ' 次。');
      if (weak.length) out.push('前置時間也有不如期望的：' + weak.map(function (m) { var v = L.by[m.id].merged.minLead; return m.short + '最慢' + (v > 0 ? '只提前 ' : '') + fmt(v); }).join('，') + '，期望是 ' + T.minLead + ' 分鐘。');
    }
    if (W) out.push('週末流量較低時，基線只取前 1 天會出錯：Memory ' + W.by.memory.mergedD1.n + ' 次事故只有 ' + W.by.memory.mergedD1.early + ' 次提前偵測。因為週一以週日為基線，整天看起來都偏高。改取前 1、7、14 天的中位數，就有 ' + W.by.memory.merged.early + ' 次。');
    out.push('「突波濾除」來自方案 A：瞬間升高的是突波，緩慢上升的才是事故。');
    return out;
  },
  caveats: [ // 前 7 條也用在評量報告的「限制」
    '「驟降或歸零」這種異常型態（流量或 Queue 降到 0，長時間未恢復）另行測試，尚未納入。目前的結果只計算向上的異常。',
    '全部為模擬資料。它驗證的是方法和評估方式，不是實際系統。',
    '測試案例和規則由同一作者制定，所以對抗測試通過，不等於實際驗證。',
    '合格標準，以及「超過界限 10 分鐘才算事故」，都是本站先訂的，可以修改。對照組的靜態門檻，也是參考常見做法自訂，實際系統的門檻可能不同。',
    '誤報以次數計算。把多次併成一次，次數會變少。所以另外量「告警解除時間」，才看得到告警持續很久的代價。',
    '評估報告的事故案例偏簡單。對抗測試中較難的事故案例尚未併入報告；突升只測試了 Latency。',
    'Queue 的規則一起用在同一個指標上，會互相造成誤報。每個 Queue 只用合適的規則，也許能解決，尚未執行。',
    '基線取前 1、7、14 天同時段的中位數。遇到連假會不準。流量如果永久上移，約 7 天才追得上。劣化很慢、長達數週的，會被當成新的基線。',
    '流量永久上移後，CPU 的規則會持續告警約 7 天。這段時間若發生事故，不會有新的告警。',
    '突波濾除假設突波在一分鐘內升高。真實的回應時間若用 5 分鐘平均計算，突波會被抹平，濾除效果會變弱。',
    '週末的模擬很簡單，整天流量為平日七成。真實的平日和假日差異會更複雜。',
    '模擬裡沒有：資料斷線、服務重啟、同一個原因同時觸發好幾條告警。',
    '頁面產生的 PromQL（Prometheus 的查詢語法）：幾組在模擬資料上用 Prometheus 逐分鐘比過；頁面當場產生的沒有執行過，都沒碰過真實資料。用 sigma 的規則每分鐘要掃 3 天資料，計算量較大；上線滿 3 天才準確。'
  ]
};
window.COPY.limits = window.COPY.caveats.slice(0, 7);
