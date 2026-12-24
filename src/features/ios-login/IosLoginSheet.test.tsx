import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { setLocale } from '@/i18n/i18n';

import type { AppLoginPhase } from './bridge';
import { cancelIosLogin } from './controller';
import { IosLoginSheet } from './IosLoginSheet';

// 五種畫面狀態與每個代號的固定文字；任何原始錯誤文字都不得上畫面。
const h = vi.hoisted(() => ({ phase: null as null | ((phase: AppLoginPhase) => void), blocked: vi.fn() }));
vi.mock('./bridge', () => ({
  onAppLogin: (listener: (phase: AppLoginPhase) => void) => { h.phase = listener; return () => { h.phase = null; }; },
  resetAppLogin: () => undefined,
  stopAppLogin: () => true,
}));
vi.mock('@/features/account-deletion/blocked-mount', () => ({ mountDeletionBlocked: h.blocked }));

const w = window as unknown as { webkit?: unknown };
const RAW = 'LineSDKError 3003 raw-server-message';
let reply: (value: unknown) => void;
let fail: (error: Error) => void;
const onClose = vi.fn();

beforeAll(async () => { await setLocale('zh-TW'); });
beforeEach(() => {
  _resetOverlayBackForTest();
  onClose.mockClear();
  h.blocked.mockClear();
  w.webkit = { messageHandlers: { toosterxLogin: { postMessage: (m: { type: string }) => new Promise((resolve, reject) => {
    if (m.type === 'line') { reply = resolve; fail = reject; } else resolve(undefined);
  }) } } };
});
afterEach(async () => {
  await act(async () => { reply?.({ ok: false, code: 'L02' }); });
  cancelIosLogin();
  cleanup();
  delete w.webkit;
});

const mount = () => render(<LocationProvider><IosLoginSheet onClose={onClose} /></LocationProvider>);
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const lineButton = () => document.querySelector<HTMLButtonElement>('.line-login-hint-open');
const close = () => document.querySelector<HTMLButtonElement>('#mobile-line-login-hint-modal .modal-close')!;
const press = () => fireEvent.click(lineButton()!);

describe('五種畫面狀態', () => {
  it('平常：標題、LINE 登入、取消、審查登入都可按，沒有錯誤列', () => {
    mount();
    expect(screen.getByRole('dialog', { name: '登入 ToosterX' })).toBeTruthy();
    expect(lineButton()!.textContent).toContain('用 LINE 登入');
    for (const el of [lineButton()!, button('取消'), button('Reviewer sign-in'), close()]) expect(el.disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('已經是會員')).toBeNull();
  });

  it('登入中（可取消）：LINE 鈕與審查登入停用，取消可按', async () => {
    mount();
    press();
    await waitFor(() => expect(lineButton()!.getAttribute('aria-busy')).toBe('true'));
    expect(lineButton()!.disabled).toBe(true);
    expect(button('Reviewer sign-in').disabled).toBe(true);
    expect(button('取消').disabled).toBe(false);
    expect(close().disabled).toBe(false);
  });

  it('登入中（正在登入網站）：不能取消', async () => {
    mount();
    press();
    await waitFor(() => expect(h.phase).not.toBeNull());
    await act(() => h.phase!('finishing'));
    for (const el of [lineButton()!, button('取消'), button('Reviewer sign-in'), close()]) expect(el.disabled).toBe(true);
    expect(cancelIosLogin()).toBe(false);
    await act(() => h.phase!('ok'));
    expect(onClose).toHaveBeenCalled();
  });

  it('舊版 App：沒有登入鈕，只請更新', () => {
    delete w.webkit;
    mount();
    expect(lineButton()).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('這個版本不能登入，請更新 App');
    expect(button('取消').disabled).toBe(false);
    expect(button('Reviewer sign-in').disabled).toBe(false);
  });

  const FAILED = '登入沒有完成，請再試一次';
  it.each([
    ['L01', '上一次登入還沒結束，請稍等幾秒', 'L01'],
    ['L09', '連不上伺服器，請確認網路後再試', 'L09'],
    ['L13', '登入功能還沒準備好，請關閉 App 再開一次', 'L13'],
    ['L03', FAILED, 'L03'],
    ['L05', FAILED, 'L05'],
    ['L15', FAILED, 'L15'],
    ['L00', FAILED, 'L00'],
    ['L99', FAILED, 'L99'],
    [RAW, FAILED, 'L00'],
  ])('App 回 %s：固定文字加代號，可再試', async (code, message, shown) => {
    mount();
    press();
    await act(async () => { reply({ ok: false, code, message: RAW }); });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(`${message}${shown}`);
    expect(document.body.textContent).not.toContain('raw-server-message');
    expect(lineButton()!.disabled).toBe(false);
  });

  it('App 端丟例外：固定文字加 L00，不顯示例外內容', async () => {
    mount();
    press();
    await act(async () => { fail(new Error(RAW)); });
    expect((await screen.findByRole('alert')).textContent).toBe(`${FAILED}L00`);
    expect(document.body.textContent).not.toContain('raw-server-message');
  });

  it('L02（使用者在 LINE 按取消）：回到平常，沒有錯誤列', async () => {
    mount();
    press();
    await act(async () => { reply({ ok: false, code: 'L02' }); });
    await waitFor(() => expect(lineButton()!.disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['L14', 'L17'])('%s：關框，不顯示錯誤', async (code) => {
    mount();
    press();
    await act(async () => { reply({ ok: false, code }); });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(h.blocked).toHaveBeenCalledTimes(code === 'L17' ? 1 : 0);
  });
});
