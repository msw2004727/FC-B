// 站長賽事回饋第 6、9 項：預熱中／進行中／已結束的「參賽隊伍」收合卡、賽事首頁主辦卡的「指派工作人員」入口。
// 第 4 項（右上「⋮」）在 delete-ui、k1112-ui、status-ui 與 ui/more-menu.test.tsx；第 1 項欄寬在 competitions.css.test.ts。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LocationProvider } from 'preact-iso';
import type { CompetitionDoc, DivisionDoc, StaffDoc } from '../data/types';
import { CpEnvProvider, type CpActor, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo, type FakeCpRepo } from '../testing/fake-cp-repo';
import {
  adminActor,
  clubRepActor,
  coHostActor,
  hostActor,
  memberActor,
  NOW,
  repActor,
  screenEnv,
} from '../testing/screen-fixtures';
import CompetitionDetailPage from './CompetitionDetailPage';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

function draw(env: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}><CompetitionDetailPage /></CpEnvProvider>
    </LocationProvider>,
  );
}

/** 換上自己的假 repo（記錄讀取），其他照 screen fixture。 */
function withRepo(env: CpInjectedEnv): { env: CpInjectedEnv; repo: FakeCpRepo } {
  const repo = createFakeCpRepo();
  return { env: { ...env, repo }, repo };
}

function teamsToggle(): HTMLButtonElement | null {
  return [...document.querySelectorAll('button.cp3-fold')].find((node) => (node.textContent ?? '').startsWith('參賽隊伍')) as HTMLButtonElement | null ?? null;
}

function teamRows(): Array<{ name: string; href: string | null }> {
  return [...document.querySelectorAll('[data-teams] a.d2-div__team')].map((node) => ({
    name: (node.querySelector('em')?.textContent ?? '').trim(),
    href: node.getAttribute('href'),
  }));
}

