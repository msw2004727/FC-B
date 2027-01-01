import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';

vi.mock('@/ui/Toast', () => ({
  toast: { show: vi.fn() },
}));

vi.mock('@/ui/AppConfirm', () => ({
  appConfirm: vi.fn(),
}));

vi.mock('@/features/events/data/line-notify-bind', () => ({
  bindLineNotify: vi.fn(),
  buildLineNotifyPayload: vi.fn(),
  LINE_BOT_BASIC_ID: '@830utvza',
}));

vi.mock('../../data/line-notify-settings', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('../../data/line-notify-settings')
  >();
  return {
    ...actual,
    saveLineNotify: vi.fn(),
  };
});

// O-1：只 mock 取得已初始化 LIFF 的入口；line-friendship.ts 的判斷與逾時走真實程式。
vi.mock('@/data/liff-init', () => ({
  getReadyLiff: vi.fn(() => null),
}));

const prefs = vi.hoisted(() => ({
  save: vi.fn(),
  enabled: true,
}));

vi.mock('@/features/sport-prefs/data', () => ({
  useSportPrefsEnabled: () => prefs.enabled,
}));

vi.mock('@/features/sport-prefs/callables', () => ({
  saveSportPrefs: prefs.save,
}));

vi.mock('@/features/sport-prefs/i18n', () => ({
  useSportPrefsT: () => (key: string) => {
    if (key === 'toggle') return '每日新活動';
    if (key === 'saveFailed') return '測試用儲存失敗';
    return key;
  },
}));

// 推播頁籤重設計：假推播列，依 device.report 回報這台裝置狀態（null＝不回報，等同不支援推播）。
const device = vi.hoisted(() => ({ report: null as null | { on: boolean; busy: boolean; disable: () => void } }));
vi.mock('./WebPushSlot', async () => {
  const { useEffect } = await import('preact/hooks');
  return {
    WebPushSlot: ({ onReport }: { onReport?: (r: unknown) => void }) => {
      useEffect(() => { if (device.report) onReport?.(device.report); }, [onReport]);
      return null;
    },
  };
});

vi.mock('./ProfileInfoButton', () => ({
  ProfileInfoButton: ({ infoKey }: { infoKey: string }) => (
    <button type="button" data-testid={`info-btn-${infoKey}`}>
      ?
    </button>
  ),
}));

import {
  bindLineNotify,
  buildLineNotifyPayload,
} from '@/features/events/data/line-notify-bind';
import { getReadyLiff } from '@/data/liff-init';
import { setLocale } from '@/i18n/i18n';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';

import type { UserProfile } from '../../data/profile-model';
import {
  saveLineNotify,
  type LineNotifyState,
} from '../../data/line-notify-settings';
import { LegacyLineNotifyCard } from './LegacyLineNotifyCard';
import { PROFILE_INFO } from './profile-info';

function makeProfile(overrides: Record<string, unknown> = {}): UserProfile {
  return {
    uid: 'u1',
    name: 'Alice',
    _docId: 'u1',
    lastActive: null,
    displayName: 'Alice',
    ...overrides,
  };
}

const BOUND_PROFILE: UserProfile = makeProfile({
  lineNotify: {
    bound: true,
    boundAt: '2025/01/02',
    settings: { activity: true, system: false, tournament: true },
  },
});

const UNBOUND_PROFILE: UserProfile = makeProfile({
  lineNotify: { bound: false, settings: {} },
});

/** 推播頁籤重設計：LINE 帳號資料與解除綁定收在 LINE 列的「⋯」裡。 */
function expand(container: Element): void {
  const more = container.querySelector('#line-notify-more') as HTMLElement | null;
  if (more && more.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(more);
  }
}

function findUnbindButton(container: Element): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const btn = buttons.find((b) => (b.textContent || '').includes('解除綁定'));
  if (!btn) throw new Error('unbind button not found');
  return btn as HTMLButtonElement;
}

beforeEach(async () => {
  await setLocale('zh-TW');
  prefs.enabled = true;
  prefs.save.mockReset();
  document.documentElement.lang = 'zh-TW';
  vi.mocked(saveLineNotify).mockReset();
  vi.mocked(saveLineNotify).mockResolvedValue(undefined);
  vi.mocked(appConfirm).mockReset();
  vi.mocked(appConfirm).mockResolvedValue(false);
  vi.mocked(bindLineNotify).mockReset();
  vi.mocked(bindLineNotify).mockResolvedValue(undefined);
  vi.mocked(buildLineNotifyPayload).mockReset();
  vi.mocked(buildLineNotifyPayload).mockReturnValue({
    lineNotify: {
      bound: true,
      boundAt: '2099/12/31',
      settings: { activity: true, system: true, tournament: false },
    },
  });
  vi.mocked(toast.show).mockReset();
  vi.mocked(getReadyLiff).mockReset();
  vi.mocked(getReadyLiff).mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  device.report = null;
});

describe('LegacyLineNotifyCard — 初始顯示', () => {
  it('未綁定：LINE 列只有「綁定」按鈕，沒有狀態、⋯ 與帳號資料；LINE 管道的開關變灰不能按', () => {
    const { container } = render(
      <LegacyLineNotifyCard
        uid="u1"
        profile={UNBOUND_PROFILE}
        onSaved={() => {}}
      />,
    );
    expect(container.querySelector('#line-notify-badge')).toBeNull();
    expect(container.querySelector('#line-notify-more')).toBeNull();
    expect(container.querySelector('#line-notify-bind')?.textContent).toBe('綁定');
    expect(container.querySelector('#line-notify-bound')).toBeNull();
    for (const key of ['activity', 'system']) {
      const cb = container.querySelector(`#line-toggle-${key}`) as HTMLInputElement;
      expect(cb.disabled).toBe(true);
      expect(cb.closest('.pn-line-switch')).not.toBeNull();
      expect(cb.closest('.pn-row')?.classList.contains('is-off')).toBe(false);
      expect(container.querySelector('.pn-col-line.is-muted')).not.toBeNull();
    }
  });

  it('已綁定：徽章、名稱、時間、三個開關狀態都照 lineNotify', () => {
    const { container } = render(
      <LegacyLineNotifyCard
        uid="u1"
        profile={BOUND_PROFILE}
        onSaved={() => {}}
      />,
    );
    const badge = container.querySelector('#line-notify-badge');
    expect(badge?.textContent).toBe('已綁定');
    expect(badge?.className).toContain('is-line');
    // 帳號資料收在「⋯」裡，按了才出現。
    expect(container.querySelector('#line-notify-name')).toBeNull();
    expand(container);
    expect(container.querySelector('#line-notify-name')?.textContent).toBe('Alice');
    expect(container.querySelector('#line-notify-time')?.textContent).toBe('2025/01/02');
    const cbA = container.querySelector('#line-toggle-activity') as HTMLInputElement;
    const cbS = container.querySelector('#line-toggle-system') as HTMLInputElement;
    expect(cbA.checked).toBe(true);
    expect(cbS.checked).toBe(false);
    // 賽事目前沒有送出端，先不畫（欄位保留，站長 12-14 裁定）。
    expect(container.querySelector('#line-toggle-tournament')).toBeNull();
  });

  it('displayName 空白 → LINE 帳號顯示 "-"', () => {
    const profile = makeProfile({
      displayName: '',
      lineNotify: {
        bound: true,
        boundAt: '2025/01/02',
        settings: { activity: true, system: true, tournament: false },
      },
    });
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={profile} onSaved={() => {}} />,
    );
    expand(container);
    expect(container.querySelector('#line-notify-name')?.textContent).toBe('-');
  });
});

