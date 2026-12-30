// 測試用：假裝線上首頁與它的主程式都在（自動重載前會確認），其餘網址交給測試決定。
export const ONLINE_ENTRY = '/assets/index-AAAAAAAA.js';
export function onlineSite(asset: (url: string) => Response | Promise<Response> = () => new Response('')): typeof fetch {
  return (input) => {
    const url = String(input);
    if (url === '/') return Promise.resolve(new Response(`<script src="${ONLINE_ENTRY}"></script>`, { headers: { 'content-type': 'text/html' } }));
    return Promise.resolve(url.endsWith(ONLINE_ENTRY) ? new Response('') : asset(url));
  };
}
