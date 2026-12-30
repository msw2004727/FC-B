// 首次登入資料彈窗與返回鍵：照既有關閉規則（返回鍵不關），也不離開頁面。
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { enterPage, pressBack, step } from '@/core/overlay-back.history-test-utils';
import { LegacyFirstLoginModal } from './LegacyFirstLoginModal';

vi.mock('../../data/profile-writes', () => ({
  saveFirstLoginProfile: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  cleanup();
  _resetOverlayBackForTest();
});

function Host({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" data-testid="reopen" onClick={() => setOpen(true)}>reopen</button>
      {open && (
        <LegacyFirstLoginModal
          uid="u1"
          initial={{ gender: '', birthday: '', region: '', email: '' }}
          onClose={() => { onClose(); setOpen(false); }}
          onSaved={() => undefined}
        />
      )}
    </>
  );
}

const modal = (): HTMLElement | null => document.getElementById('first-login-modal');
const email = (): HTMLInputElement => document.getElementById('fl-email') as HTMLInputElement;
const later = (): HTMLButtonElement => document.querySelector('.fl-secondary-btn') as HTMLButtonElement;

describe('LegacyFirstLoginModal 返回鍵', () => {
  it('連按返回：彈窗不關、不離開頁面、已填內容還在', async () => {
    const { prev, page } = enterPage();
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    await step(() => { fireEvent.input(email(), { target: { value: 'a@b.co' } }); });

    for (let i = 0; i < 3; i += 1) {
      await pressBack();
      expect(location.pathname).toBe(page);
      expect(location.pathname).not.toBe(prev);
    }
    expect(modal()).not.toBeNull();
    expect(email().value).toBe('a@b.co');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('「稍後填寫」關閉後按一次返回就回上一頁；重開後照樣攔', async () => {
    const { prev, page } = enterPage();
    const view = render(<Host onClose={() => undefined} />);
    await step();
    await pressBack();
    await step(() => { fireEvent.click(later()); });
    expect(modal()).toBeNull();
    expect(location.pathname).toBe(page);

    await step(() => { fireEvent.click(view.getByTestId('reopen')); });
    await pressBack();
    expect(modal()).not.toBeNull();
    expect(location.pathname).toBe(page);
    await step(() => { fireEvent.click(later()); });
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('卸載後不留多餘紀錄', async () => {
    const { prev, page } = enterPage();
    const view = render(<Host onClose={() => undefined} />);
    await step();
    await step(() => { view.unmount(); });
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });
});
