import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 審查模式（3b）：callFn 對審查帳號在本機直接給 REVIEWER_DENIED（伺服器也會拒）；
// 四支登入類照常呼叫；報名、取消兩支只有示範活動照常送出（伺服器仍做最終判斷）。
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
    '審查模式：%s 對示範活動照常送出',
    async (name) => {
      const { callFn, registerMock, mode } = await setup(true);
      const handler = vi.fn(() => ({ success: true }));
      registerMock(name, handler as never);
      const req = { eventId: mode.REVIEWER_DEMO_EVENT_ID };
      await expect(callFn(name, req as never)).resolves.toMatchObject({ success: true });
      expect(handler).toHaveBeenCalledTimes(1);
      expect((handler.mock.calls[0] as unknown[])[0]).toEqual(req);
    },
  );

  it.each(['registerForEvent', 'cancelRegistration'] as const)(
    '審查模式：%s 對非示範活動（含前後空白、大小寫不同、缺 eventId、非字串）在本機擋下',
    async (name) => {
      const { callFn, registerMock, mode, CallableError } = await setup(true);
      const handler = vi.fn(() => ({ success: true }));
      registerMock(name, handler as never);
      const demo = mode.REVIEWER_DEMO_EVENT_ID;
      const bad: unknown[] = [
        { eventId: 'ce_other' },
        { eventId: ` ${demo}` },
        { eventId: `${demo} ` },
        { eventId: demo.toUpperCase() },
        {},
        { eventId: 1 },
        null,
        [demo],
        Object.create({ eventId: demo }),
      ];
      for (const req of bad) {
        const err = await callFn(name, req as never).then(() => null, (e: unknown) => e);
        expect(err).toBeInstanceOf(CallableError);
        expect(err).toMatchObject({ code: 'permission-denied', message: 'REVIEWER_DENIED' });
      }
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it('審查模式：示範活動 id 帶進其他 Callable 也不放行', async () => {
    const { callFn, registerMock, mode } = await setup(true);
    const handler = vi.fn(() => ({ ok: true }));
    registerMock('incrementEventViewCount', handler as never);
    const err = await callFn('incrementEventViewCount', { eventId: mode.REVIEWER_DEMO_EVENT_ID } as never)
      .then(() => null, (e: unknown) => e);
    expect(err).toMatchObject({ code: 'permission-denied', message: 'REVIEWER_DENIED' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('示範活動限定的清單恰好是報名、取消兩支', async () => {
    const { REVIEWER_DEMO_TARGET_CALLABLES } = await import('./reviewer-mode');
    expect([...REVIEWER_DEMO_TARGET_CALLABLES].sort()).toEqual(['cancelRegistration', 'registerForEvent']);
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
