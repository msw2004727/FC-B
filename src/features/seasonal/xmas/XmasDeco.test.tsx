// XmasDeco 掛載期間 html 帶 xd-on（頁尾多留白綁這個 class）；卸載（後台關掉開關）就拿掉，留白跟著恢復。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { XmasDeco } from './XmasDeco';

afterEach(cleanup);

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
  it('主題本身不含降雪與雪人（下雪是獨立效果，站長 12-28）', () => {
    const { container } = render(<XmasDeco />);
    expect(container.querySelector('canvas, .xd-sm')).toBeNull();
    expect(container.querySelector('.xd-top')).not.toBeNull();
    expect(container.querySelector('.xd-bump')).not.toBeNull();
    expect(container.querySelector('.xd-corner')).not.toBeNull();
  });
});
