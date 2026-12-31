// 協辦人第 1.5 批（站長 12-03 下午）：建立表單選協辦人、建立後委託與失敗重試、編輯頁協辦人區、編輯頁回賽事首頁（經過放棄確認）。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ComponentType } from 'preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { markHistoryRoot } from '@/core/back-guard';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { NOW, clubRepActor, coHostActor, editBundle, hostActor, idleActions, screenEnv } from '../testing/screen-fixtures';
import { verifyUserDirectorySelection } from '@/features/events/data/user-directory';
import NewCompetitionPage from './NewCompetitionPage';

vi.mock('@/features/events/data/user-directory', () => ({
  onUserDirectoryChange: () => () => {},
  getUserDirectoryOwner: () => 'me',
  getUserDirectoryScope: vi.fn(() => null),
  isUserDirectoryTruncated: vi.fn(() => false),
  loadUserDirectory: vi.fn(async () => true),
  getUserDirectory: vi.fn(() => [{ uid: 'uid_new', name: '新朋友', displayName: '新朋友', pictureUrl: '', role: 'user' }]),
  searchUserDirectory: vi.fn((users: { uid: string; name: string }[], q: string, ex: string[]) => users.filter((u) => !ex.includes(u.uid) && u.name.includes(q)).slice(0, 5)),
  verifyUserDirectorySelection: vi.fn(async (uids: string[]) => ({
    ok: true,
    users: [{ uid: uids[0], name: '新朋友', displayName: '新朋友', pictureUrl: '', role: 'user' }],
    missingUids: [],
    reason: '',
  })),
}));

const CID = 'cp_' + 'A'.repeat(20);
const EDIT_URL = `/competitions/new?edit=${CID}`;
const DETAIL = `/competitions/${CID}`;

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  _resetAppConfirmForTest();
  _resetOverlayBackForTest();
});

function draw(env: CpInjectedEnv, Page: ComponentType = NewCompetitionPage) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
      </CpEnvProvider>
      <AppConfirmHost />
    </LocationProvider>,
  );
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

async function pickNewFriend(scope: Element): Promise<void> {
  const input = scope.querySelector('input') as HTMLInputElement;
  fireEvent.input(input, { target: { value: '新' } });
  // 只找協辦人搜尋的選項：同一頁還有首場／最後一場的時刻下拉（主辦設置頁重設計第 3 批）
  await waitFor(() => expect(within(scope as HTMLElement).getByRole('option')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '新朋友' }));
  // 驗證通過後才出現已選膠囊（下拉選項本身也有名字，不能只看文字）
  await waitFor(() => expect(scope.querySelector('.ui-chip')?.textContent ?? '').toContain('新朋友'));
}

