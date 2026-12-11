// 預貼籤位（計畫書 cp-slot-preassign §2.2、§4）：報隊管理頁的籤位標籤、底部籤位清單、
// 取消核准／取消拒絕（cpEntry assignSlot／revertReview）。資料層簽章以規格 §7 為準。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ComponentType } from 'preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import { CpEnvProvider, type CpBundle, type CpInjectedEnv } from '../env';
import { taipeiMs } from '../format';
import { loadCompetitionsDict } from '../i18n';
import {
  competition, idleActions, lockReadyBundle, screenEnv,
} from '../testing/screen-fixtures';
import CompetitionManagePage from './CompetitionManagePage';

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

/** 成人組 4 隊上限、2 隊已核准；預設 en_c 佔籤位 1、en_d 未指定；U12 兩隊已核准。 */
function slotBundle(over: Partial<{ adultPreSlots: Record<string, string>; adultVer: number }> = {}): CpBundle {
  const b = lockReadyBundle();
  return {
    ...b,
    divisions: b.divisions.map((row) => row.dvId === 'dv_adult'
      ? {
        ...row,
        maxTeams: 4,
        approvedCount: 2,
        preSlots: over.adultPreSlots ?? { '1': 'en_c' },
        preSlotsVer: over.adultVer ?? 1,
      }
      : row),
  };
}

function envWith(over: Partial<CpInjectedEnv> = {}, actions: CpActions = idleActions()): CpInjectedEnv {
  const base = screenEnv('host-lock-ready', actions);
  return { ...base, bundle: slotBundle(), ...over };
}

function cardOf(name: string): HTMLElement {
  const el = [...document.querySelectorAll('.cph-team')]
    .find((node) => node.textContent?.includes(name));
  if (!el) throw new Error(`card not found: ${name}`);
  return el as HTMLElement;
}

function withTab(env: CpInjectedEnv, tab: 'pending' | 'approved' | 'rejected'): CpInjectedEnv {
  return { ...env, preview: { ...(env.preview ?? {}), manageTab: tab } as never };
}

