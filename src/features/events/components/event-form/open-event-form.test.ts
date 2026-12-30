import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openEventForm } from './create-resume-loader';

const mocks = vi.hoisted(() => ({ load: vi.fn(), wait: vi.fn() }));
vi.mock('@/core/chunk-reload', () => ({ waitForChunkReloadCancelled: mocks.wait }));

const Form = () => null;
const ready = vi.fn();
const warn = vi.fn();
const close = vi.fn();
let cancelReload!: () => void;
const settle = (): Promise<void> => new Promise((ok) => { setTimeout(ok); });

beforeEach(() => {
  vi.clearAllMocks();
  history.replaceState(null, '', '/activities');
  mocks.load.mockRejectedValue(new Error('chunk'));
  mocks.wait.mockImplementation(() => new Promise<void>((ok) => { cancelReload = ok; }));
});
afterEach(() => { history.replaceState(null, '', '/'); });

it('載到了：交出表單，不提示、不關', async () => {
  mocks.load.mockResolvedValue(Form);
  openEventForm(mocks.load, ready, warn, close);
  await settle();
  expect(ready.mock.calls).toEqual([[Form]]);
  expect(warn).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('沒有排重載：馬上提示一次並關閉', async () => {
  mocks.wait.mockResolvedValue(undefined);
  openEventForm(mocks.load, ready, warn, close);
  await settle();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

it('已排重載：先不提示、不關；取消後才各一次', async () => {
  openEventForm(mocks.load, ready, warn, close);
  await settle();
  expect(warn).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  cancelReload();
  await settle();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

it('等待中已換到別頁（舊頁還掛著）：不提示，仍收掉等待狀態', async () => {
  openEventForm(mocks.load, ready, warn, close);
  await settle();
  history.replaceState(null, '', '/teams');
  cancelReload();
  await settle();
  expect(warn).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});

it('等待中取消（卸載或關掉）：之後什麼都不做', async () => {
  const cancel = openEventForm(mocks.load, ready, warn, close);
  await settle();
  cancel();
  cancelReload();
  await settle();
  expect(warn).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});
