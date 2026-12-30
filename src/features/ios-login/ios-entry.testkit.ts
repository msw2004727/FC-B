// 測試共用：各登入入口在 iOS App 內「按下 → 開登入框、不走 LIFF」。
// 把元件測試裡的 signIn 替身接回真的 signIn()，用 iOS App 的識別字串，數登入框事件。
// 真的 signIn() 在 iOS App 內丟 LoginRedirectingError，發生在任何 LIFF 步驟之前（data/auth.ios-app.test.ts 驗）。
import { expect, vi } from 'vitest';

import { on } from '@/core/events';

export const IOS_APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ToosterXiOS/1.0';

type AnySignIn = (...args: never[]) => unknown;

export async function useIosAppSignIn(): Promise<{
  signIn: AnySignIn;
  /** 等到登入框事件出現一次，且 LIFF 一次都沒有初始化。 */
  expectSheetRequested(): Promise<void>;
  stop(): void;
}> {
  const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IOS_APP_UA);
  const real = await vi.importActual<typeof import('@/data/auth')>('@/data/auth');
  const liff = (await import('@line/liff')).default;
  const init = vi.spyOn(liff, 'init');
  const login = vi.spyOn(liff, 'login');
  let hints = 0;
  const off = on('auth:mobile-login-hint', () => { hints += 1; });
  return {
    signIn: real.signIn as AnySignIn,
    async expectSheetRequested() {
      await vi.waitFor(() => expect(hints).toBe(1));
      expect(init).not.toHaveBeenCalled();
      expect(login).not.toHaveBeenCalled();
    },
    stop() {
      off();
      init.mockRestore();
      login.mockRestore();
      ua.mockRestore();
    },
  };
}