describe('參賽隊伍收合卡（第 6 項）', () => {
  it('預熱中、還沒排賽程：預設展開，列出已核准隊伍與組名小標，點隊伍進該隊名單；不另讀', async () => {
    const { env, repo } = withRepo(screenEnv('real-warm-no-schedule'));
    draw(env);
    await screen.findAllByText('示範盃');
    const toggle = teamsToggle();
    expect(toggle?.textContent).toBe('參賽隊伍　3 隊');
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(teamRows()).toEqual([
      { name: '示範隊A', href: '/competitions/cup/entries/en_a' },
      { name: '示範隊B', href: '/competitions/cup/entries/en_b' },
      { name: '示範隊C', href: '/competitions/cup/entries/en_c' },
    ]);
    expect([...document.querySelectorAll('[data-teams] h3')].map((node) => node.textContent)).toEqual(['成人組', 'U12']);
    // 收合列下緣已有細線：清單包在 .cp-teams 裡（CSS 把第一條上緣線拿掉），不是另一張組別卡
    expect(document.querySelector('[data-teams]')?.classList.contains('cp-teams')).toBe(true);
    fireEvent.click(document.querySelector('[data-teams] a[href="/competitions/cup/entries/en_b"]') as HTMLElement);
    expect(window.location.pathname).toBe('/competitions/cup/entries/en_b');
    expect(repo.calls()).toEqual([]);
  });

  it('只列已核准：待審、被拒的隊不出現，也不算進隊數', async () => {
    const base = screenEnv('real-warm-no-schedule');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    draw({
      ...base,
      bundle: {
        ...bundle,
        entries: [
          ...bundle.entries,
          { ...bundle.entries[0]!, id: 'en_p', name: '待審隊', status: 'pending' },
          { ...bundle.entries[0]!, id: 'en_r', name: '被拒隊', status: 'rejected' },
        ],
      },
    });
    await screen.findAllByText('示範盃');
    expect(teamsToggle()?.textContent).toBe('參賽隊伍　3 隊');
    expect(teamRows().map((row) => row.name)).toEqual(['示範隊A', '示範隊B', '示範隊C']);
  });

  it('預熱中、已排賽程：預設收合，點開才列出，再點收起', async () => {
    const { env, repo } = withRepo(screenEnv('real-warm'));
    draw(env);
    await screen.findAllByText('示範盃');
    const toggle = teamsToggle() as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-teams]')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(teamRows()).toHaveLength(3);
    fireEvent.click(toggle);
    expect(document.querySelector('[data-teams]')).toBeNull();
    expect(repo.calls()).toEqual([]);
  });

  it('已排賽程但名單已鎖定：預設展開（站長 12-10）', async () => {
    const base = screenEnv('real-warm');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    const { env, repo } = withRepo({ ...base, bundle: { ...bundle, competition: { ...(bundle.competition as CompetitionDoc), rostersLockedAt: 1 } } });
    draw(env);
    await screen.findAllByText('示範盃');
    expect(teamsToggle()?.getAttribute('aria-expanded')).toBe('true');
    expect(teamRows()).toHaveLength(3);
    expect(repo.calls()).toEqual([]);
  });

  it('進行中且名單已鎖定：預設展開', async () => {
    const base = screenEnv('real-live');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    draw({ ...base, bundle: { ...bundle, divisions: [], competition: { ...(bundle.competition as CompetitionDoc), rostersLockedAt: 1 } } });
    await screen.findAllByText('示範盃');
    expect(teamsToggle()?.getAttribute('aria-expanded')).toBe('true');
  });

  it('首屏摘要沒有場次，但組別記著已產生的場次：當成已排、預設收合', async () => {
    const base = screenEnv('real-warm-no-schedule');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    const divisions: DivisionDoc[] = bundle.divisions.map((division, i) => ({ ...division, scheduledMatches: i === 0 ? 6 : 0 }));
    draw({ ...base, bundle: { ...bundle, divisions } });
    await screen.findAllByText('示範盃');
    expect(teamsToggle()?.getAttribute('aria-expanded')).toBe('false');
  });

  it('進行中（首屏不讀組別）：預設收合，打開後不分組整串列出', async () => {
    const base = screenEnv('real-live');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    const { env, repo } = withRepo({ ...base, bundle: { ...bundle, divisions: [] } });
    draw(env);
    await screen.findAllByText('示範盃');
    const toggle = teamsToggle() as HTMLButtonElement;
    expect(toggle.textContent).toBe('參賽隊伍　3 隊');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(teamRows().map((row) => row.name)).toEqual(['示範隊A', '示範隊B', '示範隊C']);
    expect(document.querySelectorAll('[data-teams] h3')).toHaveLength(0);
    expect(repo.calls().filter((name) => /^list(Entries|Divisions)/.test(name))).toEqual([]);
  });

  it('只有一個組別時不畫組名小標', async () => {
    const base = screenEnv('real-warm-no-schedule');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    draw({ ...base, bundle: { ...bundle, entries: bundle.entries.filter((entry) => entry.dvId === 'dv_adult') } });
    await screen.findAllByText('示範盃');
    expect(teamRows()).toHaveLength(2);
    expect(document.querySelectorAll('[data-teams] h3')).toHaveLength(0);
  });

  it('已結束：有參賽隊伍卡、預設收合（名單已鎖定也一樣），點開列隊伍、點隊伍進名單；不另讀、不帶支持（站長 12-13）', async () => {
    const base = screenEnv('real-done');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    const { env, repo } = withRepo({ ...base, bundle: { ...bundle, competition: { ...(bundle.competition as CompetitionDoc), rostersLockedAt: 1 } } });
    draw(env);
    await screen.findAllByText('示範盃');
    const toggle = teamsToggle() as HTMLButtonElement;
    expect(toggle.textContent).toBe('參賽隊伍　3 隊');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-teams]')).toBeNull();
    fireEvent.click(toggle);
    expect(teamRows().map((row) => row.name)).toEqual(['示範隊A', '示範隊B', '示範隊C']);
    expect(document.querySelector('[data-teams] .cpc-li')).toBeNull();
    fireEvent.click(document.querySelector('[data-teams] a[href="/competitions/cup/entries/en_c"]') as HTMLElement);
    expect(window.location.pathname).toBe('/competitions/cup/entries/en_c');
    expect(repo.calls()).toEqual([]);
  });

  it('招募中不畫這張卡；沒有已核准隊伍也不畫', async () => {
    draw(screenEnv('real-recruit'));
    await screen.findAllByText('示範盃');
    expect(teamsToggle()).toBeNull();
    cleanup();
    const base = screenEnv('real-warm-no-schedule');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    draw({ ...base, bundle: { ...bundle, entries: [] } });
    await screen.findAllByText('示範盃');
    expect(teamsToggle()).toBeNull();
  });
});

