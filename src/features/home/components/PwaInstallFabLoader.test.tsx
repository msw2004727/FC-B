// 首頁左下光球開關（站台顯示設定 pwaFab）：監看回呼關就不畫；開著照原本的「可安裝才顯示」判斷。
import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({ pwaFab: true, whenCalls: 0, cb: null as null | ((on: boolean) => void), unwatched: 0, stopped: 0 }));
vi.mock('@/data/site-display', () => ({
  watchSiteDisplayFlag: vi.fn((_f: string, cb: (on: boolean) => void) => {
    st.cb = cb;
    cb(st.pwaFab);
    return () => {
      st.unwatched += 1;
    };
  }),
}));
vi.mock('./PwaInstallFab', () => ({
  DailyAppPrompt: () => <span>每日提示</span>,
  PwaInstallFab: () => <button type="button">加到主畫面</button>,
  whenPwaFabShouldShow: (show: () => void) => {
    st.whenCalls += 1;
    show();
    return () => {
      st.stopped += 1;
    };
  },
}));

import { PwaInstallFabLoader } from './PwaInstallFabLoader';

beforeEach(() => {
  st.pwaFab = true;
  st.whenCalls = 0;
  st.cb = null;
  st.unwatched = 0;
  st.stopped = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
}

describe('PwaInstallFabLoader', () => {
  it('開著：照原本流程顯示', async () => {
    const r = render(<PwaInstallFabLoader />);
    await flush();
    expect(st.whenCalls).toBe(1);
    expect(r.queryByText('加到主畫面')).toBeTruthy();
  });
  it('關掉：不顯示', async () => {
    st.pwaFab = false;
    const r = render(<PwaInstallFabLoader />);
    await flush();
    expect(r.queryByText('加到主畫面')).toBeNull();
    expect(r.queryByText('每日提示')).toBeTruthy();
  });
  it('開著時後台改成關：收起', async () => {
    const r = render(<PwaInstallFabLoader />);
    await flush();
    expect(r.queryByText('加到主畫面')).toBeTruthy();
    act(() => st.cb!(false));
    expect(r.queryByText('加到主畫面')).toBeNull();
  });
  it('卸載時取消監看與排程', async () => {
    const r = render(<PwaInstallFabLoader />);
    await flush();
    r.unmount();
    expect(st.unwatched).toBe(1);
    expect(st.stopped).toBe(1);
  });
});
