// 職稱改名 A 段（站長 2026-12-07；顧問 §3.1375）：俱樂部最高負責人（captainUid）叫「主席」、帶隊幹部（leaderUids）叫「經理」。
// 只改畫面文字，欄位名、角色值與 i18n key 不變；這裡釘住「主席」與「經理」不會互相錯配。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import type { ClubViewer, TeamDoc, TeamRosterRow } from './data/types';
import { LegacyTeamMembersCard } from './components/legacy/LegacyTeamMembersCard';
import { TeamDetailV2Panels } from './components/legacy/TeamDetailV2Panels';
import { getMemberRoleSectionKey } from './components/legacy/legacy-team-member-model';

afterEach(() => cleanup());

const viewer: ClubViewer = { uid: 'm1', teamIds: new Set(['club']), hasPermission: () => false };
const noop = vi.fn();

const TEAM: TeamDoc = {
  id: 'club',
  name: '示範俱樂部',
  captainUid: 'chair',
  leaderUids: ['mgr'],
  coachUids: ['coach'],
  active: true,
};

function row(uid: string, name: string, roles: string[] = []): TeamRosterRow {
  return { uid, name, isMember: true, roles, user: { uid, teamIds: ['club'] }, labelKey: 'clubs.roster.member', isMissingName: false };
}

const ROSTER = [
  row('m1', '一般甲'),
  row('coach', '教練丙', ['clubs.role.coach']),
  row('mgr', '經理乙', ['clubs.role.leader']),
  row('chair', '主席甲', ['clubs.role.captain']),
];

describe('成員四段：主席 → 經理 → 教練 → 成員', () => {
  it('段名與順序', async () => {
    await setLocale('zh-TW');
    const { container } = render(
      <LegacyTeamMembersCard team={TEAM} roster={ROSTER} viewer={viewer} onTeamChanged={noop} onOpenProfile={noop} />,
    );
    let sections: HTMLElement[] = [];
    await waitFor(() => {
      sections = Array.from(container.querySelectorAll<HTMLElement>('.td-mc-sec'));
      expect(sections.map((sec) => sec.querySelector('.td-mc-h')?.textContent)).toEqual(['主席1', '經理1', '教練1', '成員1']);
    });
    expect(sections[0]!.textContent).toContain('主席甲');
    expect(sections[1]!.textContent).toContain('經理乙');
  });

  it('舊標籤字串：「經理」不會被分到主席段；舊「球經」才是主席、舊「領隊」是經理段', () => {
    expect(getMemberRoleSectionKey(row('x', 'X', ['經理']))).toBe('member');
    expect(getMemberRoleSectionKey(row('x', 'X', ['球經']))).toBe('manager');
    expect(getMemberRoleSectionKey(row('x', 'X', ['領隊']))).toBe('leader');
    expect(getMemberRoleSectionKey(row('x', 'X', ['clubs.role.leader']))).toBe('leader');
    expect(getMemberRoleSectionKey(row('x', 'X', ['clubs.role.captain', 'clubs.role.leader']))).toBe('manager');
  });
});

describe('俱樂部資訊幹部卡', () => {
  it('主席列放 captainUid 的人、經理列放 leaderUids 的人', async () => {
    await setLocale('zh-TW');
    const { container } = render(
      <TeamDetailV2Panels
        team={TEAM}
        activeTab="overview"
        tabKeys={new Set(['overview'])}
        roster={ROSTER}
        membersStatus="ready"
        events={[]}
        eventsStatus="ready"
        compStats={null}
        competitive={false}
        onOpenComp={noop}
        viewer={viewer}
        onTeamChanged={noop}
        canCreateEvent={false}
        onCreateEvent={noop}
        busy={false}
        onSelectTab={noop}
        onSelectEvent={noop}
        onOpenProfile={noop}
        onRetryMembers={noop}
        onRetryEvents={noop}
        onLogin={noop}
      />,
    );
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.td-v2-info-card .td-v2-staff-row'));
    const byLabel = new Map(rows.map((el) => [el.querySelector('.td-v2-staff-label')?.textContent, el]));
    expect([...byLabel.keys()].slice(0, 2)).toEqual(['主席', '經理']);
    expect(byLabel.get('主席')?.textContent).toContain('主席甲');
    expect(byLabel.get('主席')?.textContent).not.toContain('經理乙');
    expect(byLabel.get('經理')?.textContent).toContain('經理乙');
    expect(byLabel.get('經理')?.textContent).not.toContain('主席甲');
    expect(container.querySelector('.td-v2-info-card')?.textContent).not.toMatch(/領隊|球經|隊長/);
  });
});

describe('字典：role.captain 一律是主席譯詞、role.leader 一律是經理譯詞（站長 12-07 定案）', () => {
  const EXPECT: Record<string, [string, string]> = {
    'zh-TW': ['主席', '經理'],
    'zh-CN': ['主席', '经理'],
    en: ['Chairman', 'Manager'],
    ja: ['会長', 'マネージャー'],
    ko: ['회장', '매니저'],
    th: ['ประธาน', 'ผู้จัดการ'],
    vi: ['Chủ tịch', 'Quản lý'],
  };
  it.each(Object.keys(EXPECT))('%s', (locale) => {
    const read = (path: string) => JSON.parse(readFileSync(join(process.cwd(), path), 'utf8')) as Record<string, unknown>;
    const clubs = read(`src/features/clubs/locales/${locale}.json`) as { role: Record<string, string> };
    const [chair, manager] = EXPECT[locale]!;
    expect(clubs.role['captain']).toBe(chair);
    expect(clubs.role['leader']).toBe(manager);
    // 全站角色 captain（抽屜、名字膠囊）也叫主席
    const raw = readFileSync(join(process.cwd(), `src/i18n/messages/${locale}.json`), 'utf8');
    const captains = [...raw.matchAll(/"captain":\s*"([^"]*)"/g)].map((m) => m[1]);
    expect(captains.length).toBeGreaterThan(0);
    for (const value of captains) expect(value).toBe(chair);
  });
});

describe('站內信文字', () => {
  it('管理員群發對象「全體主席」（新信寫入的對象名稱）', async () => {
    const { TARGET_LABELS } = await import('@/features/inbox/admin/data/admin-message-model');
    expect(TARGET_LABELS.captain).toBe('全體主席');
  });
});
