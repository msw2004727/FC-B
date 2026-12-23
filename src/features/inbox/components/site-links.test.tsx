import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openStaticPage = vi.hoisted(() => vi.fn());
vi.mock('@/core/open-external', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/open-external')>()),
  openStaticPage,
}));

import { renderSiteLinks } from './site-links';

const NOTICE = '條款與隱私權政策於 1 月 15 日更新：新增使用年齡 13 歲起；具體列出禁止內容；新增自刪留言、封鎖與檢舉說明。全文：https://toosterx.com/terms 、https://toosterx.com/privacy 。生效後繼續使用視為同意；不同意可於生效前停止使用並申請刪除帳號。';

function draw(body: string) {
  const { container } = render(<div>{renderSiteLinks(body)}</div>);
  return { container, hrefs: [...container.querySelectorAll('a')].map((a) => a.getAttribute('href')) };
}

describe('renderSiteLinks', () => {
  beforeEach(() => openStaticPage.mockClear());
  afterEach(cleanup);

  it('條款更新站內信：兩個連結正確，文字一字不變', () => {
    const { container, hrefs } = draw(NOTICE);
    expect(hrefs).toEqual(['https://toosterx.com/terms', 'https://toosterx.com/privacy']);
    expect(container.textContent).toBe(NOTICE);
  });

  it.each([
    ['看 https://toosterx.com/terms。生效後', 'https://toosterx.com/terms'],
    ['看https://toosterx.com/terms生效後', 'https://toosterx.com/terms'],
    ['(https://toosterx.com/events/a?b=1#c).', 'https://toosterx.com/events/a?b=1#c'],
    ['https://toosterx.com/terms,https://evil.com/x', 'https://toosterx.com/terms'],
    ['https://evil.com/x;https://toosterx.com/terms', 'https://toosterx.com/terms'],
    ['首頁 https://toosterx.com', 'https://toosterx.com'],
    ['大小寫 HTTPS://ToosterX.com/terms', 'HTTPS://ToosterX.com/terms'],
  ])('標點與中文不進連結：%s', (body, href) => {
    const { container, hrefs } = draw(body);
    expect(hrefs).toEqual([href]);
    expect(container.textContent).toBe(body);
  });

  it.each([
    'https://toosterx.com.evil.com/terms',
    'https://toosterx.com@evil.com/terms',
    'https://user:pw@toosterx.com/terms',
    'https://toosterx.com:8443/terms',
    'https://toosterx.com:443/terms',
    'https://toosterx.com\\@evil.com',
    'https://toosterx.com%2eevil.com',
    'https://next.toosterx.com/terms',
    'https://www.toosterx.com/terms',
    'https://eviltoosterx.com/terms',
    'https://evil.com/?u=https://toosterx.com/terms',
    'https://evil.com/terms',
    'http://toosterx.com/terms',
    'javascript:alert(1)//toosterx.com',
    '//toosterx.com/terms',
    'toosterx.com/terms',
    '<a href="https://evil.com">x</a>',
  ])('維持文字：%s', (body) => {
    const { container, hrefs } = draw(body);
    expect(hrefs).toEqual([]);
    expect(container.textContent).toBe(body);
  });

  it('沒有網址的內文只有原本那段文字；空內文不產生節點', () => {
    expect(renderSiteLinks('第一行\n第二行 <b>')).toEqual(['第一行\n第二行 <b>']);
    expect(renderSiteLinks('')).toEqual([]);
  });

  it('點擊走 openStaticPage，且不冒泡給站內路由', () => {
    const outer = vi.fn();
    const { container } = render(<div onClick={outer}>{renderSiteLinks(NOTICE)}</div>);
    expect(fireEvent.click(container.querySelector('a')!)).toBe(false);
    expect(openStaticPage).toHaveBeenCalledExactlyOnceWith('https://toosterx.com/terms');
    expect(outer).not.toHaveBeenCalled();
  });

  it('按住 Ctrl 點擊留給瀏覽器另開', () => {
    const { container } = draw(NOTICE);
    expect(fireEvent.click(container.querySelector('a')!, { ctrlKey: true })).toBe(true);
    expect(openStaticPage).not.toHaveBeenCalled();
  });
});
