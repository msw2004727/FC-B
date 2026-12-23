/**
 * 使用真的 form-model、club-policy、teams-create、op-log、
 * recalculateRole 與 bestEffort；Firebase、Callable、目錄、上傳及投遞為 mock。
 *
 * 所有直接寫入均檢查集合，只允許 teams 與 operationLogs。
 * 此附件環境不可執行命令；本測試尚未實際執行。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryVerification } from '@/features/events/data/user-directory';
import type { TeamFormValues } from './team-form-model';
import type { TeamDoc } from './types';
import type {
  SubmitCreateTeamInput,
  SubmitEditTeamInput,
  TeamFormViewer,
} from './team-form-actions';

const mocks = vi.hoisted(() => ({
  getFirebase: vi.fn(),
  doc: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  callFn: vi.fn(),
  deliverInboxMessage: vi.fn(),
  uploadImageDataUrl: vi.fn(),
  verifyUserDirectorySelection: vi.fn(),
  generateId: vi.fn(),
  invalidateTeams: vi.fn(),
  loadTeamMembers: vi.fn(),
  trace: [] as string[],
}));

vi.mock('@/data/firebase', () => ({ getFirebase: mocks.getFirebase }));
const transactionWrites = vi.hoisted((): unknown[] => []);
vi.mock('firebase/firestore', () => ({
  doc: mocks.doc,
  setDoc: mocks.setDoc,
  updateDoc: mocks.updateDoc,
  // 換封面走交易：寫入轉給 updateDoc，讓 editedFields 等工具共用。
  runTransaction: vi.fn(async (_db: unknown, run: (tx: unknown) => Promise<unknown>) => run({
    get: async () => ({ exists: () => true, data: () => ({}) }),
    update: (...args: unknown[]) => { transactionWrites.push(mocks.updateDoc(...args)); },
  }).then(() => Promise.all(transactionWrites.splice(0)))),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
  deleteField: vi.fn(() => ({ __deleteField: true })),
}));
const tallied = vi.hoisted((): string[] => []);
vi.mock('@/core/tally', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/tally')>()),
  tallyWrite: (name: string, run: () => Promise<unknown>) => { tallied.push(name); return run(); },
}));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn }));
vi.mock('@/data/inbox-delivery', () => ({
  deliverInboxMessage: mocks.deliverInboxMessage,
}));
vi.mock('@/features/events/data/event-cover-upload', () => ({
  DEFAULT_EVENT_COVER_URL: 'https://toosterx.com/LOGO/Nocoverimage%20set.png',
  uploadImageDataUrl: mocks.uploadImageDataUrl,
}));
vi.mock('@/features/events/data/user-directory', () => ({
  verifyUserDirectorySelection: mocks.verifyUserDirectorySelection,
}));
vi.mock('@/data/ids', () => ({
  ID_PREFIX: { team: 'tm_' },
  generateId: mocks.generateId,
}));
vi.mock('./teams-repo', () => ({
  invalidateTeams: mocks.invalidateTeams,
  loadTeamMembers: mocks.loadTeamMembers,
}));
// 成員管理模組的其他寫入能力不屬本卡；若意外呼叫，測試直接失敗。
vi.mock('./teams-write', async (importOriginal) => ({
  writeTeamCover: (await importOriginal<typeof import('./teams-write')>()).writeTeamCover,
  saveTeamRoleChange: () => { throw new Error('unexpected member role write'); },
  saveTeamMemberNote: () => { throw new Error('unexpected member note write'); },
}));

import * as opLog from '@/data/op-log';
import { recalculateRole } from '../components/legacy/member-management-actions';
import {
  DEFAULT_TEAM_COVER_URL,
  resolveDefaultTeamCoverImage,
  submitCreateTeam,
  submitEditTeam,
} from './team-form-actions';
import { TW_REGIONS_WITH_OTHER } from './taiwan-regions';

const teamId = 'tm_1792700000000_abc123';
const timestamp = { __serverTimestamp: true };
const db = {};
const names: Record<string, string> = {
  cap: '主席甲',
  lead: '經理甲',
  coach: '教練甲',
  nextCap: '主席乙',
  nextLead: '經理乙',
  nextCoach: '教練乙',
};

type Ref = { collection: string; id: string };
type Fields = Record<string, unknown>;

function viewer(
  uid: string | null = 'cap',
  permissions: readonly string[] = ['team.create', 'team.assign_coach'],
): TeamFormViewer {
  return {
    uid,
    displayName: '操作者',
    hasPermission: code => permissions.includes(code),
  };
}

function values(): TeamFormValues {
  return {
    type: 'education',
    sportTag: 'football',
    name: ' 測試俱樂部 ',
    nameEn: ' Test Club ',
    nationality: '台灣',
    region: TW_REGIONS_WITH_OTHER[0]!,
    founded: '2026',
    contact: ' 聯絡資料 ',
    bio: ' 俱樂部簡介 ',
    eduAccepting: false,
    contactLinksEnabled: false,
    contactLinkDrafts: [],
    captain: { uid: 'cap', name: '過期主席名' },
    leaders: [{ uid: 'lead', name: '過期經理名' }],
    coaches: [{ uid: 'coach', name: '過期教練名' }],
    unresolvedLeaderNames: [],
    unresolvedCoachNames: [],
    unresolvedCaptainName: '',
  };
}

function team(): TeamDoc {
  return {
    id: teamId,
    _docId: 'legacy-document',
    name: '舊名稱',
    captainUid: 'cap',
    captain: '主席甲',
    captainName: '主席甲',
    leaderUids: ['lead'],
    leaderNames: ['經理甲'],
    coachUids: ['coach'],
    coachNames: ['教練甲'],
    image: 'https://example.test/old-cover',
    imageVariants: {
      cover: 'https://example.test/old-cover',
      card: 'https://example.test/old-card',
    },
  };
}

const DIRECT_CREATE = ['team.create', 'team.assign_coach', 'team.manage_all'] as const;

function createInput(
  overrides: Partial<SubmitCreateTeamInput> = {},
): SubmitCreateTeamInput {
  // 12-07 俱樂部統一（§3.1390／§3.1391 a）：直接寫 teams 只留給 canManageAnyTeam，直接建立的測試改帶 team.manage_all。
  return { viewer: viewer('cap', DIRECT_CREATE), values: values(), images: {}, ...overrides };
}

function editInput(
  overrides: Partial<SubmitEditTeamInput> = {},
): SubmitEditTeamInput {
  return { viewer: viewer(), team: team(), values: values(), images: {}, ...overrides };
}

function verification(uids: string[]): DirectoryVerification {
  return {
    ok: true,
    users: uids.map(uid => ({
      uid,
      name: names[uid] || uid,
      displayName: names[uid] || uid,
      pictureUrl: '',
      role: 'user',
    })),
    missingUids: [],
    reason: '',
  };
}

function writes(collection: string): unknown[][] {
  return mocks.setDoc.mock.calls.filter(
    ([ref]) => (ref as Ref).collection === collection,
  );
}

function createdFields(): Fields {
  const call = writes('teams')[0];
  expect(call).toBeDefined();
  return call![1] as Fields;
}

function editedFields(): Fields {
  const call = mocks.updateDoc.mock.calls[0];
  expect(call).toBeDefined();
  return call![1] as Fields;
}

function logFields(): Fields[] {
  return writes('operationLogs').map(call => call[1] as Fields);
}

function recalcUids(): string[] {
  return mocks.callFn.mock.calls
    .filter(([name]) => name === 'autoPromoteTeamRole')
    .map(([, input]) => (input as { targetUid: string }).targetUid);
}

function lineTargets(): string[] {
  return mocks.callFn.mock.calls
    .filter(([name]) => name === 'enqueuePrivilegedLineNotification')
    .map(([, input]) => (input as { uid: string }).uid);
}

function expectNoSideEffects(): void {
  expect(mocks.callFn).not.toHaveBeenCalled();
  expect(mocks.deliverInboxMessage).not.toHaveBeenCalled();
  expect(writes('operationLogs')).toHaveLength(0);
}

function expectNoWrites(): void {
  expect(mocks.setDoc).not.toHaveBeenCalled();
  expect(mocks.updateDoc).not.toHaveBeenCalled();
  expect(mocks.invalidateTeams).not.toHaveBeenCalled();
  expectNoSideEffects();
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.trace.length = 0;
  mocks.getFirebase.mockResolvedValue({ db });
  // 12-07 俱樂部統一（F9）：非管理員新增幹部限成員；預設名冊含所有測試 UID。
  mocks.loadTeamMembers.mockResolvedValue(Object.keys(names).map(uid => ({ uid })));
  mocks.doc.mockImplementation((_db: unknown, collection: string, id: string) => ({
    collection, id,
  }));
  mocks.generateId.mockImplementation(() => {
    mocks.trace.push('id');
    return teamId;
  });
  mocks.verifyUserDirectorySelection.mockImplementation(async (uids: string[]) => {
    mocks.trace.push('verify');
    return verification(uids);
  });
  mocks.uploadImageDataUrl.mockImplementation(async (_data: string, path: string) => {
    mocks.trace.push(`upload:${path}`);
    return `https://example.test/${path}`;
  });
  mocks.setDoc.mockImplementation(async (ref: Ref) => {
    mocks.trace.push(`set:${ref.collection}`);
  });
  mocks.updateDoc.mockImplementation(async (ref: Ref) => {
    mocks.trace.push(`update:${ref.collection}`);
  });
  mocks.invalidateTeams.mockImplementation(() => {
    mocks.trace.push('invalidate');
  });
  mocks.callFn.mockImplementation(async (name: string) => {
    mocks.trace.push(`call:${name}`);
    return {};
  });
  mocks.deliverInboxMessage.mockImplementation(async () => {
    mocks.trace.push('inbox');
    return {};
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  try {
    // 非空成功案例也會跑此斷言，避免只以「沒有寫入」形成空泛驗收。
    for (const [ref] of [...mocks.setDoc.mock.calls, ...mocks.updateDoc.mock.calls]) {
      expect(['teams', 'operationLogs']).toContain((ref as Ref).collection);
    }
    for (const [, collection] of mocks.doc.mock.calls) {
      expect(['teams', 'operationLogs']).toContain(collection);
    }
  } finally {
    vi.restoreAllMocks();
  }
});

describe('卡 1b 退修：教練指派權限', () => {
  it.each(['create', 'edit'] as const)(
    '%s 無權限新增已解析教練，在目錄驗證、上傳及寫入前拒絕',
    async (mode) => {
      const currentViewer = viewer('cap', ['team.create']);
      const input = mode === 'create'
        ? createInput({ viewer: currentViewer, images: { coverDataUrl: 'data:cover' } })
        : editInput({ viewer: currentViewer, images: { coverDataUrl: 'data:cover' } });
      input.values.coaches.push({ uid: 'nextCoach', name: '教練乙' });

      const result = mode === 'create'
        ? await submitCreateTeam(input)
        : await submitEditTeam(input as SubmitEditTeamInput);

      expect(result).toEqual({
        ok: false, reason: 'forbidden', message: '權限不足',
      });
      expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
      expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
      expect(mocks.generateId).not.toHaveBeenCalled();
      expectNoWrites();
    },
  );

  it('建立時未連結的教練姓名也需要指派權限', async () => {
    const input = createInput({ viewer: viewer('cap', ['team.create']) });
    input.values.coaches = [];
    input.values.unresolvedCoachNames = ['舊教練'];

    expect(await submitCreateTeam(input)).toEqual({
      ok: false, reason: 'forbidden', message: '權限不足',
    });
    expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
    expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it('建立：team.manage_all 直接建立可指派教練', async () => {
    const result = await submitCreateTeam(createInput({
      viewer: viewer('cap', ['team.create', 'team.manage_all']),
    }));
    expect(result).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(createdFields()['coachUids']).toEqual(['coach']);
  });

  // 12-07 俱樂部統一（§3.1391 a）：修正前 team.create＋教練權限但沒有 team.manage_all 會直接寫 teams（應失敗）。
  it.each([
    'team.assign_coach',
    'team.manage.entry',
  ])('建立：team.create＋%s 但沒有 team.manage_all 走 createUserTeam，不能帶教練', async (permission) => {
    const result = await submitCreateTeam(createInput({
      viewer: viewer('cap', ['team.create', permission]),
    }));
    expect(result).toEqual({ ok: false, reason: 'forbidden', message: '權限不足' });
    expect(mocks.callFn).not.toHaveBeenCalled();
    expect(mocks.generateId).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it.each([
    'team.assign_coach',
    'team.manage_all',
    'team.manage.entry',
  ])('編輯：%s 單獨提供新增教練權限', async (permission) => {
    const input = editInput({ viewer: viewer('cap', [permission]) });
    input.values.coaches.push({ uid: 'nextCoach', name: '教練乙' });

    expect(await submitEditTeam(input))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['coachUids']).toEqual(['coach', 'nextCoach']);
    expect(lineTargets()).toEqual(['nextCoach']);
  });

  it('無指派權限但教練未變仍可儲存', async () => {
    expect(await submitEditTeam(editInput({ viewer: viewer('cap', []) })))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['coachUids']).toEqual(['coach']);
    expect(lineTargets()).toEqual([]);
  });

  it('無指派權限但只移除教練仍可儲存', async () => {
    const input = editInput({ viewer: viewer('cap', []) });
    input.values.coaches = [];

    expect(await submitEditTeam(input))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['coachUids']).toEqual([]);
    expect(lineTargets()).toEqual([]);
    expect(logFields()).toContainEqual(expect.objectContaining({
      type: 'team_position',
      typeName: '俱樂部職位變更',
      content: '移除「教練甲」的「測試俱樂部」教練職位',
    }));
  });

  it('建立時沒有教練不需要指派權限', async () => {
    const input = createInput({ viewer: viewer('cap', ['team.create', 'team.manage_all']) });
    input.values.coaches = [];

    expect(await submitCreateTeam(input))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(createdFields()['coachUids']).toEqual([]);
  });
});

describe('卡 1b 退修：送出快照', () => {
  it.each(['create', 'edit'] as const)(
    '%s 等待目錄時修改原表單及圖片，不改變寫入、差異及通知',
    async (mode) => {
      const input = editInput({
        images: { coverDataUrl: 'data:original-cover', crestDataUrl: 'data:original-crest' },
        ...(mode === 'create' ? { viewer: viewer('cap', DIRECT_CREATE) } : {}),
      });
      input.values.unresolvedLeaderNames = ['未連結經理'];
      input.values.unresolvedCoachNames = ['未連結教練'];
      input.values.unresolvedCaptainName = '未連結主席';
      input.values.contactLinksEnabled = true;
      input.values.contactLinkDrafts = ['https://example.test/original'];

      let finish!: (result: DirectoryVerification) => void;
      mocks.verifyUserDirectorySelection.mockImplementationOnce(
        () => new Promise<DirectoryVerification>((resolve) => { finish = resolve; }),
      );
      const pending = mode === 'create'
        ? submitCreateTeam(input)
        : submitEditTeam(input);

      await vi.waitFor(() =>
        expect(mocks.verifyUserDirectorySelection).toHaveBeenCalledTimes(1));
      expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
      expectNoWrites();

      // 同時測物件欄位突變、物件替換、陣列 push 與字串陣列修改。
      input.values.captain!.uid = 'mutatedCaptain';
      input.values.captain!.name = '等待期間主席';
      input.values.captain = { uid: 'nextCap', name: '替換主席' };
      input.values.leaders[0]!.uid = 'mutatedLeader';
      input.values.leaders[0]!.name = '等待期間經理';
      input.values.leaders.push({ uid: 'nextLead', name: '新增經理' });
      input.values.coaches[0]!.uid = 'mutatedCoach';
      input.values.coaches[0]!.name = '等待期間教練';
      input.values.coaches.push({ uid: 'nextCoach', name: '新增教練' });
      input.values.unresolvedLeaderNames[0] = '被改的未連結經理';
      input.values.unresolvedCoachNames.push('被加的未連結教練');
      input.values.unresolvedCaptainName = '被改的未連結主席';
      input.values.contactLinkDrafts[0] = 'https://example.test/changed';
      input.values.contactLinksEnabled = false;
      input.values.name = '等待期間改名';
      input.values.eduAccepting = true;
      input.images.coverDataUrl = 'data:changed-cover';
      input.images.crestDataUrl = 'data:changed-crest';

      // 編輯差異與名稱快取也必須保留送出時的基準。
      input.team.coachUids = ['mutatedCoach'];
      input.team.leaderUids = ['mutatedLeader'];
      input.team.captainUid = 'mutatedCaptain';

      finish(verification(['cap', 'lead', 'coach']));
      expect(await pending).toEqual({ ok: true, teamId, roleSyncOk: true });

      expect(mocks.verifyUserDirectorySelection)
        .toHaveBeenCalledExactlyOnceWith(['cap', 'lead', 'coach']);
      const fields = mode === 'create' ? createdFields() : editedFields();
      expect(fields).toMatchObject({
        name: '測試俱樂部',
        leaderUids: ['lead'],
        leaderNames: ['經理甲', '未連結經理'],
        coachUids: ['coach'],
        coachNames: ['教練甲', '未連結教練'],
        contactLinksEnabled: true,
        contactLinks: [
          expect.objectContaining({ url: 'https://example.test/original' }),
        ],
      });
      if (mode === 'create') {
        expect(fields).toMatchObject({
          captainUid: 'cap',
          captainName: '主席甲',
          eduSettings: { acceptingStudents: false, teachingEnabled: true },
        });
      } else {
        // 12-07 俱樂部統一：編輯不寫主席欄位；非管理員不寫 eduSettings。
        for (const key of ['captainUid', 'captain', 'captainName', 'eduSettings']) {
          expect(fields).not.toHaveProperty(key);
        }
      }
      expect(mocks.uploadImageDataUrl).toHaveBeenNthCalledWith(
        2, 'data:original-cover', `teams/${teamId}_cover`,
      );
      expect(mocks.uploadImageDataUrl).toHaveBeenNthCalledWith(
        1, 'data:original-crest', `teams/${teamId}_avatar`,
      );
      expect(recalcUids()).toEqual(mode === 'create'
        ? ['cap', 'lead', 'coach']
        : ['cap', 'coach']);
      expect(lineTargets()).toEqual(mode === 'create' ? ['cap', 'lead', 'coach'] : []);
      expect(mocks.deliverInboxMessage.mock.calls.map(
        ([message]) => (message as { targetUid: string }).targetUid,
      )).toEqual(mode === 'create' ? ['cap', 'lead', 'coach'] : []);

      const written = JSON.stringify([
        ...mocks.setDoc.mock.calls, ...mocks.updateDoc.mock.calls,
      ]);
      for (const uid of [
        'mutatedCaptain', 'mutatedLeader', 'mutatedCoach',
        'nextCap', 'nextLead', 'nextCoach',
      ]) {
        expect(written).not.toContain(uid);
        expect(recalcUids()).not.toContain(uid);
        expect(lineTargets()).not.toContain(uid);
      }
    },
  );

  it('編輯無主席 UID 時照常儲存，且不寫主席欄位', async () => {
    const input = editInput();
    input.team.captainUid = '';
    input.team.ownerUid = 'cap';
    input.values.captain = null;
    input.values.unresolvedCaptainName = '舊主席姓名';

    let finish!: (result: DirectoryVerification) => void;
    mocks.verifyUserDirectorySelection.mockImplementationOnce(
      () => new Promise<DirectoryVerification>((resolve) => { finish = resolve; }),
    );
    const pending = submitEditTeam(input);
    await vi.waitFor(() =>
      expect(mocks.verifyUserDirectorySelection).toHaveBeenCalledTimes(1));

    input.values.unresolvedCaptainName = '等待期間改名';
    finish(verification(['lead', 'coach']));

    expect(await pending).toEqual({ ok: true, teamId, roleSyncOk: true });
    for (const key of ['captainUid', 'captain', 'captainName']) {
      expect(editedFields()).not.toHaveProperty(key);
    }
  });

  it.each(['create', 'edit'] as const)(
    '%s deferred 回應未涵蓋快照 UID，即使原表單已改成回應 UID 仍拒絕',
    async (mode) => {
      const input = editInput({
        images: { coverDataUrl: 'data:cover' },
        ...(mode === 'create' ? { viewer: viewer('cap', DIRECT_CREATE) } : {}),
      });
      let finish!: (result: DirectoryVerification) => void;
      mocks.verifyUserDirectorySelection.mockImplementationOnce(
        () => new Promise<DirectoryVerification>((resolve) => { finish = resolve; }),
      );
      const pending = mode === 'create'
        ? submitCreateTeam(input)
        : submitEditTeam(input);
      await vi.waitFor(() =>
        expect(mocks.verifyUserDirectorySelection).toHaveBeenCalledTimes(1));

      input.values.leaders[0]!.uid = 'nextLead';
      finish(verification(['cap', 'nextLead', 'coach']));

      expect(await pending).toEqual({
        ok: false,
        reason: 'verify-failed',
        message: '無法確認人員資料，請重新搜尋後再試',
      });
      expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
      expectNoWrites();
    },
  );

  it.each(['create', 'edit'] as const)(
    '%s users 含 UID 但 missingUids 同時列出時仍拒絕',
    async (mode) => {
      const response = verification(['cap', 'lead', 'coach']);
      response.missingUids = [' lead '];
      mocks.verifyUserDirectorySelection.mockResolvedValueOnce(response);
      const input = editInput({
        images: { coverDataUrl: 'data:cover' },
        ...(mode === 'create' ? { viewer: viewer('cap', DIRECT_CREATE) } : {}),
      });

      expect(await (mode === 'create'
        ? submitCreateTeam(input)
        : submitEditTeam(input))).toEqual({
        ok: false,
        reason: 'verify-failed',
        message: '無法確認人員資料，請重新搜尋後再試',
      });
      expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
      expectNoWrites();
    },
  );
});

describe('卡 1b 退修：移除職務日誌', () => {
  it.each([
    ['leader', 'lead', '經理'],
    ['coach', 'coach', '教練'],
  ] as const)('單獨移除 %s：優先使用目錄姓名，不寄指派通知', async (role, uid, label) => {
    const input = editInput({ viewer: viewer('cap', []) });
    if (role === 'leader') input.values.leaders = [];
    else input.values.coaches = [];

    mocks.verifyUserDirectorySelection.mockImplementation(async (uids: string[]) => {
      const result = verification(uids);
      if (uids.length === 1 && uids[0] === uid) {
        result.users[0]!.name = `目錄${label}`;
        result.users[0]!.displayName = `目錄${label}`;
      }
      return result;
    });

    expect(await submitEditTeam(input))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(logFields().map(log => log['content'])).toEqual([
      '編輯「測試俱樂部」',
      `移除「目錄${label}」的「測試俱樂部」${label}職位`,
    ]);
    expect(logFields()[1]).toMatchObject({
      type: 'team_position',
      typeName: '俱樂部職位變更',
      actorUid: 'cap',
      operator: '操作者',
    });
    expect(lineTargets()).toEqual([]);
    expect(mocks.deliverInboxMessage).not.toHaveBeenCalled();
    expect(recalcUids()).toContain(uid);
    expect(mocks.verifyUserDirectorySelection)
      .toHaveBeenNthCalledWith(2, [uid]);
  });

  it.each(['missing', 'reject'] as const)(
    '舊人員目錄 %s：快取存在用快取，沒有名稱用 ?',
    async (mode) => {
      const input = editInput({ viewer: viewer('cap', []) });
      input.values.leaders = [];
      input.values.coaches = [];
      input.team.leaderNames = ['快取經理'];
      input.team.coachNames = [];
      mocks.verifyUserDirectorySelection.mockResolvedValueOnce(verification(['cap']));
      if (mode === 'missing') {
        mocks.verifyUserDirectorySelection.mockResolvedValueOnce({
          ...verification([]),
          ok: false,
          missingUids: ['lead', 'coach'],
        });
      } else {
        mocks.verifyUserDirectorySelection.mockRejectedValueOnce(new Error('offline'));
      }

      expect(await submitEditTeam(input))
        .toEqual({ ok: true, teamId, roleSyncOk: true });
      expect(logFields().map(log => log['content'])).toEqual([
        '編輯「測試俱樂部」',
        '移除「快取經理」的「測試俱樂部」經理職位',
        '移除「?」的「測試俱樂部」教練職位',
      ]);
      for (const log of logFields().slice(1)) {
        expect(log).toMatchObject({
          type: 'team_position', typeName: '俱樂部職位變更',
        });
      }
      expect(lineTargets()).toEqual([]);
      expect(recalcUids()).toEqual(['cap', 'coach', 'lead']);
    },
  );

  it('目錄查無時支援舊 leaderUid/leader 及 coaches 名稱快取', async () => {
    const input = editInput({ viewer: viewer('cap', []) });
    input.values.leaders = [];
    input.values.coaches = [];
    delete input.team.leaderUids;
    delete input.team.leaderNames;
    input.team.leaderUid = 'lead';
    input.team.leader = '相容經理';
    delete input.team.coachNames;
    input.team.coaches = ['相容教練'];
    mocks.verifyUserDirectorySelection
      .mockResolvedValueOnce(verification(['cap']))
      .mockResolvedValueOnce({
        ...verification([]), missingUids: ['lead', 'coach'],
      });

    expect(await submitEditTeam(input))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(logFields().map(log => log['content'])).toEqual([
      '編輯「測試俱樂部」',
      '移除「相容經理」的「測試俱樂部」經理職位',
      '移除「相容教練」的「測試俱樂部」教練職位',
    ]);
  });
});

describe('卡 1b 退修：角色同步回應', () => {
  it.each([
    { response: null, expected: false },
    { response: { success: false }, expected: false },
    {
      response: { success: true, oldRole: 'user', newRole: 'coach' },
      expected: true,
    },
    { response: { skipped: true }, expected: true },
  ])('建立回應 $response → roleSyncOk=$expected', async ({ response, expected }) => {
    mocks.callFn.mockImplementation(async (name: string) =>
      name === 'autoPromoteTeamRole' ? response : {});

    expect(await submitCreateTeam(createInput()))
      .toEqual({ ok: true, teamId, roleSyncOk: expected });
    expect(writes('teams')).toHaveLength(1);
    expect(recalcUids()).toEqual(['cap', 'lead', 'coach']);
    expect(lineTargets()).toEqual(['cap', 'lead', 'coach']);
    expect(logFields()).toHaveLength(4);
    expect(logFields().some(log => log['type'] === 'role')).toBe(false);
  });

  it.each([
    { response: null, expected: false },
    { response: { success: false }, expected: false },
    { response: { success: true }, expected: true },
    { response: { skipped: true }, expected: true },
  ])('編輯被移除者回應 $response → roleSyncOk=$expected', async ({ response, expected }) => {
    const input = editInput();
    input.values.coaches = [];
    mocks.callFn.mockImplementation(async (
      name: string,
      args: { targetUid?: string },
    ) => name === 'autoPromoteTeamRole' && args.targetUid === 'coach'
      ? response
      : { success: true });

    expect(await submitEditTeam(input))
      .toEqual({ ok: true, teamId, roleSyncOk: expected });
    expect(mocks.updateDoc).toHaveBeenCalledTimes(1);
    expect(recalcUids()).toEqual(['cap', 'coach']);
    expect(lineTargets()).toEqual([]);
  });

  it('recalculateRole 原樣回傳 Callable 回應物件', async () => {
    const response = { success: true, oldRole: 'user', newRole: 'coach' };
    mocks.callFn.mockResolvedValueOnce(response);

    expect(await recalculateRole('coach', teamId)).toBe(response);
    expect(mocks.callFn).toHaveBeenCalledExactlyOnceWith(
      'autoPromoteTeamRole', { targetUid: 'coach', teamId },
    );
  });

  it('recalculateRole 暫時性錯誤重試一次，回傳第二次回應物件', async () => {
    const response = { success: true, targetUid: 'coach' };
    mocks.callFn
      .mockRejectedValueOnce({ code: 'functions/unavailable' })
      .mockResolvedValueOnce(response);

    expect(await recalculateRole('coach', teamId)).toBe(response);
    expect(mocks.callFn).toHaveBeenCalledTimes(2);
    expect(mocks.callFn).toHaveBeenNthCalledWith(
      2, 'autoPromoteTeamRole', { targetUid: 'coach', teamId },
    );
  });

  it('暫時性錯誤重試一次後 success:true，送出 roleSyncOk=true', async () => {
    let attempts = 0;
    mocks.callFn.mockImplementation(async (
      name: string,
      args: { targetUid?: string },
    ) => {
      if (name === 'autoPromoteTeamRole') {
        if (args.targetUid === 'lead') {
          attempts += 1;
          if (attempts === 1) throw { code: 'functions/unavailable' };
        }
        return { success: true, targetUid: args.targetUid };
      }
      return {};
    });

    expect(await submitCreateTeam(createInput()))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(attempts).toBe(2);
    expect(recalcUids().filter(uid => uid === 'lead')).toHaveLength(2);
  });
});

describe('submitCreateTeam', () => {
  it('完整流程、每一欄 payload、通知與操作日誌', async () => {
    const now = () => 1792700000000;
    const result = await submitCreateTeam(createInput({
      images: { coverDataUrl: 'data:image/png;base64,cover', crestDataUrl: 'data:image/png;base64,crest' },
      now,
    }));

    expect(result).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(mocks.verifyUserDirectorySelection)
      .toHaveBeenCalledExactlyOnceWith(['cap', 'lead', 'coach']);
    expect(mocks.generateId).toHaveBeenCalledExactlyOnceWith('tm_');
    expect(mocks.uploadImageDataUrl).toHaveBeenNthCalledWith(
      2, 'data:image/png;base64,cover', `teams/${teamId}_cover`, now,
    );
    expect(mocks.uploadImageDataUrl).toHaveBeenNthCalledWith(
      1, 'data:image/png;base64,crest', `teams/${teamId}_avatar`, now,
    );
    expect(createdFields()).toEqual({
      id: teamId,
      name: '測試俱樂部',
      nameEn: 'Test Club',
      nationality: '台灣',
      region: values().region,
      founded: '2026',
      contact: '聯絡資料',
      bio: '俱樂部簡介',
      contactLinksEnabled: false,
      contactLinks: [],
      leader: '經理甲',
      leaderUid: 'lead',
      leaders: ['經理甲'],
      leaderUids: ['lead'],
      leaderNames: ['經理甲'],
      captain: '主席甲',
      captainUid: 'cap',
      captainName: '主席甲',
      coaches: ['教練甲'],
      coachUids: ['coach'],
      coachNames: ['教練甲'],
      type: 'education',
      sportTag: 'football',
      teachingEnabled: true,
      eduSettings: { acceptingStudents: false, teachingEnabled: true },
      members: 3,
      image: `https://example.test/teams/${teamId}_cover`,
      imageVariants: {
        cover: `https://example.test/teams/${teamId}_cover`,
      },
      active: true,
      pinned: false,
      pinOrder: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      gf: 0,
      ga: 0,
      history: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    expect(writes('teams')[0]).toHaveLength(2);
    // 隊徽不進建立資料，建立後補寫一次。
    expect(mocks.updateDoc).toHaveBeenCalledTimes(1);
    expect(editedFields()).toEqual({ avatarUrl: `https://example.test/teams/${teamId}_avatar`, updatedAt: timestamp });
    expect(mocks.trace.slice(0, 6)).toEqual([
      'verify', 'id',
      `upload:teams/${teamId}_avatar`,
      `upload:teams/${teamId}_cover`,
      'set:teams', 'invalidate',
    ]);
    for (const entry of ['call:autoPromoteTeamRole', 'inbox', 'set:operationLogs']) {
      expect(mocks.trace.indexOf(entry)).toBeGreaterThan(mocks.trace.indexOf('invalidate'));
    }
    expect(recalcUids()).toEqual(['cap', 'lead', 'coach']);

    const recipients = [
      ['cap', 'captain', '俱樂部主席'],
      ['lead', 'leader', '經理'],
      ['coach', 'coach', '教練'],
    ] as const;
    for (const [uid, key, label] of recipients) {
      const title = '俱樂部職位指派';
      const body = `您已被設為「測試俱樂部」的${label}。`;
      expect(mocks.callFn).toHaveBeenCalledWith(
        'autoPromoteTeamRole', { targetUid: uid, teamId },
      );
      // 測試同步更新：請求多了 source 與關聯鍵（teamId、assignmentRole）。
      expect(mocks.deliverInboxMessage).toHaveBeenCalledWith({
        title, body,
        category: 'system',
        categoryName: '系統',
        targetUid: uid,
        senderName: '系統',
        senderUid: 'cap',
        source: `team_role_assignment:${key}`,
        relationKeys: { teamId, assignmentRole: key },
      });
      expect(mocks.callFn).toHaveBeenCalledWith(
        'enqueuePrivilegedLineNotification',
        {
          uid, title, body, category: 'system',
          source: `team_role_assignment:${key}`,
          teamId,
          assignmentRole: key,
        },
      );
    }
    expect(mocks.deliverInboxMessage).toHaveBeenCalledTimes(3);
    expect(logFields().map(({ type, typeName, content, actorUid, operator }) => ({
      type, typeName, content, actorUid, operator,
    }))).toEqual([
      {
        type: 'team_create', typeName: '建立俱樂部',
        content: '建立「測試俱樂部」', actorUid: 'cap', operator: '操作者',
      },
      ...[
        '設定「主席甲」為「測試俱樂部」俱樂部主席',
        '新增「經理甲」為「測試俱樂部」經理',
        '新增「教練甲」為「測試俱樂部」教練',
      ].map(content => ({
        type: 'team_position', typeName: '俱樂部職位變更',
        content, actorUid: 'cap', operator: '操作者',
      })),
    ]);
  });

  it.each([
    viewer(null),
    viewer('cap', []),
  ])('未登入或無建立權限', async (currentViewer) => {
    expect(await submitCreateTeam(createInput({ viewer: currentViewer })))
      .toEqual({ ok: false, reason: 'forbidden' });
    expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
    expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it('驗證失敗回傳原文案', async () => {
    const input = createInput();
    input.values.name = ' ';
    expect(await submitCreateTeam(input)).toEqual({
      ok: false, reason: 'invalid', message: '請輸入俱樂部名稱',
    });
    expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it('新增主席必須是登入者', async () => {
    const input = createInput();
    input.values.captain = { uid: 'nextCap', name: '主席乙' };
    expect(await submitCreateTeam(input)).toEqual({
      ok: false, reason: 'captain-mismatch',
    });
    expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it.each(['reject', 'not-ok', 'missing', 'unreported-missing'])(
    '驗證 %s 時不產生 ID、不上傳、不寫入',
    async (mode) => {
      if (mode === 'reject') {
        mocks.verifyUserDirectorySelection.mockRejectedValueOnce(new Error('offline'));
      } else {
        const response = verification(['cap', 'lead', 'coach']);
        if (mode === 'not-ok') response.ok = false;
        if (mode === 'missing') response.missingUids = ['lead'];
        if (mode === 'unreported-missing') {
          response.users = response.users.filter(user => user.uid !== 'lead');
        }
        mocks.verifyUserDirectorySelection.mockResolvedValueOnce(response);
      }
      expect(await submitCreateTeam(createInput())).toEqual({
        ok: false,
        reason: 'verify-failed',
        message: '無法確認人員資料，請重新搜尋後再試',
      });
      expect(mocks.generateId).not.toHaveBeenCalled();
      expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
      expectNoWrites();
    },
  );

  it('無圖直接用預設 HTTPS 封面', async () => {
    expect(resolveDefaultTeamCoverImage()).toBe(DEFAULT_TEAM_COVER_URL);
    expect(await submitCreateTeam(createInput())).toEqual({
      ok: true, teamId, roleSyncOk: true,
    });
    expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
    expect(createdFields()['image']).toBe(DEFAULT_TEAM_COVER_URL);
    expect(createdFields()).not.toHaveProperty('imageVariants');
  });

  it.each(['null', 'reject'])('圖片 %s 仍建立，回退預設封面', async (mode) => {
    if (mode === 'null') mocks.uploadImageDataUrl.mockResolvedValue(null);
    else mocks.uploadImageDataUrl.mockRejectedValue(new Error('upload unavailable'));

    expect(await submitCreateTeam(createInput({
      images: { coverDataUrl: 'data:image/png;base64,cover' },
    }))).toEqual({ ok: true, teamId, roleSyncOk: true, imagePending: true });
    expect(createdFields()['image']).toBe(DEFAULT_TEAM_COVER_URL);
    expect(createdFields()).not.toHaveProperty('imageVariants');
  });

  it('只選隊徽：封面用預設圖，隊徽建立後補寫；補寫失敗只標未完成', async () => {
    const images = { crestDataUrl: 'data:crest' };
    expect(await submitCreateTeam(createInput({ images }))).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(createdFields()['image']).toBe(DEFAULT_TEAM_COVER_URL);
    expect(createdFields()).not.toHaveProperty('avatarUrl');
    expect(editedFields()['avatarUrl']).toBe(`https://example.test/teams/${teamId}_avatar`);

    mocks.updateDoc.mockRejectedValueOnce(new Error('offline'));
    expect(await submitCreateTeam(createInput({ images })))
      .toEqual({ ok: true, teamId, roleSyncOk: true, imagePending: true });
  });

  it('同 UID 多職務：驗證及重算去重，通知仍依職務送出', async () => {
    const input = createInput();
    input.values.coaches = [{ uid: 'lead', name: '經理甲' }];
    await submitCreateTeam(input);
    expect(mocks.verifyUserDirectorySelection)
      .toHaveBeenCalledExactlyOnceWith(['cap', 'lead']);
    expect(createdFields()['members']).toBe(2);
    expect(recalcUids()).toEqual(['cap', 'lead']);
    expect(lineTargets()).toEqual(['cap', 'lead', 'lead']);
  });

  it('寫入失敗不啟動副作用', async () => {
    mocks.setDoc.mockRejectedValueOnce(new Error('permission-denied'));
    expect(await submitCreateTeam(createInput())).toEqual({
      ok: false, reason: 'write-failed', message: '儲存失敗：permission-denied',
    });
    expect(mocks.invalidateTeams).not.toHaveBeenCalled();
    expectNoSideEffects();
  });

  it('等待主寫入完成後才開始副作用', async () => {
    let finish!: () => void;
    mocks.setDoc.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finish = resolve;
    }));
    const pending = submitCreateTeam(createInput());
    await vi.waitFor(() => expect(writes('teams')).toHaveLength(1));
    expectNoSideEffects();
    finish();
    expect(await pending).toEqual({ ok: true, teamId, roleSyncOk: true });
  });

  it.each(['inbox', 'line', 'log'])('%s 失敗不影響 ok 與角色同步', async (kind) => {
    if (kind === 'inbox') {
      mocks.deliverInboxMessage.mockRejectedValueOnce(new Error('failed'));
    }
    if (kind === 'line') {
      mocks.callFn.mockImplementation(async (name: string) => {
        if (name === 'enqueuePrivilegedLineNotification') throw new Error('failed');
        return {};
      });
    }
    if (kind === 'log') {
      vi.spyOn(opLog, 'writeOpLog').mockRejectedValueOnce(new Error('failed'));
    }
    expect(await submitCreateTeam(createInput()))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(mocks.deliverInboxMessage).toHaveBeenCalledTimes(3);
    expect(lineTargets()).toEqual(['cap', 'lead', 'coach']);
    expect(recalcUids()).toEqual(['cap', 'lead', 'coach']);
    expect(console.warn).toHaveBeenCalled();
  });

  it('重算失敗保留 ok，roleSyncOk=false', async () => {
    mocks.callFn.mockImplementation(async (name: string, args: { targetUid?: string }) => {
      if (name === 'autoPromoteTeamRole' && args.targetUid === 'lead') {
        throw new Error('role failed');
      }
      return {};
    });
    expect(await submitCreateTeam(createInput()))
      .toEqual({ ok: true, teamId, roleSyncOk: false });
    expect(lineTargets()).toEqual(['cap', 'lead', 'coach']);
    expect(logFields()).toHaveLength(4);
    expect(console.warn).toHaveBeenCalled();
  });

  it('重算暫時性錯誤沿用一次重試；重試成功 roleSyncOk=true', async () => {
    let attempts = 0;
    mocks.callFn.mockImplementation(async (name: string, args: { targetUid?: string }) => {
      if (name === 'autoPromoteTeamRole' && args.targetUid === 'lead') {
        attempts += 1;
        if (attempts === 1) throw { code: 'functions/unavailable' };
      }
      return {};
    });
    expect(await submitCreateTeam(createInput()))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(attempts).toBe(2);
  });

  it('重算兩次皆失敗 roleSyncOk=false', async () => {
    mocks.callFn.mockImplementation(async (name: string, args: { targetUid?: string }) => {
      if (name === 'autoPromoteTeamRole' && args.targetUid === 'lead') {
        throw { code: 'functions/internal' };
      }
      return {};
    });
    expect(await submitCreateTeam(createInput()))
      .toEqual({ ok: true, teamId, roleSyncOk: false });
    expect(recalcUids().filter(uid => uid === 'lead')).toHaveLength(2);
  });

  it('沒有 displayName 時 operator 為系統', async () => {
    await submitCreateTeam(createInput({
      viewer: {
        uid: 'cap',
        hasPermission: code => ['team.create', 'team.assign_coach', 'team.manage_all'].includes(code),
      },
    }));
    expect(logFields()).toHaveLength(4);
    expect(logFields().every(log => log['operator'] === '系統')).toBe(true);
    expect(logFields().every(log => log['actorUid'] === 'cap')).toBe(true);
  });
});

describe('submitEditTeam', () => {
  it('使用次數：編輯連同換隊徽與封面只算一次修改；建立只算一次建立，自動補隊徽不另計', async () => {
    tallied.length = 0;
    await submitEditTeam(editInput({ images: { crestDataUrl: 'data:crest', coverDataUrl: 'data:cover' } }));
    expect(mocks.updateDoc).toHaveBeenCalledTimes(1);
    expect(tallied).toEqual(['club_settings']);

    tallied.length = 0;
    mocks.updateDoc.mockClear();
    await submitCreateTeam(createInput({ images: { crestDataUrl: 'data:crest' } }));
    expect(mocks.updateDoc).toHaveBeenCalledTimes(1);
    expect(tallied).toEqual(['club_create']);
  });

  it('無新圖不碰圖片欄位；_docId 優先，未改職務不通知', async () => {
    expect(await submitEditTeam(editInput()))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(mocks.uploadImageDataUrl).not.toHaveBeenCalled();
    expect(mocks.updateDoc).toHaveBeenCalledTimes(1);
    expect(mocks.updateDoc.mock.calls[0]?.[0]).toEqual({
      collection: 'teams', id: 'legacy-document',
    });
    expect(editedFields()).not.toHaveProperty('image');
    expect(editedFields()).not.toHaveProperty('imageVariants');
    for (const key of [
      'id', 'members', 'creatorUid', 'ownerUid', 'avatarUrl',
      'wins', 'draws', 'losses', 'gf', 'ga', 'history',
      'active', 'pinned', 'pinOrder', 'createdAt',
    ]) {
      expect(editedFields()).not.toHaveProperty(key);
    }
    expect(editedFields()['name']).toBe('測試俱樂部');
    for (const key of ['captainUid', 'captain', 'captainName', 'eduSettings']) {
      expect(editedFields()).not.toHaveProperty(key);
    }
    expect(editedFields()['updatedAt']).toEqual(timestamp);
    expect(recalcUids()).toEqual(['cap', 'coach']);
    expect(mocks.deliverInboxMessage).not.toHaveBeenCalled();
    expect(lineTargets()).toEqual([]);
    expect(logFields()).toEqual([
      expect.objectContaining({
        type: 'team_edit',
        typeName: '編輯俱樂部',
        content: '編輯「測試俱樂部」',
        actorUid: 'cap',
        operator: '操作者',
      }),
    ]);
  });

  it('只換隊徽：只寫 avatarUrl，封面欄位不動', async () => {
    await submitEditTeam(editInput({ images: { crestDataUrl: 'data:new-crest' } }));
    expect(mocks.uploadImageDataUrl).toHaveBeenCalledExactlyOnceWith('data:new-crest', `teams/${teamId}_avatar`);
    expect(editedFields()['avatarUrl']).toBe(`https://example.test/teams/${teamId}_avatar`);
    expect(Object.keys(editedFields()).filter(key => key.startsWith('image'))).toEqual([]);
  });

  it('只換封面：基本資料與封面同一次寫入，不碰隊徽、不整包覆寫 imageVariants', async () => {
    expect(await submitEditTeam(editInput({ images: { coverDataUrl: 'data:new-cover' } })))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(mocks.updateDoc).toHaveBeenCalledTimes(1);
    // 文件代號與公開 id 不同的舊俱樂部：寫到 _docId 那份。
    expect(mocks.updateDoc.mock.calls[0]?.[0]).toEqual({ collection: 'teams', id: 'legacy-document' });
    const url = `https://example.test/teams/${teamId}_cover`;
    expect(editedFields()).toMatchObject({ name: '測試俱樂部', image: url, 'imageVariants.cover': url });
    expect(editedFields()).not.toHaveProperty('imageVariants');
    expect(editedFields()).not.toHaveProperty('avatarUrl');
  });

  it('一張成功一張失敗：成功的照寫，失敗的欄位不動並標未完成', async () => {
    mocks.uploadImageDataUrl.mockImplementation(async (_data: string, path: string) =>
      path.endsWith('_cover') ? null : `https://example.test/${path}`);
    expect(await submitEditTeam(editInput({
      images: { crestDataUrl: 'data:new-crest', coverDataUrl: 'data:new-cover' },
    }))).toEqual({ ok: true, teamId, roleSyncOk: true, imagePending: true });
    expect(editedFields()['avatarUrl']).toBe(`https://example.test/teams/${teamId}_avatar`);
    expect(Object.keys(editedFields()).filter(key => key.startsWith('image'))).toEqual([]);
  });

  it('teamId 只有空白時不把空字串放進通知請求', async () => {
    const current = team();
    current.id = '   ';
    const input = editInput({ team: current });
    input.values.coaches = [...input.values.coaches, { uid: 'nextCoach', name: '教練乙' }];

    expect(await submitEditTeam(input)).toMatchObject({ ok: true });
    const line = mocks.callFn.mock.calls.find(
      ([name]) => name === 'enqueuePrivilegedLineNotification',
    );
    expect(line?.[1]).toEqual({
      uid: 'nextCoach',
      title: '俱樂部職位指派',
      body: '您已被設為「測試俱樂部」的教練。',
      category: 'system',
      source: 'team_role_assignment:coach',
      assignmentRole: 'coach',
    });
    expect(line?.[1]).not.toHaveProperty('teamId');
    const inbox = mocks.deliverInboxMessage.mock.calls.find(
      ([message]) => (message as { targetUid?: string }).targetUid === 'nextCoach',
    );
    expect(inbox?.[0]).toMatchObject({
      source: 'team_role_assignment:coach',
      relationKeys: { assignmentRole: 'coach' },
    });
    expect((inbox?.[0] as { relationKeys: Record<string, unknown> }).relationKeys)
      .not.toHaveProperty('teamId');
  });

  it('缺少 public id 時 Storage 及角色同步採 _docId', async () => {
    const currentTeam = team();
    delete currentTeam.id;
    expect(await submitEditTeam(editInput({
      team: currentTeam, images: { coverDataUrl: 'data:cover' },
    }))).toEqual({ ok: true, teamId: 'legacy-document', roleSyncOk: true });
    expect(mocks.uploadImageDataUrl).toHaveBeenCalledExactlyOnceWith(
      'data:cover', 'teams/legacy-document_cover',
    );
    expect(mocks.callFn).toHaveBeenCalledWith('autoPromoteTeamRole', {
      targetUid: 'cap', teamId: 'legacy-document',
    });
  });

  // 12-07 俱樂部統一：一次新增兩位幹部只有管理員可以（非管理員見下方「一次只能新增一位」）。
  it('新幹部通知；移除者重算及寫日誌，舊人員另查目錄姓名', async () => {
    const input = editInput({ viewer: viewer('cap', ['team.manage_all']) });
    input.values.leaders = [{ uid: 'nextLead', name: '舊快取' }];
    input.values.coaches = [{ uid: 'nextCoach', name: '舊快取' }];

    expect(await submitEditTeam(input))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(mocks.verifyUserDirectorySelection)
      .toHaveBeenNthCalledWith(1, ['cap', 'nextLead', 'nextCoach']);
    expect(mocks.verifyUserDirectorySelection)
      .toHaveBeenNthCalledWith(2, ['lead', 'coach']);
    expect(mocks.verifyUserDirectorySelection).toHaveBeenCalledTimes(2);
    expect(recalcUids()).toEqual(['cap', 'nextLead', 'nextCoach', 'coach', 'lead']);
    expect(lineTargets()).toEqual(['nextLead', 'nextCoach']);
    expect(mocks.deliverInboxMessage.mock.calls.map(
      ([message]) => (message as { targetUid: string }).targetUid,
    )).toEqual(['nextLead', 'nextCoach']);
    expect(logFields().map(log => log['content'])).toEqual([
      '編輯「測試俱樂部」',
      '新增「經理乙」為「測試俱樂部」經理',
      '移除「經理甲」的「測試俱樂部」經理職位',
      '新增「教練乙」為「測試俱樂部」教練',
      '移除「教練甲」的「測試俱樂部」教練職位',
    ]);
  });

  it('舊格式 leaderUid 參與差異計算，既有經理不重複通知', async () => {
    const currentTeam = team();
    delete currentTeam.leaderUids;
    currentTeam.leaderUid = 'lead';
    await submitEditTeam(editInput({ team: currentTeam }));
    expect(lineTargets()).toEqual([]);
    expect(recalcUids()).toEqual(['cap', 'coach']);
  });

  it('管理員改非教學型刪除 eduSettings，未連結舊名保留且不參與 UID 驗證', async () => {
    const input = editInput({ viewer: viewer('admin', ['team.manage_all']) });
    input.values.type = 'leisure';
    input.values.unresolvedLeaderNames = ['舊經理'];
    input.values.unresolvedCoachNames = ['舊教練'];
    await submitEditTeam(input);
    expect(editedFields()['eduSettings']).toEqual({ __deleteField: true });
    expect(editedFields()['teachingEnabled']).toBe(false);
    expect(editedFields()['leaderNames']).toEqual(['經理甲', '舊經理']);
    expect(editedFields()['coachNames']).toEqual(['教練甲', '舊教練']);
    expect(mocks.verifyUserDirectorySelection)
      .toHaveBeenCalledExactlyOnceWith(['cap', 'lead', 'coach']);
  });

  it('非管理員改分類：不送 eduSettings，teachingEnabled 跟著 type 是否為 education', async () => {
    const input = editInput();
    input.team.type = 'education';
    input.values.type = 'leisure';
    await submitEditTeam(input);
    expect(editedFields()).not.toHaveProperty('eduSettings');
    expect(editedFields()['type']).toBe('leisure');
    expect(editedFields()['teachingEnabled']).toBe(false);
  });

  // 顧問 §3.1388：只有改前或改後有一邊是教學才送 teachingEnabled。
  it('非管理員非教學改非教學：不送 teachingEnabled', async () => {
    const input = editInput();
    input.team.type = 'competitive';
    input.values.type = 'leisure';
    await submitEditTeam(input);
    expect(editedFields()['type']).toBe('leisure');
    expect(editedFields()).not.toHaveProperty('teachingEnabled');
    expect(editedFields()).not.toHaveProperty('eduSettings');
  });

  it('非管理員非教學改教學：送 teachingEnabled:true，不送 eduSettings', async () => {
    const input = editInput();
    input.team.type = 'competitive';
    input.values.type = 'education';
    await submitEditTeam(input);
    expect(editedFields()['type']).toBe('education');
    expect(editedFields()['teachingEnabled']).toBe(true);
    expect(editedFields()).not.toHaveProperty('eduSettings');
  });

  it('非管理員分類未變：不送 eduSettings 也不送 teachingEnabled（保留現值）', async () => {
    const input = editInput();
    input.team.type = 'education';
    await submitEditTeam(input);
    expect(editedFields()).not.toHaveProperty('eduSettings');
    expect(editedFields()).not.toHaveProperty('teachingEnabled');
  });

  it('非管理員新增非成員經理 forbidden；名冊讀取失敗也 forbidden；管理員不受限', async () => {
    mocks.loadTeamMembers.mockResolvedValue([{ uid: 'cap' }, { uid: 'lead' }, { uid: 'coach' }]);
    const input = editInput();
    input.values.leaders.push({ uid: 'nextLead', name: '經理乙' });
    expect(await submitEditTeam(input)).toMatchObject({ ok: false, reason: 'forbidden' });
    expectNoWrites();

    mocks.loadTeamMembers.mockRejectedValueOnce(new Error('offline'));
    const again = editInput();
    again.values.leaders.push({ uid: 'lead2', name: '經理丙' });
    expect(await submitEditTeam(again)).toMatchObject({ ok: false, reason: 'forbidden' });
    expectNoWrites();

    const admin = editInput({ viewer: viewer('admin', ['team.manage_all']) });
    admin.values.leaders.push({ uid: 'nextLead', name: '經理乙' });
    expect(await submitEditTeam(admin)).toMatchObject({ ok: true });
  });

  it('非 owner 且無 manage_all 時 forbidden', async () => {
    expect(await submitEditTeam(editInput({
      viewer: viewer('stranger', ['team.create']),
    }))).toEqual({ ok: false, reason: 'forbidden', message: '權限不足' });
    expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it.each(['ownerUid', 'creatorUid'] as const)(
    '已有主席時 %s 不算擁有者，不能編輯',
    async (field) => {
      const currentTeam = { ...team(), [field]: 'owner' };
      const input = editInput({ team: currentTeam, viewer: viewer('owner', []) });
      input.values.captain = { uid: 'nextCap', name: '主席乙' };
      expect(await submitEditTeam(input))
        .toEqual({ ok: false, reason: 'forbidden', message: '權限不足' });
      expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
      expectNoWrites();
    },
  );

  it('沒有主席時 owner 可以編輯', async () => {
    const input = editInput({
      team: { ...team(), captainUid: '', ownerUid: 'owner' },
      viewer: viewer('owner', []),
    });
    input.values.captain = null;
    expect(await submitEditTeam(input)).toEqual({ ok: true, teamId, roleSyncOk: true });
  });

  it('現任主席可以編輯', async () => {
    expect(await submitEditTeam(editInput({ viewer: viewer('cap', []) })))
      .toEqual({ ok: true, teamId, roleSyncOk: true });
  });

  it('編輯表單不能換主席：manage_all 也 forbidden 且不寫入', async () => {
    const input = editInput({ viewer: viewer('admin', ['team.manage_all']) });
    input.values.captain = { uid: 'nextCap', name: '主席乙' };
    expect(await submitEditTeam(input))
      .toEqual({ ok: false, reason: 'forbidden', message: '權限不足' });
    expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it('編輯驗證失敗不寫入', async () => {
    mocks.verifyUserDirectorySelection.mockRejectedValueOnce(new Error('offline'));
    expect(await submitEditTeam(editInput())).toEqual({
      ok: false, reason: 'verify-failed',
      message: '無法確認人員資料，請重新搜尋後再試',
    });
    expectNoWrites();
  });

  it('表單驗證錯誤原文回傳', async () => {
    const input = editInput();
    input.values.sportTag = '';
    expect(await submitEditTeam(input)).toEqual({
      ok: false, reason: 'invalid', message: '請選擇運動類型',
    });
    expectNoWrites();
  });

  it('更新失敗不觸發副作用', async () => {
    mocks.updateDoc.mockRejectedValueOnce(new Error('offline'));
    expect(await submitEditTeam(editInput())).toEqual({
      ok: false, reason: 'write-failed', message: '俱樂部更新失敗，請重試',
    });
    expect(mocks.invalidateTeams).not.toHaveBeenCalled();
    expectNoSideEffects();
  });

  it('被移除者重算失敗也反映 roleSyncOk=false', async () => {
    const input = editInput();
    input.values.coaches = [];
    mocks.callFn.mockImplementation(async (name: string, args: { targetUid?: string }) => {
      if (name === 'autoPromoteTeamRole' && args.targetUid === 'coach') {
        throw new Error('failed');
      }
      return {};
    });
    expect(await submitEditTeam(input))
      .toEqual({ ok: true, teamId, roleSyncOk: false });
    expect(recalcUids()).toEqual(['cap', 'coach']);
    expect(mocks.deliverInboxMessage).not.toHaveBeenCalled();
    expect(logFields().map(log => log['content'])).toEqual([
      '編輯「測試俱樂部」',
      '移除「教練甲」的「測試俱樂部」教練職位',
    ]);
  });
});

// Opus 審查 F-1、顧問 §3.1393（第 3 批 Rules isUserCreatedStaffChangeSafe）：非管理員一次只能新增一位經理或教練。
describe('非管理員編輯：一次只能新增一位幹部', () => {
  it('新增兩位時在目錄驗證與寫入前拒絕', async () => {
    const input = editInput({ viewer: viewer('cap', ['team.assign_coach']) });
    input.values.leaders = [...input.values.leaders, { uid: 'nextLead', name: '經理乙' }];
    input.values.coaches = [...input.values.coaches, { uid: 'nextCoach', name: '教練乙' }];
    expect(await submitEditTeam(input)).toEqual({
      ok: false, reason: 'forbidden', message: 'clubs.staffOneAtATime',
    });
    expect(mocks.verifyUserDirectorySelection).not.toHaveBeenCalled();
    expectNoWrites();
  });

  // b2c 審查 P3-3：原本只斷言「不是 staffOneAtATime」，其他失敗也會過；改成斷言成功並核對寫入。
  it('同一人同時放經理與教練、加回本人都只算一位', async () => {
    const input = editInput({ viewer: viewer('cap', ['team.assign_coach']) });
    input.values.leaders = [...input.values.leaders, { uid: 'nextLead', name: '經理乙' }, { uid: 'cap', name: '操作者' }];
    input.values.coaches = [...input.values.coaches, { uid: 'nextLead', name: '經理乙' }];
    expect(await submitEditTeam(input)).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['leaderUids']).toEqual(['lead', 'nextLead', 'cap']);
    expect(editedFields()['coachUids']).toEqual(['coach', 'nextLead']);
  });

  // b2c 審查 P3-2：Rules 只排除 request.auth.uid；主席本人原本不在幹部名單，把自己加成經理＋另一位新教練仍算一位。
  // 修正前若拿掉「本人不算新增」，這裡會算成兩位而被擋。
  it('本人加成經理不算新增：再加一位新教練仍可儲存', async () => {
    const input = editInput({ viewer: viewer('cap', ['team.assign_coach']) });
    input.values.leaders = [...input.values.leaders, { uid: 'cap', name: '操作者' }];
    input.values.coaches = [...input.values.coaches, { uid: 'nextCoach', name: '教練乙' }];
    expect(await submitEditTeam(input)).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['leaderUids']).toEqual(['lead', 'cap']);
    expect(editedFields()['coachUids']).toEqual(['coach', 'nextCoach']);
  });
});

// b2c 審查 P2-1：Rules isUserCreatedStaffChangeSafe 要求唯一新增的幹部在 coachUids 或 leaderUids 尾端。
// 修正前前端只數人數，以下名單照原順序寫入，Rules 會拒絕（應失敗）。
describe('非管理員編輯：新幹部送出前移到名單尾端', () => {
  it('先加新經理再把既有教練升經理：[lead, A, coach] 寫成 [lead, coach, A]', async () => {
    const input = editInput({ viewer: viewer('cap', ['team.assign_coach']) });
    input.values.leaders = [
      { uid: 'lead', name: '經理甲' }, { uid: 'nextLead', name: '經理乙' }, { uid: 'coach', name: '教練甲' },
    ];
    expect(await submitEditTeam(input)).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['leaderUids']).toEqual(['lead', 'coach', 'nextLead']);
    expect(editedFields()['leaderUid']).toBe('lead');
    expect(editedFields()['coachUids']).toEqual(['coach']);
  });

  it('先加新經理再把既有經理移除後加回：[A, lead] 寫成 [lead, A]，首位經理仍是原經理', async () => {
    const input = editInput({ viewer: viewer('cap', ['team.assign_coach']) });
    input.values.leaders = [{ uid: 'nextLead', name: '經理乙' }, { uid: 'lead', name: '經理甲' }];
    expect(await submitEditTeam(input)).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['leaderUids']).toEqual(['lead', 'nextLead']);
    expect(editedFields()['leaderUid']).toBe('lead');
  });

  it('新人同時在兩份名單且都不在尾端：只移教練名單，經理順序不動', async () => {
    const input = editInput({ viewer: viewer('cap', ['team.assign_coach']) });
    input.values.leaders = [{ uid: 'nextLead', name: '經理乙' }, { uid: 'lead', name: '經理甲' }];
    input.values.coaches = [{ uid: 'nextLead', name: '經理乙' }, { uid: 'coach', name: '教練甲' }];
    expect(await submitEditTeam(input)).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['leaderUids']).toEqual(['nextLead', 'lead']);
    expect(editedFields()['coachUids']).toEqual(['coach', 'nextLead']);
  });

  it('已在尾端或管理員編輯：順序不動', async () => {
    const tail = editInput({ viewer: viewer('cap', ['team.assign_coach']) });
    tail.values.leaders = [{ uid: 'lead', name: '經理甲' }, { uid: 'nextLead', name: '經理乙' }];
    expect(await submitEditTeam(tail)).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['leaderUids']).toEqual(['lead', 'nextLead']);
    mocks.updateDoc.mockClear();

    const admin = editInput({ viewer: viewer('cap', ['team.manage_all']) });
    admin.values.leaders = [{ uid: 'nextLead', name: '經理乙' }, { uid: 'lead', name: '經理甲' }];
    expect(await submitEditTeam(admin)).toEqual({ ok: true, teamId, roleSyncOk: true });
    expect(editedFields()['leaderUids']).toEqual(['nextLead', 'lead']);
  });
});
