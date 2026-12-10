// XmasDeco 掛載期間 html 帶 xd-on（頁尾多留白綁這個 class）；卸載（後台關掉開關）就拿掉，留白跟著恢復。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XmasDeco } from './XmasDeco';

// jsdom 沒有 canvas 2D：讓降雪直接收工（startSnow 拿不到 context 就不啟動），避免 jsdom 的 not implemented 訊息。
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('XmasDeco', () => {
  it('掛載加 html.xd-on，卸載移除', () => {
    const root = document.documentElement;
    expect(root.classList.contains('xd-on')).toBe(false);
    const { unmount } = render(<XmasDeco />);
    expect(root.classList.contains('xd-on')).toBe(true);
    unmount();
    expect(root.classList.contains('xd-on')).toBe(false);
  });
  it('裝飾不帶可聚焦或可點元素', () => {
    const { container } = render(<XmasDeco />);
    expect(container.querySelectorAll('.xd').length).toBeGreaterThan(0);
    container.querySelectorAll('.xd').forEach((el) => expect(el.getAttribute('aria-hidden')).toBe('true'));
    expect(container.querySelector('a, button, input, [tabindex]')).toBeNull();
  });
  it('降雪是單一 canvas，掛在裝飾裡（站長 12-10：沒有關閉下雪的按鈕）', () => {
    const { container } = render(<XmasDeco />);
    expect(container.querySelectorAll('canvas').length).toBe(1);
    expect(container.querySelector('canvas')?.classList.contains('xd-snow')).toBe(true);
    expect(container.querySelector('.xd-sm')).not.toBeNull();
  });
});
