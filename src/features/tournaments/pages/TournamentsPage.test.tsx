import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetSportFilterForTest, getActiveSport, setActiveSport } from '@/core/sport-filter';
import { SPORTS } from '@/features/events/data/sports';
import type { ViewerView } from '@/features/profile/data/viewer';
import zhTw from '../locales/zh-TW.json';
import type { TournamentCard } from '../data/card-model';
import TournamentsPage, { TOURNAMENTS_LOAD_TIMEOUT_MS } from './TournamentsPage';
import { resetCardsCacheForTest } from '../data/cards-cache';

// ── i18n：直接用 zh-TW 字典 ────────────────────────────
function flatten(obj: Record<string, unknown>, prefix: string, out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = `${prefix}.${key}`;
    if (value && typeof value === 'object') flatten(value as Record<string, unknown>, path, out);
    else out[path] = String(value);
  }
  return out;
}
const dict = flatten(zhTw as Record<string, unknown>, 'tournaments');

// 本檔驗「開關關閉＝現行外部清單」的行為、讀取預算與快照；COMPETITIONS_ENABLED 改 true 上線後仍固定以關閉跑。
// 開關打開的行為由 TournamentsPage.gate*.test.tsx 負責（賽事第 4 步第一次上線，取代原本依建置期常數實值跑）。
vi.mock('@/feature-overrides', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/feature-overrides')>();
  return { ...actual, COMPETITIONS_ENABLED: false };
});

vi.mock('@/i18n/i18n', () => ({
  // 「＋ 新增賽事」改用站內 Button（內含 Text，會讀目前語系）。
  getCurrentLocale: () => 'zh-TW',
  t: (key: string) => key,
  useT: () => (key: string, params?: Record<string, unknown>) => {
    let text = dict[key] ?? key;
    for (const [k, v] of Object.entries(params ?? {})) text = text.replace(`{${k}}`, String(v));
    return text;
  },
  lt: (_key: string, fallback?: string) => fallback ?? _key,
  useLegacyT: () => (_key: string, fallback?: string) => fallback ?? _key,
}));

const mockUseViewer = vi.fn<() => ViewerView>();
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => mockUseViewer() }));
// 登入狀態已確定的帳號：預設與畫面帳號相同；測「尚未確定」時改成 undefined。
const authState = { pending: false };
vi.mock('@/data/auth', () => ({
  getLastKnownAuthUid: () => (authState.pending ? undefined : mockUseViewer().uid ?? null),
}));

// ── Firestore SDK 層：用來斷言「進頁只發 1 個查詢、切頁籤／開關不重讀」────
const sdk = {
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  collection: vi.fn((_db: unknown, name: string) => ({ collection: name })),
  orderBy: vi.fn((field: string, dir: string) => ({ orderBy: [field, dir] })),
  limit: vi.fn((n: number) => ({ limit: n })),
  query: vi.fn((c: unknown, ...rest: unknown[]) => ({ c, rest })),
};
vi.mock('@/data/firestore-sdk', () => ({ loadFirestoreSdk: async () => sdk }));
vi.mock('@/data/firebase', () => ({
  getFirebase: async () => ({ db: {} }),
  shouldUseEmulator: () => false,
}));

const mockSave = vi.fn();
const mockDelete = vi.fn();
const mockUpload = vi.fn();
vi.mock('../data/cards-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/cards-repo')>();
  return {
    ...actual,
    newTournamentCardId: () => 'tc_new',
    saveTournamentCard: (...args: unknown[]) => mockSave(...args),
    deleteTournamentCard: (...args: unknown[]) => mockDelete(...args),
    uploadTournamentCardImage: (...args: unknown[]) => mockUpload(...args),
  };
});

const mockConfirm = vi.fn<(message: string) => Promise<boolean>>();
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: (message: string) => mockConfirm(message) }));

const mockToast = vi.fn();
vi.mock('@/ui/Toast', () => ({ toast: { show: (options: unknown) => mockToast(options) } }));

// 開關是 false：這支測試檔不改寫 feature-overrides。站內 chunk 被載入才會計數。
const inAppChunk = vi.hoisted(() => ({ imports: 0 }));
vi.mock('@/features/competitions/components/InAppSection', () => {
  inAppChunk.imports += 1;
  return { InAppSection: () => null };
});

