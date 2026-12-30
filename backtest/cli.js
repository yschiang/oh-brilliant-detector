#!/usr/bin/env node
/* 真實資料回測 — 命令列。讀檔案、呼叫 core.js、印表、寫結果。沒有相依套件。
 * 整個工具只有這個檔案會連網路，而且只連你用 --prom 打進來的那個網址；沒寫 --prom 就完全不連。 */
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..');
const B = require('./core.js');

const HELP = `
真實資料回測：把 Prometheus 匯出的資料匯入，看規則會告警幾次、事故有沒有提前偵測。
資料不會離開這台電腦。只有寫了 --prom，才會連你打的那個網址。

用法
  node backtest/cli.js --data <檔案> --limit <界限> --out <資料夾> [其他選項]
  node backtest/cli.js --config <設定檔.json> [要蓋過的選項]

一定要給
  --data <檔案>        Prometheus query_range 的 JSON，或 CSV（時間, 數值）。分段匯出的用逗號隔開
  --limit <數字>       界限（OOS）：超過就是真的不正常。--direction low 時可以不給
  --out <資料夾>       結果放哪裡：result.json（留在本機）、summary.md（可攜出）

常用
  --direction high|low 異常方向是哪一邊。預設 high（太高）；low 是「量驟降或歸零」，比較少測過
  --kind <種類>        像哪一種：queue、memory、cpu、latency。不寫，程式會看資料建議
  --quiet-for <分鐘>   只給 low 用：你自己定，連續歸零滿幾分鐘就告警（20 就是第 20 分鐘）。會多一列「你定義的」，
                       和平時的無訊號時間比，列出什麼時候告警、換幾個時間會怎樣。好幾個單位時，全部用同一個數字。
                       不影響候選規則集和實驗的設定
  --quiet-below <數字> 和上面一起用：每分鐘不超過幾筆就算歸零。預設 0，就是一筆都沒有
  --warn <數字>        警戒線（OOC），有就給，會多列一行比較
  --current-thr <數字> --current-for <分鐘>
                       現行設定（靜態門檻）：超過多少、持續幾分鐘。沒給，那一列只是本專案自訂的對照組
  --incidents <檔案>   過去的事故：CSV 或 JSON。noticed 發現的時間（大概就好）；end 恢復正常的時間；
                       start 開始變差的時間。後兩個可以不寫。沒寫時區的，當成 --tz
  --labels <檔案>      人看過的標記：欄位 start、end、label（fine 非事故／problem 有問題）
  --type gauge|counter gauge：當下的數字（預設）；counter：只會往上的累計值，例如 xxx_total
  --pick <點>          細看哪一組：current（基線規則，預設）、previous（基線規則的前一版，只有 Latency）、baseline（靜態門檻）、warn、候選規則集的 A 到 H（第二張表是 R1 到 R8）、
                       三級告警上限的候選 T1 T2 T3、各策略的代表 F1 到 F15
  --menu real          多印一張「照真實事故排」的表。事故 10 件以上會自動印；件數少時，順序多半是運氣
  --with-sim-missed    候選規則集預設不放「模擬裡有事故完全沒有告警」的組。加這個就放回來，並寫漏報幾件
  --expr <PromQL>      你們自己的查詢。給了就多寫一份 rules.yml（裡面有名稱，不可攜出），
                       還有三級候選各一份：rules-conservative.yml、rules-balanced.yml、rules-aggressive.yml
                       （severity 寫 shadow；名字帶著指標種類和級別，可以和現行規則一起載入）
                       有 --quiet-for 的話，你定的那一條另外寫在 rules-custom.yml，也是 shadow
                       過低的規則檔 severity 都是 shadow。用 --match 挑一條的話，規則檔只管那一條
                       rules.yml 固定是基線規則（過低的話，是實驗的設定）。有 --pick 的話，那一組另外寫在 rules-pick.yml，也是 shadow
  --tag <英文字母和數字>  加在規則的名字裡，結尾不能是工具自己用的字（例如 custom、succ、share）。同一個 Prometheus 裡載入兩次同一種指標的輸出時，用它分開，
                       或把幾個指標寫在同一份設定檔
                       要一次好幾條序列時，請用設定檔

資料細節
  --series <編號>      檔案裡有好幾條序列時，要第幾條（從 0 開始）
  --match <k=v,k=v>    或用標籤挑
  --time-col、--value-col <欄名或編號>   CSV 超過兩欄時要寫
  --tz <+08:00>        當地時區。看週末、看半夜，還有沒寫時區的時間，都用它。預設 +08:00
  --gap <分鐘>         缺幾分鐘以內沿用上一個值。預設 5
  --missing-is-zero    沒有資料就是 0 筆（只給筆數用）
  --lookback <分鐘>    事故發現前多久內的告警，算是這件的。預設 queue、latency 360，cpu、memory 1440，low 240
  --base med3|w1|d1    基線跟誰比。預設看天數：21 天以上用三個同時段的中位數，14 天用前 7 天同時段
  --rules <檔案>       用你自己的規則檔，不用 rules/merged.json。數字照原樣用，不換算
  --no-menu            不搜尋候選規則集，也不比各種策略，比較快
  --budgets <1,3,7>    「候選」那張表的三級告警上限：每 14 天最多幾次（保守、平衡、積極）。
                       這份資料的告警和模擬誤報，每個單位平均都要在上限以內；
                       最多的那個單位、最差的情境，都在上限的 3 倍以內
  --no-strategies      不印「各策略在這份資料上的結果」和「三級告警上限的候選」兩張表

直接問 Prometheus（只有這裡會連網路）
  --prom <網址> --query <PromQL> [--days 28] [--step 60]
  要帶登入資訊的話，放在環境變數 BACKTEST_PROM_HEADER，例如 "Authorization: Bearer xxx"

交易量和成功量一起看（異常方向固定是過低）
  --success <檔案>     成功量。--data 給交易量：全部收到的，成功＋失敗。兩份都是每分鐘筆數，或都是 counter。
                       兩條各跑一次過低的規則，再加「成功 ÷ 交易」，並寫出哪一條規則偵測到哪一件事故
                       和 --levels 一起用：全部單位一次看完，一張表寫哪一條規則偵測到哪一件（不寫規則檔）
  --success-expr <PromQL>  成功量的查詢。有 --expr 就要一起給
                       規則檔（全部是 shadow）：rules-1.yml 交易量、rules-2.yml 成功量（實驗的設定）；
                       rules-custom-1.yml、rules-custom-2.yml 是你定的時間；rules-share-3.yml 是成功 ÷ 交易；
                       rules-3.yml 是你給的成功率門檻，有給才寫（以前這一條寫在 rules.yml）
  --min-rate 0.95 --hold 10 --min-requests 20
                       選填，三個一起給：你自己定的成功率門檻、持續幾分鐘、每分鐘至少幾筆，會多一列

例一：Queue，28 天，有事故紀錄
  node backtest/cli.js --data queue.json --kind queue --limit 5000 --warn 4000 \\
    --incidents incidents.csv --out out/queue --expr 'sum(queue_depth{app="x"})'

例二：交易量驟降或歸零，累計值，直接問 Prometheus
  node backtest/cli.js --prom http://prometheus.example:9090 --query 'sum(txn_total)' --days 28 \\
    --type counter --direction low --incidents incidents.csv --out out/txn

例三：交易量和成功量一起看，再定「連續 20 分鐘歸零就告警」
  node backtest/cli.js --data txn.json --success success.json --direction low --quiet-for 20 \\
    --incidents incidents.csv --out out/txn
  好幾個單位：再加 --levels site,subsite,unit --counts

好幾個單位一起看（同一個指標，用標籤切成好幾條序列）
  --levels <粗,…,細>   標籤名稱，由粗到細，例如 site,subsite,unit。最細的兩層各自偵測，再上面只當分組
                       這時 --match 是先留下符合的序列；事故檔要多寫層級的欄位，至少一個
  --limit、--current-thr  可以每個單位一個：u1=500,u2=800（設定檔寫成 { "u1": 500, "u2": 800 }）
                       名稱重複時寫清楚：subsite=a&unit=1=500。* 是沒寫到的全部
  --same-limit         Queue 的量差很多，但每個單位的界限確實相同
  --middle max         不能加的數字（Latency、CPU、Memory），中間層沒有自己的序列時，用每分鐘最高的那個單位代替
  --counts             太低的方向：這些是筆數，中間層可以加起來（成功率、百分比不要加這個）
  --query-middle <PromQL>  中間層自己的查詢。和 --prom 一起用會去抓；和 --expr 一起用會寫進 rules.yml
  --pick               這時只決定 rules-pick.yml 用哪一組（rules.yml 固定是基線規則）：current、A 到 H、P1、P2、T1 到 T3、F1 到 F15。
                       不會列出那一組每一件事故的前置時間；跑完會說怎麼看

設定檔（範例：直接問 Prometheus 用 backtest/config.example.json；已經匯出成檔案用 backtest/config.example-files.json）。欄名和上面一樣，去掉 --。裡面的檔案路徑從設定檔的位置算起。
命令列也有寫的，用命令列的。裡面有你們的名稱，留在本機：
  { "out": "out", "series": [
      { "data": ["q1.json", "q2.json"], "kind": "queue", "limit": 5000, "incidents": "incidents.csv" },
      { "data": "cpu.csv", "kind": "cpu", "limit": 92, "pick": "B" } ] }

設定檔，好幾個單位、已經匯出成檔案（最細層和中間層的檔放在同一個 data，工具看標籤分）：
  { "tz": "+08:00", "levels": ["site", "subsite", "unit"], "incidents": "incidents.csv", "out": "out/first",
    "kind": "cpu", "data": ["unit-4.json", "unit-3.json", "unit-2.json", "unit-1.json",
                            "mid-4.json", "mid-3.json", "mid-2.json", "mid-1.json"],
    "limit": 92, "current-thr": 85, "current-for": 10 }
`.trim();

