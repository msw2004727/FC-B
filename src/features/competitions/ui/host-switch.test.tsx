// 「改成俱樂部主辦」區塊：顯示條件、首場停用、選俱樂部流程、確認框、錯誤碼文案、連按、預設第一個俱樂部。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { toast } from '@/ui/Toast';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import type { CompetitionDoc } from '../data/types';
import { CpEnvProvider, type CpActor, type CpInjectedEnv } from '../env';
import { ctOrKey, loadCompetitionsDict, useCompetitionsT, type CompetitionsT } from '../i18n';
import type { EditSource } from '../pages/edit-competition';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { NOW, clubRepActor, competition, editBundle, idleActions } from '../testing/screen-fixtures';
import { HostSwitch, hostSwitchFailure, hostSwitchVisible } from './host-switch';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  _resetAppConfirmForTest();
  _resetOverlayBackForTest();
  vi.restoreAllMocks();
});

function makeEdit(
  overrides: Partial<CompetitionDoc> = {},
  staffRoles: readonly string[] = ['host'],
): EditSource {
  const base = editBundle({ personal: true });
  return {
    cid: 'cup',
    competition: { ...base.competition!, ...overrides },
    divisions: base.divisions,
    isAdmin: false,
    staffRoles,
  };
}

interface EnvOpts { actor?: CpActor; actions?: CpActions }

function makeEnv(opts: EnvOpts = {}): CpInjectedEnv {
  return {
    actor: opts.actor ?? clubRepActor,
    repo: createFakeCpRepo(),
    actions: opts.actions ?? idleActions(),
    now: NOW,
  };
}

function SwitchHarness({ env, edit, onSwitched }: {
  env: CpInjectedEnv;
  edit: EditSource;
  onSwitched?: () => void;
}) {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  return <HostSwitch env={env} ct={ct} edit={edit} now={env.now ?? NOW} onSwitched={onSwitched ?? ((): void => {})} />;
}

function drawSwitch(env: CpInjectedEnv, edit: EditSource, onSwitched?: () => void) {
  return render(
    <CpEnvProvider value={env}>
      <SwitchHarness env={env} edit={edit} onSwitched={onSwitched} />
      <AppConfirmHost />
    </CpEnvProvider>,
  );
}

function drawBare(env: CpInjectedEnv, edit: EditSource) {
  return render(
    <CpEnvProvider value={env}>
      <SwitchHarness env={env} edit={edit} />
    </CpEnvProvider>,
  );
}

const flush = (): Promise<void> => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement;

async function press(node: HTMLElement): Promise<void> {
  fireEvent.click(node);
  await flush();
}

async function modal(): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector('dialog.ui-modal')).toBeTruthy());
  return document.querySelector('dialog.ui-modal') as HTMLElement;
}

async function pressIn(node: HTMLElement, text: string): Promise<void> {
  const btn = [...node.querySelectorAll('button')].find((b) => b.textContent === text);
  expect(btn).toBeTruthy();
  await press(btn as HTMLElement);
}

describe('hostSwitchVisible', () => {
  const personal = () => competition({ hostType: 'personal', hostTeamId: null });

  it('個人主辦＋staff host → true', () => {
    expect(hostSwitchVisible(personal(), ['host'])).toBe(true);
  });
  it('staff 只有 coHost → false', () => {
    expect(hostSwitchVisible(personal(), ['coHost'])).toBe(false);
  });
  it('hostType club → false', () => {
    expect(hostSwitchVisible(competition({ hostType: 'club' }), ['host'])).toBe(false);
  });
  it.each([
    ['cancelled', { status: 'cancelled' as const }],
    ['endedAt', { endedAt: NOW }],
    ['hidden', { hidden: true }],
    ['deletingAt', { deletingAt: NOW }],
  ])('%s → false', (_label, patch) => {
    expect(hostSwitchVisible({ ...personal(), ...patch }, ['host'])).toBe(false);
  });
  it('staff 空（管理員非主辦）→ false', () => {
    expect(hostSwitchVisible(personal(), [])).toBe(false);
  });
});

