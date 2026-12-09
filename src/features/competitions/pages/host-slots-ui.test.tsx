// 賽程管理籤位區（站長 12-09）：點籤位換已核准隊伍（鎖定前 assignSlot、鎖定後 swapSlots）、隨機抽籤要勾選才送。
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

const cells = () => [...document.querySelectorAll<HTMLButtonElement>('[data-slot-board] .cph-sg button.cph-slot')];
const cellText = () => cells().map((node) => node.textContent);
const sheetRow = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-slot-sheet] button.cph-slot')].find((node) => node.textContent?.includes(name))!;
const shuffleBtn = () => within(document.querySelector('[data-slot-board]') as HTMLElement).queryByRole('button', { name: '隨機抽籤' });

/** 鎖定前：成人組 6 籤位，海風隊 1、山貓隊 3、銀河隊 4，其餘 3 隊未指定；preSlotsVer 2。 */
const preEnv = (actions: CpActions = idleActions()) => screenEnv('real-host-slots-pre', actions);
/** 鎖定後：已補位（籤位 n＝第 n 隊），第 1 場（籤位 1 對 2）已確認；schedule.version 3。 */
const drawnEnv = (actions: CpActions = idleActions()) => screenEnv('real-host-slots-drawn', actions);

describe('鎖定前（預貼籤位）', () => {
  it('籤位表照 preSlots 畫，空位寫「未指定」；隨機抽籤鈕在', () => {
    draw(preEnv());
    expect(cellText()).toEqual(['1海風隊', '2未指定', '3山貓隊', '4銀河隊', '5未指定', '6未指定']);
    expect(cells()[1]!.getAttribute('aria-label')).toBe('籤位 2 未指定');
    expect(shuffleBtn()).toBeTruthy();
  });

  it('點空籤位、選未指定的隊：不跳確認直接送 assignSlot，籤位表就地更新', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '1': 'en_s1', '2': 'en_s4', '3': 'en_s2', '4': 'en_s3' }, ver: 3 }));
    draw(preEnv({ ...idleActions(), assignSlot }));
    fireEvent.click(cells()[1]!);
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click(sheetRow('晨光隊'));
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_s4', slot: 2, ver: 2 }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(cellText()[1]).toBe('2晨光隊'));
  });

  it('點有隊的籤位、選另一支有籤位的隊：跳對調確認，取消不送、確認才送', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '1': 'en_s3', '3': 'en_s2', '4': 'en_s1' }, ver: 3 }));
    draw(preEnv({ ...idleActions(), assignSlot }));
    fireEvent.click(cells()[0]!);
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click(sheetRow('銀河隊'));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('對調籤位 4（銀河隊）');
    fireEvent.click(document.getElementById('app-confirm-cancel')!);
    expect(assignSlot).not.toHaveBeenCalled();
    fireEvent.click(sheetRow('銀河隊'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '確認對調' }));
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_s3', slot: 1, ver: 2 }));
    await waitFor(() => expect(cellText().slice(0, 4)).toEqual(['1銀河隊', '2未指定', '3山貓隊', '4海風隊']));
  });

  it('點有隊的籤位、選未指定的隊：確認框寫原本那隊會變未指定；「清空這個籤位」送原本那隊 slot null', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '3': 'en_s2', '4': 'en_s3' }, ver: 3 }));
    draw(preEnv({ ...idleActions(), assignSlot }));
    fireEvent.click(cells()[0]!);
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click(sheetRow('青鳥隊'));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('會變成未指定');
    fireEvent.click(document.getElementById('app-confirm-cancel')!);
    fireEvent.click(sheetRow('清空這個籤位'));
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_s1', slot: null, ver: 2 }));
    await waitFor(() => expect(cellText()[0]).toBe('1未指定'));
  });

  it('隨機抽籤：沒勾「我了解」時確認鈕停用；勾了才送 shuffleSlots（ver＝preSlotsVer），籤位表換成回傳結果', async () => {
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
    await waitFor(() => expect(cellText()).toEqual(['1青鳥隊', '2山貓隊', '3赤焰隊', '4海風隊', '5銀河隊', '6晨光隊']));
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
    await waitFor(() => expect(cellText()).toEqual(['1海風隊', '2未指定', '3山貓隊', '4銀河隊', '5未指定', '6未指定']));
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
    await waitFor(() => expect(cellText()).toEqual(['1赤焰隊', '2青鳥隊', '3晨光隊', '4銀河隊', '5山貓隊', '6海風隊']));
    // 第 1 場籤位 1 對 2 → 赤焰 vs 青鳥
    const row = [...document.querySelectorAll('.cp3-m')].find((node) => node.textContent?.includes('09:00'))!;
    expect(row.textContent).toContain('赤焰隊');
    expect(row.textContent).toContain('青鳥隊');
  });

  it('有結果的籤位 1、2 停用；本組有結果時不給隨機抽籤', () => {
    draw(drawnEnv());
    expect(cells().map((node) => node.disabled)).toEqual([true, true, false, false, false, false]);
    expect(shuffleBtn()).toBeNull();
  });

  it('點籤位 3、選籤位 6 的隊：確認後送 swapSlots（version＝schedule.version），場次隊名跟著換', async () => {
    const swapSlots = vi.fn(async () => ({ dvId: 'dv_adult', version: 4 }));
    draw(drawnEnv({ ...idleActions(), swapSlots }));
    fireEvent.click(cells()[2]!);
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    // 有結果的籤位的隊（海風隊、山貓隊）在清單裡也不能選
    expect(sheetRow('海風隊').disabled).toBe(true);
    fireEvent.click(sheetRow('赤焰隊'));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('兩隊的場次互換');
    fireEvent.click(within(dlg).getByRole('button', { name: '確認對調' }));
    await waitFor(() => expect(swapSlots).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', slotA: 3, slotB: 6, version: 3 }));
    await waitFor(() => expect(cellText()[2]).toBe('3赤焰隊'));
    expect(cellText()[5]).toBe('6銀河隊');
    // 第 2 場原本籤位 3 對 4（銀河 vs 晨光）→ 赤焰 vs 晨光
    const row = [...document.querySelectorAll('.cp3-m')].find((node) => node.textContent?.includes('10:00'))!;
    expect(row.textContent).toContain('赤焰隊');
    expect(row.textContent).not.toContain('銀河隊');
  });
});
