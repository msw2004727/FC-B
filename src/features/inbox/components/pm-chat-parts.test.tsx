// 第三版：笑臉表情鈕（展開、選取、取消、點外面收合）與好友模糊搜尋。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PmReaction } from '../data/pm-chat-api';
import { PmReactButton, useDismissReactTray } from './pm-chat-parts';
import { pmNameMatches, pmSearchKey } from './PmFriendPicker';

afterEach(cleanup);

function Harness({ onPick }: { onPick: (r: PmReaction) => void }) {
  const [open, setOpen] = useState(false);
  useDismissReactTray(open ? 'k' : null, () => setOpen(false));
  return (
    <div>
      <button type="button">外面</button>
      <PmReactButton open={open} mine="fire" onToggle={() => setOpen(!open)} onPick={(r) => { setOpen(false); onPick(r); }} />
    </div>
  );
}

describe('PmReactButton', () => {
  it('收合時只有笑臉；點了展開四個表情、標出已按的；選完收合', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const face = screen.getByRole('button', { name: '表情回應' });
    expect(face.getAttribute('aria-expanded')).toBe('false');
    expect(face.className).toContain('is-reacted');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(face);
    const items = screen.getAllByRole('menuitemradio');
    expect(items.map((b) => b.getAttribute('data-reaction'))).toEqual(['like', 'dislike', 'fire', 'lol']);
    expect(items[2]!.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(items[0]!);
    expect(onPick).toHaveBeenCalledWith('like');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('點外面或按 Esc 收合', () => {
    render(<Harness onPick={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '表情回應' }));
    fireEvent.pointerDown(screen.getByRole('button', { name: '外面' }));
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '表情回應' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('好友模糊搜尋', () => {
  it('部分比對、不分大小寫、全半形與空白容錯', () => {
    expect(pmSearchKey('Ｂｅｔｔｙ　Chen')).toBe('bettychen');
    expect(pmNameMatches('Betty Chen', 'tty c')).toBe(true);
    expect(pmNameMatches('Betty Chen', 'ＢＥＴ')).toBe(true);
    expect(pmNameMatches('羽球打到天亮的阿哲同學', '阿哲')).toBe(true);
    expect(pmNameMatches('阿明', '小美')).toBe(false);
    expect(pmNameMatches('阿明', '  ')).toBe(true);
  });
});
