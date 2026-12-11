// 賽程管理籤位區（站長 12-09）：在場次列點籤位換已核准隊伍（鎖定前 assignSlot、鎖定後 swapSlots）、隨機抽籤要勾選才送；
// 籤位表收成一列摘要＋明細（第二輪）。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import { idleActions, screenEnv } from '../testing/screen-fixtures';
import HostMatchesPage from './HostMatchesPage';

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

function draw(env: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <HostMatchesPage />
      </CpEnvProvider>
      <AppConfirmHost />
    </LocationProvider>,
  );
}

/** 籤位摘要的明細（預設收合）：展開後回傳 1..N 籤位的隊名（空籤位寫「空籤位」）。 */
function slotNames(): string[] {
  const board = document.querySelector('[data-slot-board]') as HTMLElement;
  if (!document.querySelector('[data-slot-list]')) fireEvent.click(within(board).getByRole('button', { name: '明細' }));
  return [...document.querySelectorAll('[data-slot-list] li')].filter((li) => /^\d/.test(li.textContent ?? '')).map((li) => li.querySelector('span')!.textContent ?? '');
}
/** 場次列裡籤位 n 那一邊（可點的才有；同一籤位多場時取第一場）。 */
const sideOf = (n: number) => [...document.querySelectorAll<HTMLButtonElement>('.cph-mg button.cph-side')]
  .find((node) => new RegExp(`^籤位 ${n}( |$)`).test(node.getAttribute('aria-label') ?? node.textContent ?? ''));
const sheetRow = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-slot-sheet] button.cph-slot')].find((node) => node.textContent?.includes(name))!;
const shuffleBtn = () => screen.queryByRole('button', { name: '隨機抽籤' });
const rowAt = (clock: string) => [...document.querySelectorAll('.cp3-m')].find((node) => node.textContent?.includes(clock))!;

/** 鎖定前：成人組 6 籤位，海風隊 1、山貓隊 3、銀河隊 4，其餘 3 隊未指定；preSlotsVer 2。 */
const preEnv = (actions: CpActions = idleActions()) => screenEnv('real-host-slots-pre', actions);
/** 鎖定後：已補位（籤位 n＝第 n 隊），第 1 場（籤位 1 對 2）已確認；schedule.version 3。 */
const drawnEnv = (actions: CpActions = idleActions()) => screenEnv('real-host-slots-drawn', actions);

