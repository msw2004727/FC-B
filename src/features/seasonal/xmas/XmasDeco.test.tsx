// XmasDeco 掛載期間 html 帶 xd-on（頁尾多留白綁這個 class）；卸載（後台關掉開關）就拿掉，留白跟著恢復。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XmasDeco, XmasDecoNoSnow } from './XmasDeco';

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
  it('降雪是單一 canvas，掛在裝飾裡（前台沒有關閉下雪的按鈕；開關在後台，站長 12-13）', () => {
    const { container } = render(<XmasDeco />);
    expect(container.querySelectorAll('canvas').length).toBe(1);
    expect(container.querySelector('canvas')?.classList.contains('xd-snow')).toBe(true);
    expect(container.querySelector('.xd-sm')).not.toBeNull();
  });
  it('下雪關（XmasDecoNoSnow）：不掛降雪 canvas，積雪／結冰／雪人維持不顯示，其餘裝飾照常', () => {
    const { container } = render(<XmasDecoNoSnow />);
    expect(container.querySelector('canvas')).toBeNull();
    expect(container.querySelector('.xd-top')).not.toBeNull();
    expect(container.querySelector('.xd-bump')).not.toBeNull();
    expect(container.querySelector('.xd-corner')).not.toBeNull();
    // 結冰進度與雪人淡入只由降雪設定；沒有降雪就不會有
    container.querySelectorAll<HTMLElement>('.xd-bump, .xd-corner').forEach((el) => expect(el.style.getPropertyValue('--xd-ice')).toBe(''));
    expect(container.querySelector('.xd-sm-on')).toBeNull();
    expect(document.documentElement.classList.contains('xd-on')).toBe(true);
  });
});
