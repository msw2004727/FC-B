import { expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('firebase/auth', () => ({ getIdTokenResult: h.read }));

import { isAppleUser } from './apple-member';

it.each([[{ authSource: 'apple' }, true], [{ authSource: 'line' }, false], [{ authSource: true }, false], [{}, false]])('標記 %j → %s', async (claims, apple) => {
  h.read.mockResolvedValue({ claims });
  await expect(isAppleUser({} as never)).resolves.toBe(apple);
});

it('讀不到：當成不是', async () => {
  h.read.mockRejectedValue(new Error('offline'));
  await expect(isAppleUser({} as never)).resolves.toBe(false);
});
