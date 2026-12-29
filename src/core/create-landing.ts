/**
 * 開團專用網址 /create-event：不是正式路由，開機時換成首頁，再由首頁的開團入口接手（create-resume.ts）。
 * here＝這一頁是從專用網址進站；waiting＝還沒有人接手。只在記憶體，重新整理就沒有。
 */
export const createLanding = { here: false, waiting: false };

/** main.tsx 在第一次 render 前呼叫一次。參數與 hash 原樣保留；換成首頁後，返回與重新整理都只會回到首頁。 */
export function detectCreateLanding(): void {
  if (!/^\/create-event\/*$/i.test(location.pathname)) return;
  try {
    history.replaceState(history.state, '', `/${location.search}${location.hash}`);
    createLanding.here = createLanding.waiting = true;
  } catch {
    /* 歷史紀錄受限：照一般網址處理 */
  }
}

/** 網址上的開團記號（可再帶一個廣告代號），沒有回空字串。登入時只帶這一段，不帶其他參數。 */
export function createMarkQuery(): string {
  const mark = /[?&](fcbCreate=\d{13}(?:&fcbAd=[a-z0-9]{4,5})?)(?=&|$)/.exec(location.search);
  return mark ? `?${mark[1]}` : '';
}