/** 預覽從第 3 步開始（表單已填好）：退回第 1 步，展開選填的「協辦人」收合列找協辦人欄（主辦設置頁重設計第 3 批）。 */
async function fieldOnStep1(view: { container: Element }): Promise<Element> {
  for (let i = 0; i < 2; i += 1) {
    fireEvent.click(await screen.findByRole('button', { name: '上一步' }));
    await flush();
  }
  const fold = await screen.findByRole('button', { name: '協辦人' });
  expect(fold.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(fold);
  await flush();
  return waitFor(() => {
    const node = view.container.querySelector('section.cpco');
    expect(node).not.toBeNull();
    return node as Element;
  });
}

/** 第 1 步→第 3 步（預覽表單本來就合格），再按建立。 */
async function createFromStep1(): Promise<void> {
  for (let i = 0; i < 2; i += 1) {
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    await flush();
  }
  fireEvent.click(await screen.findByRole('button', { name: '建立賽事' }));
}

describe('建立表單的協辦人欄', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/competitions/new');
  });

  it('第 1 步最後有選填的協辦人欄與說明；第 3 步沒有；跨步驟保留已選；建立成功後立刻委託，成功頁只列結果', async () => {
    const addCoHosts = vi.fn<CpActions['addCoHosts']>(async ({ cid, uids }) => ({ cid, added: uids.length, already: 0, coHostCount: uids.length }));
    const env = screenEnv('wizard-3', { ...idleActions(), addCoHosts });
    const view = draw(env);
    await screen.findByRole('button', { name: '建立賽事' });
    expect(view.container.querySelector('section.cpco')).toBeNull();
    const field = await fieldOnStep1(view);
    expect(field.textContent ?? '').toContain('選填。建立後會直接成為協辦人，並收到站內信');
    // 協辦人卡是第 1 步最後一張卡
    const cards = [...view.container.querySelectorAll('.cps-card')];
    expect(cards[cards.length - 1]?.contains(field)).toBe(true);
    await pickNewFriend(field);
    // 到第 2 步再回來，已選的人還在
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    await flush();
    fireEvent.click(await screen.findByRole('button', { name: '上一步' }));
    await flush();
    await waitFor(() => expect(view.container.querySelector('section.cpco .ui-chip')?.textContent ?? '').toContain('新朋友'));
    await createFromStep1();
    await waitFor(() => expect(addCoHosts).toHaveBeenCalledWith({ cid: 'cup', uids: ['uid_new'] }));
    // 成功頁只顯示結果：列出剛加入的人，沒有搜尋框、沒有垃圾桶、沒有失敗提示
    await waitFor(() => expect(view.container.querySelector('[data-cohost-result] .cpco-li')?.textContent ?? '').toContain('新朋友'));
    expect(view.container.querySelector('.cps-success input')).toBeNull();
    expect(view.container.querySelector('.cps-success .cpco-li button')).toBeNull();
    expect(view.container.querySelector('[data-cohost-fail]')).toBeNull();
  });

  it('沒選人就不呼叫 addCoHosts，成功頁也沒有協辦人區', async () => {
    const addCoHosts = vi.fn<CpActions['addCoHosts']>();
    draw(screenEnv('wizard-3', { ...idleActions(), addCoHosts }));
    fireEvent.click(await screen.findByRole('button', { name: '建立賽事' }));
    await waitFor(() => expect(document.querySelector('.cps-success')).not.toBeNull());
    expect(addCoHosts).not.toHaveBeenCalled();
    expect(document.querySelector('.cps-success section.cpco')).toBeNull();
  });

  it('委託失敗（暫時性：伺服器沒帶原因）：賽事照樣建立，成功頁提示並給「重試委託」；重試成功後提示消失', async () => {
    const addCoHosts = vi.fn<CpActions['addCoHosts']>()
      // 網路、unavailable、internal、逾時都沒有 details.reason，toCpCallError 轉成 UNKNOWN
      .mockRejectedValueOnce(Object.assign(new Error('network'), { code: 'functions/unavailable' }))
      .mockResolvedValueOnce({ cid: 'cup', added: 1, already: 0, coHostCount: 1 });
    const view = draw(screenEnv('wizard-3', { ...idleActions(), addCoHosts }));
    await screen.findByRole('button', { name: '建立賽事' });
    const field = await fieldOnStep1(view);
    await pickNewFriend(field);
    await createFromStep1();
    const fail = await waitFor(() => {
      const node = view.container.querySelector('[data-cohost-fail]');
      expect(node).not.toBeNull();
      return node as Element;
    });
    expect(fail.textContent ?? '').toContain('賽事已建立，但 新朋友 還沒加入協辦人。');
    expect(screen.queryByRole('button', { name: '到人員頁處理' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重試委託' }));
    await waitFor(() => expect(addCoHosts).toHaveBeenCalledTimes(2));
    expect(addCoHosts.mock.calls[1]?.[0]).toEqual({ cid: 'cup', uids: ['uid_new'] });
    await waitFor(() => expect(view.container.querySelector('[data-cohost-fail]')).toBeNull());
    expect(view.container.querySelector('[data-cohost-result] .cpco-li')?.textContent ?? '').toContain('新朋友');
  });

  it('委託失敗（伺服器明確拒絕，例如 COHOST_IS_HOST）：不給重試，顯示原因與「到人員頁處理」，按了到人員頁（Opus 審 P2-2）', async () => {
    const addCoHosts = vi.fn<CpActions['addCoHosts']>().mockRejectedValue(new CpCallError('COHOST_IS_HOST', { n: 1 }));
    const view = draw(screenEnv('wizard-3', { ...idleActions(), addCoHosts }));
    await screen.findByRole('button', { name: '建立賽事' });
    const field = await fieldOnStep1(view);
    await pickNewFriend(field);
    await createFromStep1();
    const fail = await waitFor(() => {
      const node = view.container.querySelector('[data-cohost-fail]');
      expect(node).not.toBeNull();
      return node as Element;
    });
    expect(fail.textContent ?? '').toContain('選的會員裡有人已經是主辦');
    expect(screen.queryByRole('button', { name: '重試委託' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '到人員頁處理' }));
    await waitFor(() => expect(location.pathname).toBe('/competitions/cup/staff'));
    expect(addCoHosts).toHaveBeenCalledTimes(1);
  });

  it('選了協辦人但還沒建立就取消：要先經過放棄確認', async () => {
    const view = draw(screenEnv('wizard-3'));
    await screen.findByRole('button', { name: '建立賽事' });
    const field = await fieldOnStep1(view);
    await pickNewFriend(field);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await flush();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });
});

function editEnv(actor = hostActor, staffRoles: ('host' | 'coHost')[] = ['host']): CpInjectedEnv {
  const b = editBundle({ personal: true });
  return {
    actor,
    repo: createFakeCpRepo({
      competitions: [b.competition!],
      assignments: {
        [CID]: [
          { uid: 'uid_host', roles: ['host'], matchIds: [], expiresAt: null, memberNo: 1 },
          { uid: 'uid_co', roles: ['coHost'], matchIds: [], expiresAt: null, memberNo: 2 },
        ],
      },
    }),
    actions: idleActions(),
    now: NOW,
    bundle: { ...b, staff: { uid: actor.uid ?? '', roles: staffRoles } },
  };
}

describe('編輯賽事頁：協辦人區與回賽事首頁', () => {
  beforeEach(() => {
    history.replaceState(null, '', EDIT_URL);
    markHistoryRoot();
  });

  it('主辦在第 1 步看到協辦人區（可委託、每位協辦有垃圾桶）；只多讀一次 listStaff', async () => {
    const env = editEnv();
    const view = draw(env);
    const panel = await waitFor(() => {
      const node = view.container.querySelector('section.cpco');
      expect(node).not.toBeNull();
      return node as Element;
    });
    expect(panel.querySelector('input')).not.toBeNull();
    expect(panel.querySelector('button[aria-label^="移除協辦人"]')).not.toBeNull();
    const calls = (env.repo as ReturnType<typeof createFakeCpRepo>).calls();
    expect(calls.filter((name) => name === 'listStaff')).toHaveLength(1);
  });

  it('協辦本人：沒有搜尋框，自己那列有退出', async () => {
    const view = draw(editEnv(coHostActor, ['coHost']));
    const panel = await waitFor(() => {
      const node = view.container.querySelector('section.cpco');
      expect(node).not.toBeNull();
      return node as Element;
    });
    expect(panel.querySelector('input')).toBeNull();
    expect(panel.textContent ?? '').toContain('退出');
  });

  it('listStaff 讀取失敗：顯示讀取失敗與重試，不當成空名單（不出現搜尋框與「還沒有協辦人」）；重試成功後恢復（Opus 審 P2-1）', async () => {
    const env = editEnv();
    const repo = env.repo as ReturnType<typeof createFakeCpRepo>;
    const original = repo.listStaff.bind(repo);
    let fail = true;
    repo.listStaff = async (cid: string) => {
      if (fail) throw new Error('offline');
      return original(cid);
    };
    const view = draw(env);
    const box = await waitFor(() => {
      const node = view.container.querySelector('[data-cohost-load-failed]');
      expect(node).not.toBeNull();
      return node as Element;
    });
    expect(box.textContent ?? '').toContain('讀取失敗');
    expect(box.textContent ?? '').not.toContain('還沒有協辦人');
    expect(box.querySelector('input')).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(view.container.querySelector('section.cpco input')).not.toBeNull());
    expect(view.container.querySelector('[data-cohost-load-failed]')).toBeNull();
  });

  it('俱樂部賽事：目前代表（沒有主辦 staff）可委託與移除；staff 上的 host 在俱樂部賽事不算主辦', async () => {
    const b = editBundle();
    const club = { ...b.competition!, hostType: 'club' as const, hostTeamId: 'club_host' };
    const repo = createFakeCpRepo({
      competitions: [club],
      assignments: { [CID]: [{ uid: 'uid_co', roles: ['coHost'], matchIds: [], expiresAt: null, memberNo: 2 }] },
    });
    const view = draw({ actor: clubRepActor, repo, actions: idleActions(), now: NOW, bundle: { ...b, competition: club, staff: null } });
    const panel = await waitFor(() => {
      const node = view.container.querySelector('section.cpco');
      expect(node).not.toBeNull();
      return node as Element;
    });
    expect(panel.querySelector('input')).not.toBeNull();
    expect(panel.querySelector('button[aria-label^="移除協辦人"]')).not.toBeNull();
  });

  it('協辦本人退出後以取代方式回詳情頁（返回不會回到已不能編輯的編輯頁，Opus 審 P3-2）', async () => {
    const leaveCoHost = vi.fn<CpActions['leaveCoHost']>(async ({ cid }) => ({ cid, roles: [], deleted: true, revokedInviteIds: [] }));
    const env = { ...editEnv(coHostActor, ['coHost']), actions: { ...idleActions(), leaveCoHost } };
    const view = draw(env);
    const panel = await waitFor(() => {
      const node = view.container.querySelector('section.cpco');
      expect(node).not.toBeNull();
      return node as Element;
    });
    fireEvent.click([...panel.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === '退出') as HTMLButtonElement);
    await flush();
    const buttons = [...document.querySelectorAll('[role="dialog"] button')];
    const replace = vi.spyOn(history, 'replaceState');
    const push = vi.spyOn(history, 'pushState');
    fireEvent.click(buttons[buttons.length - 1] as HTMLButtonElement);
    await waitFor(() => expect(location.pathname).toBe(DETAIL));
    expect(leaveCoHost).toHaveBeenCalledWith({ cid: CID });
    // 用 replaceState 換成詳情頁，沒有 push 詳情頁
    expect(replace.mock.calls.some((c) => String(c[2]).endsWith(DETAIL))).toBe(true);
    expect(push.mock.calls.some((c) => String(c[2]).endsWith(DETAIL))).toBe(false);
    replace.mockRestore();
    push.mockRestore();
  });

  it('上方有回賽事首頁鈕；沒改直接回 /competitions/:cid', async () => {
    draw(editEnv());
    const home = await screen.findByRole('button', { name: '回賽事首頁' });
    fireEvent.click(home);
    await flush();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(location.pathname).toBe(DETAIL));
  });

  it('有未儲存變更時按回賽事首頁：先問放棄編輯；按取消留在編輯頁，按放棄才回首頁', async () => {
    draw(editEnv());
    await screen.findByRole('button', { name: '回賽事首頁' });
    fireEvent.input(document.getElementById('cpf-contact') as HTMLInputElement, { target: { value: '改過的聯絡方式' } });
    fireEvent.click(screen.getByRole('button', { name: '回賽事首頁' }));
    await flush();
    expect(screen.getByRole('alertdialog').textContent).toContain('變更不會保存，確定放棄編輯？');
    fireEvent.click(document.getElementById('app-confirm-cancel')!);
    await flush();
    expect(`${location.pathname}${location.search}`).toBe(EDIT_URL);
    fireEvent.click(screen.getByRole('button', { name: '回賽事首頁' }));
    await flush();
    fireEvent.click(document.getElementById('app-confirm-ok')!);
    await waitFor(() => expect(location.pathname).toBe(DETAIL));
  });
});

