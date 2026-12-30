import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import type { MatchDoc, StandingDoc, StandingRow, SummaryEntry } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { taipeiMs } from '../format';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import {
  adminActor,
  clubRepActor,
  coHostActor,
  competition,
  hostActor,
  idleActions,
  memberActor,
  screenEnv,
} from '../testing/screen-fixtures';
import { InAppCardList } from '../components/InAppCardList';
import { assembleInAppCards } from '../data/list-cards';
import { makeCompetitionsT } from '../i18n';
import CompetitionDetailPage from './CompetitionDetailPage';
import HostMatchesPage from './HostMatchesPage';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
  await loadCompetitionsDict(getCurrentLocale());
});

let toastShow: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  toastShow = vi.spyOn(toast, 'show').mockImplementation(() => 1);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function draw(env: CpInjectedEnv, Page: ComponentType) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

function areaOf(label: RegExp): HTMLTextAreaElement {
  const node = screen.getByLabelText(label);
  if (!(node instanceof HTMLTextAreaElement)) throw new Error('找不到文字區');
  return node;
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest('li');
  if (!(row instanceof HTMLElement)) throw new Error(`找不到 ${name}`);
  return row;
}

// cp-host 第 3 批版面：每場只留一顆主要動作在 .cp3-m__act，其餘收進該場右上 ⋮（「更多」→ menuitem）。
function actionsOf(row: HTMLElement): { primary: string[]; menu: string[] } {
  const primary = [...row.querySelectorAll('.cp3-m__act button')].map((node) => node.textContent ?? '');
  const more = within(row).queryByRole('button', { name: /^更多 / });
  if (!more) return { primary, menu: [] };
  fireEvent.click(more);
  const menu = within(row).getAllByRole('menuitem').map((node) => node.textContent ?? '');
  fireEvent.click(more);
  return { primary, menu };
}

/** 頁上任一場有這個動作（主要鈕或 ⋮ 選單）。 */
function hasAction(name: string): boolean {
  return [...document.querySelectorAll<HTMLElement>('li.cp3-m')].some((row) => {
    const { primary, menu } = actionsOf(row);
    return primary.includes(name) || menu.includes(name);
  });
}

/** 點這場的某動作：主要鈕直接點，否則打開 ⋮ 再點選單項目。 */
function pressAction(row: HTMLElement, name: string): void {
  const main = [...row.querySelectorAll<HTMLButtonElement>('.cp3-m__act button')].find((node) => node.textContent === name);
  if (main) {
    fireEvent.click(main);
    return;
  }
  fireEvent.click(within(row).getByRole('button', { name: /^更多 / }));
  fireEvent.click(within(row).getByRole('menuitem', { name }));
}

function tieButton(name: string): HTMLElement {
  const row = screen.getByText(name).closest('.cp3-st__r');
  if (!(row instanceof HTMLElement)) throw new Error(`找不到 ${name}`);
  return within(row).getByRole('button', { name: '同分' });
}

function match(partial: Partial<MatchDoc> & Pick<MatchDoc, 'id' | 'status'>): MatchDoc {
  return {
    divisionId: 'dv_adult',
    stageId: 'group',
    groupId: 'A',
    round: 1,
    matchNo: 1,
    label: null,
    matchKey: null,
    kickoffAt: taipeiMs(2027, 1, 9, 9, 0),
    venueIdx: 0,
    venueName: '1號場',
    home: { teamId: 'en_h', name: '海風隊' },
    away: { teamId: 'en_a', name: '山貓隊' },
    teamIds: ['en_h', 'en_a'],
    score: { home: 0, away: 0 },
    penaltyScore: null,
    rev: 3,
    resetRev: 0,
    lock: { locked: false },
    clockBase: { startedAt: null, pausedSec: 0, running: false, period: 'pre' },
    finishedAt: null,
    confirmedAt: null,
    walkoverSide: null,
    result: null,
    resultSource: null,
    updatedAt: null,
    cancelReason: null,
    cancelledAt: null,
    ...partial,
  };
}

function hostEnv(matches: MatchDoc[], actions: CpActions = idleActions(), actor = hostActor): CpInjectedEnv {
  const staff = actor.uid === 'uid_co'
    ? { uid: 'uid_co', roles: ['coHost' as const] }
    : actor.uid === 'uid_host'
      ? { uid: 'uid_host', roles: ['host' as const] }
      : null;
  return {
    actor,
    repo: createFakeCpRepo(),
    actions,
    now: taipeiMs(2027, 1, 9, 12, 0),
    route: { cid: 'cup' },
    bundle: {
      competition: competition(),
      divisions: [],
      entries: [],
      roster: [],
      privates: [],
      staff,
    },
    matches,
  };
}

function standingRow(partial: Partial<StandingRow> & Pick<StandingRow, 'teamId' | 'name' | 'points' | 'rank'>): StandingRow {
  return {
    played: 4,
    win: 1,
    draw: 1,
    loss: 2,
    goalsFor: 3,
    goalsAgainst: 3,
    goalDiff: 0,
    hasUnresolvedTie: false,
    tiedWith: [],
    decidedBy: null,
    ...partial,
  };
}

function standing(partial: Partial<StandingDoc> = {}): StandingDoc {
  return {
    id: 'dv_adult__group__A',
    divisionId: 'dv_adult',
    groupId: 'A',
    rows: [],
    version: 4,
    hasUnresolvedTie: true,
    manualOverride: null,
    ranking: 'h2hFirst',
    updatedAt: null,
    ...partial,
  };
}

function summary(partial: Partial<SummaryEntry> & Pick<SummaryEntry, 'id'>): SummaryEntry {
  return {
    dv: 'dv_adult',
    r: 1,
    no: 1,
    k: taipeiMs(2027, 1, 9, 9, 0),
    v: '1號場',
    h: { id: 'en_b', n: '銀河隊' },
    a: { id: 'en_c', n: '雷霆隊' },
    s: [1, 1],
    st: 'confirmed',
    wo: null,
    ...partial,
  };
}