describe('hostSwitchFailure', () => {
  // 純函式測試用固定 ct：只放本檔會用到的鍵，避免 i18n 載入時序影響。
  const stubCt = ((key: string) => {
    const map: Record<string, string> = {
      hostSwitchErrNotHost: '只有這場賽事的主辦本人可以改主辦身分',
      hostSwitchErrStarted: '首場已開始，不能改主辦身分',
      hostSwitchErrNotRep: '你不是這個俱樂部的幹部，不能改成這個俱樂部主辦',
      hostSwitchErrCohostFull: '協辦人已滿 5 位，你轉成協辦人會超過上限。請先移除一位協辦人再改。',
      'competitions.reason.CLUB_SYNC_PENDING': '俱樂部資料同步中',
      'competitions.reason.HOST_ALREADY_CLUB': '這場賽事已經是俱樂部主辦',
    };
    return map[key] ?? key;
  }) as CompetitionsT;

  it('NOT_PRIMARY_HOST → 專屬句', () => {
    expect(hostSwitchFailure(stubCt, { reason: 'NOT_PRIMARY_HOST' }, false))
      .toBe('只有這場賽事的主辦本人可以改主辦身分');
  });
  it('COMPETITION_STARTED → 專屬句', () => {
    expect(hostSwitchFailure(stubCt, { reason: 'COMPETITION_STARTED' }, false))
      .toBe('首場已開始，不能改主辦身分');
  });
  it('NOT_CLUB_REP 不是我的俱樂部 → 專屬句', () => {
    expect(hostSwitchFailure(stubCt, { reason: 'NOT_CLUB_REP' }, false))
      .toBe('你不是這個俱樂部的幹部，不能改成這個俱樂部主辦');
  });
  it('NOT_CLUB_REP 選到我的俱樂部 → CLUB_SYNC_PENDING 文案', () => {
    expect(hostSwitchFailure(stubCt, { reason: 'NOT_CLUB_REP' }, true))
      .toBe('俱樂部資料同步中');
  });
  it('COHOST_LIMIT 帶 reason switchHost → 專屬句', () => {
    expect(hostSwitchFailure(stubCt, { reason: 'COHOST_LIMIT', params: { reason: 'switchHost' } }, false))
      .toBe('協辦人已滿 5 位，你轉成協辦人會超過上限。請先移除一位協辦人再改。');
  });
  it('COHOST_LIMIT 未帶 reason switchHost → 走 reasonText、不是專屬句', () => {
    expect(hostSwitchFailure(stubCt, { reason: 'COHOST_LIMIT' }, false))
      .not.toBe('協辦人已滿 5 位，你轉成協辦人會超過上限。請先移除一位協辦人再改。');
  });
  it('HOST_ALREADY_CLUB → reasonText（這場賽事已經是俱樂部主辦）', () => {
    expect(hostSwitchFailure(stubCt, { reason: 'HOST_ALREADY_CLUB' }, false))
      .toBe('這場賽事已經是俱樂部主辦');
  });
});

describe('HostSwitch 顯示條件', () => {
  it('clubs 為空 → 不渲染任何東西', () => {
    const actor: CpActor = { ...clubRepActor, repClubs: [] };
    const { container } = drawBare(makeEnv({ actor }), makeEdit());
    expect(container.querySelector('.cps-fields')).toBeNull();
  });
  it('repClubsPending → 不渲染', () => {
    const actor: CpActor = { ...clubRepActor, repClubsPending: true };
    const { container } = drawBare(makeEnv({ actor }), makeEdit());
    expect(container.querySelector('.cps-fields')).toBeNull();
  });
  it('首場已過 → 按鈕停用並顯示首場已開始', () => {
    const edit = makeEdit({ firstMatchAt: NOW - 1000 });
    drawBare(makeEnv(), edit);
    const btn = button('改成俱樂部主辦');
    expect(btn.disabled).toBe(true);
    expect(screen.getByText('首場已開始，不能改主辦身分')).toBeTruthy();
  });
});

