import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../moderation-i18n', () => ({ useModerationT: () => (key: string) => key }));
vi.mock('../actions', () => ({ confirmUnblock: vi.fn() }));
vi.mock('../data/block-store', () => ({ getBlockCount: () => 2 }));
vi.mock('../data/use-blocks', () => ({
  useBlocks: () => ({
    loaded: true,
    isBlocked: () => true,
    isBusy: () => false,
    list: [
      { uid: 'U-1', name: '小傑', photo: 'https://img.example/gone.jpg', at: 1 },
      { uid: 'U-2', name: '阿明', photo: 'https://img.example/ok.jpg', at: 2 },
    ],
  }),
}));

import { BlockList } from './BlockList';

afterEach(cleanup);

it('頭像載不到：只有那一位退回首字', () => {
  const { container } = render(<BlockList />);
  const [gone, ok] = Array.from(container.querySelectorAll('.mod-bl-av'));
  fireEvent.error(gone!.querySelector('img')!);
  expect(gone!.querySelector('img')).toBeNull();
  expect(gone!.textContent).toBe('小');
  expect(ok!.querySelector('img')!.getAttribute('src')).toBe('https://img.example/ok.jpg');
});
