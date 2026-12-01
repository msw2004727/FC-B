// 賽事 A 組 commit 3：讀取失敗與防呆（B2、B3、B10、B12、B13、B14、B17、TEAMID P3-2）。不新增樣式。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getCurrentLocale } from '@/i18n/i18n';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import { InAppSection } from '../components/InAppSection';
import type { CompetitionDoc } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { hostActor, idleActions, manageBundle, memberActor, NOW, screenEnv } from '../testing/screen-fixtures';
import CompetitionManagePage from './CompetitionManagePage';
import HostMatchesPage from './HostMatchesPage';
import HostSchedulePage from './HostSchedulePage';
import JoinRosterPage from './JoinRosterPage';
import ScorerMatchesPage from './ScorerMatchesPage';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
  await loadCompetitionsDict(getCurrentLocale());
});

afterEach(() => {
  cleanup();
  _resetAppConfirmForTest();
  vi.restoreAllMocks();
});

function draw(env: CpInjectedEnv, Page: ComponentType) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
        <AppConfirmHost />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

function hasButton(name: string): boolean {
  return screen.queryAllByRole('button', { name }).length > 0;
}

describe('B2 拒絕面板寫明會清空名單', () => {
  function rejectEnv(rosterCount: number): CpInjectedEnv {
    const env = screenEnv('host-reject');
    const bundle = env.bundle!;
    return { ...env, bundle: { ...bundle, entries: bundle.entries.map((row) => (row.status === 'pending' ? { ...row, rosterCount } : row)) } };
  }
  it('已登錄 5 位：寫出會一併移除、無法復原；0 位不寫', async () => {
    const view = draw(rejectEnv(5), CompetitionManagePage);
    expect(await screen.findByText('這隊已登錄的 5 位球員會一併移除，無法復原')).toBeTruthy();
    view.unmount();
    draw(rejectEnv(0), CompetitionManagePage);
    await screen.findAllByText('拒絕原因');
    expect(screen.queryByText(/位球員會一併移除/)).toBeNull();
  });
});

