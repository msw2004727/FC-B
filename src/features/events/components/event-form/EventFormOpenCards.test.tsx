/** 私密活動、費用、社群連結三張卡（站長 12-30 移出進階功能）。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/preact';
import type { EventFormAddonState } from './form-types';
import { EventFormOpenCards } from './EventFormOpenCards';

afterEach(() => { cleanup(); });
beforeEach(() => { document.documentElement.lang = 'zh-TW'; });

function baseState(overrides: Partial<EventFormAddonState> = {}): EventFormAddonState {
  return {
    feeEnabled: false,
    fee: '0',
    teamOnly: false,
    teamOnlyTeamIds: [],
    genderRestrictionEnabled: false,
    allowedGender: '',
    privateEvent: false,
    teamSplitEnabled: false,
    teamSplitCount: 2,
    teamSplitColorIdx: [0, 1, 2, 3],
    teamSplitBalanceCap: true,
    teamSplitMode: 'random',
    teamSplitLockHours: 2,
    socialLinksEnabled: false,
    socialLinkInputs: [],
    earlyBirdEnabled: false,
    earlyBirdCost: '10',
    gpsEnabled: false,
    ...overrides,
  };
}

function renderCards(state: EventFormAddonState, allow = true) {
  const onPatch = vi.fn();
  const guardAddon = vi.fn((): boolean => allow);
  const onInfo = vi.fn();
  const result = render(<EventFormOpenCards state={state} onPatch={onPatch} guardAddon={guardAddon} onInfo={onInfo} />);
  return { ...result, onPatch, guardAddon, onInfo };
}

describe('EventFormOpenCards', () => {
  it('私密、費用並排在前，社群整列在後；各有標題、狀態、說明與 ?', () => {
    const { container, onInfo } = renderCards(baseState());
    const cards = [...container.querySelectorAll('.ce-open-card')];
    expect(cards.map(card => card.querySelector('label')?.textContent)).toEqual(['私密活動', '費用（元）', '社群連結']);
    expect(cards.map(card => card.querySelector('.ce-toggle-status')?.textContent)).toEqual(['關閉 — 所有人可見', '關閉 — 免費', '關閉']);
    expect(cards.map(card => card.querySelector('.ce-addon-desc')?.textContent)).toEqual([
      '開啟後僅限連結可見。', '開啟後填寫每人費用。', '可加入群組或粉專連結，最多 5 筆。',
    ]);
    expect(cards.map(card => card.classList.contains('ce-open-wide'))).toEqual([false, false, true]);
    for (const card of cards) fireEvent.click(card.querySelector('.edu-info-btn')!);
    expect(onInfo.mock.calls.map(([key]) => key)).toEqual(['private', 'fee', 'socialLinks']);
    expect(container.querySelector('details')).toBeNull();
  });

  it('關→開先問權限：不允許就不寫入且畫面拉回；允許才寫入；開→關不問', () => {
    const toggles: ReadonlyArray<{ id: string; patch: Partial<EventFormAddonState> }> = [
      { id: 'ce-fee-enabled', patch: { feeEnabled: true, fee: '0' } },
      { id: 'ce-private-event', patch: { privateEvent: true } },
      { id: 'ce-social-links-enabled', patch: { socialLinksEnabled: true, socialLinkInputs: [''] } },
    ];
    for (const { id, patch } of toggles) {
      const input = (root: Element) => root.querySelector<HTMLInputElement>(`#${id}`)!;
      const blocked = renderCards(baseState(), false);
      input(blocked.container).checked = true;
      fireEvent.change(input(blocked.container));
      expect(blocked.onPatch, id).not.toHaveBeenCalled();
      expect(input(blocked.container).checked, id).toBe(false);
      cleanup();

      const allowed = renderCards(baseState());
      fireEvent.change(input(allowed.container), { target: { checked: true } });
      expect(allowed.onPatch).toHaveBeenCalledWith(patch);
      cleanup();

      const on = renderCards(baseState(patch));
      fireEvent.change(input(on.container), { target: { checked: false } });
      expect(on.guardAddon).not.toHaveBeenCalled();
      expect(on.onPatch).toHaveBeenCalled();
      cleanup();
    }
  });

  it('社群連結最多 5 列，只剩一列時移除停用', () => {
    const five = renderCards(baseState({
      socialLinksEnabled: true,
      socialLinkInputs: ['a', 'b', 'c', 'd', 'e'],
    }));
    expect(five.container.querySelectorAll('.ce-social-link-row')).toHaveLength(5);
    const add = five.container.querySelector<HTMLButtonElement>('#ce-social-links-add');
    expect(add?.disabled).toBe(true);
    const removes = five.container.querySelectorAll<HTMLButtonElement>('.ce-social-link-remove');
    expect(removes).toHaveLength(5);
    removes.forEach((button) => {
      expect(button.disabled).toBe(false);
    });
    cleanup();

    const one = renderCards(baseState({
      socialLinksEnabled: true,
      socialLinkInputs: ['a'],
    }));
    const remove = one.container.querySelector<HTMLButtonElement>('.ce-social-link-remove');
    expect(remove?.disabled).toBe(true);
  });
});
