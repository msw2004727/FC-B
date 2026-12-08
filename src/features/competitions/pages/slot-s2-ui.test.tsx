// 籤位模型 S2 前端（設計書 sched-slot §2.3、§2.4、§3.5、§6、§7；顧問 §3.1111、§3.1122、§3.1132）：
// 報隊管理鎖定前提與原因、空組與上限超過 16 的提示、繼續抽籤（報隊管理與主辦卡）、解鎖框（籤位／舊賽程）、
// 編輯賽事有賽程的組、發布失敗訊息位置。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ComponentType } from 'preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { markHistoryRoot } from '@/core/back-guard';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import { hasLegacySchedule, lockBlocked, lockReadiness, pendingDrawCount, slotPending } from '../data/slot-lock';
import type { DivisionDoc } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { taipeiMs } from '../format';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import {
  NOW, adultDivision, clubRepActor, competition, editBundle, hostActor, idleActions, lockReadyBundle, screenEnv, youthDivision,
} from '../testing/screen-fixtures';
import CompetitionDetailPage from './CompetitionDetailPage';
import CompetitionManagePage from './CompetitionManagePage';
import NewCompetitionPage from './NewCompetitionPage';

const LOCKED_AT = taipeiMs(2026, 12, 5, 10, 0);

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  _resetAppConfirmForTest();
  _resetOverlayBackForTest();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

function draw(env: CpInjectedEnv, Page: ComponentType) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
      </CpEnvProvider>
      <AppConfirmHost />
    </LocationProvider>,
  );
}

const btn = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const hints = () => [...document.querySelectorAll('[data-lock-hints] p')].map((node) => node.textContent);
const blocks = () => [...document.querySelectorAll('[data-lock-block]')].map((node) => node.textContent);

function dv(partial: Partial<DivisionDoc> & Pick<DivisionDoc, 'dvId' | 'name'>): DivisionDoc {
  return { ...adultDivision, ...partial };
}

describe('slot-lock 純函式', () => {
  it('鎖定前提：待審、核准數不足擋鎖定；核准 0 而且沒賽程只提示；上限超過 16 只提示', () => {
    const ready = lockReadiness([
      dv({ dvId: 'a', name: '成人組', maxTeams: 8, approvedCount: 6, entryCount: 7 }),
      dv({ dvId: 'b', name: '少年組', maxTeams: 4, approvedCount: 0, entryCount: 0 }),
      dv({ dvId: 'c', name: '大師組', maxTeams: 4, approvedCount: 0, entryCount: 0, scheduledMatches: 6 }),
      dv({ dvId: 'd', name: '公開組', maxTeams: 20, approvedCount: 20, entryCount: 20 }),
    ], 0);
    expect(ready.pending).toBe(1);
    expect(ready.short.map((r) => [r.name, r.approved, r.slots])).toEqual([['成人組', 6, 8], ['大師組', 0, 4]]);
    expect(ready.empty.map((r) => r.name)).toEqual(['少年組']);
    expect(ready.over.map((r) => [r.name, r.slots])).toEqual([['公開組', 20]]);
    expect(lockBlocked(ready)).toBe(true);
    expect(lockBlocked(lockReadiness([dv({ dvId: 'b', name: '少年組', approvedCount: 0, entryCount: 0 })], 0))).toBe(false);
    // 報隊清單算到的待審比組別計數多時用清單
    expect(lockReadiness([], 3).pending).toBe(3);
  });

  it('待抽籤與舊賽程判斷：舊賽程（沒有 schedule.mode）視為已補位', () => {
    expect(slotPending({ slotMode: true, slotDrawn: false })).toBe(true);
    expect(slotPending({ slotMode: true, slotDrawn: true })).toBe(false);
    expect(slotPending({})).toBe(false);
    const rows = [{ slotMode: true, slotDrawn: false }, { slotMode: true, slotDrawn: true }, {}];
    expect(pendingDrawCount(true, rows)).toBe(1);
    expect(pendingDrawCount(false, rows)).toBe(0);
    expect(hasLegacySchedule([{ slotMode: true, scheduledMatches: 6 }, { scheduledMatches: 0 }])).toBe(false);
    expect(hasLegacySchedule([{ slotMode: true, scheduledMatches: 6 }, { scheduledMatches: 3 }])).toBe(true);
  });
});

