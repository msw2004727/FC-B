import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isAccountDeletionBlockedError } from './auth';
import { callFn, type CallableError } from './callables';
import { startCallableErrorServer, type CallableErrorReply, type CallableErrorServer } from './testing/callable-error-server';
import { userTeamCreateErrorKey } from '@/features/clubs/data/user-team-errors';
import { inviteErrorKey } from '@/features/clubs/data/subgroup-invites';
import { courseErrorCode } from '@/features/education/data/course-model';
import { cancelRegistration, registerForEvent, type SignupError } from '@/features/events/data/signup';
import { teamReservationErrorMessage } from '@/features/events/data/team-reservation';

// 真的 firebase/functions SDK 對本機假伺服器：SDK 會在 message 結尾加「 [HTTP 狀態碼]」，callFn 要還原成伺服器代碼。
const firebase = vi.hoisted(() => ({ functions: undefined as unknown }));
vi.mock('./firebase', async (o) => ({
  ...(await o<typeof import('./firebase')>()),
  shouldUseEmulator: () => false,
  getFirebase: async () => ({ functions: firebase.functions, db: {}, auth: {}, app: {} }),
}));

let server: CallableErrorServer;
beforeAll(async () => {
  server = await startCallableErrorServer();
  firebase.functions = server.functions;
});
afterAll(() => server.close());

async function failWith(reply: CallableErrorReply): Promise<CallableError> {
  server.reply(reply);
  return callFn('registerForEvent', { eventId: 'e1' } as never).then(
    () => { throw new Error('應該失敗'); },
    (err: CallableError) => err,
  );
}

const event = { id: 'e1', title: '測試', status: 'open', date: '2099/10/19 18:30~21:00' } as never;
const getAuth = () => ({ uid: 'u1', generation: 1 });

describe('callFn：SDK 訊息尾端的狀態碼', () => {
  it('前提：這版 SDK 真的會加尾碼（升級後若不再加，本檔的保護就沒有作用）', async () => {
    const { httpsCallable } = await import('firebase/functions');
    server.reply({ status: 'FAILED_PRECONDITION', message: 'PROFILE_INCOMPLETE' });
    await expect(httpsCallable(server.functions, 'x')({})).rejects.toMatchObject({ message: 'PROFILE_INCOMPLETE [400]' });
  });

  it('只去掉結尾的狀態碼，code 與 details 不變', async () => {
    const err = await failWith({ status: 'PERMISSION_DENIED', message: 'NOPE', details: { code: 'X [403]' } });
    expect(err).toMatchObject({ name: 'CallableError', code: 'functions/permission-denied', message: 'NOPE', details: { code: 'X [403]' } });
  });

  it.each([
    ['A [400] B', 'A [400] B'],
    ['A [400]', 'A [400]'],
    ['A [42]', 'A [42]'],
    ['A[404]', 'A[404]'],
    ['活動 [1234]', '活動 [1234]'],
  ])('伺服器原文「%s」保持原樣', async (message, expected) => {
    expect((await failWith({ status: 'NOT_FOUND', message })).message).toBe(expected);
  });
});

describe('各功能認得出伺服器代碼', () => {
  it('報名：資料未填完', async () => {
    server.reply({ status: 'FAILED_PRECONDITION', message: 'PROFILE_INCOMPLETE' });
    const err = await registerForEvent({
      eventId: 'e1',
      user: { uid: 'u1', displayName: '小明' },
      context: {
        getAuth,
        load: async () => ({
          event,
          viewer: { uid: 'u1', role: 'user', teamIds: new Set<string>(), hasPermission: () => false },
          registrations: [],
          profileComplete: true,
          participantCheck: { ok: true },
          earlyBirdWindow: false,
          teamSignupAllowed: true,
          requiresTeamSelection: false,
        }),
      },
    } as never).catch((e: SignupError) => e);
    expect(server.calls).toEqual(['registerForEvent']);
    expect(err).toMatchObject({ originalCode: 'PROFILE_INCOMPLETE', messageKey: 'event.signup.error.profileIncomplete' });
  });

  it('取消報名：已取消過', async () => {
    server.reply({ status: 'FAILED_PRECONDITION', message: 'ALREADY_CANCELLED' });
    const err = await cancelRegistration({
      eventId: 'e1', userId: 'u1', registrationIds: ['r1'], kind: 'self',
      context: { getAuth, load: async () => ({ event }) },
    } as never).catch((e: SignupError) => e);
    expect(server.calls).toEqual(['cancelRegistration']);
    expect(err).toMatchObject({ originalCode: 'ALREADY_CANCELLED', messageKey: 'event.cancel.error.alreadyCancelled' });
  });

  it('登入：帳號刪除中', async () => {
    expect(isAccountDeletionBlockedError(await failWith({ status: 'PERMISSION_DENIED', message: 'ACCOUNT_DELETION_IN_PROGRESS' }))).toBe(true);
  });

  it('建立俱樂部、分組邀請、課程、保留名額', async () => {
    expect(userTeamCreateErrorKey(await failWith({ status: 'UNAUTHENTICATED', message: 'INVALID_CALLER_UID' })))
      .toBe('clubs.userCreate.error.accountInvalid');
    expect(inviteErrorKey(await failWith({ status: 'RESOURCE_EXHAUSTED', message: 'SUBGROUP_FULL' })))
      .toBe('subgroups.invite.full');
    expect(courseErrorCode(await failWith({ status: 'FAILED_PRECONDITION', message: 'SIGNUP_CLOSED' }))).toBe('SIGNUP_CLOSED');
    expect(teamReservationErrorMessage(await failWith({ status: 'FAILED_PRECONDITION', message: 'RESERVED_BELOW_USED' })))
      .toBe(teamReservationErrorMessage({ message: 'RESERVED_BELOW_USED' }));
    expect(teamReservationErrorMessage({ message: 'RESERVED_BELOW_USED' })).not.toBe(teamReservationErrorMessage({}));
  });
});
