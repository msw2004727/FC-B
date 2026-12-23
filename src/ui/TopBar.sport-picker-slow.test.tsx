// 活動資料模組下載很慢時：150ms 照原順序打開，晚到的數量只補亮綠點、不移動順序。
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { PICKER_SPORT_OPTIONS } from '@/core/sport-filter';
import { TopBar } from './TopBar';

const gate = vi.hoisted(() => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  return { ready, release };
});
vi.mock('@/features/events/data/events-repo', async () => {
  await gate.ready;
  return { getEventsRepo: () => ({ getSnapshot: () => ({ active: [{ sportTag: 'yoga', status: 'open' }], terminal: [] }) }) };
});
afterEach(cleanup);

it('最多等 150ms；晚到不重排', async () => {
  render(<TopBar drawerOpen={false} onMenuClick={() => undefined} />);
  const dropdown = document.querySelector('#sport-picker-dropdown')!;
  const keys = (): (string | null)[] => [...document.querySelectorAll('.sport-picker-item')].map((e) => e.getAttribute('data-sport'));
  fireEvent.click(document.querySelector('#sport-picker-btn')!);
  expect(dropdown.classList.contains('open')).toBe(false);
  await act(() => new Promise((r) => setTimeout(r, 250)));
  expect(dropdown.classList.contains('open')).toBe(true);
  const original = PICKER_SPORT_OPTIONS.map((o) => o.key);
  expect(keys()).toEqual(original);
  gate.release();
  await vi.waitFor(() => expect(document.querySelector('[data-sport="yoga"]')!.classList.contains('has-events')).toBe(true));
  expect(keys()).toEqual(original);
});
