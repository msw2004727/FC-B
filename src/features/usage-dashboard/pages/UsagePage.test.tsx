// 使用分析頁：權限不足 0 讀、每次只讀一份區間＋健康狀態、切回不重讀、沒有資料與讀取失敗分開。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({
  viewer: null as unknown,
  docs: {} as Record<string, unknown>,
  fail: new Set<string>(),
  reads: [] as string[],
  callFn: vi.fn(),
}));
vi.mock('@/data/callables', () => ({ callFn: s.callFn }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  getDoc: async (path: string) => {
    s.reads.push(path);
    if (s.fail.has(path)) throw Object.assign(new Error(path), { code: 'permission-denied' });
    return { exists: () => path in s.docs, data: () => s.docs[path] };
  },
}));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => null }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('@/features/admin-users/data/viewer-ready', () => ({ isViewerPermissionsLoaded: () => true }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => s.viewer }));

import { USAGE_30D, USAGE_ALL, USAGE_HEALTH, USAGE_RANGE } from '../../ops-dashboard/board/contract-fixtures';
import UsagePage, { healthView } from './UsagePage';

const viewer = (ok: boolean): unknown => ({ uid: 'U', hasPermission: (code: string) => ok && code === 'admin.usage.entry' });
const totals = (visit: number): unknown => ({ p: {}, all: { visit, dev_day: 280 }, t: {} });
const windowDoc = (days: number, visit: number): unknown => ({ days, asOf: '2026-12-22', curDays: days, prevDays: days, cur: totals(visit), prev: totals(visit), series: [] });

beforeEach(() => {
  s.viewer = viewer(true);
  s.reads.length = 0;
  s.fail.clear();
  s.docs = {
    'usageWindows/30d': windowDoc(30, 4321),
    'usageWindows/7d': windowDoc(7, 987),
    'usageHealth/latest': { lastDate: '2026-12-22', lastRunAt: { toMillis: () => Date.now() }, yesterday: { batches: 55 }, windows: ['7d', '28d', '30d', '60d', '90d', 'all'] },
  };
  s.callFn.mockReset();
});
afterEach(cleanup);

describe('UsagePage', () => {
  it('沒有權限：不讀任何文件', async () => {
    s.viewer = viewer(false);
    render(<UsagePage />);
    await screen.findByText('權限不足');
    expect(s.reads).toEqual([]);
  });

  it('進頁讀 2 份；切期間再讀那一份，切回不重讀', async () => {
    render(<UsagePage />);
    await screen.findByText('4,321');
    expect([...s.reads].sort()).toEqual(['usageHealth/latest', 'usageWindows/30d']);
    fireEvent.click(screen.getByRole('button', { name: '7 天' }));
    await screen.findByText('987');
    expect([...s.reads].sort()).toEqual(['usageHealth/latest', 'usageWindows/30d', 'usageWindows/7d']);
    const n = s.reads.length;
    fireEvent.click(screen.getByRole('button', { name: '30 天' }));
    await screen.findByText('4,321');
    expect(s.reads).toHaveLength(n);
  });

  it('健康狀態讀不到：數字照常顯示，只少了更新時間', async () => {
    s.fail.add('usageHealth/latest');
    render(<UsagePage />);
    await screen.findByText('4,321');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/更新於/)).toBeNull();
  });

  it('某天少於 5 次：趨勢圖不畫到圖外', async () => {
    s.docs['usageWindows/30d'] = { ...(windowDoc(30, 4321) as object), series: [{ d: '2026-12-21', m: { visit: 10 } }, { d: '2026-12-22', m: { visit: -1 } }] };
    const { container } = render(<UsagePage />);
    await screen.findByText('少於 5');
    expect(Number(container.querySelector('.ua-trend circle')!.getAttribute('cy'))).toBeLessThanOrEqual(110);
  });

  it('還沒有彙總：顯示「還沒有數字」', async () => {
    s.docs = {};
    render(<UsagePage />);
    await screen.findByText('還沒有數字');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('讀取失敗：顯示失敗與重試，不當成沒有資料；切到讀得到的期間會恢復', async () => {
    s.fail.add('usageWindows/30d');
    render(<UsagePage />);
    await screen.findByRole('alert');
    expect(screen.queryByText('還沒有數字')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '7 天' }));
    await screen.findByText('987');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '30 天' }));
    await screen.findByRole('alert');
    s.fail.clear();
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await screen.findByText('4,321');
  });
});