const FLAGS = ['help', 'missing-is-zero', 'no-menu', 'no-strategies', 'with-sim-missed', 'force', 'same-limit', 'counts'], KEYS = ['config', 'data', 'limit', 'out', 'direction', 'kind', 'warn', 'current-thr', 'current-for', 'menu', 'incidents', 'labels', 'type', 'pick', 'expr', 'series', 'match', 'time-col', 'value-col', 'tz', 'gap', 'lookback', 'base', 'rules', 'prom', 'query', 'days', 'step', 'success', 'min-rate', 'hold', 'min-requests', 'success-expr', 'levels', 'middle', 'query-middle', 'budgets', 'tag', 'quiet-for', 'quiet-below'];
const stop = m => { throw new B.BacktestError(m); };
function argsOf(argv) { const o = {}; for (let i = 0; i < argv.length; i++) { const m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(argv[i]); if (argv[i] === '-h') { o.help = true; continue; } if (!m) stop(`看不懂「${argv[i]}」。選項要用 -- 開頭，用 --help 看說明。`); const k = m[1]; if (FLAGS.includes(k)) { o[k] = true; continue; } if (!KEYS.includes(k)) stop(`沒有 --${k} 這個選項。用 --help 看說明。`); const v = m[2] !== undefined ? m[2] : argv[++i]; if (v === undefined) stop(`--${k} 後面要接一個值。`); o[k] = v; } return o; }
/* 輸出的資料夾。自己一層一層建：Node 的 recursive 在有些寫不進去的路徑上會一直卡住 */
const noWrite = (d, e) => stop(`結果寫不進去：${d}（${e && e.code || '不是資料夾，或沒有權限'}）。請用 --out 換一個可以寫的資料夾。`);
function folder(d, dry) { const todo = []; let p = path.resolve(d); try { while (!fs.existsSync(p)) { todo.unshift(p); const q = path.dirname(p); if (q === p) break; p = q; } if (!fs.statSync(p).isDirectory()) return noWrite(d); fs.accessSync(p, fs.constants.W_OK); if (!dry) todo.forEach(q => fs.mkdirSync(q)); } catch (e) { if (e.friendly) throw e; return noWrite(d, e); } return undefined; }
const save = out => (f, s) => { try { fs.writeFileSync(path.join(out, f), s); } catch (e) { noWrite(out, e); } };
const given = v => v !== undefined && v !== null && v !== '';
const read = (f, what) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return stop(`${what}打不開：${f}（${e.code === 'ENOENT' ? '沒有這個檔案' : e.code}）`); } };
const json = (f, what) => { try { return JSON.parse(read(f, what).replace(/^\uFEFF/, '')); } catch (e) { if (e.friendly) throw e; return stop(`${what}不是正確的 JSON：${f}`); } };
const num = (v, k) => { if (v === undefined || v === null || v === '') return undefined; const n = Number(v); if (!isFinite(n)) stop(`--${k} 要是一個數字，不是「${v}」。`); return n; };
const simTable = () => { const f = path.join(__dirname, 'sim-table.js'); return fs.existsSync(f) ? require(f) : null; }; // 沒有這個檔，「模擬裡」那幾欄就留空

