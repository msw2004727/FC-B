import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { useState } from 'preact/hooks';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { setLocale } from '@/i18n/i18n';
import { Modal } from '@/ui/Modal';

import { IosLoginSheet } from './IosLoginSheet';

// 登入框疊在別的彈窗上：返回鍵、Esc、✕ 只關登入框，底下那個視窗留著、焦點回去。
const w = window as unknown as { webkit?: unknown };
const closedUnder = vi.fn();

function Stack(): preact.JSX.Element {
  const [sheet, setSheet] = useState(false);
  return (
    <LocationProvider>
      <Modal open title="底下的視窗" onClose={closedUnder}>
        <button type="button" onClick={() => setSheet(true)}>開登入</button>
      </Modal>
      {sheet && <IosLoginSheet onClose={() => setSheet(false)} />}
    </LocationProvider>
  );
}

beforeAll(async () => { await setLocale('zh-TW'); });
beforeEach(() => {
  _resetOverlayBackForTest();
  closedUnder.mockClear();
  w.webkit = { messageHandlers: { toosterxLogin: { postMessage: async () => ({}) } } };
});
afterEach(() => {
  cleanup();
  delete w.webkit;
});

const loginDialog = () => screen.queryByRole('dialog', { name: '登入 ToosterX' });

async function openSheet(): Promise<HTMLElement> {
  render(<Stack />);
  const opener = screen.getByRole('button', { name: '開登入' });
  opener.focus();
  fireEvent.click(opener);
  await screen.findByRole('dialog', { name: '登入 ToosterX' });
  return opener;
}

async function expectBackToUnder(opener: HTMLElement): Promise<void> {
  await waitFor(() => expect(loginDialog()).toBeNull());
  expect(screen.getByRole('dialog', { name: '底下的視窗' })).toBeTruthy();
  expect(closedUnder).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(opener));
}

describe('登入框疊在其他視窗上', () => {
  it('返回鍵只關登入框', async () => {
    const opener = await openSheet();
    await act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await expectBackToUnder(opener);
  });

  it('Esc 只關登入框', async () => {
    const opener = await openSheet();
    fireEvent.keyDown(loginDialog()!.querySelector('.line-login-hint-cancel')!, { key: 'Escape' });
    await expectBackToUnder(opener);
  });

  it.each(['關閉', '取消'])('「%s」只關登入框', async (name) => {
    const opener = await openSheet();
    fireEvent.click(loginDialog()!.querySelector<HTMLElement>(name === '關閉' ? '#mobile-line-login-hint-modal .modal-close' : '.line-login-hint-cancel')!);
    await expectBackToUnder(opener);
  });
});