describe('LegacyLineNotifyCard — 切換通知開關', () => {
  it('呼叫 saveLineNotify 的 payload 正確、toast「已開啟LINE 俱樂部・站內信」、onSaved 被呼叫', async () => {
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    const cb = container.querySelector('#line-toggle-system') as HTMLInputElement;
    expect(cb.checked).toBe(false);

    fireEvent.click(cb);

    expect(saveLineNotify).toHaveBeenCalledTimes(1);
    const [, payload] = vi.mocked(saveLineNotify).mock.calls[0]!;
    const state = payload as unknown as LineNotifyState;
    expect(state.bound).toBe(true);
    expect(state.boundAt).toBe('2025/01/02');
    expect(state.settings).toEqual({ activity: true, system: true, tournament: true });

    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ message: '已開啟LINE 俱樂部・站內信' }),
      );
    });
    expect(onSaved).toHaveBeenCalledWith({
      lineNotify: expect.objectContaining({
        bound: true,
        settings: { activity: true, system: true, tournament: true },
      }),
    });
  });

  it('切換失敗：還原開關、console.warn、不 toast', async () => {
    vi.mocked(saveLineNotify).mockRejectedValue(new Error('boom'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    const cb = container.querySelector('#line-toggle-system') as HTMLInputElement;
    expect(cb.checked).toBe(false);

    fireEvent.click(cb);

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalled();
    });
    expect(cb.checked).toBe(false);
    expect(toast.show).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('重新收到新 profile 後，切換以最新 lineNotify 為基準（不覆寫 system）', async () => {
    vi.mocked(appConfirm).mockResolvedValue(true);
    const first = makeProfile({
      lineNotify: {
        bound: true,
        boundAt: '2025/01/02',
        settings: { activity: true, system: true, tournament: false },
      },
    });
    const second = makeProfile({
      lineNotify: {
        bound: true,
        boundAt: '2025/01/02',
        settings: { activity: true, system: false, tournament: false },
      },
    });
    const onSaved = vi.fn();
    const { container, rerender } = render(
      <LegacyLineNotifyCard uid="u1" profile={first} onSaved={onSaved} />,
    );
    expand(container);

    rerender(
      <LegacyLineNotifyCard uid="u1" profile={second} onSaved={onSaved} />,
    );
    const cb = container.querySelector('#line-toggle-activity') as HTMLInputElement;
    expect(cb.checked).toBe(true);

    fireEvent.click(cb);

    await waitFor(() => expect(saveLineNotify).toHaveBeenCalledTimes(1));
    const [, payload] = vi.mocked(saveLineNotify).mock.calls[0]!;
    const settings = payload['settings'] as Record<string, unknown>;
    expect(settings['system']).toBe(false);
    expect(settings['activity']).toBe(false);
  });

  it('未綁定時不呼叫 saveLineNotify（防禦性）', async () => {
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={UNBOUND_PROFILE} onSaved={() => {}} />,
    );
    // 未綁定時開關不能按；就算觸發 change 也不寫入（A toggleLineNotify 開頭 return）。
    const cb = container.querySelector('#line-toggle-activity') as HTMLInputElement | null;
    if (cb) fireEvent.change(cb);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(saveLineNotify).not.toHaveBeenCalled();
  });
});

describe('LegacyLineNotifyCard — 解除綁定', () => {
  it('先 appConfirm；取消則不寫入', async () => {
    vi.mocked(appConfirm).mockResolvedValue(false);
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    const btn = findUnbindButton(container);
    fireEvent.click(btn);

    await waitFor(() => {
      expect(appConfirm).toHaveBeenCalledWith(
        '確定要解除 LINE 綁定嗎？解除後將無法收到推播通知。',
      );
    });
    // 讓 await appConfirm 的微任務有機會完成（若誤寫也不會在半路停下）
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(saveLineNotify).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('確定後寫入 buildUnboundLineNotify payload、toast、onSaved', async () => {
    vi.mocked(appConfirm).mockResolvedValue(true);
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    const btn = findUnbindButton(container);
    fireEvent.click(btn);

    await waitFor(() => {
      expect(saveLineNotify).toHaveBeenCalledTimes(1);
    });
    const [u, payload] = vi.mocked(saveLineNotify).mock.calls[0]!;
    expect(u).toBe('u1');
    expect(payload).toEqual({
      bound: false,
      settings: { activity: true, system: true, tournament: false },
    });
    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ message: '已解除 LINE 綁定' }),
      );
    });
    expect(onSaved).toHaveBeenCalledWith({
      lineNotify: {
        bound: false,
        settings: { activity: true, system: true, tournament: false },
      },
    });
  });

  it('失敗 toast「解除綁定失敗，請稍後再試」', async () => {
    vi.mocked(appConfirm).mockResolvedValue(true);
    vi.mocked(saveLineNotify).mockRejectedValue(new Error('boom'));
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    fireEvent.click(findUnbindButton(container));

    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ message: '解除綁定失敗，請稍後再試' }),
      );
    });
  });
});

describe('LegacyLineNotifyCard — 綁定 LINE', () => {
  it('點擊綁定按鈕時同步呼叫 bindLineNotify（uid、displayName、signal）', () => {
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={UNBOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    const btn = container.querySelector('#line-notify-bind') as HTMLButtonElement;
    expect(btn).toBeTruthy();

    fireEvent.click(btn);

    // 同步呼叫（handler 前無 await）
    expect(bindLineNotify).toHaveBeenCalledTimes(1);
    expect(bindLineNotify).toHaveBeenCalledWith(
      'u1',
      'Alice',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('成功後 onSaved 攜帶 buildLineNotifyPayload().lineNotify', async () => {
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={UNBOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    const btn = container.querySelector('#line-notify-bind') as HTMLButtonElement;
    fireEvent.click(btn);

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({
        lineNotify: {
          bound: true,
          boundAt: '2099/12/31',
          settings: { activity: true, system: true, tournament: false },
        },
      });
    });
  });

  it('bindLineNotify 失敗 → toast「綁定失敗，請稍後再試」', async () => {
    vi.mocked(bindLineNotify).mockRejectedValue(new Error('boom'));
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={UNBOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    const btn = container.querySelector('#line-notify-bind') as HTMLButtonElement;
    fireEvent.click(btn);

    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ message: '綁定失敗，請稍後再試' }),
      );
    });
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('displayName 空白時 bindLineNotify 收到 undefined', () => {
    const profile = makeProfile({ displayName: '' });
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={profile} onSaved={() => {}} />,
    );
    expand(container);
    const btn = container.querySelector('#line-notify-bind') as HTMLButtonElement;
    fireEvent.click(btn);
    expect(bindLineNotify).toHaveBeenCalledWith(
      'u1',
      undefined,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );
  });
});