const strategies = c => { const on = ['strategies.js', 'multi.js'].every(f => fs.existsSync(path.join(__dirname, f))), by = on ? require('./strategies.js') : null; if (by) by.budgetsOf(c.budgets); return c['no-menu'] || c['no-strategies'] || !by ? {} : { strategies: by, budgets: c.budgets }; }; // 沒有帶這兩個檔，就只是少兩張表
/* 三級候選各寫一份規則檔，留在本機。不進 result.json。每個檔的名字都不一樣（tag），severity 是 shadow */
const tierRules = (res, f) => { if (res.strategies) Object.defineProperty(res, 'tierRules', { value: res.strategies.tiers.map(t => [t, f(t.code, require('./strategies.js').tagOf(t))]), enumerable: false }); };
/* --pick 選的那一組另外寫一份，不蓋過 rules.yml。severity 也是 shadow */
const pickRules = (res, code, f) => { const id = String(code || '').trim(), P = B.parts; if (P.isAdopted(res, id) || res.refused || !res.promql) return; const q = f(id, P.pickTag(id)); if (q) Object.defineProperty(res, 'pickRules', { value: { head: P.headOf(res, id), q }, enumerable: false }); };
const sfxOf = (res, i) => res.length > 1 ? '-' + (i + 1) : ''; // 好幾條序列時，檔名後面的編號
const ownRules = (res, key, head, q) => Object.defineProperty(res, key, { value: { head, q }, enumerable: false });
const lowFiles = (res, write) => [['customRules', 'rules-custom', '你定義的那一條'], ['shareRules', 'rules-share', '成功 ÷ 交易']].map(([key, file, what]) => { let n = 0; res.forEach((r, i) => { if (!r[key]) return; n++; const { head, q } = r[key]; write(`${file}${sfxOf(res, i)}.yml`, head + q.notes.map(v => '# ' + v + '\n').join('') + q.yaml); }); return n ? `、${file}*.yml（${what}，只記錄用，留在本機）` : ''; }).join('');
const pickFiles = (res, write) => { let n = 0; res.forEach((r, i) => { if (!r.pickRules) return; n++; const { head, q } = r.pickRules; write(`rules-pick${sfxOf(res, i)}.yml`, head + q.notes.map(v => '# ' + v + '\n').join('') + q.yaml); }); return n ? '、rules-pick*.yml（--pick 選的那一組，只記錄用，留在本機；rules.yml 還是基線規則）' : ''; };
const tierFiles = (res, write) => { const p = pickFiles(res, write) + lowFiles(res, write); if (!res.some(r => r.tierRules)) return p; const by = require('./strategies.js'); res.forEach((r, i) => (r.tierRules || []).forEach(([t, q]) => write(`rules-${t.file}${sfxOf(res, i)}.yml`, by.fileHead(t, r.multi) + q.notes.map(n => '# ' + n + '\n').join('') + q.yaml))); return '、rules-conservative／balanced／aggressive*.yml（三級候選，只記錄用，留在本機）' + p; };
/* 跑完最後說的話：rules.yml 是 page 規則；事故檔的時區可能寫錯 */
/* 基線規則那一份的檔名：只有一份叫 rules.yml，好幾份是 rules-1.yml、rules-2.yml（只數有規則的） */
const pageFile = (res, i) => { const l = res.filter(r => r.promql); return l.length > 1 ? `rules-${l.indexOf(res[i]) + 1}.yml` : 'rules.yml'; };
const allNotes = r => [r.promql].concat((r.tierRules || []).map(q => q[1]), [r.pickRules, r.customRules, r.shareRules].map(q => q && q.q)).filter(Boolean).reduce((a, q) => a.concat(q.notes), []);
const lowWords = res => { const P = B.parts, say = [...new Set([].concat(...res.map(allNotes)))], out = []; res.forEach(r => { if (r.noRule) out.push('沒有寫規則檔：' + r.noRule); }); if (res.some(r => r.promql && r.direction === 'low')) out.push('注意：過低的規則檔，severity 都是 shadow（只記錄、不 page）。數字來自模擬，不是建議採用。先影子上線，由人決定。'); [P.PINNOTE, P.PINNED, P.RAWNOTE].forEach(n => { if (say.includes(n)) out.push('注意：' + n); }); if (out.length) console.log(out.join('\n')); };
const lastWords = res => { lowWords(res); const t = res.map((r, i) => { if (!r.promql || !r.promql.yaml.includes('severity: page')) return null; const k = r.strategies && r.strategies.tiers.find(q => q.keep); return [pageFile(res, i), k ? `rules-${k.file}${sfxOf(res, i)}.yml` : '']; }).filter(Boolean), same = t.filter(q => q[1]), rest = t.filter(q => !q[1]); if (t.length) console.log(`注意：${t.map(q => q[0]).join('、')} 是 page 規則，照這樣載入就會叫人。先影子上線的話，` + (!same.length ? '要自己改：' : t.length === 1 ? `用 ${same[0][1]}：這次它就是同一組規則，severity 已經寫成 shadow。或者自己改：` : `每一份要換的不一樣：${same.map(q => `${q[0]} 換成 ${q[1]}`).join('，')}（同一組規則，severity 已經寫成 shadow）${rest.length ? `；${rest.map(q => q[0]).join('、')} 沒有同一組的，要自己改` : ''}。自己改的話：`) + '每一條 labels 裡的 severity，和 ALERTS{…} 裡面的 severity，都改成 shadow。'); const w = res.map(r => r.multi ? multi().clockOf(r) : B.parts.clockOf(r)).filter(Boolean); if (w.length) console.log(w.map(c => '提醒：' + c.text).join('\n') + '\n可攜出的只有這一句：' + w[0].safe); };
const parseOne = (texts, po) => { try { return B.parseMany(texts, po); } catch (e) { if (e.friendly && /條序列，請指定/.test(e.message)) { const g = multi().guessLevels(multi().peek(texts)); e.message += g.length ? `\n要全部一起看，請加 --levels ${g.join(',')}（由粗到細，順序請自己確認）。` : ''; } throw e; } };

