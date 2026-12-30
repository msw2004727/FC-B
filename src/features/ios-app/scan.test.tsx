import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emit } from '@/core/events';
import type { OperateContext } from '@/features/events/data/operate-permissions';
import type { EventDoc } from '@/features/events/data/types';
import type { AttendanceWritePayload, EventAttendanceEntry, ScanMode, ScanRegistration } from '@/features/checkin/data/attendance';
import type { ScanEventEntry } from '@/features/checkin/data/scan-events';
import type { ScanUser } from '@/features/checkin/data/scan-reads';

const mocks = vi.hoisted(() => ({
  registrations: vi.fn<() => Promise<ScanRegistration[]>>(),
  user: vi.fn<(uid: string) => Promise<ScanUser | null>>(),
  attendance: vi.fn<() => Promise<EventAttendanceEntry[]>>(),
  batch: vi.fn<(docId: string, values: readonly AttendanceWritePayload[]) => Promise<string[]>>(),
  toast: vi.fn(),
  start: vi.fn<() => Promise<void>>(),
  has: vi.fn<(feature: string) => Promise<boolean>>(),
  post: vi.fn<(message: Record<string, unknown>) => Promise<{ ok?: boolean; reason?: string } | null>>(),
}));

vi.mock('@/features/checkin/data/scan-reads', async (original) => ({
  ...(await original<typeof import('@/features/checkin/data/scan-reads')>()),
  loadScanRegistrations: mocks.registrations,
  findScanUser: mocks.user,
}));
vi.mock('@/features/checkin/data/attendance', async (original) => ({
  ...(await original<typeof import('@/features/checkin/data/attendance')>()),
  loadEventAttendance: mocks.attendance,
  commitAttendanceBatch: mocks.batch,
}));
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.toast } }));
vi.mock('@/core/overlay-back', () => ({ pushOverlay: () => () => undefined }));
vi.mock('@/features/checkin/scanner', () => ({
  createQrScanner: () => ({ start: mocks.start, stop: () => undefined }),
  scannerFailure: () => 'failed',
}));
vi.mock('./bridge', () => ({ appHas: mocks.has, postApp: mocks.post }));

import { ScanSession } from '@/features/checkin/ScanSession';
import { scanClosed, scanCode, scanConfirm, scanMode, type ScanReply } from './scan';

let context: OperateContext;
let regs: ScanRegistration[];
let stored: EventAttendanceEntry[];

function makeEntry(): ScanEventEntry {
  const event = {
    id: 'public-event', _docId: 'event-document', title: 'Training',
    delegateUids: ['operator'], current: 3, participants: [],
  } as unknown as EventDoc;
  return {
    value: 'public-event', eventId: 'public-event', docId: 'event-document',
    title: 'Training', date: '2026/10/22', typeLabel: '', event,
  };
}

const family = (): ScanRegistration[] => [
  { userId: 'member', userName: 'Member', status: 'confirmed' },
  { userId: 'member', userName: 'Member', status: 'confirmed', companionId: 'child', companionName: 'Child' },
];
const SELF = 'null';
const CHILD = '"child"';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const flush = async (): Promise<void> => {
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
};

const written = (): string[] => mocks.batch.mock.calls.flatMap((call) => call[1].map((v) => v.type));
const sent = (): string[] => mocks.post.mock.calls.map((call) => String(call[0].type));

/** 呼叫 App 端的函式，並記下回覆了沒有。 */
function track(work: Promise<ScanReply>) {
  const box: { reply?: ScanReply } = {};
  void work.then((reply) => { box.reply = reply; });
  return box;
}

async function call(work: () => Promise<ScanReply>): Promise<ScanReply> {
  let reply!: ScanReply;
  await act(async () => { reply = await work(); });
  return reply;
}

const onMode = vi.fn();
const view = (mode: ScanMode = 'checkin', ctx = context) =>
  <ScanSession entry={makeEntry()} context={ctx} mode={mode} onMode={onMode} />;

async function open(mode: ScanMode = 'checkin') {
  const result = render(view(mode));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: '開啟相機掃碼' }));
  await flush();
  return result;
}