describe('LegacyLineNotifyCard — 11-09 文案與「收不到通知？」提示', () => {
  it('已綁定、查不到好友狀態：不必展開就有提示與「開啟官方帳號」；⋯ 裡只有帳號、時間、解除綁定', async () => {
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    await waitFor(() => expect(hintOf(container)?.querySelector('span')?.textContent).toBe('收不到通知？請先加好友'));
    expect(container.querySelector('#line-notify-bound')).toBeNull();
    const hint = hintOf(container) as HTMLElement;
    const btn = hint.querySelector('button.line-notify-friend-btn') as HTMLButtonElement;
    expect(btn.type).toBe('button');
    expect(btn.textContent).toBe('開啟官方帳號');
    // 位置：LINE 列正下方
    expect(hint.parentElement?.previousElementSibling?.querySelector('#line-notify-more')).toBeTruthy();
    expand(container);
    const detail = container.querySelector('#line-notify-bound') as HTMLElement;
    expect(detail.contains(hintOf(container))).toBe(false);
    expect([...detail.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['解除綁定']);
    expect(detail.querySelector('#line-notify-name')).toBeTruthy();
    expect(detail.querySelector('#line-notify-time')).toBeTruthy();
    expect(container.querySelectorAll('.line-notify-friend-btn')).toHaveLength(1);
  });

  it('好友狀態還沒查完：先只有按鈕，沒有提示文字', () => {
    useLiff(fakeLiff(() => new Promise(() => {})));
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expect(hintOf(container)?.textContent).toBe('開啟官方帳號');
  });

  it('只有 Apple、沒有 LINE 的會員：沒有官方帳號按鈕', () => {
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} appOnly />,
    );
    expect(container.querySelector('.line-notify-friend-btn')).toBeNull();
  });

  it('未綁定：不顯示提示列', () => {
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={UNBOUND_PROFILE} onSaved={() => {}} />,
    );
    expect(container.querySelector('#line-notify-friend-hint')).toBeNull();
    expect(container.querySelector('#line-notify-bound')).toBeNull();
    expect(container.querySelector('#line-notify-bind')).toBeTruthy();
  });

  it('按「開啟官方帳號」開啟加好友網址，不寫任何資料', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    fireEvent.click(container.querySelector('.line-notify-friend-btn') as HTMLButtonElement);
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith('https://line.me/R/ti/p/@830utvza', 'sporthub_line');
    expect(saveLineNotify).not.toHaveBeenCalled();
    expect(bindLineNotify).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('兩個 LINE 開關保留列名與分級，報讀名稱包含 LINE 管道', () => {
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    const expected: Record<string, [string, string]> = {
      activity: ['活動異動・取消・留言', '重要'],
      system: ['俱樂部・站內信', '一般'],
    };
    for (const [key, [text, tier]] of Object.entries(expected)) {
      const cb = container.querySelector(`#line-toggle-${key}`) as HTMLInputElement;
      expect(cb.getAttribute('aria-label')).toBe(`LINE ${text}`);
      const row = cb.closest('.pn-row') as HTMLElement;
      // 12-14 版面微調：分級改成列左側的小標籤，接著才是列名。
      expect(row.querySelector('.pn-tag')?.textContent).toBe(tier);
      expect(row.querySelector('.pn-t')?.textContent).toBe(text);
    }
    const signup = container.querySelector<HTMLInputElement>('#app-toggle-signup')!;
    const row = signup.closest('.pn-row')!;
    expect(row.querySelector('.pn-tag')?.textContent).toBe('重要');
    expect(row.querySelector('.pn-t')?.textContent).toBe('報名結果・候補遞補');
    expect(signup.getAttribute('aria-label')).toBe('App 報名結果・候補遞補');
    expect(signup.disabled).toBe(true);
    expect(signup.checked).toBe(true);
    expect(container.querySelector('.pn-fixed')).toBeNull();
    expect(container.querySelectorAll('.pn-head')).toHaveLength(1);
    expect(row.classList.contains('is-off')).toBe(false);
  });

  it('關掉活動開關先確認；確定後寫入，toast 用列名', async () => {
    vi.mocked(appConfirm).mockResolvedValue(true);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    fireEvent.click(container.querySelector('#line-toggle-activity') as HTMLInputElement);
    expect(appConfirm).toHaveBeenCalledWith('關掉後，活動異動與取消也不會用 LINE 通知你。確定要關閉嗎？');
    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ message: '已關閉LINE 活動異動・取消・留言' }),
      );
    });
    const [, payload] = vi.mocked(saveLineNotify).mock.calls[0]!;
    expect((payload['settings'] as Record<string, unknown>)['activity']).toBe(false);
  });

  it('確認框開著期間已在別處解除綁定：按確定不寫入，開關的 DOM 勾選跟最新資料（關）一致', async () => {
    let resolveConfirm: (v: boolean) => void = () => {};
    vi.mocked(appConfirm).mockImplementation(() => new Promise<boolean>((r) => { resolveConfirm = r; }));
    const { container, rerender } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    const cb = container.querySelector('#line-toggle-activity') as HTMLInputElement;
    fireEvent.click(cb);
    expect(appConfirm).toHaveBeenCalledTimes(1);
    rerender(
      <LegacyLineNotifyCard uid="u1" profile={makeProfile({ lineNotify: { bound: false, settings: {} } })} onSaved={() => {}} />,
    );
    // 記下確認後寫進 DOM 的勾選值（Preact 之後重繪會再校正，最終值看不出元件自己寫了什麼）。
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')!;
    const writes: boolean[] = [];
    Object.defineProperty(cb, 'checked', {
      configurable: true,
      get() { return desc.get!.call(this); },
      set(v: boolean) { writes.push(v); desc.set!.call(this, v); },
    });
    resolveConfirm(true);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(saveLineNotify).not.toHaveBeenCalled();
    expect(writes).not.toContain(true);
    expect(cb.checked).toBe(false);
  });

  it('確認框開著期間 profile 變了：以最新的重算後寫回；已經是關的就不寫', async () => {
    let resolveConfirm: (v: boolean) => void = () => {};
    vi.mocked(appConfirm).mockImplementation(() => new Promise<boolean>((r) => { resolveConfirm = r; }));
    vi.mocked(saveLineNotify).mockResolvedValue(undefined as never);
    const { container, rerender } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    fireEvent.click(container.querySelector('#line-toggle-activity') as HTMLInputElement);
    expect(appConfirm).toHaveBeenCalledTimes(1);
    // 期間別處把 system 打開（例如另一分頁）：確認後寫回要保留這個變動。
    rerender(
      <LegacyLineNotifyCard uid="u1" profile={makeProfile({ lineNotify: { bound: true, boundAt: '2025/01/02', settings: { activity: true, system: true, tournament: true } } })} onSaved={() => {}} />,
    );
    resolveConfirm(true);
    await waitFor(() => expect(saveLineNotify).toHaveBeenCalledTimes(1));
    const [, payload] = vi.mocked(saveLineNotify).mock.calls[0]!;
    expect(payload['settings']).toMatchObject({ activity: false, system: true, tournament: true });

    // 再一次：確認框開著期間 activity 已在別處關掉 → 確認後不再寫。
    vi.mocked(saveLineNotify).mockClear();
    const ON = makeProfile({ lineNotify: { bound: true, boundAt: '2025/01/02', settings: { activity: true, system: true, tournament: true } } });
    rerender(<LegacyLineNotifyCard uid="u1" profile={ON} onSaved={() => {}} />);
    fireEvent.click(container.querySelector('#line-toggle-activity') as HTMLInputElement);
    rerender(
      <LegacyLineNotifyCard uid="u1" profile={makeProfile({ lineNotify: { bound: true, boundAt: '2025/01/02', settings: { activity: false, system: true, tournament: true } } })} onSaved={() => {}} />,
    );
    resolveConfirm(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(saveLineNotify).not.toHaveBeenCalled();
    expect((container.querySelector('#line-toggle-activity') as HTMLInputElement).checked).toBe(false);
  });

  it('關掉活動開關：確認框取消 → 不寫入，開關留在開', async () => {
    vi.mocked(appConfirm).mockResolvedValue(false);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    const cb = container.querySelector('#line-toggle-activity') as HTMLInputElement;
    fireEvent.click(cb);
    await waitFor(() => expect(appConfirm).toHaveBeenCalledTimes(1));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(saveLineNotify).not.toHaveBeenCalled();
    expect(cb.checked).toBe(true);
    expect(cb.disabled).toBe(false);
  });

  it('打開活動開關不必確認；系統開關不必確認', async () => {
    const profile = makeProfile({
      lineNotify: { bound: true, boundAt: '2025/01/02', settings: { activity: false, system: true, tournament: false } },
    });
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={profile} onSaved={() => {}} />,
    );
    fireEvent.click(container.querySelector('#line-toggle-activity') as HTMLInputElement);
    await waitFor(() => expect(saveLineNotify).toHaveBeenCalledTimes(1));
    expect(appConfirm).not.toHaveBeenCalled();
  });

  it('舊文案（開始前、開場前、成就徽章）不再出現在卡片與「？」說明', () => {
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    const text = container.textContent ?? '';
    const body = PROFILE_INFO.lineNotify.body;
    for (const old of ['開始前', '開場前', '成就徽章']) {
      expect(text).not.toContain(old);
      expect(body).not.toContain(old);
    }
    expect(body).not.toContain('活動提醒');
    // 推播頁籤重設計：說明照新版面（通知方式＋重要／一般／可選），不再寫 LINE 會送報名成功，也不列賽事。
    expect(body).toContain('• 報名結果、候補遞補 — 開啟這台裝置的通知就會收到<br>');
    expect(body).toContain('• 活動異動、取消、留言 — LINE');
    expect(body).toContain('• 俱樂部審核、站內信 — LINE');
    expect(body).toContain('• 每日新活動 — 這台裝置');
    expect(body).not.toContain('賽事');
  });
});

