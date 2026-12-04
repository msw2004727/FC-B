// 首頁瘦身 A-1（顧問 §3.980 條件 4）：延後字典的功能，路由 load 與字典一起載；字典失敗走既有的路由載入失敗流程。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureManifest } from './feature-types';

const ensureFeatureLocale = vi.fn<(id: string) => Promise<boolean>>();
vi.mock('@/i18n/i18n', () => ({ ensureFeatureLocale: (id: string) => ensureFeatureLocale(id) }));

const { _resetForTest, getActiveRoutes, getFeature, registerFeatures } = await import('./feature-registry');

const Page = (): null => null;

function manifest(id: string, load: () => Promise<{ default: typeof Page }>): FeatureManifest {
  return { id, status: 'enabled', routes: [{ path: `/${id}`, titleKey: `${id}.title`, load }] };
}

beforeEach(() => {
  _resetForTest();
  ensureFeatureLocale.mockReset();
});

describe('withDeferredLocale', () => {
  it('延後功能：頁面模組與字典並行載入，兩者都好才回模組', async () => {
    const order: string[] = [];
    let releaseDict: (ok: boolean) => void = () => undefined;
    ensureFeatureLocale.mockImplementation(() => new Promise((r) => {
      order.push('dict:start');
      releaseDict = r;
    }));
    const load = vi.fn(async () => {
      order.push('page:start');
      return { default: Page };
    });
    registerFeatures([manifest('roles', load)]);
    const route = getActiveRoutes()[0]!;
    expect(route.load).not.toBe(load);
    let settled = false;
    const p = route.load().then((m) => {
      settled = true;
      return m;
    });
    await Promise.resolve();
    expect(order).toEqual(['page:start', 'dict:start']);
    expect(ensureFeatureLocale).toHaveBeenCalledWith('roles');
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    releaseDict(true);
    await expect(p).resolves.toEqual({ default: Page });
  });

  it('字典載入失敗 → load 拒絕（App 的 RouteErrorBoundary 流程，不 render 頁面）', async () => {
    const err = new Error('dict chunk failed');
    ensureFeatureLocale.mockRejectedValue(err);
    registerFeatures([manifest('admin-users', async () => ({ default: Page }))]);
    await expect(getActiveRoutes()[0]!.load()).rejects.toBe(err);
  });

  it('字典回 false（預載守門已排重整）→ load 回 undefined，同 Vite 守門的既有處理', async () => {
    ensureFeatureLocale.mockResolvedValue(false);
    registerFeatures([manifest('checkin', async () => ({ default: Page }))]);
    await expect(getActiveRoutes()[0]!.load()).resolves.toBeUndefined();
  });

  it('頁面模組失敗 → load 拒絕（字典成功也一樣）', async () => {
    const err = new Error('page chunk failed');
    ensureFeatureLocale.mockResolvedValue(true);
    registerFeatures([manifest('logs', async () => {
      throw err;
    })]);
    await expect(getActiveRoutes()[0]!.load()).rejects.toBe(err);
  });

  it('非延後功能（含 qa-login）不包裝、不碰字典', async () => {
    const homeLoad = async () => ({ default: Page });
    const qaLoad = async () => ({ default: Page });
    registerFeatures([manifest('home', homeLoad), manifest('qa-login', qaLoad)]);
    expect(getFeature('home')!.routes[0]!.load).toBe(homeLoad);
    expect(getFeature('qa-login')!.routes[0]!.load).toBe(qaLoad);
    await getFeature('home')!.routes[0]!.load();
    expect(ensureFeatureLocale).not.toHaveBeenCalled();
  });

  it('包好的 load 在註冊時建立一次（lazy 快取與預載以它為 key）', () => {
    registerFeatures([manifest('ops-dashboard', async () => ({ default: Page }))]);
    expect(getActiveRoutes()[0]!.load).toBe(getActiveRoutes()[0]!.load);
    expect(getFeature('ops-dashboard')!.routes[0]).toBe(getActiveRoutes()[0]);
  });
});
