import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 審查模式（3b）：callFn 對審查帳號在本機直接給 REVIEWER_DENIED（伺服器也會拒）；
// 四支登入類照常呼叫；報名、取消兩支照常送出，示範活動與否由伺服器判斷。
describe('callFn 審查模式', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('VITE_CALLABLE_MODE', 'mock');
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    localStorage.clear();
  });

  async function setup(reviewer: boolean) {
    const callables = await import('./callables');
    const mode = await import('./reviewer-mode');
    callables.clearMocks();
    if (reviewer) mode.rememberReviewerUid('U-r');
    mode.noteReviewerAuthUid('U-r');
    return { ...callables, mode };
  }

  it('審查模式：一般 Callable 不呼叫、丟 permission-denied REVIEWER_DENIED', async () => {
    const { callFn, registerMock, CallableError } = await setup(true);
    const handler = vi.fn(() => ({ ok: true }));
    registerMock('submitReport', handler as never);
    const err = await callFn('submitReport', { targetType: 'user' } as never).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(CallableError);
    expect(err).toMatchObject({ code: 'permission-denied', message: 'REVIEWER_DENIED' });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(['registerForEvent', 'cancelRegistration'] as const)(
    '審查模式：%s 照常送出（不在本機比對活動 id，任何 eventId 都交給伺服器）',
    async (name) => {
      const { callFn, registerMock } = await setup(true);
      const handler = vi.fn(() => ({ success: true }));
      registerMock(name, handler as never);
      for (const eventId of ['rv-demo-event-0001', 'ce_other']) {
        await expect(callFn(name, { eventId } as never)).resolves.toMatchObject({ success: true });
      }
      expect(handler).toHaveBeenCalledTimes(2);
      expect(handler.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
        { eventId: 'rv-demo-event-0001' },
        { eventId: 'ce_other' },
      ]);
    },
  );

  it('審查模式：伺服器回 REVIEWER_DENIED 時原樣帶回，且屬於預期中的拒絕', async () => {
    const { callFn, registerMock, mode } = await setup(true);
    registerMock('registerForEvent', () => {
      throw Object.assign(new Error('REVIEWER_DENIED'), { code: 'functions/permission-denied' });
    });
    const err = await callFn('registerForEvent', { eventId: 'ce_other' } as never).then(() => null, (e: unknown) => e);
    expect(err).toMatchObject({ message: 'REVIEWER_DENIED' });
    expect(mode.isReviewerExpectedDenial(err)).toBe(true);
  });

  it('伺服器判斷的清單恰好是報名、取消兩支', async () => {
    const { REVIEWER_SERVER_DECIDED_CALLABLES } = await import('./reviewer-mode');
    expect([...REVIEWER_SERVER_DECIDED_CALLABLES].sort()).toEqual(['cancelRegistration', 'registerForEvent']);
  });

  it('審查模式：登入類（createCustomToken）照常呼叫', async () => {
    const { callFn, registerMock } = await setup(true);
    const handler = vi.fn(() => ({ customToken: 't' }));
    registerMock('createCustomToken', handler as never);
    await expect(callFn('createCustomToken', { accessToken: 'a' } as never)).resolves.toEqual({ customToken: 't' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('審查模式：issueReviewerToken 照常呼叫，失敗收成同一句、不含密碼', async () => {
    const { callFn, registerMock } = await setup(true);
    registerMock('issueReviewerToken', () => {
      throw new Error('Unable to sign in secret-xyz');
    });
    const err = await callFn('issueReviewerToken', { agentId: 'reviewer', password: 'secret-xyz' }).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as Error).message).toBe('[auth] reviewer login failed');
    expect(String(err)).not.toContain('secret-xyz');
  });

  it('一般使用者：照常呼叫', async () => {
    const { callFn, registerMock } = await setup(false);
    registerMock('registerForEvent', () => ({ success: true }) as never);
    await expect(callFn('registerForEvent', { eventId: 'e1' } as never)).resolves.toMatchObject({ success: true });
  });
});