describe('報隊管理：鎖定＝抽籤補位', () => {
  it('有待審、核准數不足：鎖定鈕停用並寫原因；說明「鎖定時會抽籤」照常', () => {
    const lockRosters = vi.fn(async () => ({}));
    draw(screenEnv('host-approved', { ...idleActions(), lockRosters }), CompetitionManagePage);
    expect(btn('鎖定全部名單').disabled).toBe(true);
    expect(hints()[0]).toBe('鎖定時，指定籤位的隊伍直接排入，其餘抽籤補位');
    expect(blocks()).toEqual(['還有 2 隊待審，請先到「待審」處理', '成人組 2／8，報滿 8 隊才能鎖定', 'U12 1／6，報滿 6 隊才能鎖定']);
    fireEvent.click(btn('鎖定全部名單'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(lockRosters).not.toHaveBeenCalled();
  });

  it('空組（核准 0、沒有賽程）與上限超過 16：只提示、不擋鎖定；空組不顯示核准不足', () => {
    const base = screenEnv('host-lock-ready');
    const b = base.bundle!;
    draw({
      ...base,
      bundle: {
        ...b,
        divisions: [
          { ...adultDivision, maxTeams: 20, approvedCount: 20, entryCount: 20 },
          { ...youthDivision, approvedCount: 0, entryCount: 0, scheduledMatches: 0 },
        ],
        entries: b.entries.filter((row) => row.dvId === 'dv_adult'),
      },
    }, CompetitionManagePage);
    expect(btn('鎖定全部名單').disabled).toBe(false);
    expect(blocks()).toEqual([]);
    expect(hints()).toEqual([
      '鎖定時，指定籤位的隊伍直接排入，其餘抽籤補位',
      'U12沒有核准隊伍，鎖定後不會排賽程',
      '成人組上限 20 隊，超過 16 隊排不了賽程，請先改隊數',
    ]);
  });

  it('空組但已排賽程：照舊算核准數不足（後端 SLOTS_UNFILLED）', () => {
    const base = screenEnv('host-lock-ready');
    const b = base.bundle!;
    draw({
      ...base,
      bundle: {
        ...b,
        divisions: [b.divisions[0]!, { ...youthDivision, maxTeams: 2, approvedCount: 0, entryCount: 0, scheduledMatches: 1, slotMode: true }],
        entries: b.entries.filter((row) => row.dvId === 'dv_adult'),
      },
    }, CompetitionManagePage);
    expect(btn('鎖定全部名單').disabled).toBe(true);
    expect(blocks()).toEqual(['U12 0／2，報滿 2 隊才能鎖定']);
  });

  it('鎖定成功後重讀組別；後端中途失敗（已鎖定、一組待抽籤）就顯示原因與「繼續抽籤」，按下接續補位', async () => {
    const lockRosters = vi.fn()
      .mockRejectedValueOnce(new CpCallError('SLOTS_UNFILLED', { dvId: 'dv_u12', approved: 1, slots: 2 }))
      .mockResolvedValueOnce({ cid: 'cup', locked: true, filled: ['dv_u12'], pending: [] });
    const ready = lockReadyBundle();
    const slotted = ready.divisions.map((row) => ({ ...row, scheduledMatches: 1, slotMode: true, slotDrawn: row.dvId === 'dv_adult' }));
    const repo = createFakeCpRepo({ competitions: [competition({ rostersLockedAt: LOCKED_AT })], divisions: { cup: slotted } });
    const listDivisions = vi.spyOn(repo, 'listDivisions');
    draw({ ...screenEnv('host-lock-ready', { ...idleActions(), lockRosters: lockRosters as never }), repo }, CompetitionManagePage);
    fireEvent.click(btn('鎖定全部名單'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '鎖定' }));
    expect((await screen.findByRole('alert')).textContent).toBe('U12 1／2，報滿 2 隊才能鎖定');
    await waitFor(() => expect(document.querySelector('[data-continue-draw]')?.textContent).toContain('還有 1 組待抽籤'));
    expect(listDivisions).toHaveBeenCalledWith('cup');
    // 接續：後端補好 → 重讀到兩組都有 draw → 繼續抽籤消失
    listDivisions.mockResolvedValueOnce(slotted.map((row) => ({ ...row, slotDrawn: true })));
    fireEvent.click(btn('繼續抽籤'));
    await waitFor(() => expect(lockRosters).toHaveBeenCalledTimes(2));
    expect(lockRosters).toHaveBeenLastCalledWith({ cid: 'cup' });
    await waitFor(() => expect(document.querySelector('[data-continue-draw]')).toBeNull());
  });

  it('後端回 ENTRIES_PENDING：顯示「還有隊伍待審」', async () => {
    const lockRosters = vi.fn().mockRejectedValueOnce(new CpCallError('ENTRIES_PENDING', {}));
    draw(screenEnv('host-lock-ready', { ...idleActions(), lockRosters: lockRosters as never }), CompetitionManagePage);
    fireEvent.click(btn('鎖定全部名單'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '鎖定' }));
    expect((await screen.findByRole('alert')).textContent).toBe('還有隊伍待審，請先到「待審」處理');
  });
});

