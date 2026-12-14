import { afterEach, describe, expect, it } from 'vitest';
import { getLoginTmp, removeLoginTmp, setConfig, setLoginTmp } from '@liff/store';

import { readLoginCodeVerifierState } from './liff-init';

// 契約測試：readLoginCodeVerifierState 依賴 @liff/store 存 codeVerifier 的內部格式。
// 用真的 @liff/store 寫入再讀回；升級 @line/liff 時這支紅了，要先修 liff-init.ts 的讀法（顧問 §3.1706）。

const LIFF_ID = '1234567890-AbCdEfGh';

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('readLoginCodeVerifierState 與 @liff/store 契約', () => {
  it('SDK 寫入 codeVerifier → present；SDK 刪除後 → absent', () => {
    setConfig({ liffId: LIFF_ID } as Parameters<typeof setConfig>[0]);
    expect(readLoginCodeVerifierState(LIFF_ID)).toBe('absent');

    setLoginTmp({ codeVerifier: 'verifier-from-sdk' } as Parameters<typeof setLoginTmp>[0]);
    expect(getLoginTmp()).toEqual({ codeVerifier: 'verifier-from-sdk' });
    expect(readLoginCodeVerifierState(LIFF_ID)).toBe('present');
    // 外部瀏覽器（非 LINE App 內）存在 localStorage，不是 sessionStorage。
    expect(sessionStorage.getItem(`LIFF_STORE:${LIFF_ID}:loginTmp`)).toBeNull();
    expect(localStorage.getItem(`LIFF_STORE:${LIFF_ID}:loginTmp`)).not.toBeNull();

    removeLoginTmp();
    expect(readLoginCodeVerifierState(LIFF_ID)).toBe('absent');
  });

  it('liffId 是空字串 → unknown（不重試）', () => {
    expect(readLoginCodeVerifierState('')).toBe('unknown');
  });

  it('別的 LIFF ID 寫入的不算', () => {
    setConfig({ liffId: '9999999999-Other' } as Parameters<typeof setConfig>[0]);
    setLoginTmp({ codeVerifier: 'x' } as Parameters<typeof setLoginTmp>[0]);
    expect(readLoginCodeVerifierState(LIFF_ID)).toBe('absent');
  });
});