vi.mock('@/features/events/components/event-form/ImageCropper', async () => {
  const { h } = await import('preact');
  return {
    ImageCropper: ({ onConfirm }: { onConfirm(dataUrl: string): void }) =>
      h('button', { type: 'button', onClick: () => onConfirm('data:image/webp;base64,CROPPED') }, 'cropper-ok'),
  };
});

// ── 測試資料（今天＝台北 2026-11-02）────────────────────
const DOCS = [
  { id: 'tc_league', data: { name: '2027 春季聯賽', type: 'league', startDate: '2027-03-06', endDate: '2027-05-29', url: 'https://league.example.com/' } },
  { id: 'tc_feda', data: { name: 'FEDA CUP 2026 飛達盃', type: 'cup', startDate: '2026-10-09', endDate: '2026-10-11', url: 'https://cup.toosterx.com/', image: 'https://storage.example/feda.webp', imagePath: 'images/tournamentCards/tc_feda/cover_1.webp' } },
  { id: 'tc_friendly', data: { name: '週末友誼賽', type: 'friendly', startDate: '2026-11-15', endDate: '2026-11-15', url: 'https://friendly.example.com/' } },
];

function viewer(overrides: Partial<ViewerView> = {}): ViewerView {
  return {
    uid: 'u_user',
    role: 'user',
    roleLevel: 0,
    teamIds: new Set(),
    capabilities: [],
    displayName: '用戶',
    pictureUrl: null,
    hasPermission: () => false,
    ...overrides,
  };
}
const MANAGER = viewer({
  uid: 'u_admin',
  role: 'admin',
  hasPermission: (code: string) => code === 'admin.tournaments.manage_all',
});

function names(): string[] {
  return Array.from(document.querySelectorAll('.cpl-xcard__name')).map((el) => el.textContent ?? '');
}

// @testing-library/preact 在載入 preact/compat 後會把 fireEvent.change 改發 input 事件（表單用 createPortal 會載入 compat），
// 下拉選單與檔案欄位的 onChange 聽的是原生 change，所以這兩種直接派送原生 change 事件（同 AdminBannersPage.test 的選檔寫法）。
async function dispatchChange(el: Element): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function fill(id: string, value: string): Promise<void> {
  const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement;
  if (el.tagName === 'SELECT') {
    el.value = value;
    await dispatchChange(el);
  } else {
    fireEvent.input(el, { target: { value } });
  }
}

async function renderLoaded(): Promise<void> {
  render(<TournamentsPage />);
  await waitFor(() => expect(names().length).toBeGreaterThan(0));
}