describe('建立頁不顯示回賽事首頁', () => {
  it('建立模式沒有房子鈕', async () => {
    history.replaceState(null, '', '/competitions/new');
    draw(screenEnv('wizard-1'));
    await screen.findAllByRole('button', { name: '下一步' });
    expect(screen.queryByRole('button', { name: '回賽事首頁' })).toBeNull();
  });
});

describe('協辦人 1.5 批延後項（甲批⑲）', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/competitions/new');
  });

  it('選人還在確認時按下一步：先不換步驟（下一步轉圈），確認完選擇還在，再按才前進', async () => {
    let release: () => void = () => undefined;
    vi.mocked(verifyUserDirectorySelection).mockImplementationOnce((uids: string[]) => new Promise((resolve) => {
      release = () => resolve({ ok: true, users: [{ uid: uids[0]!, name: '新朋友', displayName: '新朋友', pictureUrl: '', role: 'user' }], missingUids: [], reason: '' } as never);
    }));
    const view = draw(screenEnv('wizard-3'));
    await screen.findByRole('button', { name: '建立賽事' });
    const field = await fieldOnStep1(view);
    fireEvent.input(field.querySelector('input') as HTMLInputElement, { target: { value: '新' } });
    await waitFor(() => expect(within(field as HTMLElement).getByRole('option')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '新朋友' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    await flush();
    // 還在第 1 步，協辦人欄沒被卸載
    expect(view.container.querySelector('section.cpco')).not.toBeNull();
    await act(async () => { release(); });
    await waitFor(() => expect(view.container.querySelector('section.cpco .ui-chip')?.textContent ?? '').toContain('新朋友'));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    await flush();
    expect(view.container.querySelector('section.cpco')).toBeNull();
  });

  it('重試委託同一刻連點兩下只送一次；失敗紅字兩句各一行', async () => {
    let finish: () => void = () => undefined;
    const addCoHosts = vi.fn<CpActions['addCoHosts']>()
      .mockRejectedValueOnce(Object.assign(new Error('network'), { code: 'functions/unavailable' }))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ cid: 'cup', added: 1, already: 0, coHostCount: 1 }); }));
    const view = draw(screenEnv('wizard-3', { ...idleActions(), addCoHosts }));
    await screen.findByRole('button', { name: '建立賽事' });
    const field = await fieldOnStep1(view);
    await pickNewFriend(field);
    await createFromStep1();
    const fail = await waitFor(() => {
      const node = view.container.querySelector('[data-cohost-fail] .cps-warn');
      expect(node).not.toBeNull();
      return node as Element;
    });
    expect(fail.querySelectorAll('br')).toHaveLength(1);
    const retry = screen.getByRole('button', { name: '重試委託' });
    fireEvent.click(retry);
    fireEvent.click(retry);
    await flush();
    expect(addCoHosts).toHaveBeenCalledTimes(2);
    await act(async () => { finish(); });
    await waitFor(() => expect(view.container.querySelector('[data-cohost-fail]')).toBeNull());
  });

  it('編輯頁換分頁再回來：協辦人名單沿用，不重讀 listStaff；委託／移除後才重讀', async () => {
    history.replaceState(null, '', EDIT_URL);
    markHistoryRoot();
    const env = editEnv();
    const view = draw(env);
    await waitFor(() => expect(view.container.querySelector('section.cpco')).not.toBeNull());
    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs[1]!);
    await flush();
    await waitFor(() => expect(view.container.querySelector('section.cpco')).toBeNull());
    fireEvent.click(tabs[0]!);
    await flush();
    await waitFor(() => expect(view.container.querySelector('section.cpco button[aria-label^="移除協辦人"]')).not.toBeNull());
    const calls = (env.repo as ReturnType<typeof createFakeCpRepo>).calls();
    expect(calls.filter((name) => name === 'listStaff')).toHaveLength(1);
  });
});