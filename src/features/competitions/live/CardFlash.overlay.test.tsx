// 全螢幕亮牌與返回鍵（真的 history）。亮牌不會自己消失，是要點掉的彈窗。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { enterPage, pressBack, step } from '@/core/overlay-back.history-test-utils';
import { Modal } from '@/ui/Modal';
import { CardFlash } from './CardFlash';

afterEach(() => {
  cleanup();
  _resetOverlayBackForTest();
});

/** 照記分板的順序：事件面板收起的同一刻亮牌，亮牌關掉的同一刻面板開回來。 */
function Host({ onSheetClose }: { onSheetClose: () => void }) {
  const [view, setView] = useState<'none' | 'sheet' | 'flash'>('none');
  return (
    <>
      <button type="button" data-testid="open-sheet" onClick={() => setView('sheet')}>sheet</button>
      <Modal open={view === 'sheet'} title="面板" onClose={() => { onSheetClose(); setView('none'); }}>
        <button type="button" data-testid="show-card" onClick={() => setView('flash')}>card</button>
      </Modal>
      {view === 'flash' ? <CardFlash number={4} name="甲" tone="red" secondYellow={false} onClose={() => setView('sheet')} /> : null}
    </>
  );
}

const flash = (): HTMLElement | null => document.querySelector('.s4-flash');
const sheet = (): HTMLElement | null => screen.queryByRole('dialog', { name: '面板' });

describe('CardFlash 返回鍵', () => {
  it('返回只關亮牌、回到面板；再返回關面板；再返回才離開', async () => {
    const { prev, page } = enterPage();
    const onSheetClose = vi.fn();
    const view = render(<Host onSheetClose={onSheetClose} />);
    await step(() => { fireEvent.click(view.getByTestId('open-sheet')); });
    await step(() => { fireEvent.click(view.getByTestId('show-card')); });
    expect(flash()).not.toBeNull();

    await pressBack();
    expect(flash()).toBeNull();
    expect(sheet()).not.toBeNull();
    expect(onSheetClose).not.toHaveBeenCalled();
    expect(location.pathname).toBe(page);

    await pressBack();
    expect(sheet()).toBeNull();
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('點一下關掉亮牌不多退一頁、不留紀錄', async () => {
    const { prev, page } = enterPage();
    const view = render(<Host onSheetClose={() => undefined} />);
    await step(() => { fireEvent.click(view.getByTestId('open-sheet')); });
    for (let i = 0; i < 2; i += 1) {
      await step(() => { fireEvent.click(view.getByTestId('show-card')); });
      await step(() => { fireEvent.click(flash() as HTMLElement); });
      expect(sheet()).not.toBeNull();
    }
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(sheet()).toBeNull();
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('單獨亮牌時卸載會收乾淨', async () => {
    const { prev, page } = enterPage();
    const view = render(<CardFlash number={null} name="甲" tone="yellow" secondYellow={false} onClose={() => undefined} />);
    await step();
    await step(() => { view.unmount(); });
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });
});