describe('報隊管理：已鎖定不畫審核鈕、已開賽只能拒絕（S2-A7 §3.1133、§3.1140）', () => {
  function pendingEnv(over: { locked?: boolean; now?: number }): CpInjectedEnv {
    const env = screenEnv('host-pending');
    const b = env.bundle!;
    return {
      ...env,
      ...(over.now != null ? { now: over.now } : {}),
      bundle: { ...b, competition: { ...b.competition!, rostersLockedAt: over.locked ? LOCKED_AT : null } },
    };
  }
  const reviewBtns = () => screen.queryAllByRole('button', { name: /^(核准|拒絕)$/ });
  const closed = () => [...document.querySelectorAll('[data-review-closed]')].map((node) => node.textContent);

  it('未鎖定、未開賽：照常有核准／退回', () => {
    draw(pendingEnv({}), CompetitionManagePage);
    expect(reviewBtns().length).toBeGreaterThan(0);
    expect(closed()).toEqual([]);
  });

  it('已鎖定：不畫審核鈕，每張待審卡寫「名單已鎖定，不能再修改」', () => {
    draw(pendingEnv({ locked: true }), CompetitionManagePage);
    expect(reviewBtns()).toEqual([]);
    expect(closed().length).toBeGreaterThan(0);
    expect(new Set(closed())).toEqual(new Set(['名單已鎖定，不能再修改']));
  });

  it('已開賽（首場已過）、名單未鎖：只畫「拒絕」，寫「只能拒絕」（顧問 §3.1140）', () => {
    const b = screenEnv('host-pending').bundle!;
    draw(pendingEnv({ now: b.competition!.firstMatchAt + 60_000 }), CompetitionManagePage);
    const btns = reviewBtns();
    expect(btns.length).toBeGreaterThan(0);
    expect(btns.every((btn) => btn.textContent === '拒絕')).toBe(true);
    expect(closed()).toEqual([]);
    const notes = [...document.querySelectorAll('[data-reject-only]')].map((node) => node.textContent);
    expect(notes.length).toBe(btns.length);
    expect(new Set(notes)).toEqual(new Set(['賽事已開始，待審報隊只能拒絕']));
  });

  it('已開賽而且已結束（名單未鎖）：不畫拒絕鈕，寫「賽事已開始，不能再改」', () => {
    const env = pendingEnv({});
    const c = env.bundle!.competition!;
    draw({ ...env, now: c.firstMatchAt + 60_000, bundle: { ...env.bundle!, competition: { ...c, endedAt: c.firstMatchAt + 30_000 } } }, CompetitionManagePage);
    expect(reviewBtns()).toEqual([]);
    expect(document.querySelector('[data-reject-only]')).toBeNull();
    expect(new Set(closed())).toEqual(new Set(['賽事已開始，不能再改']));
  });

  it('已開賽而且已鎖定：照舊不畫審核鈕，寫「名單已鎖定」', () => {
    const b = screenEnv('host-pending').bundle!;
    draw(pendingEnv({ locked: true, now: b.competition!.firstMatchAt + 60_000 }), CompetitionManagePage);
    expect(reviewBtns()).toEqual([]);
    expect(document.querySelector('[data-reject-only]')).toBeNull();
    expect(new Set(closed())).toEqual(new Set(['名單已鎖定，不能再修改']));
  });
});