describe('賽事首頁的指派記分員入口（第 9 項）', () => {
  const HOST_STAFF: StaffDoc = { uid: 'uid_host', roles: ['host'] };
  const CO_STAFF: StaffDoc = { uid: 'uid_co', roles: ['coHost'] };
  // 與報隊管理頁入口同一條（canHostOrCo）：管理員、主辦、共同主辦、俱樂部賽事的目前代表。
  const PEOPLE: Array<[string, CpActor, StaffDoc | null, boolean]> = [
    ['主辦', hostActor, HOST_STAFF, true],
    ['共同主辦', coHostActor, CO_STAFF, true],
    ['管理員', adminActor, null, true],
    ['俱樂部目前代表', clubRepActor, null, true],
    ['一般會員', memberActor, null, false],
    ['主辦俱樂部的一般成員', { ...memberActor, memberClubIds: ['club_host'] }, null, false],
    ['前代表（換人後）', { ...clubRepActor, repClubs: [] }, null, false],
    ['別隊代表', repActor, null, false],
  ];

  function envOf(actor: CpActor, staff: StaffDoc | null): CpInjectedEnv {
    const base = screenEnv('detail-rep');
    const bundle = base.bundle;
    if (!bundle) throw new Error('fixture');
    return { ...base, actor, now: NOW, bundle: { ...bundle, staff } };
  }

  it.each(PEOPLE)('%s', async (_label, actor, staff, allowed) => {
    draw(envOf(actor, staff));
    await screen.findAllByText('示範盃');
    const entry = screen.queryByRole('button', { name: '指派工作人員' });
    if (!allowed) {
      expect(entry).toBeNull();
      return;
    }
    expect(entry).not.toBeNull();
    // 主辦專用卡（cp-host 第 2 批）：開賽前排在「排賽程」下面、第 4 號，之後是「比賽日」群組的賽程管理
    const rows = [...(entry?.parentElement?.querySelectorAll(':scope > button') ?? [])].map((node) => (node.getAttribute('aria-label') ?? node.textContent ?? '').trim());
    expect(rows[rows.indexOf('排賽程') + 1]).toBe('指派工作人員');
    expect(rows[rows.indexOf('指派工作人員') + 1]).toBe('賽程管理');
    fireEvent.click(entry as HTMLElement);
    expect(window.location.pathname).toBe('/competitions/cup/staff');
  });

  // 站長 11-30 第 2 項：主辦專用卡每個入口列左邊有前置格（讀屏名稱不變）。cp-host 第 2 批：開賽前設定四項換成順序號碼 1～4
  // （號碼本身不讀出；12-09 起完成的號碼底色填滿、讀屏另唸完成狀態），比賽日群組的賽程管理維持 18px 線性圖示。
  it('主辦專用卡的入口列都有前置格：設定四項是號碼 1～4，賽程管理是圖示', async () => {
    draw(envOf(hostActor, HOST_STAFF));
    await screen.findAllByText('示範盃');
    const card = screen.getByRole('navigation', { name: '主辦專用' });
    const rows = [...card.querySelectorAll<HTMLElement>(':scope > button')];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.querySelector(':scope > .ui-button__icon:first-child'), row.textContent ?? '').not.toBeNull();
    }
    expect([...card.querySelectorAll('.cph-no')].map((n) => n.textContent)).toEqual(['1', '2', '3', '4']);
    expect(card.querySelector('[aria-label="賽程管理"] > .ui-button__icon:first-child svg.d2-ico')).not.toBeNull();
  });

  it('刪到一半時主辦卡整張不出現，入口也不出現', async () => {
    const env = envOf(hostActor, HOST_STAFF);
    const bundle = env.bundle;
    if (!bundle?.competition) throw new Error('fixture');
    draw({ ...env, bundle: { ...bundle, competition: { ...bundle.competition, hostType: 'personal', hostTeamId: null, hidden: true, deletingAt: NOW - 60_000 } } });
    await screen.findAllByText('示範盃');
    expect(screen.queryByRole('button', { name: '指派工作人員' })).toBeNull();
    expect(screen.queryByRole('button', { name: '賽程管理' })).toBeNull();
  });
});