describe('預貼籤位：標籤與底部清單', () => {
  it('已核准卡片：有籤位的顯示「籤位 1」、沒有的顯示「未指定籤位」', () => {
    draw(envWith(), CompetitionManagePage);
    const cTag = within(cardOf('示範隊C')).getByRole('button', { name: '籤位 1' });
    expect(cTag).toBeTruthy();
    const dTag = within(cardOf('示範隊D')).getByRole('button', { name: '未指定籤位' });
    expect(dTag).toBeTruthy();
  });

  it('點未指定籤位開清單：列出籤位 1..上限與「不指定」，佔用位顯示隊名，自己那列 aria-pressed=true', async () => {
    draw(envWith(), CompetitionManagePage);
    fireEvent.click(within(cardOf('示範隊D')).getByRole('button', { name: '未指定籤位' }));
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    const sheet = document.querySelector('[data-slot-sheet]') as HTMLElement;
    expect(sheet.textContent).toContain('籤位 1');
    expect(sheet.textContent).toContain('籤位 2');
    expect(sheet.textContent).toContain('籤位 3');
    expect(sheet.textContent).toContain('籤位 4');
    expect(sheet.textContent).toContain('不指定');
    expect(sheet.textContent).toContain('示範隊C');
    const slotBtns = sheet.querySelectorAll('button.cph-slot');
    expect(slotBtns[slotBtns.length - 1]!.getAttribute('aria-pressed')).toBe('true');
  });

  it('選空籤位：直接呼叫 assignSlot（帶 ver），成功後標籤變籤位 N、清單關閉', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '1': 'en_c', '2': 'en_d' }, ver: 2 }));
    draw(envWith({}, { ...idleActions(), assignSlot: assignSlot as never }), CompetitionManagePage);
    fireEvent.click(within(cardOf('示範隊D')).getByRole('button', { name: '未指定籤位' }));
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    const sheet = document.querySelector('[data-slot-sheet]') as HTMLElement;
    fireEvent.click(sheet.querySelectorAll('button.cph-slot')[1] as HTMLElement);
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_d', slot: 2, ver: 1 }));
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeNull());
    expect(within(cardOf('示範隊D')).getByRole('button', { name: '籤位 2' })).toBeTruthy();
  });

  it('自己已有籤位、選別隊籤位：跳「對調籤位」確認框，確認後才送；取消不送', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '1': 'en_d', '2': 'en_c' }, ver: 2 }));
    draw(envWith({ bundle: slotBundle({ adultPreSlots: { '1': 'en_c', '2': 'en_d' } }) }, { ...idleActions(), assignSlot: assignSlot as never }), CompetitionManagePage);
    fireEvent.click(within(cardOf('示範隊C')).getByRole('button', { name: '籤位 1' }));
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click((document.querySelector('[data-slot-sheet]') as HTMLElement).querySelectorAll('button.cph-slot')[1] as HTMLElement);
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('對調籤位');
    fireEvent.click(document.getElementById('app-confirm-cancel')!);
    expect(assignSlot).not.toHaveBeenCalled();
    fireEvent.click((document.querySelector('[data-slot-sheet]') as HTMLElement).querySelectorAll('button.cph-slot')[1] as HTMLElement);
    const dlg2 = await screen.findByRole('alertdialog');
    fireEvent.click(within(dlg2).getByRole('button', { name: '確認對調' }));
    await waitFor(() => expect(assignSlot).toHaveBeenCalledTimes(1));
  });

  it('自己沒籤位、選別隊籤位：確認框文字含「會變成未指定」，按「確認更換」才送', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '1': 'en_d' }, ver: 2 }));
    draw(envWith({}, { ...idleActions(), assignSlot: assignSlot as never }), CompetitionManagePage);
    fireEvent.click(within(cardOf('示範隊D')).getByRole('button', { name: '未指定籤位' }));
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click((document.querySelector('[data-slot-sheet]') as HTMLElement).querySelectorAll('button.cph-slot')[0] as HTMLElement);
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('會變成未指定');
    fireEvent.click(within(dlg).getByRole('button', { name: '確認更換' }));
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_d', slot: 1, ver: 1 }));
  });

  it('選「不指定」：不跳確認框，直接送 slot null', async () => {
    const assignSlot = vi.fn(async () => ({ dvId: 'dv_adult', preSlots: { '1': 'en_c' }, ver: 2 }));
    draw(envWith({ bundle: slotBundle({ adultPreSlots: { '1': 'en_c', '2': 'en_d' } }) }, { ...idleActions(), assignSlot: assignSlot as never }), CompetitionManagePage);
    fireEvent.click(within(cardOf('示範隊D')).getByRole('button', { name: '籤位 2' }));
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    const slotBtns = (document.querySelector('[data-slot-sheet]') as HTMLElement).querySelectorAll('button.cph-slot');
    fireEvent.click(slotBtns[slotBtns.length - 1] as HTMLElement);
    await waitFor(() => expect(assignSlot).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', enId: 'en_d', slot: null, ver: 1 }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('assignSlot 回 PRESLOT_CHANGED：顯示「已更新，請再選一次」並重讀組別', async () => {
    const assignSlot = vi.fn().mockRejectedValueOnce(new CpCallError('PRESLOT_CHANGED', { ver: 3 }));
    const base = envWith({}, { ...idleActions(), assignSlot: assignSlot as never });
    const listDivisions = vi.spyOn(base.repo, 'listDivisions');
    draw(base, CompetitionManagePage);
    fireEvent.click(within(cardOf('示範隊D')).getByRole('button', { name: '未指定籤位' }));
    await waitFor(() => expect(document.querySelector('[data-slot-sheet]')).toBeTruthy());
    fireEvent.click((document.querySelector('[data-slot-sheet]') as HTMLElement).querySelectorAll('button.cph-slot')[1] as HTMLElement);
    await waitFor(() => expect(assignSlot).toHaveBeenCalled());
    await waitFor(() => expect(listDivisions).toHaveBeenCalledWith('cup'));
    expect((await screen.findByRole('alert')).textContent).toContain('已更新');
  });
});

