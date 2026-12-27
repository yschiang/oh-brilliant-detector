/* 這一版自己寫的說明文字。分數一律由參數 S 帶入，不寫死。 */
window.COPY = {
  changed: '第一次：CPU 換成偏離加高度＋撐住與解除（Strategy 5+7）；Queue 分叫人、通知兩層。第二次：換 Latency、CPU 的參數，雜訊大時誤報少很多；代價是解除變慢，七種型態有五種少抓一點。Queue 通知試過放寬，沒採用：約 75–100 分鐘堆滿的，常來不及提早通知（90 分鐘 0/8）。',
  cpuNotes: ['流量永久變高之後，這條規則會亮約 7 天。', '平常水位變了會怎樣，看「分資料型態」那張表。'],
  committeeWhy: function (S, fmt) {
    var f = function (a) { return a.faPer14d.toFixed(1); }, out = [], L = S.cond.level, W = S.cond.weekend;
    out.push('兩個方案不約而同選了同一招：把線放低，但要撐得比突波久才叫。這是最簡單的做法。');
    if (L) {
      out.push('平常水位調高 15%，等於換到一個比較忙的系統。手訂的線在 latency（回應時間）上就失效了：方案 A 每 14 天亂叫 ' + f(L.by.latency.A) + ' 次，方案 B ' + f(L.by.latency.B) + ' 次，新做法 ' + f(L.by.latency.merged) + ' 次。');
      out.push('所以 Memory、Latency 改成只「跟自己平常比」，不用一個一個訂線。CPU 和 Queue 還有固定的線，換系統要重訂。');
      var T = window.Engine.TARGET, most = window.Engine.SCENARIOS.reduce(function (w, m) { return L.by[m.id].merged.faPer14d > L.by[w.id].merged.faPer14d ? m : w; }), weak = window.Engine.SCENARIOS.filter(function (m) { return !L.by[m.id].merged.passLead; });
      if (L.by[most.id].merged.fa) out.push('新做法在這個條件下，誤報最多的是 ' + most.short + '，每 14 天 ' + f(L.by[most.id].merged) + ' 次。');
      if (weak.length) out.push('提早時間也有不如期望的：' + weak.map(function (m) { var v = L.by[m.id].merged.minLead; return m.short + '最慢' + (v > 0 ? '只早 ' : '') + fmt(v); }).join('，') + '，期望是 ' + T.minLead + ' 分鐘。');
    }
    if (W) out.push('週末流量變少時，只跟昨天比會出錯：Memory ' + W.by.memory.mergedD1.n + ' 次事故只有 ' + W.by.memory.mergedD1.early + ' 次提早抓到。因為星期一拿星期日當「平常」，整天看起來都偏高。改成昨天、上週、上上週取中間那個，就有 ' + W.by.memory.merged.early + ' 次。');
    out.push('「排除瞬間跳高」是方案 A 想出來的：一下子跳高的是突波，慢慢爬上來的才是事故。');
    return out;
  },
  caveats: [ // 前 7 條也用在評量報告的「限制」
    '「沒聲音」這種模式（流量或 Queue 掉到 0，很久沒動）還沒有題目，也沒有規則。現在的成績只算往上的異常。',
    '全部是模擬資料。它證明的是方法和算分數的方式，不是你們的系統。',
    '紅隊和規則是同一個作者寫的，所以紅隊是考場，不是證明。',
    '過關線，還有「超過極限 10 分鐘才算事故」，都是我先訂的，可以改。「現在的做法」那條固定門檻，也是照一般習慣訂的，你們實際的線可能不同。',
    '誤報是用次數算的。把很多次併成一次，次數會變好看。所以另外量「解除時間」，才看得到警報亮很久的代價。',
    '評量報告的事故題偏簡單。紅隊比較難的攻擊題還沒併進報告；「直接跳起來」只考了 Latency。',
    'Queue 的規則一起掛在同一個指標上，會互相造成誤報。每個 queue 只掛合適的那幾條，也許能解，還沒做。',
    '「平常」是拿昨天、上週、上上週取中間值。遇到連假會不準。流量如果永久變多，要約 7 天才追得上。壞得很慢、慢到好幾週的，會被當成新的平常。',
    '流量永久變高之後，CPU 的規則會亮約 7 天。這段時間如果真的出事，不會有新的告警。',
    '「排除瞬間跳高」假設突波是一分鐘內跳上去的。真實的回應時間如果用 5 分鐘平均來算，突波會被抹平，這招會變弱。',
    '週末的模擬很簡單，就是整天打七折。真實的平日和假日差異會更複雜。',
    '模擬裡沒有：資料斷線、服務重啟、同一個原因同時觸發好幾條告警。',
    '頁面產生的 PromQL（Prometheus 的查詢語法）只檢查過語法，還沒在真的 Prometheus 上跑過。keep_firing_for 這個設定要比較新的 Prometheus 才有，上線前要確認你們的版本。'
  ]
};
window.COPY.limits = window.COPY.caveats.slice(0, 7);