const TIE_ROWS = [
  standingRow({ teamId: 'en_b', name: '銀河隊', points: 5, rank: 3, hasUnresolvedTie: true, tiedWith: ['en_c'] }),
  standingRow({ teamId: 'en_c', name: '雷霆隊', points: 5, rank: 4, hasUnresolvedTie: true, tiedWith: ['en_b'] }),
  standingRow({ teamId: 'en_d', name: '青鳥隊', points: 4, rank: 5 }),
  standingRow({ teamId: 'en_e', name: '赤焰隊', points: 4, rank: 6 }),
];

function detailEnv(input: {
  actor?: CpInjectedEnv['actor'];
  staff?: { uid: string; roles: Array<'host' | 'coHost'> } | null;
  actions?: CpActions;
  competitionPatch?: Parameters<typeof competition>[0];
  standings?: StandingDoc[];
  summary?: SummaryEntry[];
  now?: number;
}): CpInjectedEnv {
  const base = screenEnv('detail-rep', input.actions ?? idleActions());
  const bundle = base.bundle;
  if (!bundle?.competition) throw new Error('缺詳情');
  return {
    ...base,
    actor: input.actor ?? base.actor,
    now: input.now ?? taipeiMs(2027, 1, 11, 12, 0),
    bundle: {
      ...bundle,
      staff: input.staff === undefined ? bundle.staff : input.staff,
      competition: competition({ ...bundle.competition, ...input.competitionPatch }),
    },
    schedule: {
      summary: input.summary ?? [],
      standings: input.standings ?? [standing({ rows: TIE_ROWS })],
    },
  };
}

