/**
 * 開頁必要檔載入失敗的自動重載（index.html 內嵌；建置時由 scripts/boot-guard-html.ts 縮小後放進 <!--fcb-boot-guard-->）。
 *
 * 為什麼要內嵌：chunk-reload.ts 裝在主程式裡，主程式或它靜態引用的檔抓不到時根本沒裝上，頁面會一直停在開頁骨架。
 * 只聽 module script 的 error：瀏覽器只在主程式或靜態依賴抓不到時發，程式跑起來後不會再發，所以不需要逾時判斷。
 * - 自動重載最多 3 次（等 5、10、20 秒），次數存 `fcb:boot-reload`（次數,最後時間,上次是不是手動），10 分鐘過期；
 *   第一次 render 成功後由 main.tsx 清掉。讀寫不到 sessionStorage 就不自動重載，只出按鈕。
 * - 重載前一刻才寫次數與 `fcb:chunk-reload-at`。頁面開起來後的自動重載（`fcb:chunk-reloads`，10 分鐘內）與這裡合計最多 3 次。
 * - 重載前只重抓記到的失敗檔一次（WebKit 會把失敗結果帶過重載，同 refresh-reload.ts），並還原進站原網址
 *   （head 的 liff.state 段會改寫網址並設旗標，不還原的話重載後旗標消失）。
 * - 離線（或重抓全部連不上）：有 Service Worker 就重載（第一次不等），由現有 offline.html 接手；沒有就留在本頁出按鈕，連上後 2 秒自動重載。都計入 3 次。
 * - 畫面沿用原本的樣子（站長 2026-12-28「用原本的樣子」）：等待＝route-loading.ts 的 .status-hint，改那裡時同步這裡。
 * - 失敗＝與 update-prompt-fx.ts 同一條金色提示列（圖示、環繞光點、「重新載入」＋「稍後」）。樣式、圖示與星芒由
 *   scripts/boot-guard-html.ts 建置時從 update-prompt-fx.ts 帶進來（下面三個 __BAR_…__），改外觀只改那一支。
 *   取代：原本另寫一份靜態樣式，沒有「稍後」與環繞光點（站長 2026-12-29「幫我統一」）。
 *   window.__fcbBar 給 reload-safety.ts 用：特效檔載不到時由它套上同一個外觀。
 * - 「稍後」只收起提示列，滿 30 秒頁面仍沒開起來才再出現（期間重抓失敗也不提早）；自動重載不受影響。30 秒比最長的自動等待（20 秒）長，
 *   不會才收起又跳出來，也不會讓人在空畫面等太久。
 * 測試：src/app/boot-guard.test.ts。
 */