/* ---------- 只有這裡會連網路 ---------- */
function get(url, headers) { return new Promise((ok, no) => { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) return no(new B.BacktestError('--prom 要是 http:// 或 https:// 開頭的網址。')); // 不跟著轉址：只連打進來的那個網址
  require(u.protocol === 'https:' ? 'https' : 'http').get(u, { headers, timeout: 120000 }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { const s = Buffer.concat(c).toString('utf8'); if (r.statusCode === 200 || /^\s*\{/.test(s)) ok(s); else no(new B.BacktestError(`Prometheus 回了 HTTP ${r.statusCode}。` + (r.statusCode === 401 || r.statusCode === 403 ? '沒有權限，請設定 BACKTEST_PROM_HEADER。' : r.statusCode >= 300 && r.statusCode < 400 ? '它要轉到別的網址，這個工具不跟過去。請直接給正確的網址。' : '請檢查網址。'))); }); }).on('timeout', function () { this.destroy(new Error('等太久')); }).on('error', e => no(new B.BacktestError(`連不上 Prometheus：${e.code || e.message}`))); }); }
async function fetchProm(c) {
  if (!c.query) stop('用 --prom 要一起給 --query。'); let base; try { base = new URL(c.prom); } catch (e) { stop('--prom 的網址看不懂。'); } const days = num(c.days, 'days') || 28, step = num(c.step, 'step') || 60, end = Math.floor(Date.now() / 60000) * 60, start = end - days * 86400, out = [], chunk = 7 * 86400 * Math.min(1, step / 60), h = {};
  if (process.env.BACKTEST_PROM_HEADER) { const m = /^([^:]+):\s*([\s\S]+)$/.exec(process.env.BACKTEST_PROM_HEADER); if (!m) stop('BACKTEST_PROM_HEADER 要寫成「名稱: 值」。'); h[m[1].trim()] = m[2].trim(); }
  for (let a = start; a < end; a += chunk) { const u = base.origin + base.pathname.replace(/\/$/, '') + '/api/v1/query_range?' + new URLSearchParams({ query: c.query, start: a, end: Math.min(end, a + chunk) - (a + chunk < end ? step : 0), step }); const s = await get(u, h); let j; try { j = JSON.parse(s); } catch (e) { stop('Prometheus 回的不是 JSON，請檢查網址。'); } if (j.data && Array.isArray(j.data.result) && !j.data.result.length) continue; out.push(s); } // 一次最多 11,000 點，所以每 7 天問一次。沒有資料的那一段跳過，會變成缺口
  if (!out.length) stop('Prometheus 回了 0 條序列。請檢查查詢和時間範圍。'); return out;
}