describe('預貼籤位：鎖定後與開賽後', () => {
  it('已鎖定：沒有可點籤位標籤；有 drawSlots 的組顯示唯讀「籤位 N」；沒有取消鈕', () => {
    const base = envWith();
    const lockedBundle: CpBundle = {
      ...base.bundle!,
      competition: competition({ rostersLockedAt: LOCKED_AT }),
      divisions: base.bundle!.divisions.map((row) => row.dvId === 'dv_adult'
        ? { ...row, slotMode: true, slotDrawn: true, drawSlots: ['en_d', 'en_c'] }
        : row),
    };
    draw({ ...base, bundle: lockedBundle }, CompetitionManagePage);
    expect(document.querySelectorAll('button.cph-pslot').length).toBe(0);
    expect(screen.queryByRole('button', { name: /取消核准/ })).toBeNull();
    // en_c 在 drawSlots 位置 2（索引 1）→ 唯讀顯示「籤位 2」
    expect(cardOf('示範隊C').textContent).toContain('籤位 2');
  });

  it('已開賽：沒有籤位標籤、沒有取消鈕', () => {
    const base = envWith();
    const started = base.bundle!.competition!.firstMatchAt + 60_000;
    draw({ ...base, now: started }, CompetitionManagePage);
    expect(document.querySelectorAll('button.cph-pslot').length).toBe(0);
    expect(screen.queryByRole('button', { name: /取消核准/ })).toBeNull();
  });
});

describe('取消核准／取消拒絕', () => {
  it('取消核准（有籤位）：確認框寫「將被釋出」，確定後呼叫 revertReview 並移出已核准', async () => {
    const revertReview = vi.fn(async () => ({ cid: 'cup', enId: 'en_c', dvId: 'dv_adult', status: 'pending', from: 'approved', releasedSlot: 1 }));
    draw(envWith({}, { ...idleActions(), revertReview: revertReview as never }), CompetitionManagePage);
    // 隊卡緊湊化（站長 12-09）：取消核准收進右上 ⋮
    fireEvent.click(within(cardOf('示範隊C')).getByRole('button', { name: '更多：取消核准・示範隊C' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '取消核准' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('將被釋出');
    expect(within(dlg).getByRole('button', { name: '退回待審' })).toBeTruthy();
    expect(document.getElementById('app-confirm-cancel')).toBeTruthy();
    expect(document.documentElement.classList.contains('cp-danger-confirm')).toBe(true);
    fireEvent.click(within(dlg).getByRole('button', { name: '退回待審' }));
    await waitFor(() => expect(revertReview).toHaveBeenCalledWith({ cid: 'cup', enId: 'en_c' }));
    await waitFor(() => {
      // 分頁面板都掛在 DOM：退回待審後卡片改到待審面板，不再有「取消核准」鈕與籤位標籤
      const cards = [...document.querySelectorAll('.cph-team')].filter((el) => el.textContent?.includes('示範隊C'));
      expect(cards.some((el) => el.textContent?.includes('取消核准') || el.querySelector('button.cph-pslot'))).toBe(false);
    });
  });

  it('取消拒絕：確認框寫「需要重新登錄」，確定後呼叫 revertReview', async () => {
    const revertReview = vi.fn(async () => ({ cid: 'cup', enId: 'en_f', dvId: 'dv_adult', status: 'pending', from: 'rejected' }));
    const base = withTab(envWith({}, { ...idleActions(), revertReview: revertReview as never }), 'rejected');
    draw(base, CompetitionManagePage);
    fireEvent.click(within(cardOf('示範隊F')).getByRole('button', { name: '取消拒絕' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('需要重新登錄');
    expect(document.documentElement.classList.contains('cp-danger-confirm')).toBe(true);
    fireEvent.click(within(dlg).getByRole('button', { name: '退回待審' }));
    await waitFor(() => expect(revertReview).toHaveBeenCalledWith({ cid: 'cup', enId: 'en_f' }));
  });
});
