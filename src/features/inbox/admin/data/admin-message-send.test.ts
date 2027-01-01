// 站內信投遞與 LINE 推播（站長 2026-11-02 Q2）：全體只送站內信；指定用戶／俱樂部／角色照送，條件查詢＋上限；不讀 users 全集合。
// 只用 mock 的 Callable，不送真推播。
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { _resetRecentInboxDeliveryForTest } from '@/data/inbox-delivery';

import { fakeSdk, fakeState, limitOf, resetFakeFirestore, totalReads, type FakeDoc } from '../fake-firestore.test-helper';
import type { AdminMessage } from './admin-message-model';
import { LINE_PUSH_ROLE_LIMIT, LINE_PUSH_TEAM_LIMIT, deliverAdminMessage, queueLinePushByTarget } from './admin-message-send';

const callFn = vi.hoisted(() => vi.fn());
// 同步工廠（照 TeamManagePage.test）：假 SDK 由 vi.hoisted 先載入。
const fakeModule = await vi.hoisted(async () => import('../fake-firestore.test-helper'));
vi.mock('firebase/firestore', () => fakeModule.fakeSdk);
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: { __db: true } }) }));
vi.mock('@/data/callables', () => ({ callFn }));

function msg(over: Partial<AdminMessage>): AdminMessage {
  return {
    _docId: 'mg_1',
    id: 'mg_1',
    title: '公告',
    body: '內容',
    category: 'system',
    categoryName: '系統',
    senderName: '站長',
    status: 'sent',
    targetType: 'all',
    ...over,
  };
}

function users(n: number, prefix = 'U'): FakeDoc[] {
  return Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, data: { uid: `${prefix}${i}` } }));
}

function lineCalls(): unknown[] {
  return callFn.mock.calls.filter((c) => c[0] === 'enqueuePrivilegedLineNotification').map((c) => c[1]);
}

beforeEach(() => {
  resetFakeFirestore();
  callFn.mockReset();
  callFn.mockResolvedValue({ queued: true });
  _resetRecentInboxDeliveryForTest();
});

describe('deliverAdminMessage（A _deliverMessageToInbox 的 extra）', () => {
  it('群發：targetUid null，帶 adminMsgId／targetType／targetRoles', async () => {
    await deliverAdminMessage(msg({ targetType: 'coach', targetRoles: ['coach', 'admin', 'super_admin'] }), 'U-admin');
    expect(callFn).toHaveBeenCalledTimes(1);
    const [name, req] = callFn.mock.calls[0] as [string, Record<string, unknown>];
    expect(name).toBe('deliverToInbox');
    expect(req['targetUid']).toBeNull();
    expect(req['targetType']).toBe('coach');
    expect(req['targetRoles']).toEqual(['coach', 'admin', 'super_admin']);
    const message = req['message'] as Record<string, unknown>;
    expect(message).toMatchObject({ adminMsgId: 'mg_1', title: '公告', body: '內容', type: 'system', typeName: '系統', senderName: '站長' });
    expect(message['source']).toBe('target:coach');
    expect(Object.keys(req).sort()).toEqual(
      ['message', 'targetRoles', 'targetTeamId', 'targetType', 'targetUid'],
    );
  });

  it('信件性質放請求頂層，舊紀錄沒有就不帶', async () => {
    await deliverAdminMessage(msg({ noticeKind: 'notice' }), 'U-admin');
    const req = callFn.mock.calls[0]?.[1] as { noticeKind?: string; message: Record<string, unknown> };
    expect(req.noticeKind).toBe('notice');
    expect(req.message).not.toHaveProperty('noticeKind');
    _resetRecentInboxDeliveryForTest();
    callFn.mockClear();
    await deliverAdminMessage(msg({ _docId: 'mg_old', id: 'mg_old' }), 'U-admin');
    expect(callFn.mock.calls[0]?.[1]).not.toHaveProperty('noticeKind');
  });

  it('targetType 空白時 source 為 target:all；大寫或含非小寫的對象不寫 source，也不帶關聯鍵', async () => {
    await deliverAdminMessage(msg({ targetType: '' }), 'U-admin');
    const allMessage = (callFn.mock.calls[0]?.[1] as { message: Record<string, unknown> }).message;
    expect(allMessage['source']).toBe('target:all');

    _resetRecentInboxDeliveryForTest();
    callFn.mockClear();
    await deliverAdminMessage(msg({ targetType: 'Coach', _docId: 'mg_coach', id: 'mg_coach' }), 'U-admin');
    const unknownReq = callFn.mock.calls[0]?.[1] as { message: Record<string, unknown> };
    expect(unknownReq.message).not.toHaveProperty('source');
    expect(Object.keys(unknownReq).sort()).toEqual(
      ['message', 'targetRoles', 'targetTeamId', 'targetType', 'targetUid'],
    );
  });

  it('信件 ID 由 adminMsg 推導固定（msg_<id>）、dedupeKey＝admin:<id>：重送寫同一份', async () => {
    await deliverAdminMessage(msg({}), 'U-admin');
    _resetRecentInboxDeliveryForTest();
    await deliverAdminMessage(msg({}), 'U-admin');
    const ids = callFn.mock.calls.map((c) => ((c[1] as Record<string, unknown>)['message'] as Record<string, unknown>)['id']);
    expect(ids).toEqual(['msg_mg_1', 'msg_mg_1']);
    const message = (callFn.mock.calls[0]?.[1] as Record<string, unknown>)['message'] as Record<string, unknown>;
    expect(message['dedupeKey']).toBe('admin:mg_1');
  });

  it('5 秒內同一封只送一次；不同封內容相同照送', async () => {
    await deliverAdminMessage(msg({}), 'U-admin');
    expect(await deliverAdminMessage(msg({}), 'U-admin')).toBeNull();
    await deliverAdminMessage(msg({ _docId: 'mg_2', id: 'mg_2' }), 'U-admin');
    expect(callFn).toHaveBeenCalledTimes(2);
  });

  it('點對點重送遇 already-exists：視為已送（不往外拋）', async () => {
    callFn.mockRejectedValueOnce(Object.assign(new Error('exists'), { code: 'functions/already-exists' }));
    await expect(deliverAdminMessage(msg({ targetType: 'individual', targetUid: 'U9' }), 'U-admin')).resolves.toMatchObject({ id: 'msg_mg_1' });
  });

  it('投遞失敗往外拋（呼叫端提示或退回排程）', async () => {
    callFn.mockRejectedValueOnce(new Error('internal'));
    await expect(deliverAdminMessage(msg({}), 'U-admin')).rejects.toThrow('internal');
  });
});

