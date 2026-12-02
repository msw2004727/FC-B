// 送出中按鈕回饋（站長 11-30「俱樂部與賽事全補」）：主辦管理的核准／已繳費／全部鎖定、名單頁的移除球員／確認名單／名單取消確認。
// 每顆：送出中只有按下的那顆轉圈（aria-busy），同類其他顆停用；送出中再按不會再送一次。

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { idleActions, screenEnv } from '../testing/screen-fixtures';
import CompetitionManagePage from './CompetitionManagePage';
import RosterPage from './RosterPage';

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') flatten(value as Record<string, unknown>, path, out);
    else out[path] = String(value);
  }
  return out;
}

const dict = {
  ...flatten(coreZh as unknown as Record<string, unknown>),
  ...flatten(cpZh as unknown as Record<string, unknown>, 'competitions'),
};

vi.mock('../rep-clubs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../rep-clubs')>();
  return { ...actual, loadMyRosterProfile: () => Promise.resolve({ birthday: null, lineDisplayName: null, displayName: null, role: null, stealth: false }) };
});

vi.mock('@/i18n/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/i18n/i18n')>();
  return {
    ...actual,
    useT: () => (key: string, params?: Record<string, unknown>) => {
      let text = dict[key] ?? key;
      for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
      return text;
    },
  };
});

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  _resetAppConfirmForTest();
  cleanup();
});