const matchOf = c => c.match ? typeof c.match === 'object' ? c.match : Object.fromEntries(c.match.split(',').map(p => { const i = p.indexOf('='); if (i < 1) stop('--match 要寫成 名稱=值。'); return [p.slice(0, i).trim(), p.slice(i + 1).trim().replace(/^"|"$/g, '')]; })) : undefined;
async function one(c, dir, tag) { // tag：好幾條序列時，每一條的規則檔名字要不一樣
  const at = f => path.resolve(dir, f), list = v => (Array.isArray(v) ? v : String(v).split(',')).map(f => read(at(f.trim()), '資料檔')); if (!c.data && !c.prom) stop('沒有資料。請用 --data 給檔案，或用 --prom 給網址。用 --help 看說明。'); if (c.data && c.prom) stop('--data 和 --prom 只能選一個。');
  const match = matchOf(c); if (c.limit && typeof c.limit === 'object') stop('界限寫成對照表的話，要一起給 levels（層級的標籤名稱）。'); if (given(c['success-expr']) && !c.success) stop('--success-expr 要和 --success 一起用。'); if (c.success && (c.expr || c.query) && !given(c['success-expr'])) stop('成功率要兩段 PromQL：總數（--expr）和成功數（--success-expr）。'); ['middle', 'query-middle', 'same-limit', 'counts'].forEach(k => { if (c[k]) stop(`--${k} 要和 --levels 一起用。`); });
  const po = { index: num(c.series, 'series'), match, timeCol: c['time-col'], valueCol: c['value-col'], tz: c.tz }, no = { type: c.type, tz: c.tz, gapMin: num(c.gap, 'gap'), missingIsZero: !!c['missing-is-zero'] };
  const E = require('../site/engine.js'); require('../site/extra.js');
  const rec = (f, what) => f ? Array.isArray(f) ? f : read(at(f), what) : null, chosen = match || po.index !== undefined, src = c.prom ? await fetchProm(c) : list(c.data), cut = chosen && src.length > 1 ? multi().filesFor(src, po) : { texts: src, skipped: 0 }, line = parseOne(cut.texts, po), series = B.normalise(line, no), mine = chosen && c.incidents && Object.keys(line.labels).length ? multi().oneUnit(rec(c.incidents, '事故檔'), line.labels, c.tz) : null;
  const o = { ...strategies(c), limit: num(c.limit, 'limit'), warn: num(c.warn, 'warn'), direction: c.direction, kind: c.kind, base: c.base, lookbackMin: num(c.lookback, 'lookback'), menu: c['no-menu'] ? false : c.menu, simMissed: !!c['with-sim-missed'], force: c.force, quietFor: num(c['quiet-for'], 'quiet-for'), quietBelow: num(c['quiet-below'], 'quiet-below'), incidents: mine && mine.other ? mine.list : B.parseIncidents(rec(c.incidents, '事故檔'), c.tz), labels: B.parseLabels(rec(c.labels, '標記檔'), c.tz) };
  if (given(c['current-thr']) || given(c['current-for'])) o.currentAlert = { thr: num(c['current-thr'], 'current-thr'), forMin: num(c['current-for'], 'current-for') }; if (given(c.menu) && c.menu !== 'real') stop('--menu 後面只能接 real。不要候選規則集請用 --no-menu。');
  const X0 = c.expr || c.query, others = (texts, own) => { const key = l => JSON.stringify(Object.entries(l || {}).sort()); return multi().peek(texts).filter(l => key(l) !== key(own)); }, pinOf = (ln, texts) => chosen && Object.keys(ln.labels).length ? { labels: ln.labels, all: others(texts, ln.labels) } : undefined, pin = X0 ? pinOf(line, cut.texts) : undefined, why = (x, p) => { if (!p) return null; try { B.parts.pinTo(String(x).trim(), p); return null; } catch (e) { if (e.friendly) return e.message; throw e; } }, stopRules = (r, m) => { if (m) Object.defineProperty(r, 'noRule', { value: m, enumerable: false }); }, extra = r => { if (mine && mine.other) r.notes.push(multi().otherNote(mine.other)); if (cut.skipped) r.notes.push(multi().skipNote(cut.skipped)); }, custom = (r, x, t, p) => { if (x && r.custom) ownRules(r, 'customRules', B.parts.customHead, B.promql(r, B.pick(r, 'custom').rules, x, { pin: p, tag: t + 'Custom', severity: 'shadow' })); };
  let res;
  if (c.success) { const files = list(c.success), three = ['min-rate', 'hold', 'min-requests'], sLine = B.parseLike(files, line, { tz: c.tz }), p = three.some(k => given(c[k])) ? { r: num(c['min-rate'], 'min-rate'), F: num(c.hold, 'hold'), m: num(c['min-requests'], 'min-requests') } : null; if (o.menu !== false) o.sim = simTable(); if (c.rules) o.rules = json(at(c.rules), '規則檔');
    const l = B.analysePair(E, series, B.normalise(sLine, no), p, o), Y = c['success-expr'], sPin = X0 && chosen ? pinOf(sLine, files) || pin : undefined, stopped = X0 ? why(X0, pin) || why(Y, sPin) : null, X = stopped ? null : X0; l.forEach(extra); stopRules(l[0], stopped);
    if (X) l.forEach((r, i) => { if (r.refused) return; const q = i === 1 ? Y : X, t = tag + (i === 1 ? 'Succ' : ''), has = r.sets.some(s => s.id === 'success'), id = i < 2 ? r.sets.some(s => s.id === 'current') ? 'current' : 'suggest' : has ? 'success' : null, p1 = i === 1 ? sPin : pin; if (id) r.promql = B.promql(r, B.pick(r, id).rules, q, { success: Y, tag: t, pin: p1, successPin: sPin }); custom(r, q, t, p1); if (i === 2) ownRules(r, 'shareRules', B.parts.shareHead, B.promql(r, B.pick(r, 'share').rules, X, { success: Y, tag: tag + 'Share', severity: 'shadow', pin, successPin: sPin })); if (pairPick(l, c.pick)[i]) pickRules(r, c.pick, (k, w) => { const z = B.pick(r, k); return z && B.promql(r, z.rules, q, { success: Y, tag: t + w, severity: 'shadow', pin: p1, successPin: sPin }); }); });
    return l;
  } else {
    o.merged = json(path.join(ROOT, 'rules/merged.json'), '規則檔'); o.previous = json(path.join(ROOT, `rules/merged-${B.PREVIOUS}.json`), '基線規則的前一版'); o.baseline = json(path.join(ROOT, 'rules/baseline-static.json'), '規則檔'); if (c.rules) o.rules = json(at(c.rules), '規則檔');
    if (o.menu !== false) o.sim = simTable();
    res = B.analyse(E, series, o);
  }
  const stopped = X0 ? why(X0, pin) : null, X = stopped ? null : X0; stopRules(res, stopped); extra(res); if (!res.refused) custom(res, X, tag, pin);
  if (X) { const p = res.refused ? null : B.pick(res, res.sets.some(s => s.id === 'current') ? 'current' : res.sets.some(s => s.id === 'suggest') ? 'suggest' : 'success'); if (p) res.promql = B.promql(res, p.rules, X, { tag, pin }); tierRules(res, (code, t) => B.promql(res, B.pick(res, code).rules, X, { tag: tag + t, severity: 'shadow', pin })); pickRules(res, c.pick, (id, t) => { const w = B.pick(res, id); return w && B.promql(res, w.rules, X, { tag: tag + t, severity: 'shadow', pin }); }); }
  return res;
}