describe('取消單場與結束賽事', () => {
  it('取消送出原因與版次；字數不足用欄位文案；取消後只剩重置', async () => {
    const cancelMatch = vi.fn(async () => ({}));
    const view = draw(hostEnv(
      [match({ id: 'mt_1', status: 'scheduled', home: { teamId: 'en_h', name: '晨星隊' }, away: { teamId: 'en_a', name: '飛燕隊' } })],
      { ...idleActions(), cancelMatch },
    ), HostMatchesPage);
    pressAction(rowOf('晨星隊'), '取消這場');
    expect(screen.getByText('取消原因會公開在場次、賽程摘要與公告')).toBeTruthy();
    expect(screen.getByText('取消的場次不計分，之後可用重置恢復')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '確認取消' }));
    expect(toastShow).toHaveBeenCalledWith(expect.objectContaining({ message: '還有必填項目沒填' }));
    expect(cancelMatch).not.toHaveBeenCalled();
    fireEvent.input(areaOf(/取消原因/), { target: { value: '雨' } });
    fireEvent.click(screen.getByRole('button', { name: '確認取消' }));
    expect(toastShow).toHaveBeenCalledWith(expect.objectContaining({ message: '字數須介於 2 與 100 之間' }));
    fireEvent.input(areaOf(/取消原因/), { target: { value: '大雨，場地無法使用' } });
    fireEvent.click(screen.getByRole('button', { name: '確認取消' }));
    expect(cancelMatch).toHaveBeenCalledWith({
      cid: 'cup', mtId: 'mt_1', expectedRev: 3, reason: '大雨，場地無法使用',
    });
    // 本地列更新在 await cancelMatch 之後，click 返回時還沒畫上。
    await waitFor(() => {
      const row = rowOf('晨星隊');
      expect(row.textContent ?? '').toContain('已取消');
      expect(row.textContent ?? '').toContain('原因');
      expect(row.textContent ?? '').toContain('大雨，場地無法使用');
    });
    // 只剩重置：沒有主要鈕，⋮ 選單只有重置
    expect(actionsOf(rowOf('晨星隊'))).toEqual({ primary: [], menu: ['重置'] });
    expect(view.container.querySelector('.cpm-reason')).toBeTruthy();
  });

  it('結束賽事列出未確認場數，原因必填，送出只有賽事 id 與原因', async () => {
    const endCompetition = vi.fn(async () => ({}));
    draw(hostEnv([
      match({ id: 'mt_1', status: 'scheduled' }),
      match({ id: 'mt_2', status: 'finished', score: { home: 1, away: 0 }, matchNo: 2 }),
      match({ id: 'mt_3', status: 'confirmed', score: { home: 2, away: 1 }, matchNo: 3 }),
      match({ id: 'mt_4', status: 'cancelled', matchNo: 4 }),
    ], { ...idleActions(), endCompetition }, clubRepActor), HostMatchesPage);
    fireEvent.click(screen.getByRole('button', { name: '結束賽事' }));
    // 顧問 §3.863：補一句有進行中的場次時先不要結束
    expect(screen.getByText(/結束後不能再改比分；還沒確認的場次不計分。\s*還有比賽進行中時，請先不要結束/)).toBeTruthy();
    expect(screen.getByText('未確認 2 場')).toBeTruthy();
    const dialog = screen.getByRole('dialog', { name: '結束賽事' });
    fireEvent.click(within(dialog).getByRole('button', { name: '確認結束' }));
    expect(toastShow).toHaveBeenCalledWith(expect.objectContaining({ message: '還有必填項目沒填' }));
    fireEvent.input(areaOf(/結束原因/), { target: { value: '剩餘場次不再進行' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '確認結束' }));
    expect(endCompetition).toHaveBeenCalledWith({ cid: 'cup', reason: '剩餘場次不再進行' });
    await waitFor(() => expect(screen.queryByRole('button', { name: '結束賽事' })).toBeNull());
  });

  it('結束確認框在還有同分待裁定時提示，已裁定就不提示', () => {
    const hint = '還有同分尚未裁定，結束後就不能裁定同分';
    const rows = [match({ id: 'mt_1', status: 'scheduled' })];
    const pending = draw({
      ...hostEnv(rows, idleActions(), clubRepActor),
      schedule: { summary: [], standings: [standing({ rows: TIE_ROWS })] },
    }, HostMatchesPage);
    fireEvent.click(screen.getByRole('button', { name: '結束賽事' }));
    expect(screen.getByText(hint)).toBeTruthy();
    pending.unmount();
    cleanup();

    draw({
      ...hostEnv(rows, idleActions(), clubRepActor),
      schedule: {
        summary: [],
        standings: [standing({
          hasUnresolvedTie: true,
          rows: [standingRow({ teamId: 'en_b', name: '青鳥隊', points: 4, rank: 2, hasUnresolvedTie: true, decidedBy: 'drawLots' })],
        })],
      },
    }, HostMatchesPage);
    fireEvent.click(screen.getByRole('button', { name: '結束賽事' }));
    expect(screen.queryByText(hint)).toBeNull();
  });

  it('已結束頁在同分待裁定時提示，已裁定就不提示', () => {
    const hint = '還有同分尚未裁定，結束後就不能裁定同分';
    const ended = { endedAt: taipeiMs(2027, 1, 10, 18, 0), endedBy: 'host' as const };
    const pending = draw(detailEnv({
      competitionPatch: ended,
      standings: [standing({ rows: TIE_ROWS })],
    }), CompetitionDetailPage);
    expect(screen.getByText(hint)).toBeTruthy();
    pending.unmount();
    cleanup();

    draw(detailEnv({
      competitionPatch: ended,
      standings: [standing({
        hasUnresolvedTie: true,
        rows: [standingRow({ teamId: 'en_b', name: '青鳥隊', points: 4, rank: 2, hasUnresolvedTie: true, decidedBy: 'host' })],
      })],
    }), CompetitionDetailPage);
    expect(screen.getByText('主辦已於 2027/01/10 結束賽事')).toBeTruthy();
    expect(screen.queryByText(hint)).toBeNull();
  });

  it('沒有場次也能結束賽事（站長 11-23）：未確認 0 場，送出只有賽事 id 與原因', async () => {
    const endCompetition = vi.fn(async () => ({}));
    draw(hostEnv([], { ...idleActions(), endCompetition }, clubRepActor), HostMatchesPage);
    expect(screen.getByText('請先排賽程')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '結束賽事' }));
    const dialog = screen.getByRole('dialog', { name: '結束賽事' });
    expect(within(dialog).getByText('未確認 0 場')).toBeTruthy();
    fireEvent.input(areaOf(/結束原因/), { target: { value: '只用來報名，不在系統排賽程' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '確認結束' }));
    expect(endCompetition).toHaveBeenCalledWith({ cid: 'cup', reason: '只用來報名，不在系統排賽程' });
    await waitFor(() => expect(screen.queryByRole('button', { name: '結束賽事' })).toBeNull());
  });

  it('CP-PO-06：主辦看得到不能自行恢復的提示，管理員看不到', () => {
    draw(hostEnv([], idleActions(), clubRepActor), HostMatchesPage);
    fireEvent.click(screen.getByRole('button', { name: '結束賽事' }));
    expect(screen.getByText(/主辦不能自行恢復/)).toBeTruthy();
    expect(screen.getByText(/聯繫站長/)).toBeTruthy();
    cleanup();

    draw(hostEnv([], idleActions(), adminActor), HostMatchesPage);
    fireEvent.click(screen.getByRole('button', { name: '結束賽事' }));
    expect(screen.queryByText(/主辦不能自行恢復/)).toBeNull();
  });

  it('協辦看不到結束賽事，主辦與管理員看得到', () => {
    // 俱樂部賽事（fixture 由 club_host 主辦）：協辦、staff 掛 host 但不是目前代表的人都看不到；目前代表看得到
    draw(hostEnv([], idleActions(), coHostActor), HostMatchesPage);
    expect(screen.queryByRole('button', { name: '結束賽事' })).toBeNull();
    cleanup();

    draw(hostEnv([], idleActions(), hostActor), HostMatchesPage);
    expect(screen.queryByRole('button', { name: '結束賽事' })).toBeNull();
    cleanup();

    draw(hostEnv([], idleActions(), clubRepActor), HostMatchesPage);
    expect(screen.getByRole('button', { name: '結束賽事' })).toBeTruthy();
    cleanup();

    // 個人賽事：staff host 是主辦，看得到；協辦仍看不到
    const personal = (actor: typeof hostActor) => {
      const env = hostEnv([], idleActions(), actor);
      return { ...env, bundle: { ...env.bundle!, competition: competition({ hostType: 'personal', hostTeamId: null }) } };
    };
    draw(personal(hostActor), HostMatchesPage);
    expect(screen.getByRole('button', { name: '結束賽事' })).toBeTruthy();
    cleanup();
    draw(personal(coHostActor), HostMatchesPage);
    expect(screen.queryByRole('button', { name: '結束賽事' })).toBeNull();
    cleanup();

    draw(hostEnv([], idleActions(), adminActor), HostMatchesPage);
    expect(screen.getByRole('button', { name: '結束賽事' })).toBeTruthy();
  });

  it('CP-PO-HOSTMATCH-ENDED：已結束且沒有場次時不提示排賽程；未結束仍提示', () => {
    const ended = hostEnv([]);
    if (ended.bundle) {
      ended.bundle = {
        ...ended.bundle,
        competition: competition({ endedAt: taipeiMs(2027, 1, 9, 10, 0), endedBy: 'host' }),
      };
    }
    draw(ended, HostMatchesPage);
    expect(screen.getByText('賽事已結束，沒有賽程')).toBeTruthy();
    expect(screen.queryByText('請先排賽程')).toBeNull();
    expect(screen.queryByRole('button', { name: '排賽程' })).toBeNull();
    cleanup();

    // 顧問 §3.791：已取消另一句，同樣不放排賽程鈕。
    const cancelled = hostEnv([]);
    if (cancelled.bundle) {
      cancelled.bundle = { ...cancelled.bundle, competition: competition({ status: 'cancelled' }) };
    }
    draw(cancelled, HostMatchesPage);
    expect(screen.getByText('賽事已取消，沒有賽程')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '排賽程' })).toBeNull();
    cleanup();

    draw(hostEnv([]), HostMatchesPage);
    expect(screen.getByText('請先排賽程')).toBeTruthy();
  });

  it('延期或草稿不顯示結束賽事', () => {

    const postponed = hostEnv([match({ id: 'mt_1', status: 'scheduled' })]);
    if (postponed.bundle) {
      postponed.bundle = {
        ...postponed.bundle,
        competition: competition({ status: 'postponed' }),
      };
    }
    draw(postponed, HostMatchesPage);
    expect(screen.queryByRole('button', { name: '結束賽事' })).toBeNull();
    cleanup();

    const draft = hostEnv([match({ id: 'mt_1', status: 'scheduled' })]);
    if (draft.bundle) {
      draft.bundle = {
        ...draft.bundle,
        competition: competition({ status: 'draft' }),
      };
    }
    draw(draft, HostMatchesPage);
    expect(screen.queryByRole('button', { name: '結束賽事' })).toBeNull();
  });

  it('會員看不到取消；共同主辦與管理員看得到', () => {
    const rows = [match({ id: 'mt_1', status: 'scheduled' })];
    draw(hostEnv(rows, idleActions(), memberActor), HostMatchesPage);
    expect(screen.getByRole('alert').textContent).toContain('只有主辦可以做這個操作');
    expect(hasAction('取消這場')).toBe(false);
    expect(screen.queryByRole('button', { name: '取消這場' })).toBeNull();
    cleanup();
    draw(hostEnv(rows, idleActions(), coHostActor), HostMatchesPage);
    expect(hasAction('取消這場')).toBe(true);
    cleanup();
    draw(hostEnv(rows, idleActions(), adminActor), HostMatchesPage);
    expect(hasAction('取消這場')).toBe(true);
  });
});