beforeEach(() => {
  resetCardsCacheForTest();
  authState.pending = false;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-02T04:00:00Z'));
  sdk.getDocs.mockResolvedValue({ docs: DOCS.map((d) => ({ id: d.id, data: () => d.data })) });
  mockUseViewer.mockReturnValue(viewer());
  mockConfirm.mockResolvedValue(true);
  mockDelete.mockResolvedValue(undefined);
  mockUpload.mockResolvedValue({ url: 'https://storage.example/new.webp', path: 'images/tournamentCards/tc_new/cover_1.webp' });
  mockSave.mockImplementation(async (input: { existing: TournamentCard | null; id: string; write: Record<string, string>; image: { url: string; path: string } | null }) => ({
    id: input.existing ? input.existing.id : input.id,
    ...input.write,
    image: input.image?.url ?? input.existing?.image ?? '',
    imagePath: input.image?.path ?? input.existing?.imagePath ?? '',
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('清單與讀取預算', () => {
  it('進頁只發 1 個查詢，開始日新→舊', async () => {
    await renderLoaded();
    expect(sdk.getDocs).toHaveBeenCalledTimes(1);
    expect(sdk.getDoc).not.toHaveBeenCalled();
    expect(sdk.collection).toHaveBeenCalledWith(expect.anything(), 'tournamentCards');
    expect(sdk.orderBy).toHaveBeenCalledWith('startDate', 'desc');
    expect(sdk.limit).toHaveBeenCalledWith(100);
    expect(names()).toEqual(['2027 春季聯賽', '週末友誼賽', 'FEDA CUP 2026 飛達盃']);
  });

  it('頁籤與「顯示已結束」都在前端篩，不重讀', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('tab', { name: '盃賽' }));
    expect(names()).toEqual(['FEDA CUP 2026 飛達盃']);
    expect(screen.getByRole('tab', { name: '盃賽' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: '聯賽' }));
    expect(names()).toEqual(['2027 春季聯賽']);

    fireEvent.click(screen.getByRole('tab', { name: '全部' }));
    const toggle = document.getElementById('tc-show-ended') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(names()).toEqual(['2027 春季聯賽', '週末友誼賽']);

    fireEvent.click(screen.getByRole('tab', { name: '盃賽' }));
    expect(names()).toEqual([]);
    expect(screen.getByText('目前沒有賽事')).toBeTruthy();

    expect(sdk.getDocs).toHaveBeenCalledTimes(1);
  });

  it('開關關閉時沒有來源切換，DOM 是新外觀的外部清單（快照）', async () => {
    await renderLoaded();
    const root = document.querySelector('.tournaments-root');
    expect(root).toBeTruthy();
    expect(root?.hasAttribute('data-v2')).toBe(false);
    expect(document.querySelector('.cpl-src')).toBeNull();
    expect(document.querySelector('.cpl-chip')).toBeNull();
    expect(document.querySelector('.cpl-cover')).toBeNull();
    expect(document.querySelector('[data-inapp]')).toBeNull();
    expect(inAppChunk.imports).toBe(0);
    expect(root?.textContent ?? '').not.toContain('站內賽事');
    expect(root?.textContent ?? '').not.toContain('外部賽事');
    expect(root?.textContent ?? '').not.toContain('只看我的');
    expect(document.getElementById('tc-show-ended')).toBeTruthy();
    expect(names()).toEqual(['2027 春季聯賽', '週末友誼賽', 'FEDA CUP 2026 飛達盃']);
    expect(sdk.getDocs).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#page-tournaments')?.innerHTML).toMatchSnapshot();
  });

  it('已結束卡片套 ended（灰階）；未結束不套', async () => {
    await renderLoaded();
    expect(document.querySelector('[data-card-id="tc_feda"]')?.classList.contains('ended')).toBe(true);
    expect(document.querySelector('[data-card-id="tc_friendly"]')?.classList.contains('ended')).toBe(false);
  });

  // 測試同步更新：外連共用分頁
  it('整張卡片保留 href，點擊同步走共用外連；日期與類型標籤', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await renderLoaded();
    const link = document.querySelector('[data-card-id="tc_feda"] a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://cup.toosterx.com/');
    expect(link.getAttribute('target')).toBeNull();
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith('https://cup.toosterx.com/', 'toosterx_external');
    open.mockRestore();
    expect(link.textContent).toContain('2026/10/09～10/11');
    expect(link.textContent).toContain('盃賽');
    expect((link.querySelector('img') as HTMLImageElement).getAttribute('src')).toBe('https://storage.example/feda.webp');
  });

  it('修飾鍵、非左鍵、已 preventDefault 的賽事卡不攔截', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await renderLoaded();
    const link = document.querySelector('[data-card-id="tc_feda"] a') as HTMLAnchorElement;
    const seen: boolean[] = [];
    link.addEventListener('click', (event) => {
      seen.push(event.defaultPrevented);
    });
    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      fireEvent.click(link, { button: 0, ...init });
    }
    expect(seen).toEqual([false, false, false, false, false]);
    link.addEventListener('click', (event) => event.preventDefault(), { capture: true });
    fireEvent.click(link);
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('載入中有圈、骨架與「載入中...」，讀完換成賽事卡', async () => {
    let release!: (value: { docs: Array<{ id: string; data: () => unknown }> }) => void;
    sdk.getDocs.mockReturnValueOnce(new Promise((resolve) => {
      release = resolve;
    }));
    render(<TournamentsPage />);
    const status = await screen.findByRole('status');
    expect(status.classList.contains('reg-loading')).toBe(true);
    expect(status.textContent).toContain('載入中...');
    expect(status.getAttribute('aria-busy')).toBeNull();
    expect(status.parentElement?.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelectorAll('.reg-loading-skeleton-row')).toHaveLength(3);
    expect(document.querySelector('.cpl-xcard')).toBeNull();
    release({ docs: DOCS.map((d) => ({ id: d.id, data: () => d.data })) });
    await waitFor(() => expect(names().length).toBe(3));
    expect(document.querySelector('.reg-loading')).toBeNull();
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it('載入失敗顯示重試，按下才重讀', async () => {
    sdk.getDocs.mockRejectedValueOnce(new Error('offline'));
    render(<TournamentsPage />);
    await waitFor(() => expect(screen.getByText('載入失敗，請稍後重試')).toBeTruthy());
    expect(document.querySelector('.reg-loading')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('載入失敗，請稍後重試');
    fireEvent.click(screen.getByText('重試'));
    await waitFor(() => expect(names().length).toBe(3));
    expect(sdk.getDocs).toHaveBeenCalledTimes(2);
  });
});

describe('管理按鈕（與寫入同一個判斷）', () => {
  it('一般用戶看不到「＋ 新增賽事」與鉛筆', async () => {
    await renderLoaded();
    expect(screen.queryByText('＋ 新增賽事')).toBeNull();
    expect(document.querySelectorAll('.cpl-xcard__edit').length).toBe(0);
  });

  it('沒有權限碼的 coach 也看不到', async () => {
    mockUseViewer.mockReturnValue(viewer({ uid: 'u_coach', role: 'coach' }));
    await renderLoaded();
    expect(screen.queryByText('＋ 新增賽事')).toBeNull();
    expect(document.querySelectorAll('.cpl-xcard__edit').length).toBe(0);
  });

  it('只有 admin.tournaments.entry 的 coach 看不到（.entry 不是動作授權）', async () => {
    mockUseViewer.mockReturnValue(viewer({
      uid: 'u_coach',
      role: 'coach',
      hasPermission: (code: string) => code === 'admin.tournaments.entry',
    }));
    await renderLoaded();
    expect(screen.queryByText('＋ 新增賽事')).toBeNull();
    expect(document.querySelectorAll('.cpl-xcard__edit').length).toBe(0);
  });

  it.each([
    ['持有 admin.tournaments.manage_all', MANAGER],
    ['總管', viewer({ uid: 'u_super', role: 'super_admin' })],
  ])('%s 看得到新增與每張卡片的鉛筆', async (_label, v) => {
    mockUseViewer.mockReturnValue(v);
    await renderLoaded();
    expect(screen.getByText('＋ 新增賽事')).toBeTruthy();
    expect(document.querySelectorAll('.cpl-xcard__edit').length).toBe(3);
  });
});

describe('新增、編輯、刪除', () => {
  beforeEach(() => {
    mockUseViewer.mockReturnValue(MANAGER);
  });

  async function pickImage(file: File): Promise<void> {
    const input = document.getElementById('tc-image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await dispatchChange(input);
  }

  it('新增（無圖片）：驗證不過不送；合格後送出並加進清單，不重讀', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByText('＋ 新增賽事'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByText('刪除')).toBeNull();

    await fill('tc-name', '冬季盃');
    await fill('tc-type', 'cup');
    await fill('tc-start', '2026-12-20');
    await fill('tc-end', '2026-12-21');
    await fill('tc-url', 'http://winter.example.com/');
    fireEvent.click(screen.getByText('儲存'));
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ message: '連結網址需以 https:// 開頭', tone: 'error' }));
    expect(mockSave).not.toHaveBeenCalled();

    await fill('tc-url', 'https://winter.example.com/');
    fireEvent.click(screen.getByText('儲存'));
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockSave.mock.calls[0]?.[0]).toEqual({
      existing: null,
      id: 'tc_new',
      write: { name: '冬季盃', type: 'cup', startDate: '2026-12-20', endDate: '2026-12-21', url: 'https://winter.example.com/' },
      image: null,
    });
    expect(mockSave.mock.calls[0]?.[1]).toBe(MANAGER);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(names()).toEqual(['2027 春季聯賽', '冬季盃', '週末友誼賽', 'FEDA CUP 2026 飛達盃']);
    expect(sdk.getDocs).toHaveBeenCalledTimes(1);
  });

  it('新增（有圖片）：裁切後先上傳再寫文件', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByText('＋ 新增賽事'));
    await pickImage(new File([new Uint8Array([1, 2, 3])], 'cover.png', { type: 'image/png' }));
    fireEvent.click(await screen.findByText('cropper-ok'));

    await fill('tc-name', '冬季盃');
    await fill('tc-type', 'league');
    await fill('tc-start', '2026-12-20');
    await fill('tc-end', '2026-12-20');
    await fill('tc-url', 'https://winter.example.com/');
    fireEvent.click(screen.getByText('儲存'));

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockUpload).toHaveBeenCalledWith('tc_new', 'data:image/webp;base64,CROPPED', MANAGER);
    expect(mockSave.mock.calls[0]?.[0]).toMatchObject({
      id: 'tc_new',
      image: { url: 'https://storage.example/new.webp', path: 'images/tournamentCards/tc_new/cover_1.webp' },
    });
  });

  it('上傳失敗：不寫文件、彈窗不關', async () => {
    mockUpload.mockResolvedValueOnce(null);
    await renderLoaded();
    fireEvent.click(screen.getByText('＋ 新增賽事'));
    await pickImage(new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' }));
    fireEvent.click(await screen.findByText('cropper-ok'));
    await fill('tc-name', '冬季盃');
    await fill('tc-type', 'cup');
    await fill('tc-start', '2026-12-20');
    await fill('tc-end', '2026-12-20');
    await fill('tc-url', 'https://winter.example.com/');
    fireEvent.click(screen.getByText('儲存'));
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('儲存')).toBeTruthy());
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('鉛筆開同一份表單帶入原值；編輯送出', async () => {
    await renderLoaded();
    fireEvent.click(document.querySelector('[data-card-id="tc_feda"] .cpl-xcard__edit') as HTMLElement);
    expect(screen.getByText('編輯賽事')).toBeTruthy();
    expect((document.getElementById('tc-name') as HTMLInputElement).value).toBe('FEDA CUP 2026 飛達盃');
    expect((document.getElementById('tc-type') as HTMLSelectElement).value).toBe('cup');
    expect((document.getElementById('tc-start') as HTMLInputElement).value).toBe('2026-10-09');
    expect((document.getElementById('tc-end') as HTMLInputElement).value).toBe('2026-10-11');
    expect((document.getElementById('tc-url') as HTMLInputElement).value).toBe('https://cup.toosterx.com/');

    await fill('tc-name', '飛達盃 2026');
    fireEvent.click(screen.getByText('儲存'));
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave.mock.calls[0]?.[0]).toMatchObject({ existing: { id: 'tc_feda' }, image: null });
    await waitFor(() => expect(names()).toContain('飛達盃 2026'));
    expect(names()).not.toContain('FEDA CUP 2026 飛達盃');
  });

  it('刪除要確認；取消不刪，確定才刪並移出清單', async () => {
    await renderLoaded();
    fireEvent.click(document.querySelector('[data-card-id="tc_feda"] .cpl-xcard__edit') as HTMLElement);

    mockConfirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText('刪除'));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith('確定要刪除「FEDA CUP 2026 飛達盃」嗎？'));
    expect(mockDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('刪除'));
    await waitFor(() => expect(mockDelete).toHaveBeenCalledTimes(1));
    expect(mockDelete.mock.calls[0]?.[0]).toMatchObject({ id: 'tc_feda' });
    await waitFor(() => expect(names()).not.toContain('FEDA CUP 2026 飛達盃'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sdk.getDocs).toHaveBeenCalledTimes(1);
  });
});

