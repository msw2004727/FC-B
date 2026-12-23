import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 審查模式（3b）：§3.2002 起審查帳號比照一般會員，callFn 不在本機攔截，任何 Callable 都照常送到伺服器
// （伺服器仍做最終判斷；刪帳號由伺服器回示範）。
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

  it.each(['submitReport', 'socialAction', 'sendPrivateMessage', 'accountDeletionSelf'] as const)(
    '審查模式：%s 照常送出（不在本機攔截）',
    async (name) => {
      const { callFn, registerMock, mode } = await setup(true);
      expect(mode.isReviewerMode()).toBe(true);
      const handler = vi.fn(() => ({ ok: true }));
      registerMock(name, handler as never);
      await expect(callFn(name, { probe: 1 } as never)).resolves.toMatchObject({ ok: true });
      expect(handler).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['registerForEvent', 'cancelRegistration'] as const)(
    '審查模式：%s 對任何活動都照常送出',
    async (name) => {
      const { callFn, registerMock, mode } = await setup(true);
      const handler = vi.fn(() => ({ success: true }));
      registerMock(name, handler as never);
      for (const req of [{ eventId: mode.REVIEWER_DEMO_EVENT_ID }, { eventId: 'ce_other' }]) {
        await expect(callFn(name, req as never)).resolves.toMatchObject({ success: true });
      }
      expect(handler).toHaveBeenCalledTimes(2);
      expect((handler.mock.calls[1] as unknown[])[0]).toEqual({ eventId: 'ce_other' });
    },
  );

  it('審查模式：伺服器回 REVIEWER_DENIED 時照原樣丟出', async () => {
    const { callFn, registerMock } = await setup(true);
    registerMock('listReports', () => {
      throw Object.assign(new Error('REVIEWER_DENIED'), { code: 'functions/permission-denied' });
    });
    const err = await callFn('listReports', {} as never).then(() => null, (e: unknown) => e);
    expect(err).toMatchObject({ message: 'REVIEWER_DENIED' });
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
