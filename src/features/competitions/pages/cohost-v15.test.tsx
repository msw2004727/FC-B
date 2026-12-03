// 協辦人第 1.5 批（站長 12-03 下午）：建立表單選協辦人、建立後委託與失敗重試、編輯頁協辦人區、編輯頁回賽事首頁（經過放棄確認）。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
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
import { NOW, coHostActor, editBundle, hostActor, idleActions, screenEnv } from '../testing/screen-fixtures';
import NewCompetitionPage from './NewCompetitionPage';

vi.mock('@/features/events/data/user-directory', () => ({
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
  await waitFor(() => expect(screen.getByRole('option')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '新朋友' }));
  // 驗證通過後才出現已選膠囊（下拉選項本身也有名字，不能只看文字）
  await waitFor(() => expect(scope.querySelector('.ui-chip')?.textContent ?? '').toContain('新朋友'));
}

/** 預覽從第 3 步開始（表單已填好）：退回第 1 步找協辦人欄。 */
async function fieldOnStep1(view: { container: Element }): Promise<Element> {
  for (let i = 0; i < 2; i += 1) {
    fireEvent.click(await screen.findByRole('button', { name: '上一步' }));
    await flush();
  }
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

  it('委託失敗：賽事照樣建立，成功頁提示誰沒加入與原因；按重試再送一次，成功後提示消失', async () => {
    const addCoHosts = vi.fn<CpActions['addCoHosts']>()
      .mockRejectedValueOnce(new CpCallError('USER_NOT_FOUND', { n: 1 }))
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
    expect(fail.textContent ?? '').toContain('這位會員暫時無法加入');
    fireEvent.click(screen.getByRole('button', { name: '重試委託' }));
    await waitFor(() => expect(addCoHosts).toHaveBeenCalledTimes(2));
    expect(addCoHosts.mock.calls[1]?.[0]).toEqual({ cid: 'cup', uids: ['uid_new'] });
    await waitFor(() => expect(view.container.querySelector('[data-cohost-fail]')).toBeNull());
    expect(view.container.querySelector('[data-cohost-result] .cpco-li')?.textContent ?? '').toContain('新朋友');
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