describe('回訪先顯示（記憶體快取，顧問 §3.233 ①）', () => {
  function pendingDocs(): (value: { docs: Array<{ id: string; data: () => unknown }> }) => void {
    let release!: (value: { docs: Array<{ id: string; data: () => unknown }> }) => void;
    sdk.getDocs.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    return release;
  }
  const docsOf = (list: typeof DOCS) => ({ docs: list.map((d) => ({ id: d.id, data: () => d.data })) });

  it('伺服器還沒回：回訪先顯示上次的卡片、不顯示載入中；讀取次數與首次相同', async () => {
    await renderLoaded();
    expect(sdk.getDocs).toHaveBeenCalledTimes(1);
    cleanup();

    const release = pendingDocs();
    render(<TournamentsPage />);
    expect(names()).toEqual(['2027 春季聯賽', '週末友誼賽', 'FEDA CUP 2026 飛達盃']);
    expect(document.querySelector('.reg-loading')).toBeNull();
    await waitFor(() => expect(sdk.getDocs).toHaveBeenCalledTimes(2));

    await act(async () => { release(docsOf([DOCS[0]!])); });
    await waitFor(() => expect(names()).toEqual(['2027 春季聯賽']));
    expect(sdk.getDocs).toHaveBeenCalledTimes(2);
  });

  it('上次的卡片沒有選的運動：讀完前是載入中，不留空白也不先說沒有；伺服器剛補上就直接出現', async () => {
    await renderLoaded();
    cleanup();
    setActiveSport('tennis');
    try {
      const release = pendingDocs();
      render(<TournamentsPage />);
      expect(names()).toEqual([]);
      expect(document.querySelector('.reg-loading')).not.toBeNull();
      expect(document.querySelector('[data-sport-all]')).toBeNull();
      await act(async () => { release({ docs: [{ id: 'tc_new', data: () => ({ ...DOCS[0]!.data, sport: 'tennis' }) }] }); });
      await waitFor(() => expect(names()).toEqual(['2027 春季聯賽']));
      expect(document.querySelector('.reg-loading')).toBeNull();
    } finally {
      localStorage.removeItem('sporthub_active_sport');
      _resetSportFilterForTest();
    }
  });

  it('先顯示期間不出現管理入口，伺服器回來且有權限才出現', async () => {
    mockUseViewer.mockReturnValue(MANAGER);
    await renderLoaded();
    expect(screen.getByText('＋ 新增賽事')).toBeTruthy();
    cleanup();

    const release = pendingDocs();
    render(<TournamentsPage />);
    expect(names().length).toBe(3);
    expect(screen.queryByText('＋ 新增賽事')).toBeNull();
    expect(document.querySelectorAll('.cpl-xcard__edit').length).toBe(0);

    await act(async () => { release(docsOf(DOCS)); });
    await waitFor(() => expect(screen.getByText('＋ 新增賽事')).toBeTruthy());
    expect(document.querySelectorAll('.cpl-xcard__edit').length).toBe(3);
  });

  it('換帳號不用前一個帳號的快取', async () => {
    await renderLoaded();
    cleanup();
    mockUseViewer.mockReturnValue(viewer({ uid: 'u_other' }));
    pendingDocs();
    render(<TournamentsPage />);
    expect(names()).toEqual([]);
    expect(document.querySelector('.reg-loading')).toBeTruthy();
  });

  it('伺服器回來刪掉的卡片立即消失；寫入後的本機更新也回寫快取', async () => {
    mockUseViewer.mockReturnValue(MANAGER);
    await renderLoaded();
    fireEvent.click(document.querySelector('[data-card-id="tc_feda"] .cpl-xcard__edit') as HTMLElement);
    fireEvent.click(await screen.findByText('刪除'));
    await waitFor(() => expect(names()).not.toContain('FEDA CUP 2026 飛達盃'));
    cleanup();

    pendingDocs();
    render(<TournamentsPage />);
    expect(names()).toEqual(['2027 春季聯賽', '週末友誼賽']);
  });

  it('逾時：約 8 秒沒回來顯示既有的錯誤與重試，快取內容保留；晚到的結果照常收尾', async () => {
    await renderLoaded();
    cleanup();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-11-02T04:00:00Z'));
    const release = pendingDocs();
    render(<TournamentsPage />);
    await act(async () => { vi.advanceTimersByTime(TOURNAMENTS_LOAD_TIMEOUT_MS - 1); });
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(screen.getByRole('alert').textContent).toContain('載入失敗，請稍後重試');
    expect(names().length).toBe(3);

    await act(async () => { release(docsOf([DOCS[2]!])); });
    vi.useFakeTimers({ toFake: ['Date'] });
    await waitFor(() => expect(names()).toEqual(['週末友誼賽']));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('沒有快取時伺服器不回：約 8 秒後走既有錯誤與重試，不無限載入', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-11-02T04:00:00Z'));
    sdk.getDocs.mockReturnValueOnce(new Promise(() => undefined));
    render(<TournamentsPage />);
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('.reg-loading')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(TOURNAMENTS_LOAD_TIMEOUT_MS); });
    expect(screen.getByRole('alert').textContent).toContain('載入失敗，請稍後重試');
    expect(document.querySelector('.reg-loading')).toBeNull();
  });

  it('登入狀態尚未確定：不用快取', async () => {
    await renderLoaded();
    cleanup();
    authState.pending = true;
    pendingDocs();
    render(<TournamentsPage />);
    expect(names()).toEqual([]);
  });

  it('載入失敗不改快取：下次回訪仍先顯示上一次成功的清單', async () => {
    await renderLoaded();
    cleanup();
    sdk.getDocs.mockRejectedValueOnce(new Error('offline'));
    render(<TournamentsPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    cleanup();
    pendingDocs();
    render(<TournamentsPage />);
    expect(names()).toEqual(['2027 春季聯賽', '週末友誼賽', 'FEDA CUP 2026 飛達盃']);
  });

  it('刪除失敗不改快取', async () => {
    mockUseViewer.mockReturnValue(MANAGER);
    mockDelete.mockRejectedValueOnce(new Error('denied'));
    await renderLoaded();
    fireEvent.click(document.querySelector('[data-card-id="tc_feda"] .cpl-xcard__edit') as HTMLElement);
    fireEvent.click(await screen.findByText('刪除'));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error' })));
    cleanup();
    pendingDocs();
    render(<TournamentsPage />);
    expect(names()).toContain('FEDA CUP 2026 飛達盃');
  });

  it('停在頁面上換帳號：清掉前一個帳號的清單並重讀，寫入快取歸新帳號', async () => {
    const view = render(<TournamentsPage />);
    await waitFor(() => expect(names().length).toBe(3));
    const release = pendingDocs();
    mockUseViewer.mockReturnValue(viewer({ uid: 'u_other' }));
    view.rerender(<TournamentsPage />);
    await waitFor(() => expect(names()).toEqual([]));
    await waitFor(() => expect(sdk.getDocs).toHaveBeenCalledTimes(2));
    await act(async () => { release(docsOf([DOCS[0]!])); });
    await waitFor(() => expect(names()).toEqual(['2027 春季聯賽']));
    cleanup();

    pendingDocs();
    render(<TournamentsPage />);
    expect(names()).toEqual(['2027 春季聯賽']);
    cleanup();
    // 快取只有一格、屬於最後讀取的帳號：換回原帳號不會看到 u_other 的清單。
    mockUseViewer.mockReturnValue(viewer());
    pendingDocs();
    render(<TournamentsPage />);
    expect(names()).toEqual([]);
  });
});

