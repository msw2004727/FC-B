// 邀請連結彈窗：載入、建立（預設 7／永久 null）、複製失敗、刪除確認、60 秒計時、空清單、載入失敗、風險提示。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamSubgroup } from '../../data/subgroups';
import type { TeamDoc } from '../../data/types';
import zh from '../../locales-lazy/zh-TW.json';
import { TeamSubgroupInviteSheet } from './TeamSubgroupInviteSheet';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn(), clear: vi.fn() } }));

vi.mock('../../data/subgroup-invites', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/subgroup-invites')>();
  return {
    ...actual,
    listInvites: vi.fn(),
    createInvite: vi.fn(),
    revokeInvite: vi.fn(),
    copyText: vi.fn(),
    shareText: vi.fn(),
  };
});

const inv = await import('../../data/subgroup-invites');
const toastMod = await import('@/ui/Toast');

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Record<string, unknown>, key, out);
    else out[key] = String(v);
  }
  return out;
}

const DICT = flatten(zh as Record<string, unknown>);
function makeSt() {
  return (key: string, params?: Record<string, string | number>): string => {
    const raw = DICT[key] ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (m, name) => (params[name] != null ? String(params[name]) : m));
  };
}

const team: TeamDoc = { id: 'team-1', _docId: 'team-1', name: '雷霆 FC', captainUid: 'uid-1' };
const group: TeamSubgroup = { id: 'sg01', gen: 1, name: 'A 隊', memberUids: [] };

const SGI_SAMPLE = `${'A'.repeat(20)}.${'B'.repeat(22)}`;

function mkItem(overrides: Partial<{
  ivId: string;
  url: string;
  expiresAtMs: number;
  days: number | null;
}> = {}): Record<string, unknown> {
  const now = Date.now();
  return {
    ivId: 'iv1',
    sgi: SGI_SAMPLE,
    sgId: 'sg01',
    sgGen: 1,
    expiresAtMs: now + 6 * 86400_000,
    days: 7 as number | null,
    createdAtMs: now - 1000,
    createdByUid: 'uid-1',
    url: 'https://example.com/x',
    ...overrides,
  };
}