describe('同分查詢、裁定與恢復', () => {
  const explained = {
    dvId: 'dv_adult',
    groupId: 'A',
    naturalOrder: ['en_b', 'en_c'],
    steps: [
      {
        criterion: 'points',
        teamIds: ['en_b', 'en_c'],
        values: [{ teamId: 'en_b', value: 5 }, { teamId: 'en_c', value: 5 }],
        split: false,
      },
      {
        criterion: 'goalDiff',
        teamIds: ['en_b', 'en_c'],
        values: [{ teamId: 'en_b', value: 2 }, { teamId: 'en_c', value: -1 }],
        split: true,
      },
      {
        criterion: 'goalsFor',
        teamIds: ['en_b', 'en_c'],
        values: [{ teamId: 'en_b', value: 8 }, { teamId: 'en_c', value: 5 }],
        split: false,
      },
    ],
    pending: false,
    matchIds: ['mt_rel'],
  };

  it('非主辦沒有同分入口；主辦連已分出名次的同分也能點，並送出查詢欄位', async () => {
    draw(detailEnv({}), CompetitionDetailPage);
    expect(screen.queryByRole('button', { name: '同分' })).toBeNull();
    expect(screen.getAllByText('同分').length).toBeGreaterThan(0);
    cleanup();

    const explainTie = vi.fn(async () => explained);
    draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      actions: { ...idleActions(), explainTie },
      summary: [summary({ id: 'mt_rel' })],
    }), CompetitionDetailPage);
    const buttons = screen.getAllByRole('button', { name: '同分' });
    expect(buttons.length).toBe(4);
    fireEvent.click(buttons[0]!);
    expect(explainTie).toHaveBeenCalledWith({
      cid: 'cup', dvId: 'dv_adult', groupId: 'A', teamIds: ['en_b', 'en_c'],
    });
    expect(await screen.findByText('在這一項分出高下')).toBeTruthy();
    expect(screen.getByText('全組淨勝')).toBeTruthy();
    expect(screen.getByText('+2')).toBeTruthy();
    expect(screen.getByText('相關場次')).toBeTruthy();
    expect(screen.getByText('銀河隊 1：1 雷霆隊')).toBeTruthy();
  });

  it('籤位模型 S1：相關場次只收兩邊都有隊伍的場次，待定場次不列', async () => {
    const explainTie = vi.fn(async () => ({ ...explained, matchIds: ['mt_rel', 'mt_slot'] }));
    const view = draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      actions: { ...idleActions(), explainTie },
      summary: [summary({ id: 'mt_rel' }), summary({ id: 'mt_slot', h: { id: '', n: '', sl: 3 }, a: { id: '', n: '', sl: 5 } })],
    }), CompetitionDetailPage);
    fireEvent.click(screen.getAllByRole('button', { name: '同分' })[0]!);
    expect(await screen.findByText('銀河隊 1：1 雷霆隊')).toBeTruthy();
    expect([...view.container.querySelectorAll('.cpm-rels .cpm-rel__n')].map((node) => node.textContent)).toEqual(['銀河隊 1：1 雷霆隊']);
  });

  it('裁定送出名次、方式、原因與版本；已有裁定時改走撤銷', async () => {
    const resolveTie = vi.fn(async () => {
      throw new CpCallError('TIE_DECISION_EXISTS', {});
    });
    const clearTieDecision = vi.fn(async () => ({}));
    const explainTie = vi.fn(async () => ({ ...explained, pending: true, steps: explained.steps.map((step) => ({ ...step, split: false })) }));
    draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      actions: { ...idleActions(), explainTie, resolveTie, clearTieDecision },
    }), CompetitionDetailPage);
    fireEvent.click(screen.getAllByRole('button', { name: '同分' })[0]!);
    expect(await screen.findByText('全部相同，待主辦裁定')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '上移 雷霆隊' }));
    fireEvent.input(areaOf(/裁定原因/), { target: { value: '依報名先後' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    expect(resolveTie).toHaveBeenCalledWith({
      cid: 'cup',
      dvId: 'dv_adult',
      groupId: 'A',
      order: ['en_c', 'en_b'],
      method: 'host',
      reason: '依報名先後',
      expectedVersion: 4,
    });
    expect((await screen.findAllByText('已有裁定，請先撤銷原本的裁定')).length).toBeGreaterThan(0);
    fireEvent.input(areaOf(/撤銷原因/), { target: { value: '登錯' } });
    fireEvent.click(screen.getByRole('button', { name: '撤銷裁定' }));
    expect(clearTieDecision).toHaveBeenCalledWith({
      cid: 'cup', dvId: 'dv_adult', groupId: 'A', reason: '登錯', expectedVersion: 4,
    });
  });

  it('A 組審查 P2-1：主辦手動結束後仍看得到同分比較（explainTie 不看結束），但沒有裁定表單；下架時連同分入口都收', async () => {
    const explainTie = vi.fn(async () => ({ ...explained, pending: true, steps: explained.steps.map((step) => ({ ...step, split: false })) }));
    const ended = taipeiMs(2027, 1, 11, 10, 0);
    draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      actions: { ...idleActions(), explainTie },
      competitionPatch: { endedAt: ended, endedBy: 'host' },
    }), CompetitionDetailPage);
    fireEvent.click(screen.getAllByRole('button', { name: '同分' })[0]!);
    expect(await screen.findByText('全部相同，待主辦裁定')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '儲存' })).toBeNull();
    expect(screen.queryByLabelText(/裁定原因/)).toBeNull();
    cleanup();
    draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      actions: { ...idleActions(), explainTie },
      competitionPatch: { hidden: true },
    }), CompetitionDetailPage);
    expect(screen.queryByRole('button', { name: '同分' })).toBeNull();
  });

  it('換查另一群時裁定方式回到主辦裁定', async () => {
    const explainTie = vi.fn(async () => ({
      ...explained,
      pending: true,
      steps: explained.steps.map((step) => ({ ...step, split: false })),
    }));
    const other = standing({
      id: 'dv_youth__group__B',
      divisionId: 'dv_youth',
      groupId: 'B',
      rows: [
        standingRow({ teamId: 'en_f', name: '北風隊', points: 3, rank: 1, hasUnresolvedTie: true, tiedWith: ['en_g'] }),
        standingRow({ teamId: 'en_g', name: '南風隊', points: 3, rank: 2, hasUnresolvedTie: true, tiedWith: ['en_f'] }),
      ],
    });
    draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      actions: { ...idleActions(), explainTie },
      standings: [standing({ rows: TIE_ROWS }), other],
    }), CompetitionDetailPage);
    fireEvent.click(tieButton('銀河隊'));
    const lots = await screen.findByRole('radio', { name: '抽籤結果登錄' });
    fireEvent.click(lots);
    expect((screen.getByRole('radio', { name: '抽籤結果登錄' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(tieButton('北風隊'));
    expect((screen.getByRole('radio', { name: '主辦裁定' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: '抽籤結果登錄' }) as HTMLInputElement).checked).toBe(false);
    expect(explainTie).toHaveBeenLastCalledWith({
      cid: 'cup', dvId: 'dv_youth', groupId: 'B', teamIds: ['en_f', 'en_g'],
    });
  });

  it('主辦裁定小標可點，顯示方式、原因、時間；觀眾不能撤銷', () => {
    const ruled = standing({
      ranking: 'h2hFirst',
      hasUnresolvedTie: true,
      manualOverride: { method: 'drawLots', reason: '公開抽籤', at: taipeiMs(2027, 1, 10, 15, 0) },
      rows: [
        standingRow({ teamId: 'en_b', name: '青鳥隊', points: 4, rank: 2, decidedBy: 'drawLots', hasUnresolvedTie: true, tiedWith: ['en_c'] }),
        standingRow({ teamId: 'en_c', name: '赤焰隊', points: 4, rank: 3, decidedBy: 'drawLots', hasUnresolvedTie: true, tiedWith: ['en_b'] }),
      ],
    });
    draw(detailEnv({ standings: [ruled] }), CompetitionDetailPage);
    expect(screen.queryByText('同分')).toBeNull();
    // 名次欄畫面顯示短標「裁定」，無障礙名稱仍是完整「主辦裁定」（顧問 §3.294 P3）
    expect(screen.getAllByRole('button', { name: '主辦裁定' })[0]!.textContent).toBe('裁定');
    fireEvent.click(screen.getAllByRole('button', { name: '主辦裁定' })[0]!);
    expect(screen.getByText('抽籤結果登錄')).toBeTruthy();
    expect(screen.getByText('公開抽籤')).toBeTruthy();
    expect(screen.getByText('2027/01/10 15:00')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '撤銷裁定' })).toBeNull();
  });

  describe('同組兩群都有裁定', () => {
    const ruled = (more: boolean) => standing({
      ranking: 'h2hFirst',
      hasUnresolvedTie: false,
      manualOverride: { method: 'drawLots', reason: '後面那群抽籤', at: null, order: ['en_e', 'en_d'] },
      ...(more ? { moreOverrides: [{ method: 'host' as const, reason: '前面那群依報名先後', at: null, order: ['en_b', 'en_c'] }] } : {}),
      rows: [
        ...(more ? [
          standingRow({ teamId: 'en_b', name: '青鳥隊', points: 4, rank: 1, decidedBy: 'host' }),
          standingRow({ teamId: 'en_c', name: '赤焰隊', points: 4, rank: 2, decidedBy: 'host' }),
        ] : []),
        standingRow({ teamId: 'en_e', name: '白浪隊', points: 1, rank: 3, decidedBy: 'drawLots' }),
        standingRow({ teamId: 'en_d', name: '黑潮隊', points: 1, rank: 4, decidedBy: 'drawLots' }),
      ],
    });
    function open(more: boolean) {
      const clearTieDecision = vi.fn(async () => ({}));
      draw(detailEnv({
        actor: hostActor, staff: { uid: 'uid_host', roles: ['host'] },
        actions: { ...idleActions(), clearTieDecision }, standings: [ruled(more)],
      }), CompetitionDetailPage);
      return clearTieDecision;
    }
    const undo = () => {
      fireEvent.input(areaOf(/撤銷原因/), { target: { value: '登錯' } });
      fireEvent.click(screen.getByRole('button', { name: '撤銷裁定' }));
    };

    it('點哪一群就看到那一群的原因，撤銷只送那一群，另一群的標記留著', async () => {
      const clearTieDecision = open(true);
      const marks = screen.getAllByRole('button', { name: '主辦裁定' });
      fireEvent.click(marks[2]!);
      expect(screen.getByText('後面那群抽籤')).toBeTruthy();
      fireEvent.click(marks[0]!);
      expect(screen.getByText('前面那群依報名先後')).toBeTruthy();
      expect(screen.queryByText('後面那群抽籤')).toBeNull();
      undo();
      expect(clearTieDecision).toHaveBeenCalledWith({
        cid: 'cup', dvId: 'dv_adult', groupId: 'A', teamIds: ['en_b', 'en_c'], reason: '登錯', expectedVersion: 4,
      });
      await waitFor(() => expect(screen.getAllByRole('button', { name: '主辦裁定' })).toHaveLength(2));
    });

    it('只有一筆時不送 teamIds', () => {
      const clearTieDecision = open(false);
      fireEvent.click(screen.getAllByRole('button', { name: '主辦裁定' })[0]!);
      undo();
      expect(clearTieDecision).toHaveBeenCalledWith({
        cid: 'cup', dvId: 'dv_adult', groupId: 'A', reason: '登錯', expectedVersion: 4,
      });
    });
  });

  it('排序說明跟 ranking 走，並含主辦裁定那一行', () => {
    draw(detailEnv({
      standings: [standing({ ranking: 'goalDiffFirst', rows: TIE_ROWS, hasUnresolvedTie: false })],
    }), CompetitionDetailPage);
    // 新外觀卡 3-4：排序規則預設收合，按了才出現清單
    expect(screen.queryByRole('list')).toBeNull();
    const fold = screen.getByRole('button', { name: '排序規則' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    const rules = screen.getByRole('list');
    expect(fold.getAttribute('aria-controls')).toBe(rules.id);
    expect(rules.textContent ?? '').toContain('先比積分，高者在前');
    expect(rules.textContent ?? '').toContain('積分相同，比全組淨勝');
    expect(rules.textContent ?? '').toContain('再比直接對戰積分');
    expect(rules.textContent ?? '').toContain('同分且條件用盡時由主辦裁定');
    expect(rules.textContent ?? '').not.toContain('再比直接對戰淨勝');
  });

  it('恢復只給管理員，原因必填，確認結束不顯示', () => {
    const restoreCompetition = vi.fn(async () => ({}));
    const ended = { endedAt: taipeiMs(2027, 1, 10, 18, 0), endedBy: 'host' as const, endReason: '剩餘場次不再進行' };
    draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      competitionPatch: ended,
    }), CompetitionDetailPage);
    expect(screen.getByText('主辦已於 2027/01/10 結束賽事')).toBeTruthy();
    expect(screen.getByText('剩餘場次不再進行')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '恢復賽事' })).toBeNull();
    cleanup();

    draw(detailEnv({
      actor: adminActor,
      staff: null,
      actions: { ...idleActions(), restoreCompetition },
      competitionPatch: { endedAt: taipeiMs(2027, 1, 10, 18, 0), endedBy: 'confirm' },
    }), CompetitionDetailPage);
    expect(screen.queryByRole('button', { name: '恢復賽事' })).toBeNull();
    cleanup();

    draw(detailEnv({
      actor: adminActor,
      staff: null,
      actions: { ...idleActions(), restoreCompetition },
      competitionPatch: ended,
    }), CompetitionDetailPage);
    fireEvent.click(screen.getByRole('button', { name: '恢復賽事' }));
    fireEvent.click(screen.getAllByRole('button', { name: '恢復賽事' })[1]!);
    expect(toastShow).toHaveBeenCalledWith(expect.objectContaining({ message: '還有必填項目沒填' }));
    fireEvent.input(areaOf(/恢復原因/), { target: { value: '誤按結束' } });
    fireEvent.click(screen.getAllByRole('button', { name: '恢復賽事' })[1]!);
    expect(restoreCompetition).toHaveBeenCalledWith({ cid: 'cup', reason: '誤按結束' });
  });
});

