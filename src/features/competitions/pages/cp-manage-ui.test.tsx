// 抽屜「賽事管理」頁（站長 11-30 第 6 項，照活動管理）：分頁籤在記憶體篩、不重讀；管理員已下架另查；查看更多；線索清除；刪除走既有確認框。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';
import { hasCpManageHint, setCpManageHint } from '@/core/cp-manage-hint';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import { CpEnvProvider, type CpActor, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import type { ManageItem, ManageSource } from '../data/manage-list';
import type { CompetitionDoc } from '../data/types';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { adminActor, competition, hostActor, idleActions, NOW } from '../testing/screen-fixtures';
import CpManageListPage from './CpManageListPage';

const DAY = 86_400_000;
const recruit = { regOpenAt: NOW - DAY, regCloseAt: NOW + DAY, firstMatchAt: NOW + 3 * DAY, lastMatchAt: NOW + 9 * DAY };
const live = { regOpenAt: NOW - 9 * DAY, regCloseAt: NOW - 5 * DAY, firstMatchAt: NOW - DAY, lastMatchAt: NOW + 9 * DAY };

function row(id: string, partial: Partial<CompetitionDoc> = {}, via: ManageItem['via'] = 'host'): ManageItem {
  return { doc: competition({ id, name: id, hostType: 'personal', hostTeamId: null, ...recruit, ...partial }), via };
}

function source(pages: ManageItem[][], hidden?: ManageItem[]): ManageSource & { calls: string[] } {
  const calls: string[] = [];
  let at = 0;
  const page = () => {
    const items = pages[at] ?? [];
    at += 1;
    return { items, more: at < pages.length };
  };
  return {
    calls,
    first: vi.fn(async () => { calls.push('first'); at = 0; return page(); }),
    next: vi.fn(async () => { calls.push('next'); return page(); }),
    ...(hidden ? { firstHidden: vi.fn(async () => { calls.push('firstHidden'); return { items: hidden, more: false }; }) } : {}),
  };
}

function draw(actor: CpActor, src: ManageSource, moderate = vi.fn(async () => ({}))) {
  const value: CpInjectedEnv = {
    actor,
    repo: createFakeCpRepo(),
    actions: { ...idleActions(), moderate },
    now: NOW,
    manageSource: src,
  };
  render(
    <LocationProvider>
      <CpEnvProvider value={value}><CpManageListPage /></CpEnvProvider>
      <AppConfirmHost />
    </LocationProvider>,
  );
  return { moderate };
}

const card = (cid: string) => document.querySelector(`.msg-manage-card[data-cid="${cid}"]`) as HTMLElement | null;
const tab = (name: string) => screen.getByRole('button', { name });

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  _resetAppConfirmForTest();
  localStorage.clear();
});