describe('B3 已有賽程時產生賽程先確認', () => {
  function schedEnv(scheduledMatches: number, generate: ReturnType<typeof vi.fn>, locked = true): CpInjectedEnv {
    const env = screenEnv('real-host-schedule');
    const bundle = env.bundle!;
    return {
      ...env,
      actions: { ...env.actions, generateSchedule: generate as never },
      // 1L 起名單未鎖定時產生先跳鎖定說明：取代確認的案例預設用已鎖定的名單，兩者同時適用另有案例
      bundle: {
        ...bundle,
        competition: { ...bundle.competition!, rostersLockedAt: locked ? NOW - 86_400_000 : null },
        divisions: bundle.divisions.map((row) => (row.dvId === 'dv_adult' ? { ...row, scheduledMatches } : row)),
      },
    };
  }
  const result = (dryRun: boolean) => ({ dvId: 'dv_adult', seed: 7, matchCount: 6, unplacedCount: 0, daysUsed: ['2027-01-09'], perTeam: 3, teamCount: 4, dryRun });

  it('已有 6 場、沒預覽就按產生：只跳吐司，不跳危險確認也不送出（站長 11-30：取代也要先預覽）', async () => {
    const generate = vi.fn(async (input: { dryRun: boolean }) => result(input.dryRun));
    const toastShow = vi.spyOn(toast, 'show').mockImplementation(() => 1);
    draw(schedEnv(6, generate), HostSchedulePage);
    fireEvent.click(await screen.findByRole('button', { name: '產生賽程' }));
    expect(toastShow).toHaveBeenCalledWith(expect.objectContaining({ message: '請先預覽賽程，再按產生賽程' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  });

  it('已有 6 場：從預覽彈窗按產生跳危險確認寫明取代 6 場；確認期間預覽彈窗留著，按取消回到預覽且頁面仍可操作', async () => {
    const generate = vi.fn(async (input: { dryRun: boolean }) => result(input.dryRun));
    draw(schedEnv(6, generate), HostSchedulePage);
    fireEvent.click(await screen.findByRole('button', { name: '預覽' }));
    const sheet = await screen.findByRole('dialog', { name: '預覽賽程' });
    const genBtn = within(sheet).getByRole('button', { name: '產生這份賽程' });
    genBtn.focus();
    fireEvent.click(genBtn);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(dialog.textContent ?? '').toContain('這個組別已有 6 場賽程');
    expect(dialog.textContent ?? '').toContain('產生後會全部取代');
    expect(dialog.textContent ?? '').toContain('改期與記分員指派要重做');
    expect(screen.getByRole('dialog', { name: '預覽賽程' })).toBeTruthy();
    // 確認期間按預覽彈窗的 ✕／關閉（鍵盤 Tab 過去再 Enter 的情況）也不關，不然確認框會跟著被拆掉而卡住（Opus 審 P2-1）
    const closers = [sheet.querySelector<HTMLButtonElement>('.ui-modal__close'), within(sheet).getByRole('button', { name: '關閉' })];
    expect(closers[0]).not.toBeNull();
    for (const node of closers) fireEvent.click(node!);
    expect(screen.getByRole('dialog', { name: '預覽賽程' })).toBeTruthy();
    expect(screen.getByRole('alertdialog')).toBe(dialog);
    // 確認框的第一顆是取消（appConfirm 全站同一種）
    fireEvent.click(dialog.querySelectorAll('button')[0]!);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // 關掉後焦點回到打開前的「產生這份賽程」（審查 P3 R2-3）
    expect(document.activeElement).toBe(within(screen.getByRole('dialog', { name: '預覽賽程' })).getByRole('button', { name: '產生這份賽程' }));
    expect(generate.mock.calls.filter(([input]) => input.dryRun === false)).toHaveLength(0);
    // 沒卡住：預覽彈窗還在，再按一次會再問；這次按確定才送
    fireEvent.click(within(screen.getByRole('dialog', { name: '預覽賽程' })).getByRole('button', { name: '產生這份賽程' }));
    const second = await screen.findByRole('alertdialog');
    fireEvent.click(second.querySelectorAll('button')[1]!);
    await waitFor(() => expect(generate.mock.calls.filter(([input]) => input.dryRun === false)).toHaveLength(1));
    expect(generate.mock.calls.find(([input]) => input.dryRun === false)?.[0]).toMatchObject({ seed: 7 });
  });

  it('沒有賽程：預覽後產生不問，直接產生', async () => {
    const generate = vi.fn(async (input: { dryRun: boolean }) => result(input.dryRun));
    draw(schedEnv(0, generate), HostSchedulePage);
    fireEvent.click(await screen.findByRole('button', { name: '預覽' }));
    const sheet = await screen.findByRole('dialog', { name: '預覽賽程' });
    fireEvent.click(within(sheet).getByRole('button', { name: '產生這份賽程' }));
    await waitFor(() => expect(generate.mock.calls.filter(([input]) => input.dryRun === false)).toHaveLength(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('名單未鎖定又已有 6 場（1L）：先鎖定說明、再取代確認（文案照舊）；確認期間說明彈窗不關，取消回到說明，確定才送並帶 lockRosters', async () => {
    const generate = vi.fn(async (input: { dryRun: boolean }) => result(input.dryRun));
    draw(schedEnv(6, generate, false), HostSchedulePage);
    fireEvent.click(await screen.findByRole('button', { name: '預覽' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: '預覽賽程' })).getByRole('button', { name: '產生這份賽程' }));
    const ask = await screen.findByRole('dialog', { name: '產生賽程並鎖定名單' });
    // 還沒按鎖定並產生：不跳取代確認
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const lockBtn = within(ask).getByRole('button', { name: '鎖定並產生' });
    lockBtn.focus();
    fireEvent.click(lockBtn);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(dialog.textContent ?? '').toContain('這個組別已有 6 場賽程');
    expect(dialog.textContent ?? '').toContain('產生後會全部取代');
    expect(dialog.textContent ?? '').toContain('改期與記分員指派要重做');
    // 確認期間按說明彈窗的 ✕／取消也不關（確認框掛在這個 dialog 裡）
    const closers = [ask.querySelector<HTMLButtonElement>('.ui-modal__close'), within(ask).getByRole('button', { name: '取消' })];
    expect(closers[0]).not.toBeNull();
    for (const node of closers) fireEvent.click(node!);
    expect(screen.getByRole('dialog', { name: '產生賽程並鎖定名單' })).toBeTruthy();
    expect(screen.getByRole('alertdialog')).toBe(dialog);
    fireEvent.click(dialog.querySelectorAll('button')[0]!);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // 取代確認關掉後焦點回到說明彈窗的「鎖定並產生」（danger-confirm 焦點歸還，審查 P3 R2-3 與 1L 疊加相容）
    expect(document.activeElement).toBe(within(screen.getByRole('dialog', { name: '產生賽程並鎖定名單' })).getByRole('button', { name: '鎖定並產生' }));
    expect(generate.mock.calls.filter(([input]) => input.dryRun === false)).toHaveLength(0);
    // 沒卡住：回到說明彈窗，再按一次會再問；這次按確定才送
    fireEvent.click(within(screen.getByRole('dialog', { name: '產生賽程並鎖定名單' })).getByRole('button', { name: '鎖定並產生' }));
    const second = await screen.findByRole('alertdialog');
    fireEvent.click(second.querySelectorAll('button')[1]!);
    await waitFor(() => expect(generate.mock.calls.filter(([input]) => input.dryRun === false)).toHaveLength(1));
    expect(generate.mock.calls.find(([input]) => input.dryRun === false)?.[0]).toMatchObject({ seed: 7, lockRosters: true });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '產生賽程並鎖定名單' })).toBeNull());
  });
});

describe('A 組審查 P3-2：排賽程頁結束後收起', () => {
  it('主辦手動結束：排賽程頁顯示賽事已結束與回賽事頁，沒有表單', () => {
    const env = screenEnv('real-host-schedule');
    const bundle = env.bundle!;
    draw({ ...env, bundle: { ...bundle, competition: { ...bundle.competition!, endedAt: NOW - 1000, endedBy: 'host' } } }, HostSchedulePage);
    expect(screen.getByText('賽事已結束，不能再修改')).toBeTruthy();
    expect(hasButton('回賽事頁')).toBe(true);
    expect(hasButton('預覽')).toBe(false);
  });
});

describe('B10 公開清單讀取失敗', () => {
  it('不說「目前沒有賽事」，顯示讀取失敗與重試；重試成功後恢復', async () => {
    const repo = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [] });
    let fail = true;
    const listPublic = repo.listPublic.bind(repo);
    repo.listPublic = async (...args: Parameters<typeof repo.listPublic>) => {
      if (fail) throw new Error('offline');
      return listPublic(...args);
    };
    draw({ actor: { ...memberActor, uid: null }, repo, actions: idleActions(), now: NOW }, InAppSection as ComponentType);
    expect(await screen.findByText('讀取失敗')).toBeTruthy();
    expect(screen.queryByText('目前沒有賽事')).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    expect(await screen.findByText('目前沒有賽事')).toBeTruthy();
    expect(screen.queryByText('讀取失敗')).toBeNull();
  });
});