/* 交易量、成功量、成功 ÷ 交易三份結果裡，--pick 的代號只套到有那一組的 */
const pairPick = (l, id) => { if (l[0].multi && given(id)) stop('好幾個單位一起看交易量和成功量時，還不支援 --pick。'); if (!given(id)) return l.map(() => undefined); const has = r => { if (r.refused) return false; try { return !!B.pick(r, id); } catch (e) { if (!e.friendly) throw e; return false; } }, on = l.map(has); if (!on.some(Boolean)) B.pick(l.find(r => !r.refused), id); return on.map(v => v ? id : undefined); };

/* 好幾個單位一起看。算法在 multi.js，要用到才載入 */
const multi = () => require('./multi.js');
async function several(c, dir, tag) {
  const at = f => path.resolve(dir, f), list = v => (Array.isArray(v) ? v : String(v).split(',')).map(f => read(at(f.trim()), '資料檔')), M = multi(); if (!c.data && !c.prom) stop('沒有資料。請用 --data 給檔案，或用 --prom 給網址。用 --help 看說明。'); if (c.data && c.prom) stop('--data 和 --prom 只能選一個。');
  ['rules', 'series'].forEach(k => { if (given(c[k])) stop(`好幾個單位一起看時，還不支援 --${k}。`); }); if (given(c.menu)) stop('好幾個單位一起看時，沒有「照真實事故排」的表，改看兩種選擇準則並排的那張。請拿掉 --menu。');
  const E = require('../site/engine.js'); require('../site/extra.js'); const texts = c.prom ? (await fetchProm(c)).concat(c['query-middle'] ? await fetchProm(Object.assign({}, c, { query: c['query-middle'] })) : []) : list(c.data), rec = (f, what) => f ? Array.isArray(f) ? f : read(at(f), what) : null;
  const o = { ...strategies(c), levels: c.levels, match: matchOf(c), timeCol: c['time-col'], valueCol: c['value-col'], tz: c.tz, type: c.type, gapMin: num(c.gap, 'gap'), missingIsZero: !!c['missing-is-zero'], limit: c.limit, warn: c.warn, direction: c.direction, kind: c.kind, base: c.base, lookbackMin: num(c.lookback, 'lookback'), menu: !c['no-menu'], simMissed: !!c['with-sim-missed'], force: c.force, quietFor: num(c['quiet-for'], 'quiet-for'), quietBelow: num(c['quiet-below'], 'quiet-below'), middle: c.middle, sameLimit: !!c['same-limit'], counts: !!c.counts, incidents: rec(c.incidents, '事故檔'), labels: rec(c.labels, '標記檔'), merged: json(path.join(ROOT, 'rules/merged.json'), '規則檔'), previous: json(path.join(ROOT, `rules/merged-${B.PREVIOUS}.json`), '基線規則的前一版'), baseline: json(path.join(ROOT, 'rules/baseline-static.json'), '規則檔'), sim: c['no-menu'] ? null : simTable() };
  if (given(c['current-thr']) || given(c['current-for'])) o.currentAlert = { thr: c['current-thr'], forMin: num(c['current-for'], 'current-for') };
  if (c.success) { if (c['no-menu']) o.menu = false; const three = ['min-rate', 'hold', 'min-requests'], p = three.some(k => given(c[k])) ? { r: num(c['min-rate'], 'min-rate'), F: num(c.hold, 'hold'), m: num(c['min-requests'], 'min-requests') } : null, l = M.analysePair(E, texts, list(c.success), p, o); if (c.expr || c.query) l[0].notes.push({ id: 'noRules' }); return l; }
  const res = M.analyse(E, texts, o); if (c.expr || c.query) { if (res.kind === 'volume') res.notes.push({ id: 'noRules' }); else res.promql = M.promql(res, c.expr || c.query, { middle: c['query-middle'], tag }); tierRules(res, (pick, t) => M.promql(res, c.expr || c.query, { middle: c['query-middle'], pick, tag: tag + t, severity: 'shadow' })); pickRules(res, c.pick, (pick, t) => M.promql(res, c.expr || c.query, { middle: c['query-middle'], pick, tag: tag + t, severity: 'shadow' })); } return res;
}

