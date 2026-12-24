import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { IOS_CONSENT_VERSION, IOS_NOTICE_PATH } from './consent-version';

// 網站版本號＝固定存檔網址＝存檔頁上的版本。後端清單與全文雜湊在 FC repo 核。
const page = `public${IOS_NOTICE_PATH}.html`;
const number = IOS_CONSENT_VERSION.slice('ios-'.length);

describe('版本一致', () => {
  it('版本格式與存檔網址', () => {
    expect(IOS_CONSENT_VERSION).toBe('ios-1');
    expect(IOS_NOTICE_PATH).toBe(`/ios-app-notice-${number}`);
  });
  // 存檔頁由靜態頁那張卡加入；併進來後這一項就會執行。
  it.runIf(existsSync(page))('存檔頁標題的版本相同', () => {
    expect(/<title>(.*)<\/title>/.exec(readFileSync(page, 'utf8'))?.[1]).toContain(`（第 ${number} 版）`);
  });
});