describe('B12 我的場次讀取失敗有重試', () => {
  it('讀取失敗顯示讀取失敗與重試，按了重讀', async () => {
    const repo = createFakeCpRepo({ assignments: { cup: [{ uid: 'uid_member', roles: ['scorer'], matchIds: [], expiresAt: null }] } });
    let fail = true;
    const original = repo.getStaffAssignment.bind(repo);
    const spy = vi.fn(async (cid: string, uid: string) => {
      if (fail) throw new Error('offline');
      return original(cid, uid);
    });
    repo.getStaffAssignment = spy;
    draw({ actor: memberActor, repo, actions: idleActions(), now: NOW, route: { cid: 'cup' } }, ScorerMatchesPage);
    expect(await screen.findByText('讀取失敗')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('讀取失敗')).toBeNull());
  });
});

describe('B13 無權限畫面有返回鈕', () => {
  it('賽程管理與排賽程：一般會員看到「回賽事頁」', () => {
    const view = draw({ ...screenEnv('host-approved'), actor: memberActor, bundle: manageBundle(null), matches: [] }, HostMatchesPage);
    expect(screen.getByText('只有主辦可以做這個操作')).toBeTruthy();
    expect(hasButton('回賽事頁')).toBe(true);
    view.unmount();
    draw({ ...screenEnv('host-approved'), actor: memberActor, bundle: manageBundle(null) }, HostSchedulePage);
    expect(screen.getByText('只有主辦可以做這個操作')).toBeTruthy();
    expect(hasButton('回賽事頁')).toBe(true);
  });

  it('排賽程下架時主辦也有「回賽事頁」', () => {
    const base = manageBundle({ uid: 'uid_host', roles: ['host'] });
    draw({ ...screenEnv('host-approved'), actor: hostActor, bundle: { ...base, competition: { ...base.competition!, hidden: true } as CompetitionDoc } }, HostSchedulePage);
    expect(screen.getByText('這場賽事目前不公開')).toBeTruthy();
    expect(hasButton('回賽事頁')).toBe(true);
  });
});