/* 設定檔 → 一條或好幾條線的選項。命令列有寫的，蓋過設定檔（每一條線都蓋） */
const FILES = ['data', 'incidents', 'labels', 'rules', 'success'];
function fromConfig(a) {
  const j = json(a.config, '設定檔'), dir = path.dirname(path.resolve(a.config)), { series, ...top } = j && typeof j === 'object' && !Array.isArray(j) ? j : stop('設定檔要是一個 { … } 物件。'), many = Array.isArray(series), items = many ? series : [j]; if (!items.length || items.some(s => !s || typeof s !== 'object')) stop('設定檔的 series 要是一串 { … }，至少一個。');
  const know = k => k === 'note' || (k !== 'config' && k !== 'help' && (KEYS.includes(k) || FLAGS.includes(k))), check = (o, where) => Object.keys(o).forEach(k => { if (!know(k)) stop(`設定檔${where}有不認得的欄位「${k}」。欄名和 --help 裡的選項一樣，去掉前面的 --。`); if (FLAGS.includes(k) && typeof o[k] !== 'boolean') stop(`設定檔${where}的「${k}」只能寫 true 或 false，不加引號。`); });
  check(many ? top : j, ''); if (many) series.forEach((s, i) => { check(s, `第 ${i + 1} 條序列`); if (s.out !== undefined) stop('設定檔的 out 只能寫在最外層，全部的序列放同一個資料夾。'); });
  const { config, out, ...flags } = a; FILES.forEach(k => { if (typeof flags[k] === 'string') flags[k] = flags[k].split(',').map(f => path.resolve(f.trim())).join(','); }); // 命令列的路徑從現在的資料夾算，設定檔的從設定檔的位置算
  const list = items.map(s => { const o = Object.assign({}, many ? top : {}, s); if (flags.data) { delete o.prom; delete o.query; delete o.days; } if (flags.prom) delete o.data; return Object.assign(o, flags); });
  return { list, dir, out: out || (j.out && path.resolve(dir, j.out)) };
}
/* 好幾個單位一起看時，--pick 不多印每件的前置時間。說清楚，也說怎麼看 */
const PICKSAY = (res, asked) => { const l = [...new Set(asked.filter((p, i) => p && res[i].multi && !res[i].refused && !B.parts.isAdopted(res[i], String(p).trim())).map(p => String(p).trim().toUpperCase()))]; if (l.length) console.log(`注意：好幾個單位一起看時，不會列出 --pick ${l.join('、')} 每一件事故的前置時間；每一件的那張表，是基線規則和靜態門檻的。要看的話，用 --match 挑一個單位、不寫 --levels，再跑一次。那時候選會重新挑，同一個代號可能是另一組，P1、P2 也沒有：先找「規則」那一欄寫得一樣的，再用它的代號加 --pick。不一定找得到。`); };
function finishSeveral(res, picks, out) {
  const asked = picks, M = multi(), nm = i => String.fromCharCode(65 + i), one = res.length === 1; picks = picks.map((p, i) => res[i].multi || res[i].refused ? undefined : p); res.forEach((r, i) => console.log(r.multi ? M.render(r, { inside: true, name: one ? '' : nm(i), maxAlerts: 20 }) : B.render(r, { inside: true, name: nm(i), pick: picks[i], maxAlerts: 20 })));
  const sum = M.summary(res, picks), write = save(out); folder(out); write('result.json', JSON.stringify({ warning: '這份有標籤、當地時間和原本的門檻，留在本機。可攜出的只有 summary.md。', series: res.map((r, i) => Object.assign({ name: nm(i) }, r.multi ? M.toJson(r) : r)), summary: sum.data }) + '\n'); write('summary.md', sum.markdown);
  const y = res.map((r, i) => r.promql ? `# 序列 ${nm(i)}\n` + B.parts.pageHead(r, sfxOf(res, i)) + r.promql.notes.map(n => '# ' + n + '\n').join('') + r.promql.yaml : '').filter(Boolean); y.forEach((s, i) => write(y.length > 1 ? `rules-${i + 1}.yml` : 'rules.yml', s)); const tiers = tierFiles(res, write); if (res.some(r => r.multi && r.notes.some(n => n.id === 'noRules'))) console.log('「太低」的規則，好幾個單位一起看時還不會寫成 rules.yml。\n');
  res.forEach((r, i) => { if (r.multi && r.promql && r.promql.noLimit.length) console.log(`注意：${one ? '' : `序列 ${nm(i)}，`}rules.yml 裡沒有界限、線上不會被偵測的，有 ${r.promql.noLimit.length} 個：${r.promql.noLimit.join('；')}。請補上 ${r.promql.ns}:limit。\n`); });
  console.log(`寫好了：${path.join(out, 'summary.md')}（可攜出）、${path.join(out, 'result.json')}（留在本機）` + (y.length ? `、rules${y.length > 1 ? '-*' : ''}.yml（有你們的查詢和名稱，留在本機）` : '') + tiers); PICKSAY(res, asked); lastWords(res);
}
async function main() {
  const a = argsOf(process.argv.slice(2)); if (a.help || process.argv.length < 3) { console.log(HELP); return; }
  let list = [a], dir = process.cwd(), out = a.out;
  if (a.config) ({ list, dir, out } = fromConfig(a));
  if (!out) stop('請用 --out 指定結果要放哪個資料夾。');
  if (typeof out !== 'string') stop('--out 要是一個資料夾的路徑。'); folder(out, true); const tags = list.map(c => B.parts.userTag(c.tag)); // 先檢查，不要算完才發現寫不進去
  const res = [], picks0 = []; for (let i = 0; i < list.length; i++) { try { const got = await (given(list[i].levels) ? several : one)(list[i], dir, tags[i] + (list.length > 1 ? 'S' + (i + 1) : '')); if (Array.isArray(got)) { res.push(...got); picks0.push(...pairPick(got, list[i].pick)); } else { res.push(got); picks0.push(list[i].pick); } } catch (e) { if (list.length > 1 && e.friendly) e.message = `第 ${i + 1} 條序列：` + e.message; throw e; } }
  if (res.some(r => r.multi)) return finishSeveral(res, picks0, out);
  const picks = picks0; res.forEach((r, i) => { console.log(B.render(r, { inside: true, name: String.fromCharCode(65 + i), pick: r.refused ? undefined : picks[i], maxAlerts: 20 })); });
  const sum = B.summary(res, picks.map((p, i) => res[i].refused ? undefined : p)); folder(out);
  const write = save(out); write('result.json', JSON.stringify({ warning: '這份有當地時間和原本的門檻，留在本機。可攜出的只有 summary.md。', series: res.map((r, i) => Object.assign({ name: String.fromCharCode(65 + i), detail: r.refused ? null : B.pick(r, picks[i] || (r.sets.find(s => s.id === 'current') || r.sets.find(s => s.id === 'suggest') || r.sets[0]).id) }, r)), summary: sum.data }, null, 1) + '\n'); write('summary.md', sum.markdown);
  const y = res.map((r, i) => r.promql ? `# 序列 ${String.fromCharCode(65 + i)}\n` + B.parts.pageHead(r, sfxOf(res, i)) + r.promql.notes.map(n => '# ' + n).join('\n') + (r.promql.notes.length ? '\n' : '') + r.promql.yaml : '').filter(Boolean); y.forEach((s, i) => write(y.length > 1 ? `rules-${i + 1}.yml` : 'rules.yml', s)); const tiers = tierFiles(res, write);
  console.log(`寫好了：${path.join(out, 'summary.md')}（可攜出）、${path.join(out, 'result.json')}（留在本機）` + (y.length ? `、rules${y.length > 1 ? '-*' : ''}.yml（有你們的查詢，留在本機）` : '') + tiers); lastWords(res);
}
main().catch(e => { if (e && e.friendly) console.error('無法計算：' + e.message); else { console.error('程式發生錯誤，不是資料格式的問題：' + (e && e.message)); if (process.env.BACKTEST_DEBUG) console.error(e.stack); else console.error('想看細節，加上環境變數 BACKTEST_DEBUG=1 再跑一次。'); } let safe = null; try { safe = multi().safeError(e); } catch (_) { /* 沒有帶 multi.js */ } console.error('上面的訊息可能含有內部名稱，請留在本機。' + (safe ? '\n可攜出的只有這一句：' + safe : '')); process.exitCode = 1; });