// 顧問 §3.492：h2hFirst（RR_FEDA_DEFAULT）比到「直接對戰進球」「失球少」「公平競賽（行為分）」時，比較表原本沒有文字、落到「時間」。
// 下面三組 explainTie 回傳不是手寫的：把註解裡的場次餵給 functions-cp 真引擎（computeRows → explainTie，規則 RR_FEDA_DEFAULT），照輸出原樣抄進來。
describe('同分比較表：引擎比到後段三項時的文字', () => {
  const pts = (ids: string[], vals: number[]) => ids.map((teamId, i) => ({ teamId, value: vals[i]! }));
  const BC = ['en_b', 'en_c'];
  const BCD = ['en_b', 'en_c', 'en_d'];
  const step = (teamIds: string[], criterion: string, vals: number[], split = false) => ({ teamIds, criterion, values: pts(teamIds, vals), split });
  // 場次：b 2：1 c、c 3：2 d、d 1：0 b（三隊各 3 分、對戰淨勝都是 0）
  const h2hGoalsFor = {
    naturalOrder: ['en_c', 'en_d', 'en_b'],
    steps: [
      step(BCD, 'points', [3, 3, 3]),
      step(BCD, 'headToHeadPoints', [3, 3, 3]),
      step(BCD, 'headToHeadGoalDiff', [0, 0, 0]),
      step(BCD, 'headToHeadGoalsFor', [2, 4, 3], true),
    ],
    splits: [
      { criterion: 'headToHeadGoalsFor', aboveTeamIds: ['en_c'], belowTeamIds: ['en_d'] },
      { criterion: 'headToHeadGoalsFor', aboveTeamIds: ['en_d'], belowTeamIds: ['en_b'] },
    ],
    decidedCriterion: 'headToHeadGoalsFor', pending: false, pendingCriterion: null, matchIds: ['mt_1', 'mt_2', 'mt_3'],
  };
  // 場次：b 0：0 c、b 10：0 x、c 10：3 y、x 1：1 y，大比分上限 7（淨勝都 7、進球都 10，失球 0 對 3）
  const goalsAgainst = {
    naturalOrder: ['en_b', 'en_c'],
    steps: [
      step(BC, 'points', [4, 4]),
      step(BC, 'headToHeadPoints', [1, 1]),
      step(BC, 'headToHeadGoalDiff', [0, 0]),
      step(BC, 'headToHeadGoalsFor', [0, 0]),
      step(BC, 'goalDiff', [7, 7]),
      step(BC, 'goalsFor', [10, 10]),
      step(BC, 'goalsAgainstAsc', [0, -3], true),
    ],
    splits: [{ criterion: 'goalsAgainstAsc', aboveTeamIds: ['en_b'], belowTeamIds: ['en_c'] }],
    decidedCriterion: 'goalsAgainstAsc', pending: false, pendingCriterion: null, matchIds: ['mt_1'],
  };
  // 場次：b 1：1 c、b 1：0 x、c 1：0 y、x 0：0 y，b 在 b 對 x 那場一張黃牌
  const fairPlay = {
    naturalOrder: ['en_c', 'en_b'],
    steps: [
      step(BC, 'points', [4, 4]),
      step(BC, 'headToHeadPoints', [1, 1]),
      step(BC, 'headToHeadGoalDiff', [0, 0]),
      step(BC, 'headToHeadGoalsFor', [1, 1]),
      step(BC, 'goalDiff', [1, 1]),
      step(BC, 'goalsFor', [2, 2]),
      step(BC, 'goalsAgainstAsc', [-1, -1]),
      step(BC, 'fairPlay', [-1, 0], true),
    ],
    splits: [{ criterion: 'fairPlay', aboveTeamIds: ['en_c'], belowTeamIds: ['en_b'] }],
    decidedCriterion: 'fairPlay', pending: false, pendingCriterion: null, matchIds: ['mt_1'],
  };

  async function openCompare(explained: object): Promise<HTMLElement> {
    const explainTie = vi.fn(async () => ({ dvId: 'dv_adult', groupId: 'A', ...explained }));
    draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      actions: { ...idleActions(), explainTie },
    }), CompetitionDetailPage);
    fireEvent.click(screen.getAllByRole('button', { name: '同分' })[0]!);
    await screen.findByText('在這一項分出高下');
    const table = document.querySelector('.cpm-cmp');
    if (!(table instanceof HTMLElement)) throw new Error('找不到比較表');
    // 不認得的條件會落到「時間」：三種情況都不可以再出現
    expect(within(table).queryByText('時間')).toBeNull();
    return table;
  }

  function hitRow(table: HTMLElement): HTMLElement {
    const row = table.querySelector('.cpm-cmp__r--hit');
    if (!(row instanceof HTMLElement)) throw new Error('找不到分出高下的那一列');
    return row;
  }

  it('比到直接對戰進球', async () => {
    const table = await openCompare(h2hGoalsFor);
    expect(hitRow(table).textContent).toBe('直接對戰進球243');
  });

  it('比到失球少：顯示失球數（引擎存的是負數）', async () => {
    const table = await openCompare(goalsAgainst);
    expect(within(table).getByText('全組淨勝')).toBeTruthy();
    expect(hitRow(table).textContent).toBe('失球少03');
  });

  it('比到公平競賽（行為分）', async () => {
    const table = await openCompare(fairPlay);
    expect(within(table).getByText('失球少')).toBeTruthy();
    expect(hitRow(table).textContent).toBe('公平競賽（行為分）-10');
  });
});

