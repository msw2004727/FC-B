// 設計書 §3.3 第 4 點：推播程式不得被靜態拉進首頁主程式或個人頁以外的分塊。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '@/i18n/locales';

const SRC = resolve(__dirname, '../../..');
const PROFILE = resolve(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

describe('I 字典與入口靜態檢查', () => {
  it('個人頁 eager 字典（locales/）不含 webPush；七語 locales-lazy 都有 webPush', () => {
    for (const locale of LOCALES) {
      const eager = readFileSync(join(PROFILE, 'locales', `${locale}.json`), 'utf8');
      expect(eager, locale).not.toContain('webPush');
      const lazy = JSON.parse(readFileSync(join(PROFILE, 'locales-lazy', `${locale}.json`), 'utf8')) as { webPush: Record<string, string> };
      // 2026-12-14 推播頁籤重設計：開啟按鈕與三種面板的文字，13 → 29 個鍵；審查 P3-6 刪掉與打勾重複的 stepDone → 28。
      // 2026-12-28：加到主畫面三步驟與 Chrome／Safari 字樣改成下載 App 彈窗，28 → 22。
      expect(Object.keys(lazy.webPush).length, locale).toBe(22);
    }
  });

  it('web-push/ 以外只有 WebPushSlot 靜態 import（只取 env.ts）；側邊選單與右上角只用 import()', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, '/');
      if (rel.startsWith('features/profile/web-push/')) continue;
      // src/dev 是本機截圖台，不進正式打包。
      if (rel.startsWith('dev/')) continue;
      const text = readFileSync(file, 'utf8');
      // import type 編譯後消失，不算靜態 import（推播頁籤重設計：LegacyLineNotifyCard／WebPushSlot 只取 WebPushReport 型別）。
      const statics = [...text.matchAll(/^\s*import\s(?!type\s)[^;]*?from\s+['"]([^'"]*web-push\/[^'"]*)['"]/gm)].map((m) => m[1]!);
      for (const spec of statics) {
        if (rel === 'features/profile/components/legacy/WebPushSlot.tsx' && spec === '../../web-push/env') continue;
        // 推播頁籤卡片的文字放按需字典 pushTab（不進首頁預載 i18n）；卡片本身只在個人頁分塊，建置位元組另行核對。
        if (rel === 'features/profile/components/legacy/LegacyLineNotifyCard.tsx' && spec === '../../web-push/i18n') continue;
        // Apple 會員的暱稱欄與暱稱卡用同一份按需字典；兩個檔都只在個人頁與首登視窗的分塊，建置位元組另行核對。
        if (rel === 'features/profile/components/legacy/NicknameCard.tsx' && spec === '../../web-push/i18n') continue;
        if (rel === 'features/profile/ui/editors.tsx' && spec === '../web-push/i18n') continue;
        // 首登視窗的新字也在同一份按需字典；視窗只由 editors.tsx 載入，同一分塊。
        if (rel === 'features/profile/components/legacy/LegacyFirstLoginModal.tsx' && spec === '../../web-push/i18n') continue;
        offenders.push(`${rel} → ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('推播列與開機模組不 import env.ts（避免個人頁分塊多出匯出、改到入口）', () => {
    for (const name of ['WebPushRow.tsx', 'boot.ts', 'flows.ts']) {
      const text = readFileSync(join(__dirname, name), 'utf8');
      // 只允許 import type（編譯後消失）。
      expect(text, name).not.toMatch(/^import (?!type )[^;]*from '\.\/env'/m);
    }
  });

  it('沒有改動 Callable 登錄（CALLABLES 不含推播）', () => {
    const text = readFileSync(join(SRC, 'data/contract/callables.ts'), 'utf8');
    expect(text).not.toContain('WebPush');
  });
});

describe('側邊選單的推播鍵名', () => {
  it('SideDrawer、TopBar 寫死的鍵名與 store.ts 的 WEB_PUSH_STORE_KEY 一致', () => {
    const drawer = readFileSync(join(SRC, 'ui/SideDrawer.tsx'), 'utf8');
    const store = readFileSync(join(__dirname, 'store.ts'), 'utf8');
    const key = /WEB_PUSH_STORE_KEY = '([^']+)'/;
    const expected = key.exec(store)?.[1];
    expect(expected).toBe('fcb:webpush:v1');
    expect(key.exec(drawer)?.[1]).toBe(expected);
    expect(readFileSync(join(SRC, 'ui/TopBar.tsx'), 'utf8')).toContain(`localStorage.getItem('${expected}')`);
  });
});