describe('期間與新舊後端', () => {
  const buttons = (): (string | null)[] => [...document.querySelectorAll('.bd-seg button')].map((el) => el.textContent);
  const click = (name: string): void => { fireEvent.click(screen.getByRole('button', { name })); };
  const tab = (name: string): void => { fireEvent.click(screen.getByRole('tab', { name })); };
  const text = (sel: string): string => document.querySelector(sel)?.textContent ?? '';
  const health = (patch: object = {}): unknown => ({ ...USAGE_HEALTH, lastRunAt: { toMillis: () => Date.now() }, ...patch });
  function contractDocs(patch: object = {}): void {
    s.docs = { 'usageHealth/latest': health(patch), 'usageWindows/30d': USAGE_30D, 'usageWindows/all': USAGE_ALL, 'usageWindows/7d': windowDoc(7, 987) };
  }

  it('契約範例：通知三張卡、文字被擋、少於 5', async () => {
    contractDocs();
    render(<UsagePage />);
    await screen.findByText('3,413');
    expect(buttons()).toEqual(['7 天', '30 天', '60 天', '90 天', '全部', '自訂']);
    tab('通知');
    expect(text('[data-board="devices"]')).toContain('網頁208');
    expect(text('[data-board="devices"]')).toContain('iPhone App48');
    expect(text('[data-board="delivery"]')).toContain('1,2601,20496%');
    expect(text('[data-board="switches"]')).toContain('41');
    tab('失敗');
    expect(text('[data-board="text"]')).toContain('俱樂部少於 5');
    expect(text('[data-board="text"]')).toContain('活動7');
  });

  it('全部：寫從哪天起；推播是空的寫資料還不夠；沒有任何一次被擋也寫資料還不夠', async () => {
    contractDocs();
    render(<UsagePage />);
    await screen.findByText('3,413');
    click('全部');
    await waitFor(() => expect(text('.bd-since')).toBe('2026/12/24 起'));
    expect(document.querySelector('.ua-sofar')).toBeNull();
    expect(document.querySelectorAll('.od-delta')).toHaveLength(0);
    tab('通知');
    expect(text('[data-board="delivery"]')).toContain('資料還不夠');
    tab('失敗');
    expect(text('[data-board="text"]')).toContain('資料還不夠');
  });

  it('沒有上一期：各頁籤都不顯示變化；上一期不完整：顯示一槓。其他期間缺日照樣寫目前累積', async () => {
    const page = (prevDays: number) => ({ ...(windowDoc(30, 4321) as object), curDays: 28, prevDays, cur: { p: {}, all: { visit: 4321, pv_activities: 90 }, t: { sp_blog: 12, wr_event_favorite_ok: 9, rs_signup_profile: 8 } } });
    for (const [prevDays, marks] of [[0, 0], [12, 1]] as const) {
      contractDocs();
      s.docs['usageWindows/30d'] = page(prevDays);
      render(<UsagePage />);
      await screen.findByText('4,321');
      expect(text('.ua-sofar')).toBe('目前累積 28 天');
      for (const name of ['總覽', '頁面', '功能', '失敗']) {
        tab(name);
        const found = [...document.querySelectorAll('.od-delta')].map((el) => el.textContent);
        expect(found.length > 0, name).toBe(marks > 0);
        expect(found.every((v) => v === '—')).toBe(true);
      }
      cleanup();
    }
  });

  it('固定期間：上一期早一天就不顯示變化，剛好從第一天開始就顯示', async () => {
    for (const [start, prevDays, shown] of [['2027-01-22', 29, false], ['2027-01-23', 30, true]] as const) {
      contractDocs();
      s.docs['usageWindows/30d'] = { ...(windowDoc(30, 4321) as object), start, prevDays };
      render(<UsagePage />);
      await screen.findByText('4,321');
      expect(document.querySelectorAll('.od-delta').length > 0).toBe(shown);
      cleanup();
    }
  });

  it('固定期間起算未滿：趨勢從第一天有資料開始，和自訂同一段的圖相同，目前累積照寫', async () => {
    const all = Array.from({ length: 30 }, (_, i) => ({ d: `2026-12-${String(i + 1).padStart(2, '0')}`, m: i < 18 || i === 22 ? null : { visit: 10 + i, dev_day: 5 } }));
    const draw = async (days: number, series: unknown[]): Promise<string> => {
      contractDocs();
      s.docs['usageWindows/30d'] = { ...(windowDoc(30, 4321) as object), days, curDays: 11, prevDays: 0, series };
      const { container } = render(<UsagePage />);
      await screen.findByText('4,321');
      expect(text('.ua-sofar')).toBe('目前累積 11 天');
      const html = container.querySelector('.ua-trend')!.innerHTML;
      cleanup();
      return html;
    };
    const fixed = await draw(30, all);
    expect(fixed).toBe(await draw(12, all.slice(18)));
    expect(fixed).toContain('12/19');
    expect(fixed).not.toContain('12/01');
    expect(fixed.match(/ d="([^"]+)"/)![1]!.match(/M/g)).toHaveLength(2);
  });

  it('舊後端（沒有 windows、devices、push）：只有 7、90 天，改讀 7 天，不顯示失敗也沒有通知與文字卡', async () => {
    s.docs = { 'usageHealth/latest': health({ windows: undefined, devices: undefined }), 'usageWindows/7d': windowDoc(7, 987) };
    const seen: string[] = [];
    render(<UsagePage />);
    const watch = new MutationObserver(() => seen.push(document.body.textContent ?? ''));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await screen.findByText('987');
    watch.disconnect();
    expect(seen.join()).not.toMatch(/讀取失敗|還沒有數字/);
    expect(buttons()).toEqual(['7 天', '90 天', '自訂']);
    expect(screen.queryByRole('tab', { name: '通知' })).toBeNull();
    tab('功能');
    expect(screen.queryByRole('button', { name: '管理員' })).toBeNull();
    tab('失敗');
    expect(document.querySelector('[data-board="text"]')).toBeNull();
  });

  it('30 天讀取被拒：顯示失敗，7 天切得回去；彙總過但沒有那一份也是失敗，期間列還在', async () => {
    contractDocs();
    s.fail.add('usageWindows/30d');
    render(<UsagePage />);
    await screen.findByRole('alert');
    click('7 天');
    await screen.findByText('987');
    click('60 天');
    await screen.findByRole('alert');
    expect(screen.queryByText('還沒有數字')).toBeNull();
    expect(buttons()).toHaveLength(6);
  });

  it('健康狀態讀不到：期間鈕全畫', async () => {
    contractDocs();
    s.fail.add('usageHealth/latest');
    render(<UsagePage />);
    await screen.findByText('3,413');
    expect(buttons()).toHaveLength(6);
  });

  it('自訂不到 7 天：沒有平台選單、從哪裡打開與回訪；之前選的平台不影響', async () => {
    contractDocs();
    s.callFn.mockResolvedValue(USAGE_RANGE);
    render(<UsagePage />);
    await screen.findByText('3,413');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'web' } });
    await screen.findByText('1,010');
    click('自訂');
    click('查詢');
    await screen.findByText('260');
    expect(s.callFn).toHaveBeenCalledWith('getDashboardRange', { page: 'usage', start: '2027-01-16', end: '2027-01-22' });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.body.textContent).not.toMatch(/從哪裡打開|新裝置回來的比例|目前累積/);
    expect(document.querySelectorAll('.ua-trend text')).toHaveLength(5);
  });

  it('自訂失敗：原來的數字都在', async () => {
    contractDocs();
    s.callFn.mockRejectedValue({ code: 'functions/not-found' });
    render(<UsagePage />);
    await screen.findByText('3,413');
    click('自訂');
    click('查詢');
    expect((await screen.findByRole('alert')).textContent).toBe('讀取失敗，仍顯示 30 天');
    expect(screen.getByText('3,413')).toBeTruthy();
  });

  it('管理員的操作：30 天有清單，其他期間提示改成 30 天', async () => {
    contractDocs();
    s.docs['usageWindows/30d'] = { ...USAGE_30D, staff: { ac_resolve_report_ok: -1 } };
    render(<UsagePage />);
    await screen.findByText('3,413');
    tab('功能');
    click('管理員');
    expect(text('.ua-rows')).toContain('少於 5');
    click('7 天');
    await screen.findByText('管理員的操作只有 30 天的統計，請把上方改成 30 天');
  });
});

describe('healthView', () => {
  const at = (iso: string): number => Date.parse(iso);
  it('04:00 前還沒彙總昨天不算落後，之後才標', () => {
    const doc = { lastDate: '2026-12-21', ranAt: at('2026-12-22T03:20:00+08:00'), batches: 1 };
    expect(healthView(doc, at('2026-12-23T03:30:00+08:00'))).toMatchObject({ when: '昨天 03:20', stale: false });
    expect(healthView(doc, at('2026-12-23T04:00:00+08:00'))!.stale).toBe(true);
    expect(healthView({ ...doc, lastDate: '2026-12-22' }, at('2026-12-23T09:00:00+08:00'))!.stale).toBe(false);
    expect(healthView(null, 0)).toBeNull();
  });
});