// 設計總監 04:20：三隊以上比較表改直排（項目名自己一行、數字平均分欄），兩隊維持原本的欄寬字串。
describe('同分比較表：兩隊橫排、三隊以上直排', () => {
  function explainedFor(n: number) {
    const teamIds = ['en_b', 'en_c', 'en_d', 'en_e', 'en_f', 'en_g'].slice(0, n);
    return {
      dvId: 'dv_adult',
      groupId: 'A',
      naturalOrder: teamIds,
      steps: [
        { teamIds, criterion: 'points', values: teamIds.map((teamId) => ({ teamId, value: 4 })), split: false },
        { teamIds, criterion: 'fairPlay', values: teamIds.map((teamId, i) => ({ teamId, value: -i })), split: true },
      ],
      pending: false,
      matchIds: [],
    };
  }

  async function tableFor(n: number): Promise<HTMLElement> {
    draw(detailEnv({
      actor: hostActor,
      staff: { uid: 'uid_host', roles: ['host'] },
      actions: { ...idleActions(), explainTie: vi.fn(async () => explainedFor(n)) },
    }), CompetitionDetailPage);
    fireEvent.click(screen.getAllByRole('button', { name: '同分' })[0]!);
    await screen.findByText('在這一項分出高下');
    const table = document.querySelector('.cpm-cmp');
    if (!(table instanceof HTMLElement)) throw new Error('找不到比較表');
    return table;
  }

  function columnsOf(table: HTMLElement): string[] {
    return [...table.querySelectorAll<HTMLElement>('.cpm-cmp__r')].map((row) => row.style.gridTemplateColumns);
  }

  it('兩隊不帶 --stack，欄寬維持「項目名＋每隊 4.5em」', async () => {
    const table = await tableFor(2);
    expect(table.className).toBe('cpm-cmp');
    expect(new Set(columnsOf(table))).toEqual(new Set(['minmax(0,1fr) repeat(2,4.5em)']));
  });

  it.each([3, 4, 6])('%i 隊帶 --stack，表頭與每列的欄數等於隊數、平均分', async (n) => {
    const table = await tableFor(n);
    expect(table.classList.contains('cpm-cmp--stack')).toBe(true);
    const cols = columnsOf(table);
    expect(cols.length).toBe(3);
    expect(new Set(cols)).toEqual(new Set([`repeat(${n},minmax(34px,1fr))`]));
    // 項目名照樣在每列第一格（直排靠樣式把它放成一整行）
    expect(within(table).getByText('公平競賽（行為分）')).toBeTruthy();
    expect(table.querySelectorAll('.cpm-cmp__r--h > span').length).toBe(n + 1);
  });
});