describe('鎖定前（預貼籤位）', () => {
  it('籤位摘要一列＋明細（預設收合）：明細照 preSlots 列隊名、場數與首末場、未排隊伍；隨機抽籤與「調整賽程」同一列', () => {
    draw(preEnv());
    const board = document.querySelector('[data-slot-board]') as HTMLElement;
    expect(within(board).getByRole('heading').textContent).toBe('籤位 3／6・未排 3 隊');
    expect(document.querySelector('[data-slot-list]')).toBeNull();
    expect(slotNames()).toEqual(['海風隊', '空籤位', '山貓隊', '銀河隊', '空籤位', '空籤位']);
    const list = document.querySelector('[data-slot-list]')!;
    expect(list.querySelector('li')!.textContent).toBe('1海風隊2 場・09:00–12:00');
    expect(list.textContent).toContain('未排：晨光隊、青鳥隊、赤焰隊');
    // 只有一組：隨機抽籤不在籤位摘要那列，而在「調整賽程」同一列
    expect(within(board).queryByRole('button', { name: '隨機抽籤' })).toBeNull();
    expect(shuffleBtn()!.parentElement!.textContent).toContain('調整賽程');
  });

  it('場次列直接帶入已排隊名（淡色虛線、可點）；空籤位寫「籤位 N」也可點', () => {
    draw(preEnv());
    const first = rowAt('09:00');
    const sides = [...first.querySelectorAll<HTMLButtonElement>('button.cph-side')];
    expect(sides.map((node) => node.textContent)).toEqual(['海風隊', '籤位 2']);
    expect(sides[0]!.getAttribute('aria-label')).toBe('籤位 1 海風隊');
    expect(sides[0]!.hasAttribute('data-none')).toBe(false);
    expect(sides[1]!.hasAttribute('data-none')).toBe(true);
  });

  it('點空籤位、選未指定的隊：不跳確認直接送 assignSlot，籤位表就地更新', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '1': 'en_s1', '2': 'en_s4', '3': 'en_s2', '4': 'en_s3' }, ver: 3 }));
    draw(preEnv({ ...idleActions(), assignSlot }));
    fireEvent.click(sideOf(2)!);
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click(sheetRow('晨光隊'));
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_s4', slot: 2, ver: 2 }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(sideOf(2)?.textContent).toBe('晨光隊'));
    expect(slotNames()[1]).toBe('晨光隊');
  });

  it('點有隊的籤位、選另一支有籤位的隊：跳對調確認，取消不送、確認才送', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '1': 'en_s3', '3': 'en_s2', '4': 'en_s1' }, ver: 3 }));
    draw(preEnv({ ...idleActions(), assignSlot }));
    fireEvent.click(sideOf(1)!);
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click(sheetRow('銀河隊'));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('對調籤位 4（銀河隊）');
    fireEvent.click(document.getElementById('app-confirm-cancel')!);
    expect(assignSlot).not.toHaveBeenCalled();
    fireEvent.click(sheetRow('銀河隊'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '確認對調' }));
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_s3', slot: 1, ver: 2 }));
    await waitFor(() => expect(sideOf(1)?.textContent).toBe('銀河隊'));
    expect(slotNames().slice(0, 4)).toEqual(['銀河隊', '空籤位', '山貓隊', '海風隊']);
  });

  it('點有隊的籤位、選未指定的隊：確認框寫原本那隊會變未指定；「清空這個籤位」送原本那隊 slot null', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '3': 'en_s2', '4': 'en_s3' }, ver: 3 }));
    draw(preEnv({ ...idleActions(), assignSlot }));
    fireEvent.click(sideOf(1)!);
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click(sheetRow('青鳥隊'));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('會變成未指定');
    fireEvent.click(document.getElementById('app-confirm-cancel')!);
    fireEvent.click(sheetRow('清空這個籤位'));
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_s1', slot: null, ver: 2 }));
    await waitFor(() => expect(sideOf(1)?.textContent).toBe('籤位 1'));
    expect(slotNames()[0]).toBe('空籤位');
  });

  it('隨機抽籤：沒勾「我了解」時確認鈕停用；勾了才送 shuffleSlots（ver＝preSlotsVer），籤位與場次換成回傳結果', async () => {
    const next = { '1': 'en_s5', '2': 'en_s2', '3': 'en_s6', '4': 'en_s1', '5': 'en_s3', '6': 'en_s4' };
    const shuffleSlots = vi.fn(async () => ({ dvId: 'dv_adult', phase: 'pre' as const, preSlots: next, ver: 3 }));
    draw(preEnv({ ...idleActions(), shuffleSlots }));
    fireEvent.click(shuffleBtn()!);
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain('會將成人組的籤位重新隨機安排');
    expect(dlg.textContent).not.toContain('已排場次的對戰隊伍會跟著換');
    const ok = within(dlg).getByRole('button', { name: '確認抽籤' }) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    fireEvent.click(ok);
    expect(shuffleSlots).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('checkbox', { name: '我了解，重新安排全部籤位' }));
    await waitFor(() => expect(ok.disabled).toBe(false));
    fireEvent.click(ok);
    await waitFor(() => expect(shuffleSlots).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', phase: 'pre', ver: 2 }));
    await waitFor(() => expect(sideOf(1)?.textContent).toBe('青鳥隊'));
    expect(slotNames()).toEqual(['青鳥隊', '山貓隊', '赤焰隊', '海風隊', '銀河隊', '晨光隊']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('隨機抽籤被擋（PRESLOT_CHANGED）：確認框留著並寫原因，並重讀賽事、組別、場次（Opus 審 P2-2）', async () => {
    const shuffleSlots = vi.fn(async () => { throw new CpCallError('PRESLOT_CHANGED', { ver: 5 }); });
    const env = preEnv({ ...idleActions(), shuffleSlots });
    const reread = vi.spyOn(env.repo, 'listDivisions');
    draw(env);
    fireEvent.click(shuffleBtn()!);
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(dlg).getByRole('checkbox'));
    fireEvent.click(within(dlg).getByRole('button', { name: '確認抽籤' }));
    await waitFor(() => expect(within(dlg).getByRole('alert').textContent).toContain('籤位剛被其他主辦改過'));
    await waitFor(() => expect(reread).toHaveBeenCalledWith('cup'));
  });

  it('隊徽清單沒涵蓋這組全部核准隊（上限 32）：先不畫籤位表，補讀本組核准隊後才畫（Opus 審 P2-3）', async () => {
    const env = preEnv();
    const full = env.bundle!.entries;
    let release: (rows: typeof full) => void = () => undefined;
    const fetch = vi.spyOn(env.repo, 'listApprovedInDivision').mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    draw({ ...env, bundle: { ...env.bundle!, entries: full.slice(0, 2) } });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('cup', 'dv_adult'));
    expect(document.querySelector('[data-slot-board]')).toBeNull();
    release(full);
    await waitFor(() => expect(document.querySelector('[data-slot-board]')).toBeTruthy());
    expect(slotNames()).toEqual(['海風隊', '空籤位', '山貓隊', '銀河隊', '空籤位', '空籤位']);
  });
});

