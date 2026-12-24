import { expect, it, vi } from 'vitest';

import { useIosAppSignIn } from '@/features/ios-login/ios-entry.testkit';

import { cpSignIn } from './sign-in';

// 邀請與檢舉按的是 env.signIn＝cpSignIn（按鈕到 env.signIn 由 k1112-ui、open-msg 測試驗）。
it('iOS App：賽事邀請與檢舉的登入 → 開登入框、不走 LIFF、不當成錯誤', async () => {
  const ios = await useIosAppSignIn();
  await expect(cpSignIn()).resolves.toBeUndefined();
  await ios.expectSheetRequested();
  ios.stop();
  vi.restoreAllMocks();
});