describe('整場延期與取消', () => {
  it('詳情頂部寫原因，賽程改成待定或已取消', () => {
    const rows = [summary({ id: 'mt_1', h: { id: 'en_h', n: '海風隊' }, a: { id: 'en_a', n: '山貓隊' }, st: 'scheduled', k: taipeiMs(2027, 1, 9, 9, 0) })];
    draw(detailEnv({
      now: taipeiMs(2027, 1, 9, 12, 0),
      competitionPatch: { status: 'postponed', statusReason: '場地整修，日期另行通知' },
      summary: rows,
      standings: [],
    }), CompetitionDetailPage);
    expect(screen.getAllByText('已延期').length).toBeGreaterThan(0);
    expect(screen.getByText('場地整修，日期另行通知')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '賽程' }));
    expect(screen.getAllByText('待定').length).toBeGreaterThan(0);
    expect(screen.queryByText('09:00')).toBeNull();
    cleanup();

    draw(detailEnv({
      competitionPatch: { status: 'cancelled', statusReason: '報名隊伍不足' },
      summary: rows,
      standings: [],
      now: taipeiMs(2027, 1, 11, 12, 0),
    }), CompetitionDetailPage);
    expect(screen.getByText('報名隊伍不足')).toBeTruthy();
    expect(screen.getByRole('button', { name: '賽程（1 場）' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByText('已取消').length).toBeGreaterThan(0);
    expect(screen.queryByText('09:00')).toBeNull();
  });

  it('列表膠囊改成已延期、已取消', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    const cards = assembleInAppCards({
      publicDocs: [
        competition({ id: 'p', name: '延期盃', status: 'postponed' }),
        competition({ id: 'c', name: '取消盃', status: 'cancelled' }),
      ],
      hosted: [],
      mine: [],
      now: taipeiMs(2027, 1, 9, 12, 0),
    });
    render(
      <InAppCardList
        cards={cards}
        ct={ct}
        status="all"
        onlyMine={false}
        showCreate={false}
        onStatus={() => undefined}
        onOnlyMine={() => undefined}
        onCreate={() => undefined}
        onOpen={() => undefined}
      />,
    );
    // 站長 11-22 起每張都是記分板卡：狀態寫在板的左上
    const states = [...document.querySelectorAll('.d2-sb__st')].map((el) => el.textContent ?? '');
    expect(states.some((t) => t.includes('已延期'))).toBe(true);
    expect(states.some((t) => t.includes('已取消'))).toBe(true);
  });
});