describe('報隊管理：解鎖框（籤位模型 S2）', () => {
  function unlockEnv(actions: CpActions, rows: Partial<DivisionDoc>[]): CpInjectedEnv {
    const env = screenEnv('host-unlock', actions);
    const bundle = env.bundle!;
    return { ...env, bundle: { ...bundle, divisions: bundle.divisions.map((row, i) => ({ ...row, ...rows[i] })) } };
  }

  it('全部是籤位模式：只說清空對戰隊伍、按鈕是「確認解鎖」，不帶 clearSchedule；成功後各組改回待抽籤', async () => {
    const unlockRosters = vi.fn(async () => ({}));
    draw(unlockEnv({ ...idleActions(), unlockRosters }, [
      { scheduledMatches: 28, slotMode: true, slotDrawn: true },
      { scheduledMatches: 15, slotMode: true, slotDrawn: true },
    ]), CompetitionManagePage);
    expect(document.querySelector('[data-unlock-slot]')?.textContent).toBe('解鎖會清空對戰隊伍，\n保留時間、場地與記分員');
    expect(screen.queryByRole('button', { name: '清空賽程並解鎖' })).toBeNull();
    fireEvent.input(screen.getByLabelText(/解鎖原因/), { target: { value: '補人改名單' } });
    fireEvent.click(btn('確認解鎖'));
    await waitFor(() => expect(unlockRosters).toHaveBeenCalledWith({ cid: 'cup', reason: '補人改名單' }));
    expect((unlockRosters.mock.calls[0] as unknown[])[0]).not.toHaveProperty('clearSchedule');
    await waitFor(() => expect(btn('鎖定全部名單')).toBeTruthy());
  });

  it('有舊賽程的組：沿用 1L 清空確認並帶 clearSchedule', async () => {
    const unlockRosters = vi.fn(async () => ({}));
    draw(unlockEnv({ ...idleActions(), unlockRosters }, [
      { scheduledMatches: 28, slotMode: true, slotDrawn: true },
      { scheduledMatches: 15 },
    ]), CompetitionManagePage);
    expect(document.querySelector('[data-unlock-slot]')).toBeNull();
    expect(document.querySelector('.cph-why .cps-del-warn')?.textContent).toBe('這個賽事已有 43 場賽程，\n解鎖會清空全部組別的賽程，無法復原。');
    fireEvent.input(screen.getByLabelText(/解鎖原因/), { target: { value: '補人改名單' } });
    fireEvent.click(btn('清空賽程並解鎖'));
    await waitFor(() => expect(unlockRosters).toHaveBeenCalledWith({ cid: 'cup', reason: '補人改名單', clearSchedule: true }));
  });
});

