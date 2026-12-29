/** 取消／重新開放活動的狀態寫入進行中要擋住強制更新，成功與失敗都釋放。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, coll: string, id: string) => ({ coll, id })),
  updateDoc: vi.fn(async () => undefined),
  setDoc: vi.fn(async () => undefined),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
}));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {} })) }));
vi.mock('@/data/notify', () => ({
  sendTemplateNotification: vi.fn(async () => ({ delivered: true, linePushed: false })),
}));
vi.mock('./event-change-notify', () => ({ loadEventNotifyRecipientUids: vi.fn(async () => []) }));
vi.mock('./event-detail', () => ({ loadEventRegistrations: vi.fn(async () => []) }));

import { setDoc, updateDoc } from 'firebase/firestore';
import { _resetReloadSafetyForTest, showSwReloadPrompt } from '@/core/reload-safety';
import { _resetSubmitGuardForTest, isSubmitting, onSubmittingIdle } from '@/core/submit-guard';
import { activateWaitingAndReload, _resetSwPromptForTest } from '@/core/sw-control';
import { sendTemplateNotification } from '@/data/notify';
import type { ViewerView } from '@/features/profile/data/viewer';
import { loadEventNotifyRecipientUids } from './event-change-notify';
import { cancelEvent, relistEvent, reopenEvent } from './event-lifecycle';
import type { EventDoc } from './types';

const viewer: ViewerView = {
  uid: 'u1', teamIds: new Set<string>(), hasPermission: () => true, roleLevel: 4, role: 'admin',
  displayName: '管理員甲', pictureUrl: null, capabilities: [],
  permissionSources: { rolePermissions: null, userGrants: [], customRoles: [] },
};
const input = () => ({
  event: { id: 'evt-1', title: 'X', status: 'open', creatorUid: 'u1', date: '2099/06/01 07:00~09:00' } as unknown as EventDoc,
  eventDocId: 'doc-1',
  viewer,
  now: new Date(Date.parse('2026-05-09T10:00:00+08:00')),
});

beforeEach(() => {
  vi.mocked(updateDoc).mockReset();
  vi.mocked(updateDoc).mockResolvedValue(undefined);
  _resetSubmitGuardForTest();
});

describe('cancelEvent 狀態寫入送出中', () => {
  it('updateDoc 進行中為 true，成功後釋放', async () => {
    let resolve!: () => void;
    vi.mocked(updateDoc).mockReturnValue(new Promise<void>((r) => { resolve = r; }));
    const operation = cancelEvent(input());
    await vi.waitFor(() => expect(updateDoc).toHaveBeenCalledTimes(1));
    expect(isSubmitting()).toBe(true);
    resolve();
    await expect(operation).resolves.toBeUndefined();
    expect(isSubmitting()).toBe(false);
  });

  it('updateDoc 丟錯後也釋放', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(updateDoc).mockRejectedValue(new Error('boom'));
    await expect(cancelEvent(input())).rejects.toMatchObject({ code: 'WRITE_FAILED' });
    expect(isSubmitting()).toBe(false);
  });
});

describe('通知送完前都算送出中', () => {
  /** 狀態已寫好，卡在通知第一位收件人。 */
  async function stuckAtNotify(run: typeof cancelEvent): Promise<{ done: Promise<void>; finish: () => void }> {
    let finish!: () => void;
    vi.mocked(loadEventNotifyRecipientUids).mockResolvedValueOnce(['u2']);
    vi.mocked(sendTemplateNotification).mockReturnValueOnce(
      new Promise((r) => { finish = () => r({ delivered: true, linePushed: false } as never); }),
    );
    vi.mocked(sendTemplateNotification).mockClear();
    const done = run(input());
    for (let i = 0; i < 50 && vi.mocked(sendTemplateNotification).mock.calls.length === 0; i++) await vi.advanceTimersByTimeAsync(0);
    expect(sendTemplateNotification).toHaveBeenCalledTimes(1);
    return { done, finish };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    _resetReloadSafetyForTest();
    _resetSwPromptForTest();
    document.body.innerHTML = '';
  });

  it.each([['取消', cancelEvent], ['重新上架', relistEvent]])('%s：狀態寫入（內層）已放開，外層仍擋；超過 90 秒仍擋，滿 5 分鐘放開', async (_n, run) => {
    const { done, finish } = await stuckAtNotify(run);
    expect(updateDoc).toHaveBeenCalledTimes(1);
    expect(isSubmitting()).toBe(true);
    await vi.advanceTimersByTimeAsync(299_000);
    expect(isSubmitting()).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(isSubmitting()).toBe(false);
    finish();
    await done;
    expect(isSubmitting()).toBe(false);
  });

  it('送出中按「重新載入」只出忙碌提示；結束後再按就重載', async () => {
    const { done, finish } = await stuckAtNotify(cancelEvent);
    const reload = vi.fn();
    const press = (): void => { document.querySelector<HTMLButtonElement>('[data-sw-reload-now]')!.click(); };
    showSwReloadPrompt(reload, 'write-pending', { chunk: true });
    press();
    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('[data-sw-reload-now]')).not.toBeNull();
    finish();
    await done;
    press();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('原本在等的自動更新：送完後接著重載一次，不會卡住', async () => {
    const { done, finish } = await stuckAtNotify(cancelEvent);
    const reload = vi.fn();
    activateWaitingAndReload({
      alreadySwitched: () => true, skipWaiting: vi.fn(), onControllerChange: () => () => {},
      isBusy: isSubmitting, onIdle: onSubmittingIdle, canReload: () => true, onBlocked: vi.fn(), reload,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reload).not.toHaveBeenCalled();
    finish();
    await done;
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('擋下時錯誤照舊、也放開', () => {
  const past = () => ({ ...input(), now: new Date(Date.parse('2100-01-01T00:00:00+08:00')) });
  it.each([
    ['重新開放：時間已過', () => reopenEvent(past()), 'START_PASSED'],
    ['重新上架：時間已過', () => relistEvent(past()), 'START_PASSED'],
    ['取消：課程活動', () => { const i = input(); return cancelEvent({ ...i, event: { ...i.event, courseLinked: true, courseId: 'c1', coursePlanId: 'p1', sessionId: 's1', courseSessionId: 's1' } as unknown as EventDoc }); }, 'COURSE_LINKED'],
  ])('%s', async (_n, run, code) => {
    await expect(run()).rejects.toMatchObject({ code });
    expect(updateDoc).not.toHaveBeenCalled();
    expect(isSubmitting()).toBe(false);
  });
  it('重新開放：狀態寫好後、操作日誌寫完前仍算送出中', async () => {
    let finish!: () => void;
    vi.mocked(setDoc).mockClear();
    vi.mocked(setDoc).mockReturnValueOnce(new Promise<void>((r) => { finish = r; }));
    const done = reopenEvent(input());
    await vi.waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1));
    expect(updateDoc).toHaveBeenCalledTimes(1);
    expect(isSubmitting()).toBe(true);
    finish();
    await done;
    expect(isSubmitting()).toBe(false);
  });
  it('重新開放成功後放開', async () => {
    await reopenEvent(input());
    expect(updateDoc).toHaveBeenCalledTimes(1);
    expect(isSubmitting()).toBe(false);
  });
});