type FakeLiff = {
  isLoggedIn: ReturnType<typeof vi.fn>;
  getFriendship: ReturnType<typeof vi.fn>;
};

function fakeLiff(friendship: () => Promise<{ friendFlag: boolean }>, loggedIn = true): FakeLiff {
  return {
    isLoggedIn: vi.fn(() => loggedIn),
    getFriendship: vi.fn(friendship),
  };
}

function useLiff(liff: FakeLiff | null): void {
  vi.mocked(getReadyLiff).mockReturnValue(
    liff as unknown as ReturnType<typeof getReadyLiff>,
  );
}

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

function hintOf(container: Element): HTMLElement | null {
  return container.querySelector('#line-notify-friend-hint') as HTMLElement | null;
}

describe('LegacyLineNotifyCard — O-1 自動確認有沒有加好友', () => {
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('未加好友：換成警示列＋實心「加入好友」，按下開加好友頁且不寫資料', async () => {
    const liff = fakeLiff(async () => ({ friendFlag: false }));
    useLiff(liff);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={onSaved} />,
    );
    expand(container);
    await waitFor(() => {
      expect(hintOf(container)?.classList.contains('warn')).toBe(true);
    });
    expect(liff.getFriendship).toHaveBeenCalledTimes(1);
    const hint = hintOf(container) as HTMLElement;
    expect(hint.querySelector('span')?.textContent).toBe('尚未加好友，收不到 LINE 通知');
    const btn = hint.querySelector('button.line-notify-friend-btn') as HTMLButtonElement;
    expect(btn.classList.contains('solid')).toBe(true);
    expect(btn.textContent).toBe('加入好友');
    fireEvent.click(btn);
    expect(openSpy).toHaveBeenCalledWith('https://line.me/R/ti/p/@830utvza', 'sporthub_line');
    expect(saveLineNotify).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('已加好友：不必展開就有「開啟官方帳號」，沒有提示文字；按了開官方帳號、不寫資料', async () => {
    const liff = fakeLiff(async () => ({ friendFlag: true }));
    useLiff(liff);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const onSaved = vi.fn();
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={onSaved} />,
    );
    await waitFor(() => expect(liff.getFriendship).toHaveBeenCalledTimes(1));
    await act(async () => {});
    const hint = hintOf(container) as HTMLElement;
    expect(hint.textContent).toBe('開啟官方帳號');
    expect(hint.classList.contains('warn')).toBe(false);
    expect(container.querySelectorAll('.line-notify-friend-btn')).toHaveLength(1);
    fireEvent.click(hint.querySelector('button')!);
    expect(openSpy).toHaveBeenCalledWith('https://line.me/R/ti/p/@830utvza', 'sporthub_line');
    expect(saveLineNotify).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('未綁定時不查（已綁定時一進頁籤就查，用來決定 LINE 列狀態）', () => {
    const liff = fakeLiff(async () => ({ friendFlag: false }));
    useLiff(liff);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={UNBOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    expect(liff.getFriendship).not.toHaveBeenCalled();
  });

  it('不在 LIFF（未初始化）：維持一般提示列', async () => {
    useLiff(null);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    await waitFor(() => {
      expect(getReadyLiff).toHaveBeenCalled();
    });
    const hint = hintOf(container) as HTMLElement;
    expect(hint.classList.contains('warn')).toBe(false);
    expect(hint.querySelector('span')?.textContent).toBe('收不到通知？請先加好友');
    expect(hint.querySelector('button')?.textContent).toBe('開啟官方帳號');
  });

  it('LIFF 未登入：不呼叫 getFriendship，維持一般提示列', async () => {
    const liff = fakeLiff(async () => ({ friendFlag: false }), false);
    useLiff(liff);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    await waitFor(() => {
      expect(liff.isLoggedIn).toHaveBeenCalled();
    });
    expect(liff.getFriendship).not.toHaveBeenCalled();
    expect(hintOf(container)?.classList.contains('warn')).toBe(false);
  });

  it('getFriendship 失敗：維持一般提示列，不顯示錯誤', async () => {
    const liff = fakeLiff(async () => {
      throw new Error('bot link missing');
    });
    useLiff(liff);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    await waitFor(() => {
      expect(liff.getFriendship).toHaveBeenCalledTimes(1);
    });
    await Promise.resolve();
    const hint = hintOf(container) as HTMLElement;
    expect(hint.classList.contains('warn')).toBe(false);
    expect(hint.querySelector('span')?.textContent).toBe('收不到通知？請先加好友');
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('getFriendship 逾時（5 秒）：維持一般提示列', async () => {
    vi.useFakeTimers();
    const liff = fakeLiff(() => new Promise(() => {}));
    useLiff(liff);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    expect(liff.getFriendship).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    const hint = hintOf(container) as HTMLElement;
    expect(hint.classList.contains('warn')).toBe(false);
    expect(hint.querySelector('span')?.textContent).toBe('收不到通知？請先加好友');
  });

  it('回前景：30 秒內不重查，超過 30 秒才重查；切到背景不查', async () => {
    vi.useFakeTimers();
    const liff = fakeLiff(async () => ({ friendFlag: false }));
    useLiff(liff);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    await vi.advanceTimersByTimeAsync(0);
    expect(liff.getFriendship).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10_000);
    setVisibility('hidden');
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(liff.getFriendship).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(21_000);
    setVisibility('hidden');
    expect(liff.getFriendship).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(liff.getFriendship).toHaveBeenCalledTimes(2);
  });

  it('按加好友按鈕後第一次回前景不受節流，查到已加好友就只剩按鈕', async () => {
    vi.useFakeTimers();
    let flag = false;
    const liff = fakeLiff(async () => ({ friendFlag: flag }));
    useLiff(liff);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    await vi.advanceTimersByTimeAsync(0);
    expect(hintOf(container)?.classList.contains('warn')).toBe(true);

    fireEvent.click(hintOf(container)?.querySelector('button') as HTMLButtonElement);
    flag = true;
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(3_000);
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(liff.getFriendship).toHaveBeenCalledTimes(2);
    expect(hintOf(container)?.textContent).toBe('開啟官方帳號');
    openSpy.mockRestore();
  });

  it('首次查詢還在進行時按加好友：回前景仍強制重查，以最新結果為準，舊查詢晚到丟棄（審查 P2-2）', async () => {
    const calls: Array<(v: { friendFlag: boolean }) => void> = [];
    const liff = fakeLiff(
      () => new Promise<{ friendFlag: boolean }>((resolve) => {
        calls.push(resolve);
      }),
    );
    useLiff(liff);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    expect(liff.getFriendship).toHaveBeenCalledTimes(1);

    // 首次查詢未回來（inFlight），使用者按「開啟官方帳號」去加好友再回來
    fireEvent.click(hintOf(container)?.querySelector('button') as HTMLButtonElement);
    setVisibility('hidden');
    setVisibility('visible');
    expect(liff.getFriendship).toHaveBeenCalledTimes(2);

    // 新查詢先回：已加好友 → 提示列收起
    calls[1]?.({ friendFlag: true });
    await waitFor(() => {
      expect(hintOf(container)?.textContent).toBe('開啟官方帳號');
    });
    // 舊查詢晚到（加好友前的結果 false）→ 丟棄，不把警示列帶回來
    calls[0]?.({ friendFlag: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(hintOf(container)?.textContent).toBe('開啟官方帳號');

    // 強制重查只用一次：之後 30 秒內回前景照常節流
    setVisibility('hidden');
    setVisibility('visible');
    expect(liff.getFriendship).toHaveBeenCalledTimes(2);
    openSpy.mockRestore();
  });

  it('unmount 後移除 visibilitychange listener，進行中的查詢結果不再更新畫面', async () => {
    const pending: { resolve?: (v: { friendFlag: boolean }) => void } = {};
    const liff = fakeLiff(
      () => new Promise<{ friendFlag: boolean }>((resolve) => {
        pending.resolve = resolve;
      }),
    );
    useLiff(liff);
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container, unmount } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} />,
    );
    expand(container);
    expect(liff.getFriendship).toHaveBeenCalledTimes(1);
    unmount();
    expect(removeSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    pending.resolve?.({ friendFlag: false });
    await Promise.resolve();
    await Promise.resolve();
    setVisibility('visible');
    expect(liff.getFriendship).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
    removeSpy.mockRestore();
    errorSpy.mockRestore();
  });
});

describe('LegacyLineNotifyCard — App 與 LINE 分欄', () => {
  const allOn = {
    signup: true,
    activity: true,
    system: true,
    pm: true,
  };

  const response = (appNotify: Record<string, boolean>) => ({
    favSports: [],
    newEventNotify: true,
    appNotify,
  });

  function defer<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  }

  function input(root: Element, id: string): HTMLInputElement {
    const found = root.querySelector<HTMLInputElement>(`#${id}`);
    if (!found) throw new Error(`找不到開關 ${id}`);
    return found;
  }

  async function show(
    profile: UserProfile = BOUND_PROFILE,
    onSaved = vi.fn(),
  ) {
    device.report = { on: true, busy: false, disable: vi.fn() };
    const page = render(
      <LegacyLineNotifyCard uid="u1" profile={profile} onSaved={onSaved} />,
    );
    await waitFor(() => {
      expect(input(page.container, 'app-toggle-signup').disabled).toBe(false);
    });
    return { ...page, onSaved };
  }

  it('五列的順序、分級、每格開關、報讀名稱與無管道文字完全正確', async () => {
    const { container } = await show();
    const card = container.querySelector('.pn-matrix')!;

    expect([...card.querySelectorAll('.pn-col')].map((el) => el.textContent))
      .toEqual(['App', 'LINE']);
    expect(card.querySelector('.pn-col-app svg')?.getAttribute('width')).toBe('20');
    expect(card.querySelector('.pn-col-app svg')?.getAttribute('stroke-width')).toBe('2.2');
    expect(card.querySelector('.pn-col-line svg')?.getAttribute('width')).toBe('20');
    expect(card.querySelector('.pn-col.is-muted')).toBeNull();

    const expected = [
      ['signup', '重要', '報名結果・候補遞補', 'app-toggle-signup', ''],
      ['activity', '重要', '活動異動・取消・留言', 'app-toggle-activity', 'line-toggle-activity'],
      ['system', '一般', '俱樂部・站內信', 'app-toggle-system', 'line-toggle-system'],
      ['pm', '一般', '私訊', 'app-toggle-pm', ''],
      ['daily', '可選', '每日新活動', 'ne-toggle', ''],
    ] as const;

    const rows = [...card.querySelectorAll('[data-notify-row]')];
    expect(rows).toHaveLength(5);

    for (const [index, [key, tier, label, appId, lineId]] of expected.entries()) {
      const row = rows[index]!;
      expect(row.getAttribute('data-notify-row')).toBe(key);
      expect(row.querySelector('.pn-tag')?.textContent).toBe(tier);
      expect(row.querySelector('.pn-t')?.textContent).toBe(label);
      expect(row.children).toHaveLength(4);

      const ids = [...row.querySelectorAll('input')].map((el) => el.id);
      expect(ids).toEqual(lineId ? [appId, lineId] : [appId]);
      expect(input(row, appId).getAttribute('aria-label')).toBe(`App ${label}`);
      expect(row.children[2]?.querySelector('input')?.id).toBe(appId);

      if (lineId) {
        expect(input(row, lineId).getAttribute('aria-label')).toBe(`LINE ${label}`);
        expect(row.children[3]?.querySelector('input')?.id).toBe(lineId);
        expect(row.querySelector('.pn-none')).toBeNull();
      } else {
        const cell = row.children[3]!;
        expect(cell.classList.contains('pn-none')).toBe(true);
        expect(cell.querySelector('[aria-hidden="true"]')?.textContent).toBe('—');
        expect(cell.querySelector('.pn-sr')?.textContent).toBe('沒有 LINE 通知');
      }
    }

    expect(card.querySelectorAll('input')).toHaveLength(7);
    expect(card.querySelector('.pn-fixed, .pn-ch')).toBeNull();
  });

  it('favOn 關閉時只有四列，不產生每日新活動', async () => {
    prefs.enabled = false;
    const { container } = await show();
    const names = [...container.querySelectorAll('[data-notify-row]')]
      .map((el) => el.getAttribute('data-notify-row'));

    expect(names).toEqual(['signup', 'activity', 'system', 'pm']);
    expect(container.querySelector('#ne-toggle')).toBeNull();
    expect(container.querySelectorAll('.pn-matrix input')).toHaveLength(6);
  });

  it('沒有 appNotify 時四顆預設開啟，只有嚴格等於 false 才關閉', async () => {
    const { container, rerender, onSaved } = await show();
    const checked = () => [...container.querySelectorAll<HTMLInputElement>(
      '.pn-matrix input[id^="app-toggle-"]',
    )].map((el) => el.checked);

    expect(checked()).toEqual([true, true, true, true]);

    rerender(
      <LegacyLineNotifyCard
        uid="u1"
        profile={makeProfile({
          ...BOUND_PROFILE,
          appNotify: { signup: false, activity: 0, system: null, pm: 'false' },
        })}
        onSaved={onSaved}
      />,
    );

    expect(checked()).toEqual([false, true, true, true]);

    rerender(
      <LegacyLineNotifyCard
        uid="u1"
        profile={makeProfile({
          ...BOUND_PROFILE,
          appNotify: { activity: false, system: false, pm: false },
        })}
        onSaved={onSaved}
      />,
    );

    expect(checked()).toEqual([true, false, false, false]);
  });

  it('裝置未開只停用 App 欄，所有開關保留各自設定', () => {
    const profile = makeProfile({
      ...BOUND_PROFILE,
      appNotify: { signup: false, activity: true, system: false, pm: true },
      newEventNotify: true,
    });
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={profile} onSaved={() => {}} />,
    );

    const app = [...container.querySelectorAll<HTMLInputElement>('.pn-app-switch input')];
    const line = [...container.querySelectorAll<HTMLInputElement>('.pn-line-switch input')];

    expect(app.map((el) => [el.disabled, el.checked])).toEqual([
      [true, false],
      [true, true],
      [true, false],
      [true, true],
      [true, true],
    ]);
    expect(line.map((el) => [el.disabled, el.checked])).toEqual([
      [false, true],
      [false, false],
    ]);

    expect(container.querySelector('.pn-col-app.is-muted')).not.toBeNull();
    expect(container.querySelector('.pn-col-line.is-muted')).toBeNull();

    const pm = input(container, 'app-toggle-pm');
    // 裝置剛關、畫面還沒換成停用就按到：還原，不送出
    pm.disabled = false;
    pm.click();
    expect(pm.checked).toBe(true);
    expect(prefs.save).not.toHaveBeenCalled();
  });

  it('LINE 未綁定只停用 LINE 欄，保留原本的位置，App 仍可操作', async () => {
    const { container } = await show(makeProfile({
      lineNotify: {
        bound: false,
        settings: { activity: true, system: false, tournament: false },
      },
    }));

    expect(container.querySelector('.pn-col-line.is-muted')).not.toBeNull();
    expect(container.querySelector('.pn-col-app.is-muted')).toBeNull();

    const line = [...container.querySelectorAll<HTMLInputElement>('.pn-line-switch input')];
    expect(line.map((el) => [el.disabled, el.checked])).toEqual([
      [true, true],
      [true, false],
    ]);

    const app = [...container.querySelectorAll<HTMLInputElement>('.pn-app-switch input')];
    expect(app.map((el) => el.disabled)).toEqual([false, false, false, false, false]);

    prefs.save.mockResolvedValue(response({ ...allOn, pm: false }));
    fireEvent.click(input(container, 'app-toggle-pm'));
    await waitFor(() => expect(prefs.save).toHaveBeenCalledWith({
      appNotify: { pm: false },
    }));
    expect(saveLineNotify).not.toHaveBeenCalled();
  });

  it.each([
    ['signup', '報名結果・候補遞補'],
    ['activity', '活動異動・取消・留言'],
    ['system', '俱樂部・站內信'],
    ['pm', '私訊'],
  ] as const)('開啟 App %s 不必確認，只送該鍵並回傳完整設定', async (key, label) => {
    const { container, onSaved } = await show(makeProfile({
      ...BOUND_PROFILE,
      appNotify: { ...allOn, [key]: false },
    }));

    prefs.save.mockResolvedValue(response(allOn));
    const cb = input(container, `app-toggle-${key}`);
    expect(cb.checked).toBe(false);
    fireEvent.click(cb);

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(prefs.save.mock.calls).toStrictEqual([
      [{ appNotify: { [key]: true } }],
    ]);
    expect(onSaved.mock.calls).toStrictEqual([[{ appNotify: allOn }]]);
    expect(appConfirm).not.toHaveBeenCalled();
    expect(saveLineNotify).not.toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledWith({ message: `已開啟App ${label}` });
  });

  it.each([
    [
      'signup',
      '報名結果・候補遞補',
      '關掉後，候補遞補成功也不會跳 App 通知，站內信照樣會收到。確定要關閉嗎？',
    ],
    [
      'activity',
      '活動異動・取消・留言',
      '關掉後，活動異動與取消不會跳 App 通知，站內信照樣會收到。確定要關閉嗎？',
    ],
  ] as const)('關閉 App %s 先確認，取消時不寫入', async (key, _label, question) => {
    const ask = defer<boolean>();
    vi.mocked(appConfirm).mockReturnValueOnce(ask.promise);

    const { container, onSaved } = await show();
    const cb = input(container, `app-toggle-${key}`);

    fireEvent.click(cb);

    expect(appConfirm).toHaveBeenCalledTimes(1);
    expect(appConfirm).toHaveBeenCalledWith(question);
    expect(cb.checked).toBe(true);
    expect(cb.disabled).toBe(true);
    expect(prefs.save).not.toHaveBeenCalled();

    await act(async () => {
      ask.resolve(false);
      await ask.promise;
    });

    expect(cb.checked).toBe(true);
    expect(cb.disabled).toBe(false);
    expect(prefs.save).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(toast.show).not.toHaveBeenCalled();
  });

  it.each([
    ['signup', '報名結果・候補遞補'],
    ['activity', '活動異動・取消・留言'],
  ] as const)('確認關閉 App %s 才寫入，成功提示包含完整管道名稱', async (key, label) => {
    vi.mocked(appConfirm).mockResolvedValueOnce(true);
    const saved = { ...allOn, [key]: false };
    prefs.save.mockResolvedValue(response(saved));

    const { container, onSaved } = await show();
    fireEvent.click(input(container, `app-toggle-${key}`));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(appConfirm).toHaveBeenCalledTimes(1);
    expect(prefs.save.mock.calls).toStrictEqual([
      [{ appNotify: { [key]: false } }],
    ]);
    expect(onSaved.mock.calls).toStrictEqual([[{ appNotify: saved }]]);
    expect(toast.show).toHaveBeenCalledWith({ message: `已關閉App ${label}` });
    expect(saveLineNotify).not.toHaveBeenCalled();
  });

  it('確認期間別處已關閉相同鍵，按確定不再寫入，DOM 保留最新值', async () => {
    const ask = defer<boolean>();
    vi.mocked(appConfirm).mockReturnValueOnce(ask.promise);

    const { container, rerender, onSaved } = await show();
    const cb = input(container, 'app-toggle-signup');
    fireEvent.click(cb);
    expect(cb.checked).toBe(true);

    rerender(
      <LegacyLineNotifyCard
        uid="u1"
        profile={makeProfile({
          ...BOUND_PROFILE,
          appNotify: { ...allOn, signup: false },
        })}
        onSaved={onSaved}
      />,
    );

    expect(cb.checked).toBe(false);

    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')!;
    const writes: boolean[] = [];
    Object.defineProperty(cb, 'checked', {
      configurable: true,
      get() { return desc.get!.call(this); },
      set(v: boolean) { writes.push(v); desc.set!.call(this, v); },
    });

    await act(async () => {
      ask.resolve(true);
      await ask.promise;
    });

    expect(prefs.save).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(writes).not.toContain(true);
    expect(cb.checked).toBe(false);
    expect(cb.disabled).toBe(false);
  });

  it('確認期間其他鍵改變，確認後只送原本的鍵', async () => {
    const ask = defer<boolean>();
    vi.mocked(appConfirm).mockReturnValueOnce(ask.promise);

    const { container, rerender, onSaved } = await show();
    fireEvent.click(input(container, 'app-toggle-activity'));

    const changed = { ...allOn, system: false, pm: false };
    rerender(
      <LegacyLineNotifyCard
        uid="u1"
        profile={makeProfile({ ...BOUND_PROFILE, appNotify: changed })}
        onSaved={onSaved}
      />,
    );

    const saved = { ...changed, activity: false };
    prefs.save.mockResolvedValue(response(saved));

    await act(async () => {
      ask.resolve(true);
      await ask.promise;
    });

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ appNotify: saved }));
    expect(prefs.save.mock.calls).toStrictEqual([
      [{ appNotify: { activity: false } }],
    ]);
  });

  it('App 寫入只鎖自己，LINE 仍可操作，兩邊互不改寫', async () => {
    const pending = defer<ReturnType<typeof response>>();
    prefs.save.mockReturnValueOnce(pending.promise);

    const { container, onSaved } = await show();
    const appSystem = input(container, 'app-toggle-system');
    const lineSystem = input(container, 'line-toggle-system');

    fireEvent.click(appSystem);

    expect(appSystem.checked).toBe(false);
    expect(appSystem.disabled).toBe(true);
    expect(lineSystem.checked).toBe(false);
    expect(lineSystem.disabled).toBe(false);
    expect(input(container, 'app-toggle-pm').disabled).toBe(false);
    expect(input(container, 'app-toggle-activity').disabled).toBe(false);
    expect(input(container, 'ne-toggle').disabled).toBe(false);
    expect(saveLineNotify).not.toHaveBeenCalled();

    fireEvent.click(lineSystem);

    await waitFor(() => expect(saveLineNotify).toHaveBeenCalledTimes(1));
    expect(saveLineNotify).toHaveBeenCalledWith('u1', {
      bound: true,
      boundAt: '2025/01/02',
      settings: { activity: true, system: true, tournament: true },
    });

    expect(appSystem.checked).toBe(false);
    expect(appSystem.disabled).toBe(true);
    expect(prefs.save.mock.calls).toStrictEqual([
      [{ appNotify: { system: false } }],
    ]);

    const saved = { ...allOn, system: false };
    await act(async () => {
      pending.resolve(response(saved));
      await pending.promise;
    });

    expect(onSaved).toHaveBeenCalledWith({ appNotify: saved });
    expect(onSaved).toHaveBeenCalledWith({
      lineNotify: {
        bound: true,
        boundAt: '2025/01/02',
        settings: { activity: true, system: true, tournament: true },
      },
    });
    expect(appConfirm).not.toHaveBeenCalled();
  });

  it('兩顆 App 同時寫入，較慢回來的舊回應不蓋掉另一顆', async () => {
    const system = defer<ReturnType<typeof response>>();
    const pm = defer<ReturnType<typeof response>>();
    prefs.save.mockReturnValueOnce(system.promise).mockReturnValueOnce(pm.promise);

    const { container, onSaved } = await show();
    const a = input(container, 'app-toggle-system');
    const b = input(container, 'app-toggle-pm');

    fireEvent.click(a);
    fireEvent.click(b);

    expect([a.checked, a.disabled, b.checked, b.disabled])
      .toEqual([false, true, false, true]);

    expect(prefs.save.mock.calls).toStrictEqual([
      [{ appNotify: { system: false } }],
      [{ appNotify: { pm: false } }],
    ]);

    await act(async () => {
      pm.resolve(response({ ...allOn, pm: false }));
      await pm.promise;
    });

    expect(a.disabled).toBe(true);
    expect(b.disabled).toBe(false);

    await act(async () => {
      system.resolve(response({ ...allOn, system: false }));
      await system.promise;
    });

    expect(onSaved.mock.calls).toStrictEqual([
      [{ appNotify: { ...allOn, pm: false } }],
      [{ appNotify: { ...allOn, system: false, pm: false } }],
    ]);
    expect(appConfirm).not.toHaveBeenCalled();
  });

  it('舊版回應沒有 pm，更新其他鍵時保留既有 pm=false', async () => {
    const { container, onSaved } = await show(makeProfile({
      ...BOUND_PROFILE,
      appNotify: { ...allOn, pm: false },
    }));

    prefs.save.mockResolvedValue(response({
      signup: true,
      activity: true,
      system: false,
    }));

    fireEvent.click(input(container, 'app-toggle-system'));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({
      appNotify: { ...allOn, system: false, pm: false },
    }));
    expect(toast.show).toHaveBeenCalledWith({ message: '已關閉App 俱樂部・站內信' });
  });

  it('App 失敗手動還原 DOM，顯示 saveFailed，不更新會員資料', async () => {
    const pending = defer<never>();
    prefs.save.mockReturnValueOnce(pending.promise);

    const { container, onSaved } = await show();
    const cb = input(container, 'app-toggle-pm');

    fireEvent.click(cb);
    expect(cb.checked).toBe(false);
    expect(cb.disabled).toBe(true);

    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')!;
    const writes: boolean[] = [];
    Object.defineProperty(cb, 'checked', {
      configurable: true,
      get() { return desc.get!.call(this); },
      set(v: boolean) { writes.push(v); desc.set!.call(this, v); },
    });

    const beforeRerender: boolean[] = [];
    vi.mocked(toast.show).mockImplementationOnce(() => {
      beforeRerender.push(...writes);
      return 0;
    });

    await act(async () => {
      pending.reject(new Error('offline'));
      try { await pending.promise; } catch { /* 預期失敗 */ }
    });

    expect(beforeRerender).toContain(true);
    expect(cb.checked).toBe(true);
    expect(cb.disabled).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledWith({
      message: '測試用儲存失敗',
      tone: 'error',
    });
  });

  it('每日新活動沿用原請求，失敗時回復原值', async () => {
    const { container, onSaved } = await show();
    prefs.save.mockRejectedValueOnce(new Error('offline'));

    const cb = input(container, 'ne-toggle');
    fireEvent.click(cb);

    await waitFor(() => expect(toast.show).toHaveBeenCalledWith({
      message: '測試用儲存失敗',
      tone: 'error',
    }));

    expect(prefs.save.mock.calls).toStrictEqual([[{ newEventNotify: false }]]);
    expect(cb.checked).toBe(true);
    expect(cb.disabled).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it.each(['success', 'failure'] as const)(
    '卸載後 App 寫入才完成，不更新畫面或提示 %s',
    async (outcome) => {
      const pending = defer<ReturnType<typeof response>>();
      prefs.save.mockReturnValueOnce(pending.promise);

      const { container, unmount, onSaved } = await show();
      const cb = input(container, 'app-toggle-pm');

      fireEvent.click(cb);
      expect(prefs.save).toHaveBeenCalledTimes(1);
      expect(cb.checked).toBe(false);

      unmount();

      await act(async () => {
        if (outcome === 'success') {
          pending.resolve(response({ ...allOn, pm: false }));
        } else {
          pending.reject(new Error('offline'));
        }
        try { await pending.promise; } catch { /* 預期失敗 */ }
      });

      expect(onSaved).not.toHaveBeenCalled();
      expect(toast.show).not.toHaveBeenCalled();
      expect(cb.checked).toBe(false);
    },
  );

  it('確認框尚未完成就卸載，之後按確定也不寫入', async () => {
    const ask = defer<boolean>();
    vi.mocked(appConfirm).mockReturnValueOnce(ask.promise);

    const { container, unmount, onSaved } = await show();
    fireEvent.click(input(container, 'app-toggle-signup'));
    expect(appConfirm).toHaveBeenCalledTimes(1);
    unmount();

    await act(async () => {
      ask.resolve(true);
      await ask.promise;
    });

    expect(prefs.save).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(toast.show).not.toHaveBeenCalled();
  });
});

