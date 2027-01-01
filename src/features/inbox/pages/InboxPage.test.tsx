import { h } from 'preact';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxMessage } from '../data/inbox-repo';
import type { PmThread } from '../data/pm-repo';

// 測試同步更新：照 A（M-134 / M-136 / M-138 / U-043 / U-044 / U-045）
// i18n 以「A 中文原文為 key，查不到顯示原文」的行為比對 A；此處以簡化實作模擬。
vi.mock('@/i18n/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/i18n/i18n')>();
  return {
    ...actual,
    useLegacyT: () =>
      (key: string, _fallback: string, params?: Record<string, unknown>) => {
        if (document.documentElement.lang === 'en') {
          if (key === '來自') return 'From';
          if (key === '系統') return 'System';
        }
        if (!params) return key;
        return key.replace(/\{(\w+)\}/g, (_m, k: string) =>
          params[k] !== undefined ? String(params[k]) : `{${k}}`,
        );
      },
  };
});

const mockUseViewer = vi.fn();
vi.mock('@/features/profile/data/viewer', () => ({
  useViewer: () => mockUseViewer(),
}));

const mockRoute = vi.hoisted(() => vi.fn());
vi.mock('preact-iso', () => ({
  useLocation: () => ({ path: '/inbox', route: mockRoute }),
}));

const mockSubscribeInbox = vi.fn();
const mockMarkRead = vi.fn();
const mockMarkAllRead = vi.fn();
const mockDeleteMessage = vi.fn();
const mockClearAll = vi.fn();

vi.mock('../data/inbox-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/inbox-repo')>();
  return {
    ...actual,
    subscribeInbox: (...args: unknown[]) => mockSubscribeInbox(...args),
    markRead: (...args: unknown[]) => mockMarkRead(...args),
    markAllRead: (...args: unknown[]) => mockMarkAllRead(...args),
    deleteMessage: (...args: unknown[]) => mockDeleteMessage(...args),
    clearAll: (...args: unknown[]) => mockClearAll(...args),
  };
});

const mockSubscribeThreads = vi.fn();
vi.mock('../data/pm-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/pm-repo')>();
  return {
    ...actual,
    subscribeThreads: (...args: unknown[]) => mockSubscribeThreads(...args),
  };
});

const mockEnsureMessageAction = vi.fn();
vi.mock('@/core/action-registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/action-registry')>();
  return {
    ...actual,
    ensureMessageAction: (...args: unknown[]) => mockEnsureMessageAction(...args),
  };
});

const mockOpenPmDialog = vi.fn();
vi.mock('../components/pm-dialog-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/pm-dialog-store')>();
  return {
    ...actual,
    openPmDialog: (...args: unknown[]) => mockOpenPmDialog(...args),
  };
});

const mockAppConfirm = vi.fn();
vi.mock('@/ui/AppConfirm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/ui/AppConfirm')>();
  return {
    ...actual,
    appConfirm: (...args: unknown[]) => mockAppConfirm(...args),
  };
});

// 測試同步更新：照 A（項目 1）改用共用 @/ui/Toast，不再自建底部 banner。
const mockToastShow = vi.fn();
vi.mock('@/ui/Toast', () => ({
  toast: {
    show: (...args: unknown[]) => mockToastShow(...args),
    dismiss: vi.fn(),
    clear: vi.fn(),
  },
}));

const mockPushOverlay = vi.fn((_onBack: () => boolean) => () => undefined);
vi.mock('@/core/overlay-back', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/overlay-back')>();
  return {
    ...actual,
    pushOverlay: (onBack: () => boolean) => mockPushOverlay(onBack),
  };
});

import InboxPage, { reportNoticePath } from './InboxPage';
import { getInboxStoreState, startInboxStore, stopInboxStore } from '../data/inbox-store';
import { getInboxBadgeCounts } from '../data/inbox-badge';

