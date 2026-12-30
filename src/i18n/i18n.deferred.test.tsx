// 首頁瘦身 A-1（顧問 §3.980）：8 個後台功能的 zh-TW 字典進路由才載入。
import { act, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import i18nSource from './i18n.ts?raw';
import { DEFERRED_LOCALE_FEATURES, isDeferredLocaleFeature } from './deferred-locales';
import {
  _deferredLoadCallsForTest,
  _deferredLocalePathsForTest,
  _loadAllDeferredLocalesForTest,
  _resetDeferredLocalesForTest,
  _setDictLoaderForTest,
  ensureFeatureLocale,
  getCurrentLocale,
  initLocale,
  setLocale,
  t,
  useT,
} from './i18n';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

/** 模擬首頁剛開：清字典快取與延後字典狀態，再以 zh-TW 初始化。 */
async function freshZhTw(): Promise<void> {
  _setDictLoaderForTest(null);
  _resetDeferredLocalesForTest();
  localStorage.clear();
  await setLocale('zh-TW');
}

beforeEach(async () => {
  await freshZhTw();
});

afterEach(async () => {
  // 還原成 test-setup 的狀態（全部延後字典已載、zh-TW），不影響之後的測試檔。
  _setDictLoaderForTest(null);
  await _loadAllDeferredLocalesForTest();
  await setLocale('zh-TW');
  localStorage.clear();
});

describe('延後清單（eager 功能清單釘住）', () => {
  it('延後的就是這 14 包；qa-login、home 與其他主分頁功能不延後', () => {
    expect([...DEFERRED_LOCALE_FEATURES]).toEqual([
      'roles',
      'logs',
      'admin-banners',
      'admin-users',
      'admin-notif',
      'data-repair',
      'ops-dashboard',
      'checkin',
      'admin-announcements',
      'account-deletion',
      'usage-dashboard',
      'inbox',
      'tournaments',
      'banner-page',
    ]);
    for (const id of ['qa-login', 'home', 'events', 'clubs', 'profile', 'competitions']) {
      expect(isDeferredLocaleFeature(id)).toBe(false);
    }
  });

  it('i18n.ts 兩個 zh-TW glob 的字面路徑與清單一致（eager 排除＝lazy 載入＝清單）', () => {
    const excluded = [...i18nSource.matchAll(/'!\.\.\/features\/([a-z-]+)\/locales\/zh-TW\.json'/g)].map((m) => m[1]);
    const lazy = _deferredLocalePathsForTest()
      .map((p) => p.match(/^\.\.\/features\/([a-z-]+)\/locales\/zh-TW\.json$/)?.[1])
      .sort();
    expect([...excluded].sort()).toEqual([...DEFERRED_LOCALE_FEATURES].sort());
    expect(lazy).toEqual([...DEFERRED_LOCALE_FEATURES].sort());
    // eager glob 仍以萬用字元收其餘全部功能（新增功能預設 eager）。
    expect(i18nSource).toContain("'../features/*/locales/zh-TW.json'");
  });

  it('首頁那包（core＋legacy＋非延後功能）不必等任何延後字典就有字（條件 6）', async () => {
    _setDictLoaderForTest(null);
    _resetDeferredLocalesForTest();
    await initLocale();
    expect(getCurrentLocale()).toBe('zh-TW');
    expect(t('home.title')).toBe('首頁');
    expect(t('qa-login.title')).toBe('QA 測試模式');
    expect(_deferredLoadCallsForTest()).toBe(0);
    expect(t('roles.title')).toBe('roles.title');
  });
});

describe('ensureFeatureLocale', () => {
  it('zh-TW 下載入一次、併入目前字典；重複呼叫不再請求', async () => {
    await expect(ensureFeatureLocale('roles')).resolves.toBe(true);
    expect(t('roles.title')).toBe('權限管理');
    await ensureFeatureLocale('roles');
    await Promise.all([ensureFeatureLocale('logs'), ensureFeatureLocale('logs')]);
    expect(t('logs.title')).toBe('日誌');
    expect(_deferredLoadCallsForTest()).toBe(2);
  });

  it('不在清單的功能直接回 true，不請求', async () => {
    await expect(ensureFeatureLocale('home')).resolves.toBe(true);
    await expect(ensureFeatureLocale('qa-login')).resolves.toBe(true);
    await expect(ensureFeatureLocale('no-such-feature')).resolves.toBe(true);
    expect(_deferredLoadCallsForTest()).toBe(0);
  });
});

describe('條件 3：t() 補載保險', () => {
  it('同功能大量缺 key 只觸發一次請求、只重畫一次；不存在的 key 不造成重畫迴圈', async () => {
    let renders = 0;
    function Probe(): preact.JSX.Element {
      const tt = useT();
      renders += 1;
      return (
        <p>
          {tt('admin-users.title')}|{tt('admin-users.no.such.key')}|{tt('admin-users.another.missing')}
        </p>
      );
    }
    const view = render(<Probe />);
    // 失敗也要卸載：Probe 留著會在下一例重設字典後再觸發補載，連帶後面的計數（顧問 §3.1135 條件 3）。
    try {
      for (let i = 0; i < 100; i++) t(`admin-users.missing${i}`);
      // 不用固定時間等：沒有模組快取時動態 import 字典比一個 macrotask 慢（§3.1135）。等到中文出現，再補一輪 flush 確認沒有遲到的重畫。
      await waitFor(
        () => expect(view.container.textContent).toBe('用戶管理|admin-users.no.such.key|admin-users.another.missing'),
        { timeout: 2000 },
      );
      await act(async () => {
        await flush();
      });
      expect(_deferredLoadCallsForTest()).toBe(1);
      expect(view.container.textContent).toBe('用戶管理|admin-users.no.such.key|admin-users.another.missing');
      const rendersAfterLoad = renders;
      expect(rendersAfterLoad).toBe(2);
      // 字典已載：再查不存在的 key 不請求、不重畫（計數在發出請求當下同步累加，不必等載入）。
      for (let i = 0; i < 100; i++) t(`admin-users.gone${i}`);
      await act(async () => {
        await flush();
      });
      expect(_deferredLoadCallsForTest()).toBe(1);
      expect(renders).toBe(rendersAfterLoad);
    } finally {
      view.unmount();
    }
  });

  it('非延後功能、核心 key 缺 key 不觸發任何請求', async () => {
    t('home.no.such.key');
    t('common.no.such.key');
    t('nodot');
    await flush();
    expect(_deferredLoadCallsForTest()).toBe(0);
  });

  it('其他語系下不觸發（非 zh-TW 字典本來就整包載入）', async () => {
    await setLocale('en');
    expect(t('roles.title')).toBe('Permission management');
    t('roles.no.such.key');
    await flush();
    expect(_deferredLoadCallsForTest()).toBe(0);
  });
});

describe('條件 5：語系切回 zh-TW 不掉回 key', () => {
  it('zh-TW 載過 → 切 en → 切回 zh-TW：仍是中文，不再請求', async () => {
    await ensureFeatureLocale('ops-dashboard');
    expect(t('ops-dashboard.title')).toBe('營運儀表板');
    await setLocale('en');
    expect(t('ops-dashboard.title')).toBe('Ops Dashboard');
    await setLocale('zh-TW');
    expect(t('ops-dashboard.title')).toBe('營運儀表板');
    expect(_deferredLoadCallsForTest()).toBe(1);
  });

  it('在 en 下第一次進後台頁（只記下不下載）→ 切回 zh-TW：提交前補載', async () => {
    await setLocale('en');
    await expect(ensureFeatureLocale('data-repair')).resolves.toBe(true);
    expect(_deferredLoadCallsForTest()).toBe(0);
    await setLocale('zh-TW');
    expect(t('data-repair.title')).toBe('資料修復');
    expect(_deferredLoadCallsForTest()).toBe(1);
  });
});
