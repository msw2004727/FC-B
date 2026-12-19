// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { useEffect, useRef } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProfileQuickBar, type QuickItem } from './ProfileQuickBar';

afterEach(() => cleanup());

function items(extra: Partial<QuickItem> = {}): QuickItem[] {
  return [
    {
      key: 'a',
      icon: 'reg',
      label: '報名',
      ariaLabel: '我的報名，120 筆',
      badge: 120,
      render: () => (
        <div>
          <input aria-label="輸入框" />
          <div role="dialog" aria-modal="true">
            <button type="button">彈窗按鈕</button>
          </div>
          <button type="button">內容按鈕</button>
        </div>
      ),
      ...extra,
    },
    { key: 'b', icon: 'bell', label: '推播', ariaLabel: 'LINE 推播，已綁定', dot: true, render: () => <p>B 內容</p> },
  ];
}

function btn(key: string): HTMLButtonElement {
  return document.getElementById(`profile-quick-btn-${key}`) as HTMLButtonElement;
}

describe('ProfileQuickBar', () => {
  it('徽章超過 99 顯示 99+；綠點只在 dot 項目', () => {
    render(<ProfileQuickBar items={items()} groupLabel="個人設定" />);
    expect(btn('a').querySelector('.profile-quick-badge')?.textContent).toBe('99+');
    expect(btn('a').querySelector('.profile-quick-dot')).toBeNull();
    expect(btn('b').querySelector('.profile-quick-dot')).not.toBeNull();
    expect(btn('b').querySelector('.profile-quick-badge')).toBeNull();
  });

  it('輸入框與彈窗內的 Esc 不收合；一般內容的 Esc 收合並還焦點', () => {
    render(<ProfileQuickBar items={items()} groupLabel="個人設定" />);
    fireEvent.click(btn('a'));
    const input = document.querySelector('input') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(btn('a').getAttribute('aria-expanded')).toBe('true');
    const dialogBtn = document.querySelector('[role="dialog"] button') as HTMLButtonElement;
    fireEvent.keyDown(dialogBtn, { key: 'Escape' });
    expect(btn('a').getAttribute('aria-expanded')).toBe('true');

    const contentBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '內容按鈕')!;
    contentBtn.focus();
    fireEvent.keyDown(contentBtn, { key: 'Escape' });
    expect(btn('a').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(btn('a'));
  });

  describe('defaultOpenKey（站長 12-08：進「我的」預設推播）', () => {
    const withDeferred = (deferred: boolean): QuickItem[] =>
      items().map((it) => (it.key === 'b' ? { ...it, deferred } : it));

    it('項目可開：進頁就展開預設項目，只掛載它', () => {
      render(<ProfileQuickBar items={items()} groupLabel="個人設定" defaultOpenKey="b" />);
      expect(btn('b').getAttribute('aria-expanded')).toBe('true');
      expect(btn('a').getAttribute('aria-expanded')).toBe('false');
      expect(document.body.textContent).toContain('B 內容');
      expect(document.body.textContent).not.toContain('內容按鈕');
    });

    it('initialOpenKey 優先於預設；不存在的預設忽略', () => {
      const { unmount } = render(<ProfileQuickBar items={items()} groupLabel="個人設定" initialOpenKey="a" defaultOpenKey="b" />);
      expect(btn('a').getAttribute('aria-expanded')).toBe('true');
      expect(document.body.textContent).not.toContain('B 內容');
      unmount();
      render(<ProfileQuickBar items={items()} groupLabel="個人設定" defaultOpenKey="nope" />);
      expect(document.getElementById('profile-quick-panel')!.hidden).toBe(true);
    });

    it('預設項目還在等資料（deferred）：先不展開，資料到了才展開', () => {
      const { rerender } = render(<ProfileQuickBar items={withDeferred(true)} groupLabel="個人設定" defaultOpenKey="b" />);
      expect(btn('b').getAttribute('aria-expanded')).toBe('false');
      expect(document.getElementById('profile-quick-panel')!.hidden).toBe(true);
      rerender(<ProfileQuickBar items={withDeferred(false)} groupLabel="個人設定" defaultOpenKey="b" />);
      expect(btn('b').getAttribute('aria-expanded')).toBe('true');
    });

    it('等資料期間使用者先開了別的：資料到了不搶走、也不掛載預設項目', () => {
      const { rerender } = render(<ProfileQuickBar items={withDeferred(true)} groupLabel="個人設定" defaultOpenKey="b" />);
      fireEvent.click(btn('a'));
      expect(btn('a').getAttribute('aria-expanded')).toBe('true');
      rerender(<ProfileQuickBar items={withDeferred(false)} groupLabel="個人設定" defaultOpenKey="b" />);
      expect(btn('a').getAttribute('aria-expanded')).toBe('true');
      expect(btn('b').getAttribute('aria-expanded')).toBe('false');
      expect(document.body.textContent).not.toContain('B 內容');
    });

    it('等資料期間使用者開了別的又收起：資料到了也不自動展開預設項目', () => {
      const { rerender } = render(<ProfileQuickBar items={withDeferred(true)} groupLabel="個人設定" defaultOpenKey="b" />);
      fireEvent.click(btn('a'));
      fireEvent.click(btn('a'));
      expect(document.getElementById('profile-quick-panel')!.hidden).toBe(true);
      rerender(<ProfileQuickBar items={withDeferred(false)} groupLabel="個人設定" defaultOpenKey="b" />);
      expect(btn('b').getAttribute('aria-expanded')).toBe('false');
      expect(document.getElementById('profile-quick-panel')!.hidden).toBe(true);
    });

    it('等資料期間網址指定了別的項目（initialOpenKey 後到）：照網址開，不再跳回預設', () => {
      const { rerender } = render(<ProfileQuickBar items={withDeferred(true)} groupLabel="個人設定" initialOpenKey={null} defaultOpenKey="b" />);
      rerender(<ProfileQuickBar items={withDeferred(false)} groupLabel="個人設定" initialOpenKey="a" defaultOpenKey="b" />);
      expect(btn('a').getAttribute('aria-expanded')).toBe('true');
      expect(btn('b').getAttribute('aria-expanded')).toBe('false');
    });
  });

  it('initialOpenKey：進頁就展開該項（首頁浮球 ?open=line）；不存在的 key 忽略', () => {
    const { unmount } = render(<ProfileQuickBar items={items()} groupLabel="個人設定" initialOpenKey="b" />);
    expect(btn('b').getAttribute('aria-expanded')).toBe('true');
    expect(document.body.textContent).toContain('B 內容');
    unmount();
    render(<ProfileQuickBar items={items()} groupLabel="個人設定" initialOpenKey="nope" />);
    expect(btn('a').getAttribute('aria-expanded')).toBe('false');
    expect(btn('b').getAttribute('aria-expanded')).toBe('false');
  });

  it('已被攔下（defaultPrevented）的 Esc 不收合', () => {
    render(<ProfileQuickBar items={items()} groupLabel="個人設定" />);
    fireEvent.click(btn('b'));
    const p = document.querySelector('p') as HTMLElement;
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    ev.preventDefault();
    p.dispatchEvent(ev);
    expect(btn('b').getAttribute('aria-expanded')).toBe('true');
  });

  it('展開中的項目從清單消失時，展開區一併收合', () => {
    const { rerender } = render(<ProfileQuickBar items={items()} groupLabel="個人設定" />);
    fireEvent.click(btn('b'));
    expect(document.getElementById('profile-quick-panel')?.hidden).toBe(false);
    rerender(<ProfileQuickBar items={items().filter((i) => i.key !== 'b')} groupLabel="個人設定" />);
    expect(document.getElementById('profile-quick-panel')?.hidden).toBe(true);
    expect(btn('a').getAttribute('aria-expanded')).toBe('false');
 
    // 審查 P3-2：再出現時不自動展開。
    rerender(<ProfileQuickBar items={items()} groupLabel="個人設定" />);
    expect(btn('b').getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById('profile-quick-panel')?.hidden).toBe(true);
  });

  it('審查 P2-1～P2-3：寫入中切換圖示，區塊保持掛載，寫入完成後的回呼（onSaved／reload／mergeSecondaryLocal 同型）照常執行', async () => {
    let resolveWrite!: () => void;
    const onSaved = vi.fn();
    // 與 LegacyLineNotifyCard／LegacyIdentityCard 相同的 mountedRef 守門寫法。
    function Writer() {
      const mountedRef = useRef(true);
      useEffect(() => () => { mountedRef.current = false; }, []);
      return (
        <button
          type="button"
          onClick={() => {
            void new Promise<void>((r) => { resolveWrite = r; }).then(() => {
              if (mountedRef.current) onSaved('patched');
            });
          }}
        >
          寫入
        </button>
      );
    }
    const list: QuickItem[] = [
      { key: 'w', icon: 'bell', label: '推播', ariaLabel: '推播', render: () => <Writer /> },
      { key: 'o', icon: 'info', label: '資料', ariaLabel: '資料', render: (active) => <p>{active ? '展開中' : '隱藏中'}</p> },
    ];
    render(<ProfileQuickBar items={list} groupLabel="個人設定" />);
    fireEvent.click(btn('w'));
    fireEvent.click(Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '寫入')!);
    fireEvent.click(btn('o'));
    // 切走的區塊仍在 DOM、被 hidden；render 收到 active。
    const panes = Array.from(document.querySelectorAll('#profile-quick-panel > div')) as HTMLElement[];
    expect(panes.map((p) => [p.dataset['key'], p.hidden])).toEqual([['w', true], ['o', false]]);
    expect(document.querySelector('#profile-quick-panel p')?.textContent).toBe('展開中');
    await act(async () => {
      resolveWrite();
      await Promise.resolve();
    });
    expect(onSaved).toHaveBeenCalledWith('patched');
    // 收合後內容保持掛載但 render 收到 active=false。
    fireEvent.click(btn('o'));
    expect(document.querySelector('#profile-quick-panel p')?.textContent).toBe('隱藏中');
  });

  it('loading 時有 .profile-quick-spin、不畫筆數徽章、按鈕 aria-busy', () => {
    const { rerender } = render(
      <ProfileQuickBar
        items={items({ loading: true, badge: 8, ariaLabel: '我的報名，讀取中' })}
        groupLabel="個人設定"
      />,
    );
    const reg = btn('a');
    expect(reg.getAttribute('aria-busy')).toBe('true');
    expect(reg.getAttribute('aria-label')).toBe('我的報名，讀取中');
    expect(reg.querySelector('.profile-quick-spin')).not.toBeNull();
    expect(reg.querySelector('.profile-quick-badge--loading')).not.toBeNull();
    expect(reg.textContent).not.toContain('8');
    expect(reg.querySelector('.profile-quick-badge:not(.profile-quick-badge--loading)')).toBeNull();
    expect(btn('b').hasAttribute('aria-busy')).toBe(false);
    expect(btn('b').querySelector('.profile-quick-spin')).toBeNull();

    rerender(
      <ProfileQuickBar
        items={items({ loading: false, badge: 8, ariaLabel: '我的報名，8 筆' })}
        groupLabel="個人設定"
      />,
    );
    expect(btn('a').hasAttribute('aria-busy')).toBe(false);
    expect(btn('a').querySelector('.profile-quick-spin')).toBeNull();
    expect(btn('a').querySelector('.profile-quick-badge')?.textContent).toBe('8');
  });

  it('直接動作鈕（加到桌面，5A）：點了只呼叫 action、不展開區塊、沒有展開屬性', () => {
    const action = vi.fn();
    const render2 = vi.fn(() => <p>不該出現</p>);
    const list: QuickItem[] = [
      ...items(),
      { key: 'shortcut', icon: 'shortcut', label: '桌面', ariaLabel: '加到手機桌面', action, render: render2 },
    ];
    render(<ProfileQuickBar items={list} groupLabel="個人設定" />);
    const b = btn('shortcut');
    expect(b.classList.contains('profile-quick-btn--action')).toBe(true);
    expect(b.hasAttribute('aria-expanded')).toBe(false);
    expect(b.hasAttribute('aria-controls')).toBe(false);
    expect(b.querySelector('svg rect')).not.toBeNull();
    fireEvent.click(b);
    fireEvent.click(b);
    expect(action).toHaveBeenCalledTimes(2);
    expect(render2).not.toHaveBeenCalled();
    expect((document.getElementById('profile-quick-panel') as HTMLElement).hidden).toBe(true);
    // 一般項目照舊展開
    fireEvent.click(btn('b'));
    expect(btn('b').getAttribute('aria-expanded')).toBe('true');
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('?open= 指到直接動作鈕：不展開、不呼叫', () => {
    const action = vi.fn();
    const render2 = vi.fn(() => <p>不該出現</p>);
    const list: QuickItem[] = [
      ...items(),
      { key: 'shortcut', icon: 'shortcut', label: '桌面', ariaLabel: '加到手機桌面', action, render: render2 },
    ];
    render(<ProfileQuickBar items={list} groupLabel="個人設定" initialOpenKey="shortcut" />);
    expect(action).not.toHaveBeenCalled();
    expect(render2).not.toHaveBeenCalled();
    expect((document.getElementById('profile-quick-panel') as HTMLElement).hidden).toBe(true);
  });

  it('onOpenKey：只在使用者點開時回報；預設展開、網址指定與收合都不回報（審查 P3-3／P3-4）', () => {
    const onOpenKey = vi.fn();
    const { rerender } = render(<ProfileQuickBar items={items()} groupLabel="個人設定" defaultOpenKey="b" onOpenKey={onOpenKey} />);
    expect(btn('b').getAttribute('aria-expanded')).toBe('true');
    expect(onOpenKey).not.toHaveBeenCalled();
    rerender(<ProfileQuickBar items={items()} groupLabel="個人設定" defaultOpenKey="b" initialOpenKey="a" onOpenKey={onOpenKey} />);
    expect(btn('a').getAttribute('aria-expanded')).toBe('true');
    expect(onOpenKey).not.toHaveBeenCalled();
    fireEvent.click(btn('b'));
    expect(onOpenKey).toHaveBeenCalledTimes(1);
    expect(onOpenKey).toHaveBeenLastCalledWith('b');
    fireEvent.click(btn('b'));
    expect(onOpenKey).toHaveBeenCalledTimes(1);
  });

  it('onOpenKey：還在等資料的項目被點了也算使用者的選擇', () => {
    const onOpenKey = vi.fn();
    render(<ProfileQuickBar items={items({ deferred: true })} groupLabel="個人設定" onOpenKey={onOpenKey} />);
    fireEvent.click(btn('a'));
    expect(onOpenKey).toHaveBeenLastCalledWith('a');
  });

  it('12-19：還在等資料的項目按下後轉圈（aria-busy），資料到了展開並停止轉圈', () => {
    const { rerender } = render(<ProfileQuickBar items={items({ deferred: true })} groupLabel="個人設定" />);
    expect(btn('a').getAttribute('aria-busy')).toBeNull();
    fireEvent.click(btn('a'));
    expect(btn('a').getAttribute('aria-busy')).toBe('true');
    expect(btn('a').querySelector('.profile-quick-spin')).toBeTruthy();
    expect(btn('a').getAttribute('aria-expanded')).toBe('false');
    rerender(<ProfileQuickBar items={items()} groupLabel="個人設定" />);
    expect(btn('a').getAttribute('aria-busy')).toBeNull();
    expect(btn('a').getAttribute('aria-expanded')).toBe('true');
  });

  it('12-19：預設項目在等資料時也轉圈；改按別的就不再轉', () => {
    const both = items({ deferred: true }).map((it) => (it.key === 'b' ? { ...it, deferred: true } : it));
    render(<ProfileQuickBar items={both} groupLabel="個人設定" defaultOpenKey="b" />);
    expect(btn('b').getAttribute('aria-busy')).toBe('true');
    fireEvent.click(btn('a'));
    expect(btn('b').getAttribute('aria-busy')).toBeNull();
    expect(btn('a').getAttribute('aria-busy')).toBe('true');
  });
});
