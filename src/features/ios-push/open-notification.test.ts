import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { _resetLeavingForTest, holdForAppSignIn } from '@/core/leaving';
import { installFakeApp, removeFakeApp, settle } from './testkit';

const h = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/ui/Toast', () => ({ toast: { show: h.toast } }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => undefined }));

import { openNotification } from './open-notification';

const go = vi.fn(() => true);
const busy = { ok: false, reason: 'busy' };

beforeEach(() => { go.mockClear(); h.toast.mockClear(); });
afterEach(() => { document.body.innerHTML = ''; _resetLeavingForTest(); removeFakeApp(); });

describe('點手機通知', () => {
  it.each(['/', '/inbox', '/events/ce_1700000000000_abcd'])('%s：換頁', async (path) => {
    await expect(openNotification(path, false, go)).resolves.toEqual({ ok: true });
    expect(go).toHaveBeenCalledWith(path);
    expect(h.toast).not.toHaveBeenCalled();
  });

  it.each([
    '//evil.test', 'https://evil.test/inbox', '/inbox?next=/x', '/inbox/', '/inbox\n', '/events/', '/events/a/b', '/events/%2e%2e',
    '/profile', 'inbox', '', null, undefined, 1, ['/inbox'],
  ])('%j：不照開，改去首頁', async (path) => {
    await expect(openNotification(path, false, go)).resolves.toEqual({ ok: true });
    expect(go).toHaveBeenCalledWith('/');
  });

  it('App 說不可換頁：只提示', async () => {
    await expect(openNotification('/inbox', true, go)).resolves.toEqual(busy);
    expect(go).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith({ message: '有新通知，可稍後到站內信查看' });
  });

  it('正在打字、開著彈窗、登入中：留在原頁', async () => {
    document.body.innerHTML = '<textarea></textarea>';
    document.querySelector('textarea')!.focus();
    await expect(openNotification('/inbox', false, go)).resolves.toEqual(busy);
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    await expect(openNotification('/inbox', false, go)).resolves.toEqual(busy);
    document.body.innerHTML = '';
    holdForAppSignIn();
    await expect(openNotification('/inbox', false, go)).resolves.toEqual(busy);
    expect(go).not.toHaveBeenCalled();
  });

  it('接在 App 叫得到的入口上，用站內換頁', async () => {
    installFakeApp();
    (await import('@/features/ios-app/bridge')).installIosApp();
    await settle();
    const clicked: string[] = [];
    const listen = (e: Event): void => { e.preventDefault(); clicked.push((e.target as HTMLAnchorElement).pathname); };
    document.addEventListener('click', listen);
    const api = (window as unknown as { fcbIosApp: { openNotification: (p: string, hold: boolean) => Promise<unknown> } }).fcbIosApp;
    await expect(api.openNotification('/inbox', false)).resolves.toEqual({ ok: true });
    document.removeEventListener('click', listen);
    expect(clicked).toEqual(['/inbox']);
  });
});