describe('LINE 推播名單與讀取預算', () => {
  it('全體用戶：不推 LINE、不讀 users', async () => {
    expect(await queueLinePushByTarget(msg({ targetType: 'all' }))).toEqual({ status: 'none' });
    expect(lineCalls()).toHaveLength(0);
    expect(totalReads()).toBe(0);
  });

  it('指定用戶：直接推 1 人、0 讀；source＝target:individual', async () => {
    const out = await queueLinePushByTarget(msg({ targetType: 'individual', targetUid: 'U9' }));
    expect(out).toEqual({ status: 'queued', total: 1, failed: 0 });
    expect(lineCalls()).toEqual([{ uid: 'U9', category: 'system', title: '公告', body: '內容', source: 'target:individual' }]);
    expect(totalReads()).toBe(0);
  });

  it('指定俱樂部：teamIds array-contains＋teamId ==，各 limit 201（多讀 1 筆判斷超過）、去重', async () => {
    fakeState.docsHandler = (q) => {
      const field = q.constraints.find((c) => c.type === 'where')?.args[0];
      return field === 'teamIds' ? users(3) : [{ id: 'U1', data: { uid: 'U1' } }, { id: 'L9', data: { uid: 'L9' } }];
    };
    const out = await queueLinePushByTarget(msg({ targetType: 'team', targetTeamId: 'tm_1' }));
    expect(out).toEqual({ status: 'queued', total: 4, failed: 0 });
    const wheres = fakeState.reads.map((r) => r.q?.constraints.find((c) => c.type === 'where')?.args);
    expect(wheres).toEqual([['teamIds', 'array-contains', 'tm_1'], ['teamId', '==', 'tm_1']]);
    for (const r of fakeState.reads) {
      expect(r.path).toBe('users');
      // 測試同步更新：上限判斷改 limit(N+1)，大於 N 才算超過。
      expect(limitOf(r.q)).toBe(LINE_PUSH_TEAM_LIMIT + 1);
    }
    expect(totalReads()).toBeLessThanOrEqual((LINE_PUSH_TEAM_LIMIT + 1) * 2);
  });

  it('指定俱樂部剛好 200 人：照推（不算超過）', async () => {
    fakeState.docsHandler = (q) => (q.constraints.some((c) => c.args[0] === 'teamIds') ? users(LINE_PUSH_TEAM_LIMIT) : []);
    expect(await queueLinePushByTarget(msg({ targetType: 'team', targetTeamId: 'tm_1' }))).toEqual({ status: 'queued', total: 200, failed: 0 });
    expect(lineCalls()).toHaveLength(200);
  });

  it('指定俱樂部讀到 201 人：整批不推、回報上限', async () => {
    // 測試同步更新：原本讀到 200 就算超過，改為 201 才算。
    fakeState.docsHandler = (q) => (q.constraints.some((c) => c.args[0] === 'teamIds') ? users(LINE_PUSH_TEAM_LIMIT + 1) : []);
    expect(await queueLinePushByTarget(msg({ targetType: 'team', targetTeamId: 'tm_1' }))).toEqual({ status: 'overLimit', limit: 200 });
    expect(lineCalls()).toHaveLength(0);
  });

  it('指定俱樂部兩種欄位合併去重後超過 200：整批不推', async () => {
    fakeState.docsHandler = (q) => (q.constraints.some((c) => c.args[0] === 'teamIds') ? users(150) : users(60, 'L'));
    expect(await queueLinePushByTarget(msg({ targetType: 'team', targetTeamId: 'tm_1' }))).toEqual({ status: 'overLimit', limit: 200 });
    expect(lineCalls()).toHaveLength(0);
  });

  it('角色群發：users where role in [...] limit 501；source＝target:<targetType>', async () => {
    fakeState.docsHandler = () => users(12);
    const out = await queueLinePushByTarget(msg({ targetType: 'coach_up', category: 'activity' }));
    expect(out).toEqual({ status: 'queued', total: 12, failed: 0 });
    const q = fakeState.reads[0]?.q;
    expect(q?.constraints.find((c) => c.type === 'where')?.args).toEqual(['role', 'in', ['coach', 'captain', 'venue_owner', 'admin', 'super_admin']]);
    // 測試同步更新：上限判斷改 limit(N+1)。
    expect(limitOf(q)).toBe(LINE_PUSH_ROLE_LIMIT + 1);
    expect(lineCalls()).toHaveLength(12);
    expect(lineCalls()[0]).toMatchObject({ category: 'activity', source: 'target:coach_up' });
    expect(totalReads()).toBeLessThanOrEqual(LINE_PUSH_ROLE_LIMIT + 1);
  });

  it('角色群發剛好 500 人：照推', async () => {
    fakeState.docsHandler = () => users(LINE_PUSH_ROLE_LIMIT);
    expect(await queueLinePushByTarget(msg({ targetType: 'admin' }))).toEqual({ status: 'queued', total: 500, failed: 0 });
  });

  it('角色群發讀到 501：整批不推', async () => {
    // 測試同步更新：原本讀到 500 就算超過，改為 501 才算。
    fakeState.docsHandler = () => users(LINE_PUSH_ROLE_LIMIT + 1);
    expect(await queueLinePushByTarget(msg({ targetType: 'admin' }))).toEqual({ status: 'overLimit', limit: 500 });
    expect(lineCalls()).toHaveLength(0);
  });

  it('單人推播失敗只計數，不往外拋', async () => {
    fakeState.docsHandler = () => users(3);
    callFn.mockImplementation(async (_name: string, req: { uid: string }) => {
      if (req.uid === 'U1') throw new Error('resource-exhausted');
      return { queued: true };
    });
    expect(await queueLinePushByTarget(msg({ targetType: 'admin' }))).toEqual({ status: 'queued', total: 3, failed: 1 });
  });

  describe('同一人有舊文件（文件 ID ≠ uid）＋正本（文件 ID == uid）', () => {
    // 舊文件多半缺 uid 欄位、只有 lineUserId；保留遷移前的俱樂部／角色。
    const LEGACY = { id: 'legacyDoc1', data: { lineUserId: 'Ualice', teamId: 'tm_1', role: 'coach' } };
    const CANON_IN_TEAM = { id: 'Ualice', data: { uid: 'Ualice', lineUserId: 'Ualice', teamIds: ['tm_1'], role: 'coach' } };
    const CANON_LEFT = { id: 'Ualice', data: { uid: 'Ualice', lineUserId: 'Ualice', teamIds: [], role: 'user' } };

    function route(byField: Record<string, FakeDoc[]>, existing: FakeDoc[] = []): void {
      fakeState.docsHandler = (q) => {
        const w = q.constraints.find((c) => c.type === 'where')?.args ?? [];
        if (w[0] === '__name__') return existing.filter((d) => (w[2] as string[]).includes(d.id));
        return byField[String(w[0])] ?? [];
      };
    }

    it('兩份都在俱樂部查詢結果：只推一位、用正本 uid，不多讀', async () => {
      route({ teamIds: [CANON_IN_TEAM, { id: 'U2', data: { uid: 'U2' } }], teamId: [LEGACY] });
      const out = await queueLinePushByTarget(msg({ targetType: 'team', targetTeamId: 'tm_1' }));
      expect(out).toEqual({ status: 'queued', total: 2, failed: 0 });
      expect(lineCalls().map((c) => (c as { uid: string }).uid).sort()).toEqual(['U2', 'Ualice']);
      expect(fakeState.reads).toHaveLength(2);
    });

    it('舊文件殘留已退隊的俱樂部：正本存在但不在此隊 → 不推', async () => {
      route({ teamIds: [{ id: 'U2', data: { uid: 'U2' } }], teamId: [LEGACY] }, [CANON_LEFT]);
      const out = await queueLinePushByTarget(msg({ targetType: 'team', targetTeamId: 'tm_1' }));
      expect(out).toEqual({ status: 'queued', total: 1, failed: 0 });
      expect(lineCalls()).toEqual([expect.objectContaining({ uid: 'U2' })]);
      const verify = fakeState.reads[2]?.q;
      expect(verify?.constraints.find((c) => c.type === 'where')?.args).toEqual(['__name__', 'in', ['Ualice']]);
      expect(limitOf(verify)).toBe(1);
    });

    it('舊文件殘留舊角色：正本已降級 → 角色群發不推', async () => {
      route({ role: [LEGACY, { id: 'U2', data: { uid: 'U2', role: 'coach' } }] }, [CANON_LEFT]);
      expect(await queueLinePushByTarget(msg({ targetType: 'coach' }))).toEqual({ status: 'queued', total: 1, failed: 0 });
      expect(lineCalls()).toEqual([expect.objectContaining({ uid: 'U2' })]);
    });

    it('只有舊文件、沒有正本（尚未遷移）：照 A 以 lineUserId 收信', async () => {
      route({ teamId: [LEGACY] }, []);
      expect(await queueLinePushByTarget(msg({ targetType: 'team', targetTeamId: 'tm_1' }))).toEqual({ status: 'queued', total: 1, failed: 0 });
      expect(lineCalls()).toEqual([expect.objectContaining({ uid: 'Ualice' })]);
    });

    it('只有正本的一般情況：不補查、照常推', async () => {
      route({ teamIds: users(3) });
      expect(await queueLinePushByTarget(msg({ targetType: 'team', targetTeamId: 'tm_1' }))).toEqual({ status: 'queued', total: 3, failed: 0 });
      expect(fakeState.reads).toHaveLength(2);
    });

    it('鍵不是合法文件 ID（含 / 、 . 、 .. 、 __x__）：不放進補查（避免整批拋錯），照 A 以鍵送', async () => {
      const bad = ['a/b', '.', '..', '__x__'].map((k, i) => ({ id: `bad${i}`, data: { lineUserId: k, role: 'admin' } }));
      route({ role: [...bad, LEGACY] }, []);
      fakeState.docsHandler = ((orig) => (q: Parameters<typeof orig>[0]) => {
        const w = q.constraints.find((c) => c.type === 'where')?.args ?? [];
        if (w[0] === '__name__' && (w[2] as string[]).some((k) => k.includes('/') || k === '.' || k === '..' || /^__.*__$/.test(k))) {
          throw new Error('invalid document id');
        }
        return orig(q);
      })(fakeState.docsHandler);
      const out = await queueLinePushByTarget(msg({ targetType: 'admin' }));
      expect(out).toEqual({ status: 'queued', total: 5, failed: 0 });
      const verify = fakeState.reads.filter((r) => r.q?.constraints.some((c) => c.args[0] === '__name__'));
      expect(verify.map((r) => r.q?.constraints.find((c) => c.type === 'where')?.args[2])).toEqual([['Ualice']]);
    });

    it('補查正本每次最多 30 個', async () => {
      const legacy = Array.from({ length: 31 }, (_, i) => ({ id: `old${i}`, data: { lineUserId: `L${i}`, role: 'admin' } }));
      route({ role: legacy }, []);
      expect(await queueLinePushByTarget(msg({ targetType: 'admin' }))).toEqual({ status: 'queued', total: 31, failed: 0 });
      const verifyLimits = fakeState.reads.slice(1).map((r) => limitOf(r.q));
      expect(verifyLimits).toEqual([30, 1]);
    });
  });

  it('從不使用 collectionGroup，也不讀無條件的 users 全集合', async () => {
    fakeState.docsHandler = () => users(2);
    for (const targetType of ['all', 'coach', 'captain', 'venue_owner', 'coach_up', 'admin', 'team', 'individual']) {
      await queueLinePushByTarget(msg({ targetType, targetTeamId: 'tm_1', targetUid: 'U9' }));
    }
    expect(fakeSdk.collectionGroup).not.toHaveBeenCalled();
    for (const r of fakeState.reads) {
      expect(r.q?.constraints.some((c) => c.type === 'where')).toBe(true);
      expect(limitOf(r.q)).not.toBeNull();
    }
  });
});