describe('協辦的狀態選單與說明（站長 12-10）', () => {
  function detailAs(role: 'co' | 'host', status: 'published' | 'postponed'): CpInjectedEnv {
    const base = screenEnv('real-recruit');
    const b = base.bundle!;
    return {
      ...base,
      actor: role === 'co' ? coHostActor : hostActor,
      preview: { menuOpen: true },
      bundle: {
        ...b,
        staff: role === 'co' ? { uid: 'uid_co', roles: ['coHost'] } : { uid: 'uid_host', roles: ['host'] },
        competition: {
          ...b.competition, hostType: 'personal', hostTeamId: null, hidden: false, endedAt: null,
          status, statusReason: status === 'postponed' ? '場地整修' : null,
        },
      },
    } as CpInjectedEnv;
  }
  const items = () => screen.getAllByRole('menuitem').map((n) => n.textContent?.trim());

  it('協辦：選單是「延期賽事」／「恢復賽事」，賽程管理說明不提結束賽事', async () => {
    draw(detailAs('co', 'published'), CompetitionDetailPage);
    await screen.findByRole('menuitem', { name: '延期賽事' });
    expect(items()).not.toContain('延期或取消賽事');
    const body = document.body.textContent ?? '';
    expect(body).toContain('籤位抽籤');
    expect(body).not.toContain('結束賽事');
    cleanup();
    draw(detailAs('co', 'postponed'), CompetitionDetailPage);
    await screen.findByRole('menuitem', { name: '恢復賽事' });
    expect(items()).not.toContain('恢復或取消賽事');
  });

  it('俱樂部賽事：staff 掛 host 但不是目前代表看協辦文字；管理員看原本文字', async () => {
    const club = (env: CpInjectedEnv): CpInjectedEnv => {
      const b = env.bundle!;
      return { ...env, bundle: { ...b, competition: { ...b.competition!, hostType: 'club', hostTeamId: 'club_host' } } };
    };
    draw(club(detailAs('host', 'published')), CompetitionDetailPage);
    await screen.findByRole('menuitem', { name: '延期賽事' });
    cleanup();
    draw({ ...club(detailAs('host', 'published')), actor: adminActor }, CompetitionDetailPage);
    await screen.findByRole('menuitem', { name: '延期或取消賽事' });
  });

  it('主辦：選單與說明照舊', async () => {
    draw(detailAs('host', 'published'), CompetitionDetailPage);
    await screen.findByRole('menuitem', { name: '延期或取消賽事' });
    expect(document.body.textContent ?? '').toContain('籤位抽籤');
    expect(document.body.textContent ?? '').toContain('結束賽事');
    cleanup();
    draw(detailAs('host', 'postponed'), CompetitionDetailPage);
    await screen.findByRole('menuitem', { name: '恢復或取消賽事' });
  });
});
