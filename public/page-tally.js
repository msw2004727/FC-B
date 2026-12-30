(function () {
  'use strict';

  try {
    var ENDPOINT = 'https://asia-east1-fc-football-6c8dc.cloudfunctions.net/usageBatch';

    function classifyPath(pathname) {
      var p = String(pathname || '/');
      var q = p.indexOf('?');
      if (q !== -1) p = p.slice(0, q);
      var h = p.indexOf('#');
      if (h !== -1) p = p.slice(0, h);
      p = p.replace(/\/index\.html?$/i, '/');
      p = p.replace(/\.html?$/i, '');
      if (p === '') p = '/';
      if (p.charAt(0) !== '/') p = '/' + p;

      if (p === '/blog' || p.indexOf('/blog/') === 0) return 'sp_blog';
      if (p === '/seo' || p.indexOf('/seo/') === 0) return 'sp_seo';
      if (p === '/manual') return 'sp_manual';
      if (p.indexOf('/inventory') === 0) return 'sp_inventory';
      if (p.indexOf('/roles') === 0) return 'sp_roles';
      if (p === '/terms' || p === '/privacy' || p === '/terms-next' || p === '/privacy-next') return 'sp_policy';
      if (p === '/account-deletion') return 'sp_account_delete';
      return 'sp_other';
    }

    function platform() {
      var ua = navigator.userAgent || '';
      if (/ Line\//i.test(ua)) return 'line';

      var android = false;
      try {
        android = sessionStorage.getItem('fcb:android-app') === '1';
      } catch (e) {
        android = false;
      }
      if (android) return 'android';

      var standalone = false;
      try {
        if (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) {
          standalone = true;
        }
      } catch (e) {
        standalone = false;
      }
      if (standalone || navigator.standalone) return 'pwa';

      if (/iP(hone|ad|od)/.test(ua) || (/Mac/.test(ua) && (navigator.maxTouchPoints || 0) > 1)) {
        return 'web_ios';
      }
      return 'web';
    }

    var host = location.hostname;
    if (host !== 'toosterx.com' && host !== 'next.toosterx.com') return;

    try {
      if (localStorage.getItem('toosterx:auth:reviewer') !== null) return;
    } catch (e) {
      return;
    }

    var ua = navigator.userAgent || '';
    // iPhone App 內不計
    if (/ ToosterXiOS\/\d/.test(ua)) return;
    if (navigator.webdriver || /bot|crawl|spider|lighthouse/i.test(ua)) return;

    fetch('/runtime-config.json', { cache: 'no-store' })
      .then(function (res) {
        if (!res || !res.ok) return null;
        return res.json();
      })
      .then(function (cfg) {
        if (!cfg) return;
        try {
          var usage = cfg.usage;
          var on = usage === 'on' || (usage === 'staging' && host === 'next.toosterx.com');
          if (!on) return;

          var key = classifyPath(location.pathname);
          var n = {};
          n[key] = 1;
          var body = JSON.stringify({ v: 1, p: platform(), w: 'unknown', n: n });
          var url = host === 'next.toosterx.com' ? ENDPOINT + 'Stg' : ENDPOINT;

          var sent = false;
          try {
            if (typeof navigator.sendBeacon === 'function') {
              sent = navigator.sendBeacon(url, body);
            }
          } catch (e) {
            sent = false;
          }

          if (!sent) {
            try {
              var request = fetch(url, { method: 'POST', body: body, mode: 'no-cors', keepalive: true });
              if (request && typeof request.catch === 'function') request.catch(function () {});
            } catch (e) {
              /* 統計失敗不影響主流程 */
            }
          }
        } catch (e) {
          /* 統計失敗不影響主流程 */
        }
      })
      .catch(function () {});
  } catch (e) {
    /* 統計失敗不影響主流程 */
  }
})();