describe('LegacyLineNotifyCard — 推播頁籤重設計：這台裝置', () => {
  it('裝置通知已開：通知方式卡出現「這台裝置・已開啟」，⋯ 裡按關閉先確認，確定才呼叫回報的 disable', async () => {
    vi.mocked(appConfirm).mockResolvedValue(true);
    const disable = vi.fn();
    device.report = { on: true, busy: false, disable };
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} embedded />,
    );
    const row = await waitFor(() => {
      const r = container.querySelector('.pn-row.wp-block[data-wp-state="on"]');
      expect(r).not.toBeNull();
      return r as HTMLElement;
    });
    expect(row.textContent).toContain('這台裝置');
    expect(row.querySelector('.pn-st')?.textContent).toBe('已開啟');
    fireEvent.click(row.querySelector('.pn-more') as HTMLElement);
    const off = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '關閉這台裝置的通知')!;
    fireEvent.click(off);
    expect(appConfirm).toHaveBeenCalledWith('關掉後，這台裝置就收不到報名結果與候補遞補通知。確定要關閉嗎？');
    await waitFor(() => expect(disable).toHaveBeenCalledTimes(1));
    const signup = container.querySelector<HTMLInputElement>('#app-toggle-signup')!;
    expect(signup.closest('.pn-row')!.classList.contains('is-off')).toBe(false);
    expect(signup.disabled).toBe(false);
    expect(signup.checked).toBe(true);
  });

  it('關閉這台裝置：確認框按取消就不關', async () => {
    vi.mocked(appConfirm).mockResolvedValue(false);
    const disable = vi.fn();
    device.report = { on: true, busy: false, disable };
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} embedded />,
    );
    const row = await waitFor(() => container.querySelector('.pn-row.wp-block') as HTMLElement);
    fireEvent.click(row.querySelector('.pn-more') as HTMLElement);
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '關閉這台裝置的通知')!);
    expect(appConfirm).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(disable).not.toHaveBeenCalled();
  });

  it('裝置通知沒開（或不支援）：通知方式卡只有 LINE', () => {
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} embedded />,
    );
    expect(container.querySelector('.pn-row.wp-block')).toBeNull();
    expect(container.querySelectorAll('.pn-row.pn-way')).toHaveLength(1);
  });

  it('未加好友：LINE 列狀態改「未加好友」，警示列不必展開就看得到', async () => {
    vi.mocked(getReadyLiff).mockReturnValue({
      isLoggedIn: () => true,
      getFriendship: async () => ({ friendFlag: false }),
    } as unknown as ReturnType<typeof getReadyLiff>);
    const { container } = render(
      <LegacyLineNotifyCard uid="u1" profile={BOUND_PROFILE} onSaved={() => {}} embedded />,
    );
    await waitFor(() => expect(container.querySelector('#line-notify-badge')?.textContent).toBe('未加好友'));
    expect(container.querySelector('#line-notify-badge')?.className).toContain('is-warn');
    expect(container.querySelector('#line-notify-friend-hint.warn')).not.toBeNull();
    expect(container.querySelector('#line-notify-name')).toBeNull();
  });
});
