// 程式檔載入失敗、守門正在等檔案恢復時，使用者已經在俱樂部表單輸入：不重載、輸入還在。用真的表單與 hook。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { _resetChunkReloadGuardForTest, installChunkReloadGuard, isChunkReloadScheduled } from '@/core/chunk-reload';
import { _resetFailedPreloadsForTest, installFailedPreloadRecorder } from '@/core/failed-preloads';
import { _resetRefreshReloadForTest, _setRefreshReloadForTest } from '@/core/refresh-reload';
import { _resetReloadSafetyForTest } from '@/core/reload-safety';
import { beginRouteLoad } from '@/core/route-load-pending';
import { createMinimalViewer } from '@/features/profile/data/viewer';
import { TeamFormModal } from './TeamFormModal';

vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }), getFirebaseCore: async () => ({ db: {} }) }));
vi.mock('@/data/callables', () => ({ callFn: vi.fn() }));

afterEach(() => {
  cleanup();
  _resetChunkReloadGuardForTest();
  _resetRefreshReloadForTest();
  _resetFailedPreloadsForTest();
  _resetReloadSafetyForTest();
  document.head.querySelectorAll('link').forEach((node) => node.remove());
  sessionStorage.clear();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it('等待途中在俱樂部表單輸入：取消重載、出手動提示，輸入內容還在', async () => {
  const reload = vi.fn();
  _setRefreshReloadForTest(reload);
  const fetchMock = vi.fn<typeof fetch>(async () => new Response('', { status: 404 }));
  vi.stubGlobal('fetch', fetchMock);
  history.replaceState(null, '', '/team-manage');
  installFailedPreloadRecorder();
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = '/assets/late.js';
  document.head.append(link);
  link.dispatchEvent(new Event('error'));
  installChunkReloadGuard();
  const settled = beginRouteLoad();
  const event = new Event('vite:preloadError', { cancelable: true });
  window.dispatchEvent(event);
  settled();
  expect(event.defaultPrevented).toBe(true);
  expect(isChunkReloadScheduled()).toBe(true);

  render(<TeamFormModal open mode="create" viewer={createMinimalViewer('u1')} onClose={vi.fn()} onSaved={vi.fn()} />);
  const name = screen.getByLabelText(/俱樂部名稱/) as HTMLInputElement;
  name.focus();
  fireEvent.input(name, { target: { value: '還沒存的名稱' } });

  await waitFor(() => expect(isChunkReloadScheduled()).toBe(false));
  // 之後檔案恢復也不會再自動重載。
  fetchMock.mockImplementation(async () => new Response('x'));
  await new Promise((resolve) => { setTimeout(resolve, 1_500); });
  expect(reload).not.toHaveBeenCalled();
  expect(document.getElementById('sw-reload-deferred-prompt')?.dataset.mode).toBe('chunk');
  expect((screen.getByLabelText(/俱樂部名稱/) as HTMLInputElement).value).toBe('還沒存的名稱');
});
