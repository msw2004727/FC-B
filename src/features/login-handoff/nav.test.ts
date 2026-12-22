import { afterEach, expect, it } from 'vitest';
import { _resetLeavingForTest, isLeaving } from '@/core/leaving';
import { _setReplaceForTest, replacePage } from './nav';

afterEach(() => {
  _setReplaceForTest(null);
  _resetLeavingForTest();
});

it('換頁前先標記離站（iPhone 的 location.replace 可能不發 pagehide）', () => {
  let leaving = false;
  _setReplaceForTest(() => { leaving = isLeaving(); });
  replacePage('/x');
  expect(leaving).toBe(true);
});