describe('B14 名單表單錯誤標在那一欄', () => {
  it('自己登錄：沒填背號時錯誤畫在背號欄，不在底下', async () => {
    const view = draw(screenEnv('form-self-adult'), JoinRosterPage);
    const number = view.container.querySelector('input[type="number"]') as HTMLInputElement;
    fireEvent.input(number, { target: { value: '' } });
    fireEvent.click(await screen.findByRole('button', { name: '送出' }));
    await waitFor(() => expect(view.container.querySelector('[data-field-error]')).toBeTruthy());
    const err = view.container.querySelector('[data-field-error]');
    expect(err?.textContent).toBe('還有必填項目沒填');
    expect(err?.closest('.ui-input')?.querySelector('input')?.getAttribute('type')).toBe('number');
    expect(view.container.querySelector('.cps-warn')).toBeNull();
  });
});

describe('B17 順延／對調原因會發公告', () => {
  it('整天順延面板寫出原因會自動發成公告', async () => {
    const env = screenEnv('real-shift-day');
    draw(env, HostMatchesPage);
    fireEvent.click(await screen.findByRole('button', { name: '整天順延' }));
    expect(await screen.findByText('原因會自動發成公告')).toBeTruthy();
  });
});

describe('TEAMID P3-2 俱樂部文件讀取失敗', () => {
  it('不說「只有俱樂部成員可以做這個操作」，改讀取失敗＋重試；重試成功後出表單', async () => {
    const env = screenEnv('form-self-adult');
    let fail = true;
    const clubKeys = vi.fn(async (_uid: string | null, teamId: string) => {
      if (fail) throw new Error('offline');
      return [teamId, 'legacy_demo'];
    });
    draw({ ...env, actor: { ...env.actor, memberClubIds: ['legacy_demo'] }, clubKeys }, JoinRosterPage);
    expect(await screen.findByText('讀取失敗')).toBeTruthy();
    expect(screen.queryByText('只有俱樂部成員可以做這個操作')).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    expect(await screen.findByRole('button', { name: '送出' })).toBeTruthy();
    expect(clubKeys).toHaveBeenCalledTimes(2);
  });
});