describe('賽事管理頁（站長 11-30 第 6 項）', () => {
  it('主辦：標題、分頁籤、卡片；下架卡有紅字原因、不給報隊管理；切分頁籤只在記憶體篩，不重讀', async () => {
    const src = source([[
      row('rec'),
      row('run', live),
      row('gone', { hidden: true, hiddenReason: '內容不當', hiddenAt: NOW - DAY }),
    ]]);
    draw(hostActor, src);
    expect(await screen.findByRole('heading', { name: '賽事管理' })).toBeTruthy();
    await waitFor(() => expect(card('rec')).not.toBeNull());
    expect(['全部', '招募中', '進行中', '已結束', '已下架'].every((n) => tab(n))).toBe(true);
    const gone = card('gone')!;
    expect(gone.textContent).toContain('已下架');
    expect(gone.textContent).toContain('下架原因：內容不當');
    expect(within(gone).queryByRole('button', { name: '報隊管理' })).toBeNull();
    expect(within(card('rec')!).getByRole('button', { name: '報隊管理' })).toBeTruthy();
    // 主辦不是管理員：沒有恢復鈕
    expect(within(gone).queryByRole('button', { name: '恢復' })).toBeNull();

    fireEvent.click(tab('已下架'));
    await waitFor(() => expect(card('rec')).toBeNull());
    expect(card('gone')).not.toBeNull();
    fireEvent.click(tab('進行中'));
    await waitFor(() => expect(card('run')).not.toBeNull());
    expect(card('gone')).toBeNull();
    fireEvent.click(tab('已結束'));
    expect(await screen.findByText('此分類沒有賽事')).toBeTruthy();
    expect(src.calls).toEqual(['first']);
  });

  it('查看更多：顯示已讀筆數，按下讀下一頁並接在後面；讀完就不再出現', async () => {
    const src = source([[row('a1'), row('a2')], [row('b1')]]);
    draw(hostActor, src);
    expect(await screen.findByText('已顯示 2 / 2+')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '查看更多' }));
    await waitFor(() => expect(card('b1')).not.toBeNull());
    expect(card('a1')).not.toBeNull();
    expect(screen.queryByRole('button', { name: '查看更多' })).toBeNull();
    expect(src.calls).toEqual(['first', 'next']);
  });

  it('管理員：第一次切到已下架才另查一次；已下架卡有恢復鈕，恢復後從已下架移走', async () => {
    const hiddenRow = row('h1', { hidden: true, hiddenReason: '違規', hiddenAt: NOW }, 'admin');
    const src = source([[row('v1', {}, 'admin')]], [hiddenRow]);
    const { moderate } = draw(adminActor, src);
    await waitFor(() => expect(card('v1')).not.toBeNull());
    expect(src.calls).toEqual(['first']);
    fireEvent.click(tab('已下架'));
    await waitFor(() => expect(card('h1')).not.toBeNull());
    fireEvent.click(tab('全部'));
    fireEvent.click(tab('已下架'));
    expect(src.calls).toEqual(['first', 'firstHidden']);
    fireEvent.click(within(card('h1')!).getByRole('button', { name: '恢復' }));
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getAllByRole('button').at(-1)!);
    await waitFor(() => expect(moderate).toHaveBeenCalledWith({ cid: 'h1', hidden: false }));
    await waitFor(() => expect(card('h1')).toBeNull());
  });

  it('一般會員讀完一無所有：抽屜線索拿掉；有賽事則保留', async () => {
    setCpManageHint(hostActor.uid, true);
    draw(hostActor, source([[]]));
    expect(await screen.findByText('此分類沒有賽事')).toBeTruthy();
    expect(hasCpManageHint(hostActor.uid)).toBe(false);
    cleanup();
    setCpManageHint(hostActor.uid, true);
    draw(hostActor, source([[row('keep')]]));
    await waitFor(() => expect(card('keep')).not.toBeNull());
    expect(hasCpManageHint(hostActor.uid)).toBe(true);
  });

  it('讀到的根文件有讀取失敗（incomplete）時，一無所有也不清抽屜線索（審查 P3-3）', async () => {
    setCpManageHint(hostActor.uid, true);
    const src: ManageSource = {
      first: async () => ({ items: [], more: false, incomplete: true }),
      next: async () => ({ items: [], more: false }),
    };
    draw(hostActor, src);
    expect(await screen.findByText('此分類沒有賽事')).toBeTruthy();
    expect(hasCpManageHint(hostActor.uid)).toBe(true);
  });

  it('管理員已下架讀取失敗：顯示讀取失敗與重試（不是「此分類沒有賽事」），重試再查一次（審查 P3-1）', async () => {
    let fail = true;
    const calls: string[] = [];
    const src: ManageSource = {
      first: async () => ({ items: [row('v1', {}, 'admin')], more: false }),
      next: async () => ({ items: [], more: false }),
      firstHidden: async () => {
        calls.push('firstHidden');
        if (fail) throw new Error('unavailable');
        return { items: [row('h1', { hidden: true, hiddenAt: NOW }, 'admin')], more: false };
      },
    };
    draw(adminActor, src);
    await waitFor(() => expect(card('v1')).not.toBeNull());
    fireEvent.click(tab('已下架'));
    expect(await screen.findByText('讀取失敗')).toBeTruthy();
    expect(screen.queryByText('此分類沒有賽事')).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(card('h1')).not.toBeNull());
    expect(calls).toEqual(['firstHidden', 'firstHidden']);
  });

  it('讀取失敗：顯示讀取失敗與重試，不顯示錯誤原文；重試再讀第一頁', async () => {
    let fail = true;
    const src: ManageSource = {
      first: vi.fn(async () => {
        if (fail) throw new Error('permission-denied secret');
        return { items: [row('ok')], more: false };
      }),
      next: vi.fn(async () => ({ items: [], more: false })),
    };
    draw(hostActor, src);
    expect(await screen.findByText('讀取失敗')).toBeTruthy();
    expect(document.body.textContent).not.toContain('secret');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(card('ok')).not.toBeNull());
  });

  it('刪除：主辦可刪的卡有刪除鈕，先問一次再開既有的刪除確認框', async () => {
    draw(hostActor, source([[row('del_me')]]));
    await waitFor(() => expect(card('del_me')).not.toBeNull());
    fireEvent.click(within(card('del_me')!).getByRole('button', { name: '刪除' }));
    const ask = await screen.findByRole('alertdialog');
    expect(ask.textContent).toContain('要刪除「del_me」嗎？');
    fireEvent.click(within(ask).getAllByRole('button').at(-1)!);
    expect(await screen.findByRole('checkbox', { name: '我了解刪除後無法復原' })).toBeTruthy();
  });

  it('按鈕用賽事頁的 Button（重設計第 3 批）：刪除獨自一組、不跟查看／報隊管理同組；不再用舊站小鈕', async () => {
    draw(hostActor, source([[row('del_me')]]));
    await waitFor(() => expect(card('del_me')).not.toBeNull());
    const c = card('del_me')!;
    const view = within(c).getByRole('button', { name: '查看' });
    const manage = within(c).getByRole('button', { name: '報隊管理' });
    const del = within(c).getByRole('button', { name: '刪除' });
    expect([view, manage, del].every((b) => b.classList.contains('ui-button'))).toBe(true);
    expect(del.classList.contains('ui-button--danger')).toBe(true);
    expect(view.parentElement).toBe(manage.parentElement);
    expect(del.parentElement).not.toBe(view.parentElement);
    expect(document.querySelector('#page-cp-manage .outline-btn, #page-cp-manage .primary-btn')).toBeNull();
    expect(document.querySelector('#page-cp-manage')?.classList.contains('cph-flat')).toBe(true);
  });
});