function renderSheet(props: Partial<{
  st: ReturnType<typeof makeSt>;
  teamDocId: string;
  group: TeamSubgroup;
  team: TeamDoc;
  viewerUid: string;
  nickname: string;
  onClose: () => void;
}> = {}) {
  return render(
    <TeamSubgroupInviteSheet
      st={makeSt()}
      teamDocId="team-1"
      group={group}
      team={team}
      viewerUid="uid-1"
      nickname="林主席"
      onClose={vi.fn()}
      {...props}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('TeamSubgroupInviteSheet', () => {
  it('載入後顯示現有邀請連結', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([mkItem()] as never);
    renderSheet();
    await screen.findByText(/剩 \d+ 天/);
    expect(inv.listInvites).toHaveBeenCalledWith('team-1', 'sg01');
  });

  it('建立連結後插入清單頂端，預設以 7 天呼叫', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([]);
    vi.mocked(inv.createInvite).mockResolvedValue({
      ivId: 'iv-new',
      sgi: SGI_SAMPLE,
      sgId: 'sg01',
      expiresAtMs: Date.now() + 7 * 86400_000,
      days: 7,
      url: 'https://new',
    });
    renderSheet();
    await screen.findByText('目前沒有邀請連結。');
    fireEvent.click(screen.getByRole('button', { name: '建立連結' }));
    await waitFor(() => expect(inv.createInvite).toHaveBeenCalledWith('team-1', 'sg01', 7));
    await waitFor(() => expect(document.querySelector('[data-invite-id="iv-new"]')).toBeTruthy());
    expect(screen.queryByText('目前沒有邀請連結。')).toBeNull();
  });

  it('選「永久」後以 null 呼叫 createInvite', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([]);
    vi.mocked(inv.createInvite).mockResolvedValue({
      ivId: 'iv-perm',
      sgi: SGI_SAMPLE,
      sgId: 'sg01',
      expiresAtMs: 4102444800000,
      days: null,
      url: 'https://perm',
    });
    renderSheet();
    await screen.findByText('目前沒有邀請連結。');
    fireEvent.click(screen.getByRole('radio', { name: '永久' }));
    fireEvent.click(screen.getByRole('button', { name: '建立連結' }));
    await waitFor(() => expect(inv.createInvite).toHaveBeenCalledWith('team-1', 'sg01', null));
  });

  it('複製失敗顯示 copyFailed toast，並只複製 url', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([mkItem()] as never);
    vi.mocked(inv.copyText).mockResolvedValue(false);
    renderSheet();
    const copyBtn = await screen.findByRole('button', { name: '複製' });
    fireEvent.click(copyBtn);
    await waitFor(() => expect(toastMod.toast.show).toHaveBeenCalledWith({
      message: '複製失敗，請長按連結手動複製。',
      tone: 'error',
    }));
    expect(inv.copyText).toHaveBeenCalledWith('https://example.com/x');
  });

  it('刪除要先確認，確認前不呼叫 revokeInvite', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([mkItem()] as never);
    vi.mocked(inv.revokeInvite).mockResolvedValue(undefined);
    renderSheet();
    const delBtn = await screen.findByRole('button', { name: '刪除' });
    fireEvent.click(delBtn);
    expect(inv.revokeInvite).not.toHaveBeenCalled();
    const dialog = document.querySelector('#sg-iv-revoke-confirm') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByText('確定刪除這條邀請連結？')).toBeTruthy();
    const confirmBtn = within(dialog).getByRole('button', { name: '刪除' });
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(inv.revokeInvite).toHaveBeenCalledWith('team-1', 'iv1'));
  });

  it('60 秒計時重算顯示，但 listInvites 只呼叫一次', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.mocked(inv.listInvites).mockResolvedValue([
      mkItem({ expiresAtMs: Date.now() + 2 * 3600_000 }),
    ] as never);

    renderSheet();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('剩 2 小時')).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(60000);
    });

    expect(screen.getByText('剩 1 小時')).toBeTruthy();
    expect(inv.listInvites).toHaveBeenCalledTimes(1);
  });

  it('空清單顯示提示', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([]);
    renderSheet();
    await screen.findByText('目前沒有邀請連結。');
  });

  it('載入失敗顯示通用錯誤', async () => {
    vi.mocked(inv.listInvites).mockRejectedValue(new Error('boom'));
    renderSheet();
    await screen.findByText('發生問題，請稍後再試。');
  });

  it('風險提示固定存在', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([]);
    renderSheet();
    await screen.findByText('收到連結的俱樂部成員可代為貼上小組標籤，請只分享給信任的隊友。');
  });

  it('永久連結只顯示一行「永久」；有期限的連結第二行維持天數標籤', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([
      mkItem({ ivId: 'iv-perm', expiresAtMs: 4102444800000, days: null }),
      mkItem({ ivId: 'iv-7d', days: 7 }),
    ] as never);
    renderSheet();
    await screen.findByText(/剩 \d+ 天/);
    const perm = document.querySelector('[data-invite-id="iv-perm"] .sg-iv-info') as HTMLElement;
    expect(perm.textContent).toBe('永久');
    expect(perm.querySelectorAll('span').length).toBe(1);
    const seven = document.querySelector('[data-invite-id="iv-7d"] .sg-iv-info') as HTMLElement;
    expect(seven.querySelectorAll('span').length).toBe(2);
    expect(within(seven).getByText('7 天')).toBeTruthy();
  });

  it('已有 5 條有效連結 → 建立鈕停用並顯示上限說明，按了也不呼叫 createInvite', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue(
      [1, 2, 3, 4, 5].map((n) => mkItem({ ivId: `iv${n}` })) as never,
    );
    renderSheet();
    await screen.findAllByText(/剩 \d+ 天/);
    const btn = screen.getByRole('button', { name: '建立連結' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText('已達 5 條上限，刪除一條才能再建立')).toBeTruthy();
    fireEvent.click(btn);
    expect(inv.createInvite).not.toHaveBeenCalled();
  });

  it('4 條有效＋1 條已過期 → 仍可建立、不顯示上限說明', async () => {
    vi.mocked(inv.listInvites).mockResolvedValue([
      ...[1, 2, 3, 4].map((n) => mkItem({ ivId: `iv${n}` })),
      mkItem({ ivId: 'iv-old', expiresAtMs: Date.now() - 1000 }),
    ] as never);
    renderSheet();
    await screen.findAllByText(/剩 \d+ 天/);
    expect((screen.getByRole('button', { name: '建立連結' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText('已達 5 條上限，刪除一條才能再建立')).toBeNull();
  });
});
