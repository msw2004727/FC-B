// 使用次數統計的頁面掛點：路徑變動才算一次，傳出去的是路由樣板，不是實際網址。
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';

const h = vi.hoisted(() => ({ pages: [] as string[], bump: (): void => undefined, move: (_url: string): void => undefined }));

vi.mock('@/core/tally', async (original) => ({
  ...(await original<typeof import('@/core/tally')>()),
  tallyPage: (find: () => string) => h.pages.push(find()),
}));
vi.mock('@/core/feature-registry', async () => {
  const { useState } = await import('preact/hooks');
  const { useLocation } = await import('preact-iso');
  const page = (text: string) => async () => ({
    default: () => {
      h.move = useLocation().route;
      return <p>{text}</p>;
    },
  });
  const routes = [
    { path: '/', load: page('首頁') },
    { path: '/events/:id', load: page('活動頁') },
    { path: '/teams/:id/edit', load: page('編輯頁') },
  ];
  return {
    useRegistryVersion: () => {
      const [version, setVersion] = useState(0);
      h.bump = () => setVersion((v) => v + 1);
      return version;
    },
    getActiveRoutes: () => routes.map((r) => ({ ...r })),
  };
});
vi.mock('@/ui/TopBar', () => ({ TopBar: () => null }));
vi.mock('@/ui/BottomNav', () => ({ BottomNav: () => null }));
vi.mock('@/ui/SideDrawer', () => ({ SideDrawer: () => null }));
vi.mock('@/core/font-size', () => ({ initFontSize: () => undefined }));
vi.mock('@/data/auth', () => ({ onAuthChanged: () => () => undefined, getCurrentUser: async () => null, signIn: vi.fn() }));

import { App } from './App';

beforeEach(() => {
  h.pages.length = 0;
});
afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

async function go(url: string, text: string): Promise<void> {
  act(() => h.move(url));
  await screen.findByText(text);
}

it('換路徑才計；只換查詢字串、重新渲染、功能清單變動都不計', async () => {
  render(<App />);
  await screen.findByText('首頁');
  expect(h.pages).toEqual(['/']);
  await go('/events/ce_1', '活動頁');
  await go('/events/ce_1?tab=2', '活動頁');
  act(() => h.bump());
  await screen.findByText('活動頁');
  expect(h.pages).toEqual(['/', '/events/:id']);
  await go('/events/ce_2', '活動頁');
  await go('/teams/t1/edit', '編輯頁');
  expect(h.pages).toEqual(['/', '/events/:id', '/events/:id', '/teams/:id/edit']);
});

it('分享連結只計轉址後的頁面', async () => {
  history.replaceState(null, '', '/?event=ce_123_abc');
  render(<App />);
  await screen.findByText('活動頁');
  await waitFor(() => expect(h.pages).toEqual(['/events/:id']));
});

it('對不到的路徑記 other', async () => {
  history.replaceState(null, '', '/no/such/page');
  render(<App />);
  await waitFor(() => expect(h.pages).toEqual(['other']));
});