(function () {
  var AT = 'fcb:chunk-reload-at', KEY = 'fcb:boot-reload', WAIT = [5000, 10000, 20000], BACK = 2000, EXPIRE = 600000, SNOOZE = 30000;
  var first = location.href, failed = [], seen = false, busy = false, run = 0, timer = 0, nap = 0, on = false, n = 0, miss = false;
  function asset(u) { try { var x = new URL(u, first); return x.origin === location.origin && /^\/assets\/[\w.-]+\.(js|css)$/.test(x.pathname) ? x.href : ''; } catch (_) { return ''; } }
  function shell() { return document.querySelector('[data-boot-shell]'); }
  /* 次數,最後一次時間,上次是不是使用者自己按的。讀寫不到會丟錯，由呼叫端改出按鈕。 */
  function read() { var a = (sessionStorage.getItem(KEY) || '').split(','), n = +a[0] || 0, t = +a[1] || 0; return { n: Date.now() - t < EXPIRE ? n : 0, t: t, m: a[2] === '1' }; }
  function used() { return (sessionStorage.getItem('fcb:chunk-reloads') || '').split(',').filter(function (t) { return Date.now() - t < 600000; }).length; }
  /* 把提示列（裡面要有 data-sw-reload-title／now／later，標題與按鈕沿用同一個節點）套成 update-prompt-fx.ts 的外觀。先放進頁面再呼叫。樣式每條各一份（id 為 css-＋提示列 id），互不覆蓋。
     CSS 裡 & ＝這條提示列的選擇器，[n] ＝右上角位置（隨尺寸變）再加 n 的百分比；算法同 computeOrbit。 */
  function dress(d) {
    var row = document.createElement('div'), id = 'css-' + d.id, css = document.getElementById(id), w = 0, h = 0;
    function paint(ec) { css.textContent = __BAR_CSS__.replace(/&/g, '#' + d.id + '.sw-reload-fx').replace(/\[([-\d.]+)\]/g, function (_, n) { return (ec + +n).toFixed(2); }); }
    function lay() {
      var W = d.offsetWidth || 328, H = d.offsetHeight || 60, a = W - 33, b = H - 33; if (!d.parentNode || (W === w && H === h)) return; /* 已移除的不得改寫同 id 的樣式 */ w = W; h = H;
      d.querySelectorAll('rect').forEach(function (r) { r.setAttribute('width', W - 1); r.setAttribute('height', H - 1); });
      paint(100 * (a + 4 * Math.PI) / (2 * (a + b) + 32 * Math.PI));
    }
    if (!css) { css = document.createElement('style'); css.id = id; document.head.appendChild(css); }
    row.className = 'row'; row.innerHTML = '<span class="ico" aria-hidden="true">' + __BAR_ICON__ + '</span>';
    [['title', 't1'], ['now', 'go'], ['later', 'later']].forEach(function (k) { var e = d.querySelector('[data-sw-reload-' + k[0] + ']'); if (e) { e.className = k[1]; e.removeAttribute('style'); row.appendChild(e); } });
    d.innerHTML = '<svg class="orbit" aria-hidden="true">' + ['base', 'tail', 'mid', 'head'].map(function (c) { return '<rect class="' + c + '" x=".5" y=".5" rx="16" pathLength="100"/>'; }).join('') + '</svg><span class="burst" aria-hidden="true">' + __BAR_FLARE__ + '</span>';
    d.appendChild(row); d.style.cssText = ''; d.className = 'sw-reload-fx';
    paint(40); lay(); if (window.ResizeObserver) new ResizeObserver(lay).observe(d);
  }
  window.__fcbBar = dress;
  /* 等待：沿用換頁載入提示（route-loading.ts #status-hint）。失敗：底部「載入失敗｜重新載入｜稍後」提示列。 */
  function show(bar) {
    var o = document.getElementById('boot-fail'), d = document.createElement('div'); if (o) o.remove(); if (!shell()) return;
    var zh = true; try { zh = /^zh/i.test(localStorage.getItem('toosterx:locale') || navigator.language || 'zh'); } catch (_) {}
    d.id = 'boot-fail';
    if (!bar) { d.className = 'legacy-ui'; d.innerHTML = '<div class="status-hint show" style="display:inline-flex" role="status"><span class="status-hint__spinner" aria-hidden="true"></span><span class="status-hint__text">' + (zh ? '正在重新載入...' : 'Reloading...') + '</span></div>'; document.body.appendChild(d); return; }
    d.setAttribute('role', 'alert');
    d.innerHTML = '<div data-sw-reload-title>' + (zh ? '載入失敗' : 'Failed to load') + '</div><button type="button" data-sw-reload-now>' + (zh ? '重新載入' : 'Reload') + '</button><button type="button" data-sw-reload-later>' + (zh ? '稍後' : 'Later') + '</button>';
    var b = d.querySelectorAll('button');
    b[0].disabled = busy; /* 「稍後」時間到剛好在重抓：維持停用，重抓結束由 button() 換成可按 */
    b[0].onclick = function () { if (busy) return; busy = true; b[0].disabled = true; clearTimeout(timer); refresh(manual); };
    b[1].onclick = function () { d.remove(); nap = setTimeout(function () { nap = 0; show(1); }, SNOOZE); };
    document.body.appendChild(d); try { dress(d); } catch (_) {}
  }
  function button() { busy = false; if (!nap) show(1); if (miss) back(); }
  function back() { miss = false; clearTimeout(timer); timer = setTimeout(function () { refresh(auto); }, BACK); }
  function go() { if (!shell()) return; if (location.href !== first) { try { history.replaceState(history.state, '', first); } catch (_) {} } location.reload(); }
  function manual(got, dead) { if (!got && (navigator.onLine === false || (dead && !sw()))) return button(); try { var s = read(); sessionStorage.setItem(KEY, s.n + ',' + s.t + ',1'); } catch (_) {} go(); }
  /* 離線又沒有 Service Worker（重載會落到瀏覽器錯誤頁）。有的話重載會看到現有的 offline.html。 */
  function sw() { var w = navigator.serviceWorker; return !!(w && w.controller); }
  function stranded() { return navigator.onLine === false && !sw(); }
  function offline() {
    on = true; button();
  }
  /* 一開始就聽：第一次重抓途中恢復連線也不能漏。只有停在本頁（on）時才由它排重載。 */
  window.addEventListener('online', function () { if (busy) miss = true; else if (on && shell()) back(); });
  /* dead＝重抓全部連不上；mute＝等到最後都沒有任何回應（連上 Wi-Fi 但沒有網路時 onLine 仍是 true）。
     mute 時只有自動會留在本頁；使用者自己按的照樣重載，否則網路慢的人按了永遠沒反應。次數取失敗當下與現在的較大值：
     等待中頁面被凍結很久不會歸零，從返回快取回來也不會蓋掉別頁累積的次數。 */
  function auto(got, dead, mute) {
    if (!shell()) return;
    try {
      if (stranded() || ((dead || mute) && !sw())) return offline();
      n = Math.max(n, read().n); if (n + used() >= WAIT.length) return button();
      sessionStorage.setItem(KEY, (n + 1) + ',' + Date.now() + ',0'); sessionStorage.setItem(AT, String(Date.now()));
    } catch (_) { return button(); }
    go();
  }
  /* 等內容下載完才算抓好（只等到標頭就重載會中斷下載）；整批最多 3 秒；自動而且沒有 Service Worker 時，完全沒回應就留在本頁多等，最多 15 秒。重抓期間按鈕不作用。 */
  function refresh(next) {
    if (!shell()) return; busy = true;
    var id = ++run, left = failed.length, t = setTimeout(late, 3000), got = false, head = false, more = 4;
    function late() { if (id === run && next === auto && !head && !sw() && more--) t = setTimeout(late, 3000); else end(); }
    function end() { clearTimeout(t); if (id !== run) return; run++; next(got, !left && !got, !head); }
    function one() { if (!--left) end(); }
    failed.forEach(function (u) { fetch(u, { cache: 'reload' }).then(function (x) { head = true; return x.blob(); }).then(function () { got = true; one(); }, one); });
  }
  function fail() {
    if (!shell()) return;
    var s; try { s = read(); if (s.m) { sessionStorage.setItem(KEY, s.n + ',' + s.t + ',0'); return button(); } sessionStorage.setItem(KEY, s.n + ',' + s.t + ',0'); } catch (_) { return button(); }
    n = s.n;
    if (stranded()) return offline();
    try { if (s.n + used() >= WAIT.length) return button(); } catch (_) { return button(); }
    if (s.n) show(0);
    timer = setTimeout(function () { if (shell()) refresh(auto); }, navigator.onLine === false && !s.n ? 0 : WAIT[s.n]);
  }
  document.addEventListener('error', function (e) {
    var t = e.target, h; if (!t) return;
    if (t.tagName === 'LINK') { h = asset(t.href); if (h && failed.indexOf(h) < 0 && failed.length < 60) failed.push(h); return; }
    if (t.tagName !== 'SCRIPT' || t.type !== 'module' || seen || !(h = asset(t.src))) return;
    seen = true; if (failed.indexOf(h) < 0) failed.push(h);
    /* 舊 Safari 不支援 modulepreload：不知道是哪個靜態依賴壞，全部重抓。 */
    var l = document.createElement('link').relList; if (!(l && l.supports && l.supports('modulepreload'))) document.querySelectorAll('link[rel=modulepreload]').forEach(function (k) { var u = asset(k.href); if (u && failed.indexOf(u) < 0) failed.push(u); });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fail); else fail();
  }, true);
  window.addEventListener('pagehide', function () { clearTimeout(timer); clearTimeout(nap); nap = 0; run++; miss = false; });
  window.addEventListener('pageshow', function (e) { if (e.persisted && seen) button(); });
})();
