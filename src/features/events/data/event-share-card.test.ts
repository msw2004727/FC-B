import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextShareCard, SHARE_CARDS } from './event-share-card';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it('名單由小到大、沒有重複', () => {
  expect([...SHARE_CARDS]).toEqual([...new Set(SHARE_CARDS)].sort((a, b) => Number(a) - Number(b)));
});

it('從編號最小的開始依序輪流，到最後一張再回第一張', () => {
  const seen = Array.from({ length: SHARE_CARDS.length * 2 + 1 }, () => nextShareCard());
  expect(seen).toEqual([...SHARE_CARDS, ...SHARE_CARDS, SHARE_CARDS[0]]);
});

it('只存圖片編號；存了不認得的值就從第一張開始', () => {
  localStorage.setItem('toosterx:share-card', 'old');
  expect(nextShareCard()).toBe(SHARE_CARDS[0]);
  expect({ ...localStorage }).toEqual({ 'toosterx:share-card': SHARE_CARDS[0] });
});

it('讀寫都失敗時照樣給名單內的編號', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(nextShareCard()).toBe(SHARE_CARDS[0]);
});