describe('鎖定後（已補位）', () => {
  it('本組沒有結果：隨機抽籤送 phase drawn、ver＝schedule.version，確認框多一句場次會跟著換；場次隊名照回傳換', async () => {
    const shuffleSlots = vi.fn(async () => ({ dvId: 'dv_adult', phase: 'drawn' as const, slots: ['en_s6', 'en_s5', 'en_s4', 'en_s3', 'en_s2', 'en_s1'], ver: 4 }));
    const env = drawnEnv({ ...idleActions(), shuffleSlots });
    draw({ ...env, matches: env.matches!.map((m) => ({ ...m, status: 'scheduled' as const, score: { home: 0, away: 0 } })) });
    fireEvent.click(shuffleBtn()!);
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain('已排場次的對戰隊伍會跟著換');
    fireEvent.click(within(dlg).getByRole('checkbox'));
    fireEvent.click(within(dlg).getByRole('button', { name: '確認抽籤' }));
    await waitFor(() => expect(shuffleSlots).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', phase: 'drawn', ver: 3 }));
    await waitFor(() => expect(slotNames()).toEqual(['赤焰隊', '青鳥隊', '晨光隊', '銀河隊', '山貓隊', '海風隊']));
    // 第 1 場籤位 1 對 2 → 赤焰 vs 青鳥
    const row = rowAt('09:00');
    expect(row.textContent).toContain('赤焰隊');
    expect(row.textContent).toContain('青鳥隊');
  });

  it('有結果的籤位 1、2 在場次列是正式隊名（不可點）；其餘未賽籤位淡色虛線可點；本組有結果時不給隨機抽籤', () => {
    draw(drawnEnv());
    expect([1, 2, 3, 4, 5, 6].map((n) => sideOf(n) != null)).toEqual([false, false, true, true, true, true]);
    // 已確認的第 1 場：兩隊都是正式隊名＋比分，沒有可點的籤位
    const done = rowAt('09:00');
    expect(done.querySelector('button.cph-side')).toBeNull();
    expect(done.textContent).toContain('2：1');
    // 第 4 場（籤位 1 對 3）：籤位 1 已鎖住寫正式隊名，籤位 3 仍可換
    expect([...rowAt('12:00').querySelectorAll('button.cph-side')].map((node) => node.textContent)).toEqual(['銀河隊']);
    expect(document.querySelector('[data-slot-board] h4')!.textContent).toBe('籤位 6／6・已抽定');
    expect(shuffleBtn()).toBeNull();
  });

  it('點籤位 3、選籤位 6 的隊：確認後送 swapSlots（version＝schedule.version），場次隊名跟著換', async () => {
    const swapSlots = vi.fn(async () => ({ dvId: 'dv_adult', version: 4 }));
    draw(drawnEnv({ ...idleActions(), swapSlots }));
    fireEvent.click(sideOf(3)!);
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    // 有結果的籤位的隊（海風隊、山貓隊）在清單裡也不能選
    expect(sheetRow('海風隊').disabled).toBe(true);
    fireEvent.click(sheetRow('赤焰隊'));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('兩隊的場次互換');
    fireEvent.click(within(dlg).getByRole('button', { name: '確認對調' }));
    await waitFor(() => expect(swapSlots).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', slotA: 3, slotB: 6, version: 3 }));
    await waitFor(() => expect(sideOf(3)?.textContent).toBe('赤焰隊'));
    expect(slotNames()[5]).toBe('銀河隊');
    // 第 2 場原本籤位 3 對 4（銀河 vs 晨光）→ 赤焰 vs 晨光
    const row = rowAt('10:00');
    expect(row.textContent).toContain('赤焰隊');
    expect(row.textContent).not.toContain('銀河隊');
  });
});
