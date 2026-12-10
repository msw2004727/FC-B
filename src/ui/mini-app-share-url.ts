// 從 drawer-menu.ts 抽出（首頁瘦身）：登入提示框只需要這個網址，不必為它把整份側邊選單設定帶進首頁主程式。
// drawer-menu.ts 仍轉出同名函式，既有呼叫端不受影響。

/**
 * 全站分享連結網域（唯一設定值）。
 * 2026-12-10 LINE 社群會收回 miniapp.line.me 連結（liff.line.me 不會），暫用 liff；LINE 社群不再收回時，把這行改回 'https://miniapp.line.me' 即可。
 * 對應 FC 規則 R-SHARE-003，12-10 站長指示暫改。
 */
export const LINE_SHARE_ORIGIN = 'https://liff.line.me';

/** 取得 Mini App 分享連結（網域讀 LINE_SHARE_ORIGIN）。 */
export function getMiniAppShareUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const liffId = env?.VITE_LIFF_ID || '';
  return `${LINE_SHARE_ORIGIN}/${liffId}`;
}