describe('HostSwitch 流程', () => {
  it('選俱樂部 → 確認 → 呼叫 action、onSwitched、toast', async () => {
    const calls: { cid: string; hostTeamId: string }[] = [];
    const switchHostToClub = vi.fn(async (input: { cid: string; hostTeamId: string }) => {
      calls.push(input);
      return {
        cid: input.cid,
        hostType: 'club' as const,
        hostTeamId: input.hostTeamId,
        hostDisplay: '示範俱樂部',
        revokedInviteIds: [] as string[],
      };
    });
    const toastSpy = vi.spyOn(toast, 'show');
    const onSwitched = vi.fn();
    const env = makeEnv({
      actor: clubRepActor,
      actions: { ...idleActions(), switchHostToClub },
    });
    drawSwitch(env, makeEdit(), onSwitched);

    await press(button('改成俱樂部主辦'));
    expect(screen.getByText('改成俱樂部主辦後，無法再改回個人主辦。')).toBeTruthy();
    expect(button('確定改成俱樂部')).toBeTruthy();
    expect(button('取消')).toBeTruthy();

    await press(button('確定改成俱樂部'));
    const dlg = await modal();
    expect(dlg.textContent).toContain('把主辦改成「示範俱樂部」？');
    expect([...dlg.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      '俱樂部所有現任幹部都會成為主辦',
      '你改為協辦人，不再是幹部後就不能刪除賽事、增減協辦人',
      '已報名的隊伍不受影響',
    ]);
    const last = [...dlg.querySelectorAll('p')].find((p) => p.textContent === '改過後無法改回個人主辦');
    expect(last?.classList.contains('cps-warn--danger')).toBe(true);
    await pressIn(dlg, '確定改成俱樂部');

    await waitFor(() => expect(switchHostToClub).toHaveBeenCalledTimes(1));
    expect(calls[0]).toEqual({ cid: 'cup', hostTeamId: 'club_host' });
    await waitFor(() => expect(onSwitched).toHaveBeenCalledTimes(1));
    expect(toastSpy).toHaveBeenCalledWith({ message: '已改成俱樂部主辦' });
  });

  it('確認框取消 → 不呼叫 action、仍在 picking', async () => {
    const switchHostToClub = vi.fn();
    const env = makeEnv({
      actor: clubRepActor,
      actions: { ...idleActions(), switchHostToClub: switchHostToClub as unknown as CpActions['switchHostToClub'] },
    });
    drawSwitch(env, makeEdit());
    await press(button('改成俱樂部主辦'));
    await press(button('確定改成俱樂部'));
    const dlg = await modal();
    await pressIn(dlg, '取消');
    await flush();
    expect(switchHostToClub).not.toHaveBeenCalled();
    // 仍在 picking：紅字與確定按鈕都還在
    expect(screen.getByText('改成俱樂部主辦後，無法再改回個人主辦。')).toBeTruthy();
    expect(button('確定改成俱樂部')).toBeTruthy();
  });

  it.each([
    ['NOT_PRIMARY_HOST', '只有這場賽事的主辦本人可以改主辦身分'],
    ['NOT_CLUB_REP', '俱樂部資料同步中'],
  ] as const)('失敗 %s → 顯示 %s、onSwitched 未呼叫', async (reason, expected) => {
    const switchHostToClub = vi.fn().mockRejectedValue(new CpCallError(reason, {}));
    const onSwitched = vi.fn();
    const env = makeEnv({
      actor: clubRepActor,
      actions: { ...idleActions(), switchHostToClub: switchHostToClub as unknown as CpActions['switchHostToClub'] },
    });
    drawSwitch(env, makeEdit(), onSwitched);

    await press(button('改成俱樂部主辦'));
    await press(button('確定改成俱樂部'));
    const dlg = await modal();
    await pressIn(dlg, '確定改成俱樂部');

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toBe(expected);
    expect(onSwitched).not.toHaveBeenCalled();
  });

  it('失敗後仍可再按，成功後 onSwitched 才觸發', async () => {
    const switchHostToClub = vi.fn()
      .mockRejectedValueOnce(new CpCallError('NOT_PRIMARY_HOST', {}))
      .mockResolvedValueOnce({
        cid: 'cup',
        hostType: 'club' as const,
        hostTeamId: 'club_host',
        hostDisplay: '示範俱樂部',
        revokedInviteIds: [] as string[],
      });
    const onSwitched = vi.fn();
    const env = makeEnv({
      actor: clubRepActor,
      actions: { ...idleActions(), switchHostToClub: switchHostToClub as unknown as CpActions['switchHostToClub'] },
    });
    drawSwitch(env, makeEdit(), onSwitched);

    await press(button('改成俱樂部主辦'));
    await press(button('確定改成俱樂部'));
    let dlg = await modal();
    await pressIn(dlg, '確定改成俱樂部');
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

    await press(button('確定改成俱樂部'));
    dlg = await modal();
    await pressIn(dlg, '確定改成俱樂部');

    await waitFor(() => expect(onSwitched).toHaveBeenCalledTimes(1));
    expect(switchHostToClub).toHaveBeenCalledTimes(2);
  });

  it('確認後 action pending 時再按一次不會重複呼叫', async () => {
    let resolveAction!: (v: unknown) => void;
    const switchHostToClub = vi.fn(() => new Promise((resolve) => { resolveAction = resolve; }));
    const env = makeEnv({
      actor: clubRepActor,
      actions: { ...idleActions(), switchHostToClub: switchHostToClub as unknown as CpActions['switchHostToClub'] },
    });
    drawSwitch(env, makeEdit());

    await press(button('改成俱樂部主辦'));
    await press(button('確定改成俱樂部'));
    const dlg = await modal();
    await pressIn(dlg, '確定改成俱樂部');
    await waitFor(() => expect(switchHostToClub).toHaveBeenCalledTimes(1));

    // submitting：送出鈕停用，再按也不會重複呼叫
    await waitFor(() => expect(button('確定改成俱樂部').disabled).toBe(true));
    await press(button('確定改成俱樂部'));
    expect(switchHostToClub).toHaveBeenCalledTimes(1);

    resolveAction({ cid: 'cup', hostType: 'club', hostTeamId: 'club_host', hostDisplay: '', revokedInviteIds: [] });
  });

  it('預設選第一個俱樂部：不動選單直接送', async () => {
    const actor: CpActor = {
      ...clubRepActor,
      repClubs: [
        { id: 'club_a', name: '甲' },
        { id: 'club_b', name: '乙' },
      ],
    };
    const switchHostToClub = vi.fn(async (input: { cid: string; hostTeamId: string }) => ({
      cid: input.cid,
      hostType: 'club' as const,
      hostTeamId: input.hostTeamId,
      hostDisplay: '',
      revokedInviteIds: [] as string[],
    }));
    const env = makeEnv({
      actor,
      actions: { ...idleActions(), switchHostToClub },
    });
    drawSwitch(env, makeEdit());

    await press(button('改成俱樂部主辦'));
    await press(button('確定改成俱樂部'));
    const dlg = await modal();
    await pressIn(dlg, '確定改成俱樂部');

    await waitFor(() => expect(switchHostToClub).toHaveBeenCalledTimes(1));
    const call = (switchHostToClub.mock.calls[0] as unknown as [{ cid: string; hostTeamId: string }])[0];
    expect(call.hostTeamId).toBe('club_a');
  });
});
