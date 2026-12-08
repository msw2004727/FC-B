// 退修 r3（站長 12-08：外語按鈕改短字）：成員卡「成員管理／完成」鈕走按需字典 memberCard.*；字典到之前先顯示中文。
// 修正前應失敗的理由：修正前「成員管理」「完成」寫死中文，外語介面也顯示中文。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';

const dictReady = vi.hoisted(() => ({ value: true }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn(), clear: vi.fn() } }));
vi.mock('@/data/user-roles', () => ({ getCachedUserLevel: () => 5 }));
vi.mock('../../data/subgroups', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../data/subgroups')>()),
  loadTeamSubgroups: vi.fn(async () => ({ groups: [], takenIds: [] })),
}));
vi.mock('../../subgroups-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../subgroups-i18n')>()),
  useSubgroupT: () => (dictReady.value ? (key: string) => `[${key}]` : null),
}));

const { LegacyTeamMembersCard } = await import('./LegacyTeamMembersCard');

const team: TeamDoc = { id: 'team-1', _docId: 'team-1', name: '雷霆 FC', captainUid: 'mgr' };
const roster: TeamRosterRow[] = [
  { uid: 'mgr', name: '林主席', isMember: true, roles: [], user: { uid: 'mgr', name: '林主席', teamIds: ['team-1'] } as never, labelKey: 'clubs.roster.member', isMissingName: false },
];
const viewer: ClubViewer = { uid: 'mgr', teamIds: new Set(['team-1']), hasPermission: () => false };

afterEach(() => {
  cleanup();
  dictReady.value = true;
});

describe('成員卡「成員管理／完成」鈕文案', () => {
  it('字典到了用 memberCard.manageBtn／doneBtn', async () => {
    const view = render(<LegacyTeamMembersCard team={team} roster={roster} viewer={viewer} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
    const btn = await screen.findByText('[memberCard.manageBtn]');
    fireEvent.click(btn.closest('button')!);
    await waitFor(() => expect(view.container.textContent).toContain('[memberCard.doneBtn]'));
  });

  it('字典還沒到：先顯示中文，不留空白', async () => {
    dictReady.value = false;
    render(<LegacyTeamMembersCard team={team} roster={roster} viewer={viewer} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
    expect(await screen.findByText('成員管理')).toBeTruthy();
  });

  it('七語都有 memberCard.manageBtn／doneBtn，外語是短字', () => {
    const expected: Record<string, [string, string, string]> = {
      'zh-TW': ['成員管理', '完成', '編輯小組'], 'zh-CN': ['成员管理', '完成', '编辑小组'], en: ['Roster', 'Done', 'Groups'],
      ja: ['メンバー', '完了', 'グループ'], ko: ['멤버', '완료', '소그룹'], th: ['สมาชิก', 'เสร็จ', 'กลุ่ม'], vi: ['Quản lý', 'Xong', 'Nhóm'],
    };
    for (const [lang, [manage, done, edit]] of Object.entries(expected)) {
      const dict = JSON.parse(readFileSync(resolve(__dirname, `../../locales-lazy/${lang}.json`), 'utf8')) as {
        memberCard: { manageBtn: string; doneBtn: string };
        subgroups: { editBtn: string };
      };
      expect([dict.memberCard.manageBtn, dict.memberCard.doneBtn, dict.subgroups.editBtn]).toEqual([manage, done, edit]);
    }
  });

  it('審核列樣式：放不下時按鈕整組換行（flex-wrap），名字不撐寬，時間＋看資料可伸進欄距', () => {
    const css = readFileSync(resolve(__dirname, '../../team-join-review-sheet.css'), 'utf8');
    expect(css).toMatch(/\.tjr-row \{\s*display: flex;\s*flex-wrap: wrap;/);
    expect(css).toContain('.tjr-info { display: flex; flex: 1 1 0; flex-direction: column; gap: 2px; min-width: min-content; }');
    // r4：舊 Safari 不支援 contain: inline-size，靠 width:0＋min-width:100% 讓長名字不撐寬（contain 保留作第二道），照樣省略號。
    expect(css).toMatch(/\.tjr-name \{\s*width: 0;\s*min-width: 100%;\s*contain: inline-size;\s*overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/);
    expect(css).toContain('margin-right: calc(-1 * var(--space-3))');
  });
});