describe('運動選單（站長 12-22；12-23 改成和右上角同步）', () => {
  beforeEach(() => { localStorage.removeItem('sporthub_active_sport'); _resetSportFilterForTest(); });
  afterEach(() => { cleanup(); localStorage.removeItem('sporthub_active_sport'); _resetSportFilterForTest(); });
  const button = () => document.querySelector<HTMLButtonElement>('.cpl-headdd .d2-dd__btn')!;
  const options = () => Array.from(document.querySelectorAll('.cpl-headdd [role="option"]')).map((el) => el.textContent);
  const choose = (label: string) => {
    fireEvent.click(button());
    fireEvent.click(screen.getByRole('option', { name: label }));
  };
  const withSports = () => sdk.getDocs.mockResolvedValue({
    docs: DOCS.map((d) => ({ id: d.id, data: () => ({ ...d.data, ...(d.id === 'tc_feda' ? { sport: 'football' } : d.id === 'tc_league' ? { sport: 'basketball' } : {}) }) })),
  });

  it('列出全部運動；篩選不重讀；選回全部恢復', async () => {
    withSports();
    await renderLoaded();
    expect(options()).toEqual(['全部運動', ...SPORTS.map((item) => item.label)]);
    expect(button().textContent).toBe('運動');
    expect(button().hasAttribute('data-on')).toBe(false);
    choose('籃球');
    expect(names()).toEqual(['2027 春季聯賽']);
    expect(button().textContent).toBe('籃球');
    expect(button().hasAttribute('data-on')).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: '盃賽' }));
    expect(screen.getByText('目前沒有賽事')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '全部' }));
    choose('全部運動');
    expect(names()).toHaveLength(3);
    expect(sdk.getDocs).toHaveBeenCalledTimes(1);
  });

  it('和右上角雙向同步；重新掛載後保留', async () => {
    withSports();
    setActiveSport('basketball');
    await renderLoaded();
    expect(button().textContent).toBe('籃球');
    expect(names()).toEqual(['2027 春季聯賽']);
    choose('足球');
    expect(getActiveSport()).toBe('football');
    expect(localStorage.getItem('sporthub_active_sport')).toBe('football');
    act(() => { setActiveSport('all'); });
    expect(names()).toHaveLength(3);
    act(() => { setActiveSport('basketball'); });
    cleanup();
    await renderLoaded();
    expect(names()).toEqual(['2027 春季聯賽']);
  });

  it('清單沒有這項運動：不改使用者的選擇，給「看全部運動」；分類沒中則是原本的文字', async () => {
    withSports();
    setActiveSport('tennis');
    render(<TournamentsPage />);
    await screen.findByText('目前沒有網球賽事');
    expect(getActiveSport()).toBe('tennis');
    expect(screen.queryByText('目前沒有賽事')).toBeNull();
    const all = screen.getByRole('button', { name: '看全部運動' });
    expect(all.hasAttribute('data-sport-all')).toBe(true);
    fireEvent.click(all);
    expect(document.activeElement).toBe(button());
    expect(getActiveSport()).toBe('all');
    expect(names()).toHaveLength(3);
    choose('籃球');
    fireEvent.click(screen.getByRole('tab', { name: '盃賽' }));
    expect(screen.getByText('目前沒有賽事')).toBeTruthy();
    expect(document.querySelector('[data-sport-all]')).toBeNull();
  });

  it('選中的運動最後一張卡被改掉：顯示空白畫面、不改選擇；補回後又看得到', async () => {
    withSports();
    mockUseViewer.mockReturnValue(MANAGER);
    await renderLoaded();
    choose('籃球');
    const save = async (value: string) => {
      fireEvent.click(document.querySelector('[data-card-id="tc_league"] .cpl-xcard__edit')!);
      await fill('tc-sport', value);
      fireEvent.click(document.getElementById('tc-save')!);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    await save('');
    expect('sport' in mockSave.mock.calls[0]![0].write).toBe(false);
    expect(screen.getByText('目前沒有籃球賽事')).toBeTruthy();
    expect(getActiveSport()).toBe('basketball');
    fireEvent.click(screen.getByRole('button', { name: '看全部運動' }));
    await save('basketball');
    choose('籃球');
    expect(names()).toEqual(['2027 春季聯賽']);
  });

  it('新增表單：運動預設未指定，不自動帶足球；選了就送出', async () => {
    mockUseViewer.mockReturnValue(MANAGER);
    await renderLoaded();
    fireEvent.click(document.getElementById('tc-add-btn')!);
    const select = document.getElementById('tc-sport') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(select.options[0]!.textContent).toBe('未指定');
    expect(select.options).toHaveLength(22);
    await fill('tc-name', '新賽事');
    await fill('tc-type', 'cup');
    await fill('tc-start', '2027-01-01');
    await fill('tc-end', '2027-01-02');
    await fill('tc-url', 'https://a.example/');
    await fill('tc-sport', 'badminton');
    fireEvent.click(document.getElementById('tc-save')!);
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave.mock.calls[0]![0].write.sport).toBe('badminton');
  });
});