function mount(Page: ComponentType, env: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
        <AppConfirmHost />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

/** 可控制何時完成的寫入：回傳 spy 與放行函式。 */
function deferredAction<K extends keyof CpActions>(name: K) {
  let release: () => void = () => undefined;
  const spy = vi.fn(() => new Promise((resolve) => { release = () => resolve({}); }));
  const actions = { ...idleActions(), [name]: spy as unknown as CpActions[K] };
  return {
    actions,
    spy,
    release: async () => {
      await act(async () => { release(); });
    },
  };
}

describe('主辦管理頁：核准、已繳費、全部鎖定', () => {
  it('核准：送出中只有按下的那列轉圈，其他列停用；再按不會再送', async () => {
    const { actions, spy, release } = deferredAction('review');
    mount(CompetitionManagePage, screenEnv('host-pending', actions));
    const approves = screen.getAllByRole('button', { name: '核准' });
    expect(approves.length).toBeGreaterThan(1);
    fireEvent.click(approves[0]!);
    fireEvent.click(approves[0]!);
    await waitFor(() => expect(approves[0]!.getAttribute('aria-busy')).toBe('true'));
    expect(approves[0]!.querySelector('.ui-button__spinner')).not.toBeNull();
    expect(approves[1]!.getAttribute('aria-busy')).toBeNull();
    expect(approves[1]!.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(approves[1]!);
    expect(spy).toHaveBeenCalledTimes(1);
    await release();
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  });

  it('已繳費：送出中該開關 aria-busy 並停用，其他開關也停用；再按不會再送', async () => {
    const { actions, spy, release } = deferredAction('setPaymentStatus');
    mount(CompetitionManagePage, screenEnv('host-approved', actions));
    const switches = screen.getAllByRole('switch', { name: '標示已繳費' }) as HTMLButtonElement[];
    expect(switches.length).toBeGreaterThan(1);
    fireEvent.click(switches[1]!);
    fireEvent.click(switches[1]!);
    await waitFor(() => expect(switches[1]!.getAttribute('aria-busy')).toBe('true'));
    expect(switches[1]!.disabled).toBe(true);
    expect(switches[0]!.disabled).toBe(true);
    expect(switches[0]!.getAttribute('aria-busy')).toBeNull();
    fireEvent.click(switches[0]!);
    expect(spy).toHaveBeenCalledTimes(1);
    await release();
    await waitFor(() => expect(switches[1]!.getAttribute('aria-busy')).toBeNull());
  });

  it('全部鎖定：確認後送出中轉圈；再按不會再跳確認或再送', async () => {
    const { actions, spy, release } = deferredAction('lockRosters');
    mount(CompetitionManagePage, screenEnv('host-lock-ready', actions));
    const lockBtn = screen.getByRole('button', { name: '鎖定全部名單' });
    fireEvent.click(lockBtn);
    fireEvent.click(screen.getByRole('button', { name: '鎖定' }));
    await waitFor(() => expect(lockBtn.getAttribute('aria-busy')).toBe('true'));
    expect(lockBtn.querySelector('.ui-button__spinner')).not.toBeNull();
    fireEvent.click(lockBtn);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    await release();
  });
});

describe('名單頁：移除球員、確認名單', () => {
  it('移除別人：只有那列垃圾桶轉圈、其他垃圾桶停用；自己那列的退出鈕停用但不轉', async () => {
    const { actions, spy, release } = deferredAction('leaveRoster');
    mount(RosterPage, screenEnv('roster-rep-self', actions));
    const trashes = [...document.querySelectorAll<HTMLButtonElement>('[data-roster-row] .cps-iconbtn')]
      .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('移除'));
    expect(trashes.length).toBeGreaterThan(1);
    fireEvent.click(trashes[0]!);
    fireEvent.click(screen.getByRole('button', { name: '移除' }));
    await waitFor(() => expect(trashes[0]!.getAttribute('aria-busy')).toBe('true'));
    expect(trashes[0]!.querySelector('.busy-spinner--current')).not.toBeNull();
    expect(trashes[0]!.disabled).toBe(true);
    expect(trashes[1]!.disabled).toBe(true);
    expect(trashes[1]!.querySelector('.busy-spinner')).toBeNull();
    const leave = screen.getByRole('button', { name: '退出名單' });
    expect(leave.getAttribute('aria-busy')).toBeNull();
    expect(leave.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(trashes[1]!);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    await release();
  });

  it('確認名單：送出中轉圈；再按不會再送', async () => {
    const { actions, spy, release } = deferredAction('confirmRoster');
    mount(RosterPage, screenEnv('roster-ready', actions));
    const confirmBtn = screen.getByRole('button', { name: '確認名單' });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(confirmBtn.getAttribute('aria-busy')).toBe('true'));
    expect(confirmBtn.querySelector('.ui-button__spinner')).not.toBeNull();
    fireEvent.click(confirmBtn);
    expect(spy).toHaveBeenCalledTimes(1);
    await release();
    await waitFor(() => expect(confirmBtn.getAttribute('aria-busy')).toBeNull());
  });
});

describe('名單頁：名單取消確認（賽事回饋 ⑤）', () => {
  const CONFIRMED = '名單已確認';
  const UNCONFIRMED = '名單未確認';

  function tagText(): string {
    return document.querySelector('.cp3-roster-tags')?.textContent ?? '';
  }

  /** 按頁面上的「名單取消確認」→ 確認框（一般樣式）→ 按框裡同名的確定鈕。 */
  async function askAndConfirm(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: '名單取消確認' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent ?? '').toContain('名單會改回未確認，確定嗎？');
    const ok = [...dialog.querySelectorAll('button')].find((node) => (node.textContent ?? '').trim() === '名單取消確認');
    expect(ok).toBeDefined();
    // 一般確認（danger:false）：預設焦點在確定鈕；訊息含「取消」，沒明寫 danger:false 會被判成危險、焦點落在「取消」。
    await waitFor(() => expect(document.activeElement).toBe(ok));
    fireEvent.click(ok!);
  }

  it('成功：送出 cid／enId，標籤變未確認、按鈕換回主要鈕「確認名單」', async () => {
    const actions = idleActions();
    const spy = vi.fn(actions.unconfirmRoster);
    mount(RosterPage, screenEnv('roster-confirmed', { ...actions, unconfirmRoster: spy }));
    expect(tagText()).toContain(CONFIRMED);
    await askAndConfirm();
    await waitFor(() => expect(tagText()).toContain(UNCONFIRMED));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ cid: 'cup', enId: 'en_a' });
    expect(screen.queryByRole('button', { name: '名單取消確認' })).toBeNull();
    expect(screen.getByRole('button', { name: '確認名單' }).className).toContain('ui-button--primary');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('後端回 changed:false（原本就未確認）也算成功，畫面一樣變未確認、不出錯誤', async () => {
    const spy = vi.fn(async (input: { cid: string; enId: string }) => ({ cid: input.cid, enId: input.enId, rosterConfirmed: false as const, changed: false }));
    mount(RosterPage, screenEnv('roster-confirmed', { ...idleActions(), unconfirmRoster: spy }));
    await askAndConfirm();
    await waitFor(() => expect(tagText()).toContain(UNCONFIRMED));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('確認框按取消：不送出、維持已確認', async () => {
    const spy = vi.fn(idleActions().unconfirmRoster);
    mount(RosterPage, screenEnv('roster-confirmed', { ...idleActions(), unconfirmRoster: spy }));
    fireEvent.click(screen.getByRole('button', { name: '名單取消確認' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click([...dialog.querySelectorAll('button')].find((node) => (node.textContent ?? '').trim() === '取消')!);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(spy).not.toHaveBeenCalled();
    expect(tagText()).toContain(CONFIRMED);
  });

  it.each([
    ['ROSTERS_LOCKED', '名單已鎖定，不能再修改'],
    ['NOT_CLUB_REP', '只有俱樂部代表可以做這個操作'],
  ])('失敗（%s）：顯示錯誤文案、維持已確認、按鈕可再按', async (reason, text) => {
    const spy = vi.fn(async () => { throw new CpCallError(reason, {}); });
    mount(RosterPage, screenEnv('roster-confirmed', { ...idleActions(), unconfirmRoster: spy }));
    await askAndConfirm();
    await waitFor(() => expect(screen.getByRole('alert').textContent ?? '').toContain(text));
    expect(tagText()).toContain(CONFIRMED);
    const button = screen.getByRole('button', { name: '名單取消確認' });
    expect(button.getAttribute('aria-busy')).toBeNull();
    expect(button).toHaveProperty('disabled', false);
  });

  it('送出中轉圈；送出中再按不會再開框、也不會再送', async () => {
    const { actions, spy, release } = deferredAction('unconfirmRoster');
    mount(RosterPage, screenEnv('roster-confirmed', actions));
    await askAndConfirm();
    const button = screen.getByRole('button', { name: '名單取消確認' });
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
    expect(button.querySelector('.ui-button__spinner')).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    fireEvent.click(button);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    await release();
    await waitFor(() => expect(tagText()).toContain(UNCONFIRMED));
  });

  it('名單已鎖定：不出「名單取消確認」也不出「確認名單」，標籤「名單已鎖定」', () => {
    const env = screenEnv('roster-locked');
    env.bundle = { ...env.bundle!, entries: env.bundle!.entries.map((row) => ({ ...row, rosterConfirmed: true })) };
    mount(RosterPage, env);
    expect(screen.queryByRole('button', { name: '名單取消確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: '確認名單' })).toBeNull();
    expect(tagText()).toContain('名單已鎖定');
  });
});