describe('InboxPage', () => {
  let inboxCallback: ((msgs: InboxMessage[]) => void) | null = null;
  let threadsCallback: ((threads: PmThread[]) => void) | null = null;
  let inboxUnsub: ReturnType<typeof vi.fn>;
  let threadsUnsub: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    inboxCallback = null;
    threadsCallback = null;
    inboxUnsub = vi.fn();
    threadsUnsub = vi.fn();

    document.documentElement.lang = 'zh-TW';

    mockUseViewer.mockReturnValue({
      uid: 'u1',
      role: 'user',
      displayName: 'Alice',
      hasPermission: () => true,
      teamIds: new Set<string>(),
      roleLevel: 0,
      pictureUrl: null,
      capabilities: [],
    });

    mockSubscribeInbox.mockImplementation(
      (_uid: string, onChange: (msgs: InboxMessage[]) => void) => {
        inboxCallback = onChange;
        return inboxUnsub;
      },
    );
    mockSubscribeThreads.mockImplementation(
      (_uid: string, onChange: (threads: PmThread[]) => void) => {
        threadsCallback = onChange;
        return threadsUnsub;
      },
    );

    mockMarkRead.mockResolvedValue(undefined);
    mockMarkAllRead.mockResolvedValue(undefined);
    mockDeleteMessage.mockResolvedValue(undefined);
    mockClearAll.mockResolvedValue(0);
    mockEnsureMessageAction.mockResolvedValue(null);
    mockAppConfirm.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
    // 共用訂閱是全站單例：每案結束退訂清空，避免下一案沿用。
    stopInboxStore();
    vi.useRealTimers();
  });

  function renderPage(options: {
    messages?: InboxMessage[];
    threads?: PmThread[];
  } = {}): void {
    render(<InboxPage />);
    if (inboxCallback) {
      act(() => {
        inboxCallback!(options.messages ?? []);
      });
    }
    if (threadsCallback) {
      act(() => {
        threadsCallback!(options.threads ?? []);
      });
    }
  }

  it('切到私訊頁籤時隱藏工具列與搜尋列（照 A M-134）', async () => {
    renderPage({ messages: [] });

    const toolbar = document.getElementById('msg-toolbar-row');
    const filterRow = document.getElementById('msg-filter-row');
    expect(toolbar?.style.display).toBe('flex');
    expect(filterRow?.style.display).toBe('flex');

    const pmTab = document.querySelector<HTMLElement>(
      '#msg-inbox-tabs .tab[data-msgtype="pm-conversation"]',
    );
    expect(pmTab).toBeTruthy();
    if (!pmTab) return;
    fireEvent.click(pmTab);

    await waitFor(() => {
      expect(toolbar?.style.display).toBe('none');
      expect(filterRow?.style.display).toBe('none');
    });
  });

  it('私訊對話卡整張點擊呼叫 openPmDialog（照 A M-136）', async () => {
    renderPage({
      messages: [],
      threads: [
        {
          id: 'c1',
          conversationId: 'c1',
          peerUid: 'peer1',
          peerName: 'Bob',
          peerAvatar: 'https://example.com/a.png',
          lastMessageBody: 'hi',
          unreadCount: 1,
        },
      ],
    });

    const pmTab = document.querySelector<HTMLElement>(
      '#msg-inbox-tabs .tab[data-msgtype="pm-conversation"]',
    );
    if (!pmTab) throw new Error('pm tab missing');
    fireEvent.click(pmTab);

    await waitFor(() => {
      expect(document.querySelector('.pm-thread-card')).toBeTruthy();
    });

    const card = document.querySelector<HTMLElement>('.pm-thread-card');
    if (!card) throw new Error('pm thread card missing');
    fireEvent.click(card);

    expect(mockOpenPmDialog).toHaveBeenCalledTimes(1);
    expect(mockOpenPmDialog).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'peer1', name: 'Bob' }),
    );
  });

  it('私訊列表的頭像載不到：顯示首字', async () => {
    renderPage({
      messages: [],
      threads: [{ id: 'c1', conversationId: 'c1', peerUid: 'peer1', peerName: 'Bob', peerAvatar: 'https://example.com/a.png', unreadCount: 0 }],
    });
    fireEvent.click(document.querySelector<HTMLElement>('#msg-inbox-tabs .tab[data-msgtype="pm-conversation"]')!);
    const photo = await waitFor(() => {
      const el = document.querySelector('.pm-thread-avatar img');
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.error(photo);
    expect(document.querySelector('.pm-thread-avatar img')).toBeNull();
    expect(document.querySelector('.pm-thread-avatar')!.textContent).toBe('B');
  });

  it('私訊最後一則撤回時預覽顯示「訊息已撤回」（照 A M-136）', async () => {
    renderPage({
      messages: [],
      threads: [
        {
          id: 'c1',
          conversationId: 'c1',
          peerUid: 'peer1',
          peerName: 'Bob',
          lastMessageBody: '原始內容',
          lastMessageStatus: 'recalled',
          unreadCount: 0,
        },
      ],
    });

    const pmTab = document.querySelector<HTMLElement>(
      '#msg-inbox-tabs .tab[data-msgtype="pm-conversation"]',
    );
    if (!pmTab) throw new Error('pm tab missing');
    fireEvent.click(pmTab);

    await waitFor(() => {
      const preview = document.querySelector('.pm-thread-preview');
      expect(preview?.textContent).toBe('訊息已撤回');
      expect(preview?.textContent).not.toContain('原始內容');
    });
  });

  it('無內文訊息點擊只 markRead、不開詳情彈窗（照 A M-136 message-render.js）', async () => {
    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          type: 'system',
          typeName: '系統',
          title: '通知標題',
          preview: '預覽',
          time: '2025/01/01 10:00',
          read: false,
        },
      ],
    });

    const card = document.querySelector<HTMLElement>('.msg-card');
    if (!card) throw new Error('msg card missing');
    fireEvent.click(card);

    await waitFor(() => {
      expect(mockMarkRead).toHaveBeenCalled();
    });
    expect(document.getElementById('msg-inbox-detail-modal')).toBeNull();
  });

  it('檢舉通知 rpt_*：標已讀後直接開後台檢舉處理該對象，不開詳情彈窗；每日上限通知開列表', async () => {
    const target = 'ab'.repeat(20);
    const notice = (id: string, meta: Record<string, unknown>, extra: Partial<InboxMessage> = {}): InboxMessage => ({
      id, _docId: id, type: 'system', title: '檢舉通知', body: '有新的檢舉待處理', time: '2026/12/16 10:00',
      read: false, fromUid: 'system', meta, ...extra,
    });
    renderPage({
      messages: [
        notice(`rpt_${target.slice(0, 16)}_1`, { reportTargetId: target }),
        notice('rpt_cap_20261216', {}, { title: '上限' }),
      ],
    });
    const [first, second] = Array.from(document.querySelectorAll<HTMLElement>('.msg-card'));
    fireEvent.click(first!);
    await waitFor(() => expect(mockMarkRead).toHaveBeenCalled());
    expect(mockRoute).toHaveBeenCalledWith(`/admin/reports/${target}`);
    // 跳頁路徑照樣走一般開信的已讀：同一則、同一個 uid，且在跳頁之前就送出。
    expect(mockMarkRead).toHaveBeenCalledWith('u1', expect.objectContaining({ _docId: `rpt_${target.slice(0, 16)}_1` }));
    expect(mockMarkRead.mock.invocationCallOrder[0]!).toBeLessThan(mockRoute.mock.invocationCallOrder[0]!);
    expect(document.getElementById('msg-inbox-detail-modal')).toBeNull();
    fireEvent.click(second!);
    expect(mockRoute).toHaveBeenLastCalledWith('/admin/reports');
    await waitFor(() => expect(mockMarkRead).toHaveBeenCalledTimes(2));
    expect(mockMarkRead).toHaveBeenLastCalledWith('u1', expect.objectContaining({ _docId: 'rpt_cap_20261216' }));
  });

  it('reportNoticePath：只認系統寄的 rpt_*，對象 id 格式不對、非系統寄件都不轉', () => {
    const target = 'cd'.repeat(20);
    expect(reportNoticePath({ id: 'rpt_x_1', fromUid: 'system', meta: { reportTargetId: target } })).toBe(`/admin/reports/${target}`);
    expect(reportNoticePath({ id: 'rpt_x_1', fromUid: 'system', meta: { reportTargetId: '../x' } })).toBeNull();
    expect(reportNoticePath({ id: 'rpt_x_1', fromUid: 'u-other', meta: { reportTargetId: target } })).toBeNull();
    expect(reportNoticePath({ id: 'rpt_cap_20261216', fromUid: 'system', meta: {} })).toBe('/admin/reports');
    expect(reportNoticePath({ id: 'm1', fromUid: 'system', meta: { reportTargetId: target } })).toBeNull();
  });

  describe('鈴鐺樂觀已讀（照 A readMessage 先改快取再 updateNotifBadge）', () => {
    const twoUnread = (): InboxMessage[] => [
      { id: 'm1', _docId: 'm1', type: 'system', title: 'A', time: '2025/01/01 00:00', read: false },
      { id: 'm2', _docId: 'm2', type: 'system', title: 'B', time: '2025/01/02 00:00', read: false },
    ];

    function cardOf(title: string): HTMLElement {
      const card = Array.from(document.querySelectorAll<HTMLElement>('.msg-card')).find((c) =>
        c.textContent?.includes(title),
      );
      if (!card) throw new Error(`card ${title} missing`);
      return card;
    }

    it('點一則未讀：寫入還沒完成鈴鐺就 -1', async () => {
      mockMarkRead.mockImplementation(() => new Promise<void>(() => {}));
      renderPage({ messages: twoUnread() });
      expect(getInboxBadgeCounts().inboxUnread).toBe(2);
      act(() => {
        fireEvent.click(cardOf('A'));
      });
      expect(getInboxBadgeCounts().inboxUnread).toBe(1);
      expect(mockMarkRead).toHaveBeenCalledTimes(1);
    });

    it('寫入失敗：鈴鐺與卡片還原成未讀', async () => {
      let rejectRead!: (err: unknown) => void;
      mockMarkRead.mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectRead = reject;
          }),
      );
      renderPage({ messages: twoUnread() });
      act(() => {
        fireEvent.click(cardOf('A'));
      });
      expect(getInboxBadgeCounts().inboxUnread).toBe(1);
      expect(cardOf('A').classList.contains('msg-unread')).toBe(false);
      await act(async () => {
        rejectRead(new Error('denied'));
        await Promise.resolve();
      });
      expect(getInboxBadgeCounts().inboxUnread).toBe(2);
      expect(cardOf('A').classList.contains('msg-unread')).toBe(true);
    });

    it('快速連讀兩則再收到伺服器已讀快照：鈴鐺 0，不重複扣', async () => {
      renderPage({ messages: twoUnread() });
      act(() => {
        fireEvent.click(cardOf('A'));
      });
      act(() => {
        fireEvent.click(cardOf('B'));
      });
      expect(getInboxBadgeCounts().inboxUnread).toBe(0);
      await act(async () => {
        await Promise.resolve();
      });
      act(() => {
        inboxCallback!(twoUnread().map((m) => ({ ...m, read: true })));
      });
      expect(getInboxBadgeCounts().inboxUnread).toBe(0);
      expect(mockMarkRead).toHaveBeenCalledTimes(2);
    });

    it('一鍵全讀：送出當下鈴鐺歸零，失敗還原', async () => {
      let rejectAll!: (err: unknown) => void;
      mockMarkAllRead.mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectAll = reject;
          }),
      );
      renderPage({ messages: twoUnread() });
      const btn = screen.getByText('一鍵全讀').closest('button');
      if (!btn) throw new Error('mark all read button missing');
      act(() => {
        fireEvent.click(btn);
      });
      expect(getInboxBadgeCounts().inboxUnread).toBe(0);
      await act(async () => {
        rejectAll(new Error('boom'));
        await Promise.resolve();
      });
      expect(getInboxBadgeCounts().inboxUnread).toBe(2);
    });
  });

  it('清空訊息先 appConfirm 且文字含實際可清空數量（照 A M-138）', async () => {
    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          type: 'system',
          title: 'A',
          time: '2025/01/01 00:00',
          read: true,
        },
        {
          id: 'm2',
          _docId: 'm2',
          type: 'system',
          title: 'B',
          time: '2025/01/02 00:00',
          read: true,
          actionType: 'team_join_request',
          actionStatus: 'pending',
        },
        {
          id: 'm3',
          _docId: 'm3',
          type: 'system',
          title: 'C',
          time: '2025/01/03 00:00',
          read: true,
        },
      ],
    });

    const clearBtn = screen.getByText('清空訊息').closest('button');
    if (!clearBtn) throw new Error('clear button missing');
    await act(async () => {
      fireEvent.click(clearBtn);
    });

    await waitFor(() => {
      expect(mockAppConfirm).toHaveBeenCalledTimes(1);
    });
    const firstArg = mockAppConfirm.mock.calls[0]?.[0] as string;
    expect(firstArg).toContain('確定要清空');
    expect(firstArg).toContain('2');
    expect(firstArg).toContain('此操作無法恢復');
    expect(mockClearAll).toHaveBeenCalledTimes(1);
    // 測試同步更新：照 A（項目 3）只刪 deletable，待審核訊息（m2）不被刪。
    const passedMsgs = mockClearAll.mock.calls[0]?.[1] as InboxMessage[];
    const passedIds = passedMsgs.map((m) => m.id).sort();
    expect(passedIds).toEqual(['m1', 'm3']);
  });

  it('一鍵全讀失敗時還原畫面並顯示失敗提示（照 A U-044）', async () => {
    mockMarkAllRead.mockRejectedValueOnce(new Error('boom'));
    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          type: 'system',
          typeName: '系統',
          title: 'A',
          time: '2025/01/01 00:00',
          read: false,
        },
        {
          id: 'm2',
          _docId: 'm2',
          type: 'system',
          typeName: '系統',
          title: 'B',
          time: '2025/01/02 00:00',
          read: false,
        },
      ],
    });

    const btn = screen.getByText('一鍵全讀').closest('button');
    if (!btn) throw new Error('mark all read button missing');
    await act(async () => {
      fireEvent.click(btn);
    });

    await waitFor(() => {
      expect(mockMarkAllRead).toHaveBeenCalledTimes(1);
    });
    // 還原：兩張卡仍是 msg-unread
    const cards = document.querySelectorAll<HTMLElement>('.msg-card');
    expect(cards.length).toBe(2);
    cards.forEach((c) => {
      expect(c.classList.contains('msg-unread')).toBe(true);
    });
    // 測試同步更新：照 A（項目 1）改用共用 toast.show 斷言
    await waitFor(() => {
      expect(mockToastShow).toHaveBeenCalledWith({ message: '標記失敗，請重試' });
    });
  });

  // club-unify plan §10.11：入隊申請站內信只當提醒，不在收件匣審；一律給「前往審核」連到成員頁審核清單。
  // 修正前應失敗的理由：修正前 pending 的入隊申請在詳情裡畫「同意／拒絕／忽略」，沒有「前往審核」。
  it('入隊申請（待審）只顯示「前往審核」，點了關詳情並帶 ?tab=members&review=1 前往俱樂部', async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    mockEnsureMessageAction.mockResolvedValue({
      canAct: vi.fn().mockResolvedValue(true),
      actions: [{ key: 'approve', run }],
    });

    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          type: 'system',
          typeName: '系統',
          title: '俱樂部加入申請',
          body: '申請內容',
          time: '2025/01/01 10:00',
          read: true,
          actionType: 'team_join_request',
          actionStatus: 'pending',
          meta: { teamId: 'tm 1', applicantUid: 'Uapplicant', groupId: 'tjr_1' },
        },
      ],
    });

    const card = document.querySelector<HTMLElement>('.msg-card');
    if (!card) throw new Error('msg card missing');
    fireEvent.click(card);
    const goBtn = await screen.findByText('前往審核');
    expect(screen.queryByText('同意')).toBeNull();
    expect(screen.queryByText('拒絕')).toBeNull();
    await act(async () => {
      fireEvent.click(goBtn);
    });
    expect(mockRoute).toHaveBeenCalledWith('/teams/tm%201?tab=members&review=1');
    expect(run).not.toHaveBeenCalled();
  });

  it('入隊申請（已審）顯示「已由某某同意」並保留「前往審核」', async () => {
    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          type: 'system',
          title: '俱樂部加入申請',
          body: '申請內容',
          time: '2025/01/01 10:00',
          read: true,
          actionType: 'team_join_request',
          actionStatus: 'approved',
          reviewerName: '王主席',
          meta: { teamId: 'tm1', applicantUid: 'Uapplicant', groupId: 'tjr_1' },
        },
      ],
    });

    const card = document.querySelector<HTMLElement>('.msg-card');
    if (!card) throw new Error('msg card missing');
    fireEvent.click(card);
    expect(await screen.findByText('已由王主席同意')).toBeTruthy();
    expect(screen.getByText('前往審核')).toBeTruthy();
  });

  it.each([
    {
      label: '系統信帶有會員名稱',
      fields: { type: 'system', senderName: '王小明' },
    },
    {
      label: '系統信沒有寄件者',
      fields: { type: 'system' },
    },
    {
      label: '沒有 type 的舊信帶有會員名稱',
      fields: { senderName: '王小明' },
    },
    {
      label: '沒有 type 的舊信也沒有寄件者',
      fields: {},
    },
  ])('$label，詳情只顯示來自系統', async ({ fields }) => {
    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          title: '通知標題',
          body: '通知內文',
          read: true,
          ...fields,
        },
      ],
    });

    fireEvent.click(screen.getByText('通知標題'));

    await waitFor(() => {
      const detail = document.getElementById('msg-inbox-detail-content');
      expect(detail?.querySelector('span[data-no-translate]')?.textContent).toBe('來自 系統');
      expect(detail?.textContent).not.toContain('王小明');
    });
  });

  it('系統信的寄件者名稱使用既有翻譯', async () => {
    document.documentElement.lang = 'en';
    try {
      renderPage({
        messages: [
          {
            id: 'm1',
            _docId: 'm1',
            type: 'system',
            senderName: '王小明',
            title: '翻譯測試',
            body: '通知內文',
            read: true,
          },
        ],
      });

      fireEvent.click(screen.getByText('翻譯測試'));

      await waitFor(() => {
        const detail = document.getElementById('msg-inbox-detail-content');
        expect(detail?.querySelector('span[data-no-translate]')?.textContent).toBe('From System');
      });
    } finally {
      document.documentElement.lang = 'zh-TW';
    }
  });

  it('搜尋隱藏的會員名稱只找到其他類別，搜尋系統可找到新舊系統信', async () => {
    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          type: 'system',
          senderName: '王小明',
          title: '新通知',
          body: '通知內文',
          read: true,
        },
        {
          id: 'm2',
          _docId: 'm2',
          senderName: '王小明',
          title: '舊通知',
          body: '通知內文',
          read: true,
        },
        {
          id: 'm3',
          _docId: 'm3',
          type: 'system',
          title: '公告',
          body: '公告內文',
          read: true,
        },
        {
          id: 'm4',
          _docId: 'm4',
          type: 'activity',
          senderName: '王小明',
          title: '活動邀請',
          body: '邀請內文',
          read: true,
        },
      ],
    });

    const titles = () =>
      Array.from(document.querySelectorAll<HTMLElement>('.msg-card .msg-title')).map((el) => el.textContent);
    const searchInput = document.getElementById('msg-search-keyword') as HTMLInputElement | null;
    if (!searchInput) throw new Error('找不到搜尋欄位');

    expect(titles()).toHaveLength(4);

    fireEvent.input(searchInput, { target: { value: '系統' } });
    await waitFor(() => {
      expect(titles()).toEqual(['新通知', '舊通知', '公告']);
    });

    fireEvent.input(searchInput, { target: { value: '王小明' } });
    await waitFor(() => {
      expect(titles()).toEqual(['活動邀請']);
    });

    fireEvent.click(screen.getByText('活動邀請'));
    await waitFor(() => {
      const detail = document.getElementById('msg-inbox-detail-content');
      expect(detail?.querySelector('span[data-no-translate]')?.textContent).toBe('來自 王小明');
    });
  });

  it('搜尋輸入 180ms 去抖後才篩選（照 A U-043）', async () => {
    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          type: 'system',
          title: 'Alpha',
          preview: 'aaa',
          time: '2025/01/01 00:00',
          read: true,
        },
        {
          id: 'm2',
          _docId: 'm2',
          type: 'system',
          title: 'Beta',
          preview: 'bbb',
          time: '2025/01/02 00:00',
          read: true,
        },
        {
          id: 'm3',
          _docId: 'm3',
          type: 'system',
          title: 'Gamma',
          preview: 'ccc',
          time: '2025/01/03 00:00',
          read: true,
        },
      ],
    });

    expect(document.querySelectorAll('.msg-card').length).toBe(3);

    vi.useFakeTimers();
    try {
      const searchInput = document.getElementById('msg-search-keyword') as HTMLInputElement | null;
      if (!searchInput) throw new Error('search input missing');

      fireEvent.input(searchInput, { target: { value: 'xyz' } });

      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      // 100ms 內尚未去抖 → 仍 3 張
      expect(document.querySelectorAll('.msg-card').length).toBe(3);

      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      // 累計 200ms ≥ 180ms → 篩選套用（無符合 → 0 張）
      expect(document.querySelectorAll('.msg-card').length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('詳情彈窗 Esc 關閉且焦點返回觸發的訊息卡（照 A U-045）', async () => {
    renderPage({
      messages: [
        {
          id: 'm1',
          _docId: 'm1',
          type: 'system',
          typeName: '系統',
          title: '有內文',
          body: '這是內文',
          time: '2025/01/01 10:00',
          read: true,
        },
      ],
    });

    const card = document.querySelector<HTMLElement>('.msg-card');
    if (!card) throw new Error('msg card missing');
    card.focus();
    expect(document.activeElement).toBe(card);

    fireEvent.click(card);

    await waitFor(() => {
      expect(document.getElementById('msg-inbox-detail-modal')).toBeTruthy();
    });

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(document.getElementById('msg-inbox-detail-modal')).toBeNull();
    });
    expect(document.activeElement).toBe(card);
  });

  // 修正前應失敗的理由：修正前詳情內文整段是純文字，沒有任何 <a>。
  it('詳情內文的 toosterx.com 網址是連結，其他網址維持文字', async () => {
    const body = '全文：https://toosterx.com/terms 、https://toosterx.com/privacy 。外部 https://example.com/x';
    renderPage({
      messages: [
        { id: 'm1', _docId: 'm1', type: 'system', typeName: '系統', title: '條款更新', body, time: '2025/01/01 10:00', read: true },
      ],
    });
    fireEvent.click(document.querySelector<HTMLElement>('.msg-card')!);
    await waitFor(() => expect(document.getElementById('msg-inbox-detail-modal')).toBeTruthy());
    const detail = document.getElementById('msg-inbox-detail-content')!;
    expect([...detail.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      'https://toosterx.com/terms',
      'https://toosterx.com/privacy',
    ]);
    expect(detail.textContent).toContain(body);
  });

  it('只有 createdAt 的系統通知排最前、顯示台北時間，日期篩選也保留它（伺服器 writeInboxNotification）', async () => {
    // 台北 2026/11/08 00:30（UTC 前一天 16:30），用來確認是台北日期不是 UTC 日期
    const createdMs = Date.UTC(2026, 10, 7, 16, 30);
    renderPage({
      messages: [
        {
          id: 'old',
          _docId: 'old',
          type: 'system',
          typeName: '系統',
          title: '舊訊息',
          time: '2026/11/07 20:00',
          read: true,
        },
        {
          id: 'sys',
          _docId: 'sys',
          type: 'activity',
          typeName: '活動',
          title: '系統通知',
          createdAt: { toMillis: () => createdMs },
          read: false,
        },
      ],
    });

    const titles = () =>
      Array.from(document.querySelectorAll<HTMLElement>('.msg-card .msg-title')).map((el) => el.textContent);
    expect(titles()).toEqual(['系統通知', '舊訊息']);
    const times = Array.from(document.querySelectorAll<HTMLElement>('.msg-card .msg-time')).map(
      (el) => el.textContent,
    );
    expect(times).toEqual(['2026/11/08 00:30', '2026/11/07 20:00']);

    const dateInput = document.getElementById('msg-filter-date') as HTMLInputElement | null;
    if (!dateInput) throw new Error('date input missing');
    await act(async () => {
      dateInput.value = '2026-11-08';
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitFor(() => {
      expect(titles()).toEqual(['系統通知']);
    });
  });

  it('App 層已啟動共用訂閱時頁面不另訂閱；離開頁面不退訂', () => {
    startInboxStore('u1');
    expect(mockSubscribeInbox).toHaveBeenCalledTimes(1);
    expect(mockSubscribeThreads).toHaveBeenCalledTimes(1);

    const view = render(<InboxPage />);
    act(() => {
      inboxCallback!([
        { id: 'm1', _docId: 'm1', type: 'system', title: '共用資料', time: '2025/01/01 10:00', read: false },
      ]);
    });
    expect(document.querySelector('.msg-card .msg-title')?.textContent).toBe('共用資料');
    expect(mockSubscribeInbox).toHaveBeenCalledTimes(1);
    expect(mockSubscribeThreads).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(inboxUnsub).not.toHaveBeenCalled();
    expect(getInboxStoreState().uid).toBe('u1');
  });

  it('登入狀態尚未判定（authPending）顯示列表載入中，不先閃「請先登入」；判定未登入後才顯示（L-43）', () => {
    const guest = {
      uid: null,
      role: 'guest',
      displayName: null,
      hasPermission: () => false,
      teamIds: new Set<string>(),
      roleLevel: 0,
      pictureUrl: null,
      capabilities: [],
    };
    mockUseViewer.mockReturnValue({ ...guest, authPending: true });
    const view = render(<InboxPage />);
    expect(screen.queryByText('請先登入以查看訊息')).toBeNull();
    expect(document.querySelector('.reg-loading-skeleton')).toBeTruthy();

    mockUseViewer.mockReturnValue(guest);
    view.rerender(<InboxPage />);
    expect(screen.getByText('請先登入以查看訊息')).toBeTruthy();
    expect(document.querySelector('.reg-loading-skeleton')).toBeNull();
  });

  it('uid 延後出現才載入（L-43）；共用訂閱屬於其他 uid 時不顯示其資料', () => {
    mockUseViewer.mockReturnValue({
      uid: null,
      role: 'user',
      displayName: null,
      hasPermission: () => false,
      teamIds: new Set<string>(),
      roleLevel: 0,
      pictureUrl: null,
      capabilities: [],
    });
    const view = render(<InboxPage />);
    expect(mockSubscribeInbox).not.toHaveBeenCalled();

    // 共用訂閱目前是別的 uid（換帳號過渡期）：頁面不搶、不顯示別人的資料
    startInboxStore('other');
    act(() => {
      inboxCallback!([{ id: 'x', _docId: 'x', type: 'system', title: '別人的', time: '2025/01/01 10:00' }]);
    });

    mockUseViewer.mockReturnValue({
      uid: 'u1',
      role: 'user',
      displayName: 'Alice',
      hasPermission: () => true,
      teamIds: new Set<string>(),
      roleLevel: 0,
      pictureUrl: null,
      capabilities: [],
    });
    view.rerender(<InboxPage />);
    expect(getInboxStoreState().uid).toBe('other');
    expect(document.querySelector('.msg-card')).toBeNull();

    // App 層換成 u1 後顯示 u1 的資料
    act(() => {
      startInboxStore('u1');
    });
    act(() => {
      inboxCallback!([{ id: 'm1', _docId: 'm1', type: 'system', title: '我的', time: '2025/01/01 10:00' }]);
    });
    expect(document.querySelector('.msg-card .msg-title')?.textContent).toBe('我的');
  });

  it('共用訂閱停在錯誤時，進頁會自動重訂一次（收件匣與私訊各自）', () => {
    startInboxStore('u1');
    const firstInboxError = mockSubscribeInbox.mock.calls[0]?.[2] as (err: unknown) => void;
    const firstThreadsError = mockSubscribeThreads.mock.calls[0]?.[2] as (err: unknown) => void;
    act(() => {
      firstInboxError(new Error('token expired'));
      firstThreadsError(new Error('token expired'));
    });
    expect(getInboxStoreState().messagesStatus).toBe('error');

    render(<InboxPage />);
    expect(mockSubscribeInbox).toHaveBeenCalledTimes(2);
    expect(mockSubscribeThreads).toHaveBeenCalledTimes(2);
    expect(inboxUnsub).toHaveBeenCalled();
    act(() => {
      inboxCallback!([{ id: 'm1', _docId: 'm1', type: 'system', title: '恢復了', time: '2025/01/01 10:00' }]);
    });
    expect(document.querySelector('.msg-card .msg-title')?.textContent).toBe('恢復了');
  });

  it('樂觀已讀之後，只有私訊列表更新的快照不會讓訊息閃回未讀', async () => {
    renderPage({
      messages: [
        { id: 'm1', _docId: 'm1', type: 'system', typeName: '系統', title: '未讀', time: '2025/01/01 10:00', read: false },
      ],
    });
    const card = document.querySelector<HTMLElement>('.msg-card');
    if (!card) throw new Error('msg card missing');
    expect(card.classList.contains('msg-unread')).toBe(true);
    fireEvent.click(card);
    await waitFor(() => expect(mockMarkRead).toHaveBeenCalled());
    expect(document.querySelector('.msg-card')?.classList.contains('msg-unread')).toBe(false);

    act(() => {
      threadsCallback!([{ id: 'c1', conversationId: 'c1', peerUid: 'p1', unreadCount: 1 }]);
    });
    expect(document.querySelector('.msg-card')?.classList.contains('msg-unread')).toBe(false);
  });

  it('收件匣與私訊載入中有圈和兩條骨架，完成後換成內容，失敗沿用既有失敗畫面', async () => {
    render(<InboxPage />);
    const list = () => document.getElementById('message-list');
    const status = () => list()?.querySelector('.reg-loading');

    expect(status()?.classList.contains('reg-loading')).toBe(true);
    expect(status()?.getAttribute('role')).toBe('status');
    expect(status()?.hasAttribute('aria-busy')).toBe(false);
    // 測試的 useLegacyT 回傳 key；正式畫面是既有 legacy common.loading「載入中...」。
    expect(status()?.textContent).toBe('common.loading');
    expect(list()?.getAttribute('aria-busy')).toBe('true');
    expect(list()?.querySelectorAll('.reg-loading-skeleton-row')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('此分類沒有訊息');
    expect(document.body.textContent).not.toContain('載入訊息失敗，請重試。');

    act(() => {
      inboxCallback!([
        { id: 'm1', _docId: 'm1', type: 'system', title: '到了', time: '2025/01/01 10:00', read: false },
      ]);
    });
    expect(document.querySelector('.msg-card .msg-title')?.textContent).toBe('到了');
    expect(document.querySelector('.reg-loading')).toBeNull();
    expect(list()?.hasAttribute('aria-busy')).toBe(false);
    expect(document.body.textContent).not.toContain('此分類沒有訊息');

    act(() => {
      inboxCallback!([]);
    });
    expect(document.querySelector('.reg-loading')).toBeNull();
    expect(document.body.textContent).toContain('此分類沒有訊息');

    const inboxErr = mockSubscribeInbox.mock.calls[0]?.[2] as ((err: unknown) => void) | undefined;
    if (!inboxErr) throw new Error('inbox error handler missing');
    act(() => {
      inboxErr(new Error('fail'));
    });
    expect(document.body.textContent).toContain('載入訊息失敗，請重試。');
    expect(document.querySelector('.reg-loading')).toBeNull();
    expect(document.body.textContent).not.toContain('此分類沒有訊息');

    const pmTab = document.querySelector<HTMLElement>(
      '#msg-inbox-tabs .tab[data-msgtype="pm-conversation"]',
    );
    if (!pmTab) throw new Error('pm tab missing');
    fireEvent.click(pmTab);
    expect(status()?.getAttribute('role')).toBe('status');
    expect(status()?.hasAttribute('aria-busy')).toBe(false);
    expect(list()?.getAttribute('aria-busy')).toBe('true');
    expect(list()?.querySelectorAll('.reg-loading-skeleton-row')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('目前沒有私訊對話');
    expect(document.querySelector('.pm-thread-card')).toBeNull();

    act(() => {
      threadsCallback!([
        { id: 'c1', conversationId: 'c1', peerUid: 'peer1', peerName: 'Bob', lastMessageBody: 'hi' },
      ]);
    });
    expect(document.querySelector('.pm-thread-name')?.textContent).toBe('Bob');
    expect(document.querySelector('.reg-loading')).toBeNull();
    expect(document.body.textContent).not.toContain('目前沒有私訊對話');

    act(() => {
      threadsCallback!([]);
    });
    expect(document.querySelector('.reg-loading')).toBeNull();
    expect(document.body.textContent).toContain('目前沒有私訊對話');

    const threadErr = mockSubscribeThreads.mock.calls[0]?.[2] as ((err: unknown) => void) | undefined;
    if (!threadErr) throw new Error('threads error handler missing');
    act(() => {
      threadErr(new Error('fail'));
    });
    expect(document.body.textContent).toContain('載入私訊列表失敗，請重試。');
    expect(document.querySelector('.reg-loading')).toBeNull();
    expect(document.body.textContent).not.toContain('目前沒有私訊對話');
  });

  // §3.48②：活動留言通知（event_comment）＝前往活動，不是審核。
  describe('event_comment 前往活動與審核標籤', () => {
    function commentMessage(meta: Record<string, unknown> | null): InboxMessage {
      return {
        id: 'ecn_doc1_c1',
        _docId: 'ecn_doc1_c1',
        type: 'activity',
        typeName: '活動',
        title: '【活動留言】週六羽球',
        body: '小明：幾點集合？',
        time: '2026/11/09 10:00',
        read: true,
        actionType: 'event_comment',
        actionStatus: null,
        meta,
      } as unknown as InboxMessage; // 寫入端 actionStatus 為 null
    }

    function teamJoin(id: string, actionStatus: string): InboxMessage {
      return {
        id,
        _docId: id,
        type: 'system',
        typeName: '系統',
        title: `俱樂部申請 ${id}`,
        body: '申請內容',
        time: '2025/01/01 10:00',
        read: true,
        actionType: 'team_join_request',
        actionStatus,
      } as InboxMessage;
    }

    async function useRealEventCommentHandler(): Promise<void> {
      const registry = await vi.importActual<typeof import('@/core/action-registry')>('@/core/action-registry');
      await import('@/features/events/register-actions');
      mockEnsureMessageAction.mockImplementation(async (type: string) => registry.getMessageAction(type));
    }

    async function openDetail(title: string): Promise<void> {
      const card = Array.from(document.querySelectorAll<HTMLElement>('.msg-card')).find((el) =>
        el.textContent?.includes(title),
      );
      if (!card) throw new Error(`msg card missing: ${title}`);
      fireEvent.click(card);
      await waitFor(() => {
        expect(document.getElementById('msg-inbox-detail-modal')).toBeTruthy();
      });
    }

    it('列表不掛審核標籤；team_join_request 的待審核／已審核維持不變', () => {
      renderPage({
        messages: [
          commentMessage({ eventDocId: 'doc1', eventId: 'ev1' }),
          teamJoin('tj-pending', 'pending'),
          teamJoin('tj-approved', 'approved'),
        ],
      });
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.msg-card'));
      const ribbonOf = (text: string): string | null => {
        const card = cards.find((el) => el.textContent?.includes(text));
        if (!card) throw new Error(`card missing: ${text}`);
        const ribbon = card.querySelector('.msg-ribbon');
        return ribbon ? `${ribbon.className}|${ribbon.textContent}` : null;
      };
      expect(ribbonOf('週六羽球')).toBeNull();
      expect(ribbonOf('tj-pending')).toBe('msg-ribbon msg-ribbon-pending|待審核');
      expect(ribbonOf('tj-approved')).toBe('msg-ribbon msg-ribbon-reviewed|已審核');
    });

    it('詳情有「前往活動」按鈕，點了關閉詳情並導向 /events/{eventDocId}', async () => {
      await useRealEventCommentHandler();
      renderPage({ messages: [commentMessage({ eventDocId: 'doc1', eventId: 'ev1' })] });
      await openDetail('週六羽球');

      const btn = await waitFor(() => {
        const el = document.querySelector<HTMLButtonElement>('.msg-action-btns button');
        if (!el) throw new Error('openEvent button missing');
        return el;
      });
      expect(btn.className).toBe('primary-btn');
      expect(btn.style.whiteSpace).toBe('nowrap');
      expect(document.querySelector('.msg-action-status')).toBeNull();

      await act(async () => {
        fireEvent.click(btn);
      });
      await waitFor(() => {
        expect(mockRoute).toHaveBeenCalledWith('/events/doc1');
        expect(document.getElementById('msg-inbox-detail-modal')).toBeNull();
      });
      expect(mockToastShow).not.toHaveBeenCalled();
    });

    it('只有 meta.eventId 時導向 /events/{eventId}', async () => {
      await useRealEventCommentHandler();
      renderPage({ messages: [commentMessage({ eventId: 'ev1' })] });
      await openDetail('週六羽球');
      const btn = await waitFor(() => {
        const el = document.querySelector<HTMLButtonElement>('.msg-action-btns button');
        if (!el) throw new Error('openEvent button missing');
        return el;
      });
      await act(async () => {
        fireEvent.click(btn);
      });
      await waitFor(() => expect(mockRoute).toHaveBeenCalledWith('/events/ev1'));
    });

    it('meta 缺活動 id 時不顯示按鈕', async () => {
      await useRealEventCommentHandler();
      renderPage({ messages: [commentMessage({ commentId: 'c1' })] });
      await openDetail('週六羽球');
      await waitFor(() => expect(mockEnsureMessageAction).toHaveBeenCalledWith('event_comment'));
      await act(async () => {
        await Promise.resolve();
      });
      expect(document.querySelector('.msg-action-btns')).toBeNull();
      expect(document.querySelector('.msg-action-status')).toBeNull();
      expect(mockRoute).not.toHaveBeenCalled();
    });

    it('team_join_request 已審核的詳情仍顯示狀態、不顯示按鈕', async () => {
      renderPage({ messages: [teamJoin('tj-approved', 'approved')] });
      await openDetail('tj-approved');
      expect(document.querySelector('.msg-action-status')?.textContent).toBe('已同意');
      expect(document.querySelector('.msg-action-btns')).toBeNull();
      expect(mockEnsureMessageAction).not.toHaveBeenCalled();
    });
  });
});
