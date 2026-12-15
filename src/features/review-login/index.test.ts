import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCALES, type Locale } from '@/i18n/locales';
import { DRAWER_MENUS } from '@/ui/drawer-menu';
import { DEFERRED_LOCALE_FEATURES } from '@/i18n/deferred-locales';
import { NOINDEX_HEADER_PATHS } from '@/core/route-meta';

function loadLocale(locale: Locale): Record<string, string> {
  const relativePath = `./locales/${locale}.json`;
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), 'utf8')) as Record<string, string>;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('review-login manifest', () => {
  it.each(['', '1'])('VITE_PUBLIC_LAUNCH=%j 都有 /review-login（不受內測模式影響），不進選單', async (launch) => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_PUBLIC_LAUNCH', launch);
    vi.resetModules();
    const { manifest } = await import('./index');
    expect(manifest.status).toBe('enabled');
    expect(manifest.routes.map((route) => route.path)).toEqual(['/review-login']);
    expect(manifest.routes[0]?.titleKey).toBe('review-login.title');
    expect(manifest.nav).toBeUndefined();
    expect(JSON.stringify(DRAWER_MENUS)).not.toContain('/review-login');
  });

  it('ALL_FEATURES 含 review-login；路徑 noindex', async () => {
    vi.resetModules();
    const { ALL_FEATURES } = await import('@/features.config');
    expect(ALL_FEATURES.map((feature) => feature.id)).toContain('review-login');
    expect(NOINDEX_HEADER_PATHS).toContain('/review-login');
  });

  it('字典不延後（橫幅與示範回應不經路由就讀）', () => {
    expect(DEFERRED_LOCALE_FEATURES as readonly string[]).not.toContain('review-login');
  });

  it('七個語系 key 相同；站長定案的繁中文字逐字相同', () => {
    const zhTW = loadLocale('zh-TW');
    const reference = Object.keys(zhTW).sort();
    for (const locale of LOCALES) {
      const dict = loadLocale(locale);
      expect(Object.keys(dict).sort()).toEqual(reference);
      for (const key of reference) expect(dict[key]).toBeTruthy();
      // 示範回應都是兩行。
      for (const key of ['demo.signup', 'demo.report', 'demo.delete']) expect(dict[key]?.split('\n')).toHaveLength(2);
    }
    expect(zhTW.title).toBe('審查人員登入');
    expect(zhTW.lede).toBe('供應用程式商店審查使用');
    expect(zhTW.error).toBe('無法登入');
    expect(zhTW.banner).toBe('示範帳號：Demo Reviewer');
    expect(zhTW.signOut).toBe('登出');
    expect(zhTW['demo.signup']?.split('\n')[0]).toBe('示範帳號不會真的送出');
    expect(zhTW['demo.report']?.split('\n')[0]).toBe('示範帳號不會真的送出');
    expect(zhTW['demo.delete']?.split('\n')[0]).toBe('示範帳號不會真的送出');
  });
});