describe('詳情頁主辦卡', () => {
  function detail(actions: CpActions, comp: Parameters<typeof competition>[0], divisions: DivisionDoc[]) {
    const base = screenEnv('real-recruit');
    const bundle = base.bundle!;
    const repo = createFakeCpRepo({ divisions: { cup: divisions } });
    const env: CpInjectedEnv = {
      ...base,
      actor: hostActor,
      actions,
      repo,
      route: { cid: 'cup' },
      bundle: { ...bundle, divisions, staff: { uid: 'uid_host', roles: ['host'] }, competition: { ...bundle.competition!, ...comp } },
    };
    return { env, repo };
  }

  it('已鎖定但有組待抽籤：主辦卡顯示「繼續抽籤」，按下呼叫 lockRosters 並重讀組別', async () => {
    const lockRosters = vi.fn(async () => ({ cid: 'cup', locked: true, filled: ['dv_u12'], pending: [] }));
    const divisions = [
      { ...adultDivision, maxTeams: 2, approvedCount: 2, entryCount: 2, scheduledMatches: 1, slotMode: true, slotDrawn: true },
      { ...youthDivision, maxTeams: 2, approvedCount: 2, entryCount: 2, scheduledMatches: 1, slotMode: true, slotDrawn: false },
    ];
    const { env, repo } = detail({ ...idleActions(), lockRosters }, { rostersLockedAt: LOCKED_AT }, divisions);
    const listDivisions = vi.spyOn(repo, 'listDivisions').mockResolvedValueOnce(divisions.map((row) => ({ ...row, slotDrawn: true })));
    draw(env, CompetitionDetailPage);
    const row = await waitFor(() => {
      const node = document.querySelector('.d2-manage [data-continue-draw]');
      if (!node) throw new Error('沒有繼續抽籤');
      return node as HTMLElement;
    });
    expect(row.textContent).toContain('還有 1 組待抽籤');
    fireEvent.click(within(row).getByRole('button', { name: '繼續抽籤' }));
    await waitFor(() => expect(lockRosters).toHaveBeenCalledWith({ cid: 'cup' }));
    expect(listDivisions).toHaveBeenCalledWith('cup');
    await waitFor(() => expect(document.querySelector('[data-continue-draw]')).toBeNull());
  });

  it('未鎖定、或舊賽程：不顯示繼續抽籤', () => {
    const divisions = [{ ...adultDivision, scheduledMatches: 1, slotMode: true, slotDrawn: false }, { ...youthDivision, scheduledMatches: 3 }];
    draw(detail(idleActions(), { rostersLockedAt: null }, divisions).env, CompetitionDetailPage);
    expect(document.querySelector('[data-continue-draw]')).toBeNull();
  });

  it('發布失敗訊息畫在頂部賽事卡正下方（主辦卡之前）', async () => {
    const publish = vi.fn().mockRejectedValueOnce(new CpCallError('COMPETITION_NOT_OPEN', {}));
    draw(detail({ ...idleActions(), publish: publish as never }, { status: 'draft' }, [adultDivision]).env, CompetitionDetailPage);
    fireEvent.click(btn('發布'));
    const alert = await screen.findByRole('alert');
    const card = document.querySelector('.d2-manage')!;
    expect(alert.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('編輯賽事：已排賽程的組', () => {
  const CID = 'cp_' + 'A'.repeat(20);
  beforeEach(() => {
    history.replaceState(null, '', `/competitions/new?edit=${CID}`);
    markHistoryRoot();
  });

  function editEnv(update?: CpActions['update']): CpInjectedEnv {
    const b = editBundle();
    return {
      // 定稿 4.1／5.4：刪組只限主辦（俱樂部＝目前代表）或管理員，垃圾桶只對代表出現；這個案例要看「已排賽程的組刪除仍停用」，所以用代表身分
      actor: clubRepActor,
      repo: createFakeCpRepo(),
      actions: { ...idleActions(), ...(update ? { update } : {}) },
      now: NOW,
      bundle: { ...b, divisions: b.divisions.map((d, i) => (i === 0 ? { ...d, scheduledMatches: 28, slotMode: true } : d)) },
    };
  }

  async function toStep2(): Promise<void> {
    const next = [...document.querySelectorAll('.cph-split button')].find((node) => node.textContent === '下一步') as HTMLButtonElement;
    fireEvent.click(next);
    await waitFor(() => expect(document.getElementById('cpf-d0-maxTeams')).not.toBeNull());
  }

  // 籤位模型 S3（站長 12-02 定案）：隊數改成可以直接改（改了才提示，送出前確認並走 resizeDivision，見 slot-s3-ui）；
  // 上場人數與刪除照 S2 停用。
  it('隊數可以改、沒改不提示；上場人數、刪除仍停用', async () => {
    draw(editEnv(), NewCompetitionPage);
    await toStep2();
    expect(document.querySelector('[data-edit-lock="schedule"]')).toBeNull();
    const stepper = document.getElementById('cpf-d0-maxTeams')!.closest('.ui-stepper') ?? document.getElementById('cpf-d0-maxTeams')!.parentElement!;
    expect([...stepper.querySelectorAll('button')].some((node) => !(node as HTMLButtonElement).disabled)).toBe(true);
    expect((document.querySelectorAll('button[aria-label="移除組別"]')[0] as HTMLButtonElement).disabled).toBe(true);
    const chips = document.querySelector('.cph-five') as HTMLElement;
    expect([...chips.querySelectorAll('button')].every((node) => (node as HTMLButtonElement).disabled)).toBe(true);
  });

  it('送出收到 DIVISION_SCHEDULED：同一句畫在那一組的隊數下面', async () => {
    const update = vi.fn().mockRejectedValueOnce(new CpCallError('DIVISION_SCHEDULED', { field: 'divisions.1', dvId: 'dv_rookie' }));
    draw(editEnv(update as never), NewCompetitionPage);
    fireEvent.input(document.getElementById('cpf-name')!, { target: { value: '示範盃改名' } });
    const next = () => [...document.querySelectorAll('.cph-split button')].find((node) => node.textContent === '下一步') as HTMLButtonElement;
    fireEvent.click(next());
    await waitFor(() => expect(document.getElementById('cpf-d0-maxTeams')).not.toBeNull());
    fireEvent.click(next());
    const save = await waitFor(() => {
      const node = [...document.querySelectorAll('.cph-split button')].find((n) => n.textContent === '儲存變更');
      if (!node) throw new Error('no save');
      return node as HTMLButtonElement;
    });
    fireEvent.click(save);
    await waitFor(() => expect(document.getElementById('cpf-d1-maxTeams-error')?.textContent).toBe('已排賽程，改隊數要先清空這組賽程'));
  });
});