beforeEach(() => {
  vi.resetAllMocks();
  document.documentElement.lang = 'zh-TW';
  vi.stubGlobal('isSecureContext', true);
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { toosterxApp: {} } };
  context = {
    uid: 'operator', role: 'user', rolePermissions: [], userGrants: null, capabilities: [], customRoles: [],
  };
  regs = [
    { userId: 'member', userName: 'Member', status: 'confirmed' },
    { userId: 'other', userName: 'Other', status: 'confirmed' },
  ];
  stored = [];
  mocks.attendance.mockImplementation(async () => [...stored]);
  mocks.registrations.mockImplementation(async () => [...regs]);
  mocks.user.mockImplementation(async (uid) =>
    uid === 'nobody' ? null : { uid, name: uid === 'member' ? 'Member' : 'Other' });
  mocks.batch.mockImplementation(async (_doc, values) => values.map((_v, i) => `written-${i}`));
  mocks.start.mockResolvedValue(undefined);
  mocks.has.mockResolvedValue(true);
  mocks.post.mockResolvedValue({ ok: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as { webkit?: unknown }).webkit;
});

describe('開原生掃碼', () => {
  it('送 scan.open、不開網頁相機', async () => {
    await open('checkout');
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith({
      type: 'scan.open',
      title: 'Training',
      subtitle: '2026/10/22',
      mode: 'checkout',
      count: { total: 3, checkin: 0, checkout: 0, unreg: 0 },
      labels: {
        checkin: '簽到', checkout: '簽退', total: '報名', checkedIn: '已簽到', checkedOut: '已簽退',
        unreg: '未報名', cancel: '取消', confirmCheckin: '確認簽到', confirmCheckout: '確認簽退',
        unknownUser: '查無此用戶',
      },
    });
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('App 沒有原生掃碼：開網頁相機', async () => {
    mocks.has.mockResolvedValue(false);
    await open();
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.start).toHaveBeenCalledOnce();
  });

  it('unavailable：退回網頁相機', async () => {
    mocks.post.mockResolvedValue({ ok: false, reason: 'unavailable' });
    await open();
    expect(mocks.start).toHaveBeenCalledOnce();
  });

  it('denied：開手動輸入欄，不開網頁相機', async () => {
    mocks.post.mockResolvedValue({ ok: false, reason: 'denied' });
    await open();
    expect(document.querySelector('#scan-manual-section')).not.toBeNull();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it.each([
    ['busy', '上一筆還在處理，請稍後再掃'],
    ['failed', '無法開啟掃碼，請再試一次'],
    ['not-allowed', '無法開啟掃碼，請再試一次'],
    ['bad-request', '無法開啟掃碼，請再試一次'],
  ])('%s：只提示，不退回', async (reason, message) => {
    mocks.post.mockResolvedValue({ ok: false, reason });
    await open();
    expect(mocks.toast).toHaveBeenCalledWith(message);
    expect(mocks.start).not.toHaveBeenCalled();
    expect((await call(() => scanCode('member', 'checkin'))).tone).toBe('error');
    expect(mocks.batch).not.toHaveBeenCalled();
  });

  it('還在問 App 功能時就離開：不送 scan.open', async () => {
    const has = deferred<boolean>();
    mocks.has.mockReturnValue(has.promise);
    const page = await open();
    page.unmount();
    await act(async () => { has.resolve(true); });
    await flush();
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('等 App 回覆時就離開：開成後補送 scan.close', async () => {
    const reply = deferred<{ ok: boolean }>();
    mocks.post.mockImplementation((m) => (m.type === 'scan.open' ? reply.promise : Promise.resolve({ ok: true })));
    const page = await open();
    page.unmount();
    await act(async () => { reply.resolve({ ok: true }); });
    await flush();
    expect(sent()).toEqual(['scan.open', 'scan.close', 'scan.close']);
  });
});

describe('掃一個碼', () => {
  it('寫入種類看呼叫帶的 mode，不看頁面上的模式', async () => {
    await open('checkin');
    const reply = await call(() => scanCode('member', 'checkout'));
    expect(written()).toEqual(['checkin', 'checkout']);
    expect(reply).toMatchObject({ tone: 'ok', text: 'Member 未簽到，已自動完成簽到與簽退' });
  });

  it('頁面是簽退、呼叫帶簽到：只簽到', async () => {
    await open('checkout');
    await call(() => scanCode('member', 'checkin'));
    expect(written()).toEqual(['checkin']);
  });

  it('寫入有結果才回覆，回覆帶最新人數', async () => {
    const write = deferred<string[]>();
    mocks.batch.mockReturnValueOnce(write.promise);
    await open();
    const box = track(scanCode('member', 'checkin'));
    await flush();
    expect(mocks.batch).toHaveBeenCalledOnce();
    expect(box.reply).toBeUndefined();
    await act(async () => { write.resolve(['a']); });
    await flush();
    expect(box.reply).toEqual({
      tone: 'ok', text: 'Member 簽到成功', count: { total: 3, checkin: 1, checkout: 0, unreg: 0 },
    });
    expect(document.querySelector('#scan-result-modal')).toBeNull();
  });

  it('寫入失敗：error＋hold', async () => {
    mocks.batch.mockRejectedValueOnce(new Error('denied'));
    await open();
    const reply = await call(() => scanCode('member', 'checkin'));
    expect(reply).toMatchObject({ tone: 'error', text: '寫入失敗：請確認登入狀態與網路', hold: true });
    expect(reply).toMatchObject({ count: { checkin: 0 } });
  });

  it('上一筆同一人還沒寫完：再掃不會先回「已完成」', async () => {
    const write = deferred<string[]>();
    mocks.batch.mockReturnValueOnce(write.promise);
    await open();
    const first = track(scanCode('member', 'checkin'));
    await flush();
    const second = track(scanCode('member', 'checkin'));
    await flush();
    expect(second.reply).toBeUndefined();
    expect(mocks.batch).toHaveBeenCalledOnce();
    await act(async () => { write.reject(new Error('offline')); });
    await flush();
    expect(first.reply).toMatchObject({ tone: 'error', hold: true });
    expect(second.reply).toMatchObject({ tone: 'error', hold: true });
  });

  it('上一位晚到的失敗不影響下一位', async () => {
    const write = deferred<string[]>();
    mocks.batch.mockReturnValueOnce(write.promise);
    await open();
    const first = track(scanCode('member', 'checkin'));
    await flush();
    const second = await call(() => scanCode('other', 'checkin'));
    expect(second).toMatchObject({ tone: 'ok', text: 'Other 簽到成功' });
    expect(first.reply).toBeUndefined();
    await act(async () => { write.reject(new Error('late')); });
    await flush();
    expect(first.reply).toMatchObject({ tone: 'error', hold: true });
  });

  it('查詢中又來一個：回忙碌，不寫', async () => {
    const user = deferred<ScanUser | null>();
    mocks.user.mockReturnValueOnce(user.promise);
    await open();
    const first = track(scanCode('member', 'checkin'));
    await flush();
    expect(await call(() => scanCode('other', 'checkin'))).toEqual({ tone: 'warn', text: '上一筆還在處理，請稍後再掃' });
    await act(async () => { user.resolve({ uid: 'member', name: 'Member' }); });
    await flush();
    expect(first.reply).toMatchObject({ tone: 'ok' });
    expect(mocks.batch).toHaveBeenCalledOnce();
  });

  it('查無此人、讀取失敗、奇怪的輸入：都有文字', async () => {
    await open();
    expect(await call(() => scanCode('nobody', 'checkin'))).toMatchObject({ tone: 'error', text: '查無此用戶' });
    mocks.attendance.mockRejectedValueOnce(new Error('x'));
    expect(await call(() => scanCode('member', 'checkin'))).toMatchObject({ tone: 'error', text: '無法載入最新資料，請重試。' });
    for (const [text, mode] of [['', 'checkin'], [5, 'checkin'], ['member', 'unreg'], ['member', undefined]]) {
      const reply = await call(() => scanCode(text, mode));
      expect(reply).toMatchObject({ tone: 'error' });
      expect((reply as { text: string }).text.length).toBeGreaterThan(0);
    }
    expect(mocks.batch).not.toHaveBeenCalled();
  });

  it('切換模式只同步頁面', async () => {
    await open();
    scanMode('checkout');
    scanMode('nope');
    expect(onMode.mock.calls).toEqual([['checkout']]);
  });
});

describe('關閉、離開、登出、換帳號後不寫入', () => {
  async function expectClosed(): Promise<void> {
    const reply = await call(() => scanCode('member', 'checkin'));
    expect(reply).toEqual({ tone: 'error', text: '掃碼已結束，請重新開啟' });
    expect((await call(() => scanConfirm([SELF], 'checkin'))).tone).toBe('error');
    expect(mocks.batch).not.toHaveBeenCalled();
  }

  it('離開掃碼頁', async () => {
    const page = await open();
    page.unmount();
    expect(sent()).toEqual(['scan.open', 'scan.close']);
    await expectClosed();
  });

  it.each([['登出', null], ['換帳號', 'someone-else']])('%s（畫面還沒重畫）', async (_name, uid) => {
    await open();
    emit('auth:changed', { uid });
    expect(sent()).toEqual(['scan.open', 'scan.close']);
    await expectClosed();
  });

  it('權限失效', async () => {
    const page = await open();
    page.rerender(view('checkin', { ...context, uid: 'stranger' }));
    await flush();
    expect(sent()).toEqual(['scan.open', 'scan.close']);
    await expectClosed();
  });

  it('原生畫面關了：重讀名單，不再送 scan.close', async () => {
    await open();
    const reads = mocks.attendance.mock.calls.length;
    scanClosed();
    await flush();
    expect(mocks.attendance.mock.calls.length).toBe(reads + 1);
    expect(sent()).toEqual(['scan.open']);
    await expectClosed();
  });

  it('查詢途中登出：查完也不寫', async () => {
    const user = deferred<ScanUser | null>();
    mocks.user.mockReturnValueOnce(user.promise);
    await open();
    const first = track(scanCode('member', 'checkin'));
    await flush();
    emit('auth:changed', { uid: null });
    await act(async () => { user.resolve({ uid: 'member', name: 'Member' }); });
    await flush();
    expect(first.reply).toMatchObject({ tone: 'error' });
    expect(mocks.batch).not.toHaveBeenCalled();
  });

  it('原生關閉後可以再開', async () => {
    await open();
    scanClosed();
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '開啟相機掃碼' }));
    await flush();
    expect(await call(() => scanCode('member', 'checkin'))).toMatchObject({ tone: 'ok' });
  });
});

describe('同行者', () => {
  async function openFamily(mode: ScanMode = 'checkin') {
    regs = family();
    const page = await open(mode);
    const reply = await call(() => scanCode('member', mode));
    return { page, reply };
  }

  it('回名單，不寫入、不開網頁彈窗', async () => {
    const { reply } = await openFamily();
    expect(reply).toEqual({
      family: {
        title: '👨‍👩‍👧 家庭簽到（Member）',
        members: [
          { id: SELF, name: 'Member（本人）', checked: true, disabled: false },
          { id: CHILD, name: 'Child', checked: true, disabled: false },
        ],
      },
      count: { total: 3, checkin: 0, checkout: 0, unreg: 0 },
    });
    expect(mocks.batch).not.toHaveBeenCalled();
    expect(document.querySelector('#scan-family-modal')).toBeNull();
  });

  it('確認勾選的人，寫完才回覆', async () => {
    await openFamily();
    const write = deferred<string[]>();
    mocks.batch.mockReturnValueOnce(write.promise);
    const box = track(scanConfirm([CHILD], 'checkin'));
    await flush();
    expect(mocks.batch.mock.calls[0]?.[1]).toMatchObject([{ companionId: 'child', type: 'checkin' }]);
    expect(box.reply).toBeUndefined();
    await act(async () => { write.resolve(['a']); });
    await flush();
    expect(box.reply).toMatchObject({ tone: 'ok', text: 'Member 等 1 人簽到成功' });
    expect(document.querySelector('#scan-result-modal')).toBeNull();
  });

  it('寫入失敗：error＋hold', async () => {
    await openFamily();
    mocks.batch.mockRejectedValueOnce(new Error('x'));
    expect(await call(() => scanConfirm([SELF], 'checkin')))
      .toMatchObject({ tone: 'error', text: '寫入失敗：請確認登入狀態與網路', hold: true });
  });

  it('寫入卡住時下一位照常可掃，晚到的結果只回給原本那次', async () => {
    await openFamily();
    const write = deferred<string[]>();
    mocks.batch.mockReturnValueOnce(write.promise);
    const box = track(scanConfirm([SELF], 'checkin'));
    await flush();
    regs.push({ userId: 'other', userName: 'Other', status: 'confirmed' });
    expect(await call(() => scanCode('other', 'checkin'))).toMatchObject({ tone: 'ok', text: 'Other 簽到成功' });
    expect(box.reply).toBeUndefined();
    await act(async () => { write.reject(new Error('late')); });
    await flush();
    expect(box.reply).toMatchObject({ tone: 'error', hold: true });
  });

  it.each([
    ['名單外的 id', ['"stranger"'], 'checkin'],
    ['混了名單外的 id', [SELF, '"stranger"'], 'checkin'],
    ['空名單', [], 'checkin'],
    ['不是陣列', 'null', 'checkin'],
    ['模式和掃出名單時不同', [SELF], 'checkout'],
    ['沒給模式', [SELF], undefined],
  ])('%s：拒絕且名單作廢', async (_name, ids, mode) => {
    await openFamily();
    expect(await call(() => scanConfirm(ids, mode))).toMatchObject({ tone: 'warn', text: '名單已失效，請重新掃描' });
    expect((await call(() => scanConfirm([SELF], 'checkin'))).tone).toBe('warn');
    expect(mocks.batch).not.toHaveBeenCalled();
  });

  it('已簽到不可勾選的 id 一律拒絕', async () => {
    stored = [{
      _docId: 'x', uid: 'member', userName: 'Member', companionId: null, companionName: null,
      displayName: 'Member', type: 'checkin', time: '1', status: 'active', data: {},
    }];
    const { reply } = await openFamily();
    expect((reply as { family: { members: unknown[] } }).family.members[0]).toMatchObject({ disabled: true, checked: false });
    expect((await call(() => scanConfirm([SELF], 'checkin'))).tone).toBe('warn');
    expect(mocks.batch).not.toHaveBeenCalled();
  });

  it('下一次掃碼丟掉舊名單（App 按取消不會通知）', async () => {
    await openFamily();
    regs.push({ userId: 'other', userName: 'Other', status: 'confirmed' });
    await call(() => scanCode('other', 'checkin'));
    mocks.batch.mockClear();
    expect((await call(() => scanConfirm([SELF], 'checkin'))).tone).toBe('warn');
    expect(mocks.batch).not.toHaveBeenCalled();
  });

  it('連下一次掃碼被擋掉，舊名單也作廢', async () => {
    await openFamily();
    await call(() => scanCode('', 'checkin'));
    await call(() => scanCode('member', 'checkin'));
    mocks.user.mockResolvedValueOnce(null);
    await call(() => scanCode('nobody', 'checkin'));
    expect((await call(() => scanConfirm([SELF], 'checkin'))).tone).toBe('warn');
    expect(mocks.batch).not.toHaveBeenCalled();
  });

  it('同一份名單不能確認第二次', async () => {
    await openFamily();
    await call(() => scanConfirm([SELF], 'checkin'));
    expect((await call(() => scanConfirm([CHILD], 'checkin'))).tone).toBe('warn');
    expect(mocks.batch).toHaveBeenCalledOnce();
  });

  it('報名資料在確認前變了：不寫', async () => {
    await openFamily();
    regs = [regs[0]!];
    expect(await call(() => scanConfirm([SELF], 'checkin'))).toMatchObject({ tone: 'warn', text: '家庭報名資料已變更，請取消後重新掃描。' });
    expect(mocks.batch).not.toHaveBeenCalled();
  });
});
