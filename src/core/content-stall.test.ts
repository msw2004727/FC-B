import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { _resetContentStallForTest, showContentStallHint, startContentStallCheck } from './content-stall';
import { _resetReloadSafetyForTest, showChunkFailurePrompt } from './reload-safety';

const hint = (): HTMLElement | null => document.getElementById('content-stall-hint');

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  _resetContentStallForTest();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

it('已經出現錯誤畫面時不再疊「連線暫時不穩定」', () => {
  startContentStallCheck({ path: '/tournaments' });
  document.body.innerHTML = '<main class="app-main"><section class="error-fallback"></section></main>';
  vi.advanceTimersByTime(6_000);
  expect(hint()).toBeNull();
});

it('一般連線卡住、沒有錯誤畫面時照常提示；首頁等 15 秒', () => {
  document.body.innerHTML = '<main class="app-main"></main>';
  startContentStallCheck({ path: '/tournaments' });
  vi.advanceTimersByTime(5_999);
  expect(hint()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(hint()).not.toBeNull();
  _resetContentStallForTest();
  startContentStallCheck({ path: '/' });
  vi.advanceTimersByTime(14_999);
  expect(hint()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(hint()?.dataset.homeRetry).toBe('true');
});

it('頁面還在全頁載入中（aria-busy）照常提示', () => {
  document.body.innerHTML = '<main class="app-main"><div class="page active" aria-busy="true"></div></main>';
  startContentStallCheck({ path: '/inbox' });
  vi.advanceTimersByTime(6_000);
  expect(hint()).not.toBeNull();
});

it('「載入失敗｜重新載入」與「再試一次」不同時出現：已有前者就不出，後出的把先出的收掉', () => {
  document.body.innerHTML = '<main class="app-main"></main>';
  showContentStallHint();
  expect(hint()).not.toBeNull();
  showChunkFailurePrompt(() => undefined);
  expect(hint()).toBeNull();
  startContentStallCheck({ path: '/teams' });
  vi.advanceTimersByTime(6_000);
  expect(hint()).toBeNull();
  _resetReloadSafetyForTest();
});
