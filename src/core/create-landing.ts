/**
 * 開團專用網址 /create-event：不是正式路由，開機時換成首頁，再由首頁的開團入口接手（create-resume.ts）。
 * here＝這一頁是從專用網址進站；waiting＝還沒有人接手。只在記憶體，重新整理就沒有。
 * url＝還沒走完時的進站網址：缺檔而整頁重載前換回去，重載後才會再接續。開出表單、取消或離開首頁就清掉；進站（at）超過 10 分鐘也不再換回。
 * step＝廣告次數已經算到第幾步（tally-rt.ts 寫入）：重載時記在歷史紀錄的 state，接續後不重複算。
 */
export const createLanding = { here: false, waiting: false, url: '', at: 0, step: 0 };

/** main.tsx 在第一次 render 前呼叫一次。參數與 hash 原樣保留；換成首頁後，返回與重新整理都只會回到首頁。 */
export function detectCreateLanding(): void {
  if (!/^\/create-event\/*$/i.test(location.pathname)) return;
  const url = `/create-event${dropLoginCode()}`;
  try {
    history.replaceState(history.state, '', `/${location.search}${location.hash}`);
    createLanding.here = createLanding.waiting = true;
    createLanding.url = url;
    createLanding.at = Date.now();
  } catch {
    /* 歷史紀錄受限：照一般網址處理 */
  }
}

/** 網址還帶著這一頁要用的登入回跳參數（處理完就會清掉）。轉交頁的要留給主畫面 App，不算。 */
export function hasLoginCode(): boolean {
  const params = new URLSearchParams(location.search);
  // 轉交頁的判斷同 login-redirect.ts：主畫面 App 接手時 liffRedirectUri 的值裡也有 fcbHandoff 字樣，不能算。
  return params.has('code') && params.has('liffClientId') && !params.has('fcbHandoff') && !/[?&]fcbHandoff=/.test(params.get('liff.state') ?? '');
}

/** 目前的查詢字串；帶著登入回跳參數時整組拿掉（鍵名與 login-redirect.ts 相同）。 */
function dropLoginCode(): string {
  if (!hasLoginCode()) return location.search;
  const kept = location.search.slice(1).split('&').filter((part) => !/^(code|state|liffClientId|liffRedirectUri|liff\.state)=/.test(part));
  return kept[0] ? `?${kept.join('&')}` : '';
}

/**
 * 缺檔整頁重載的前一刻呼叫（refresh-reload.ts），自動與手動都一樣：
 * - 登入回跳參數不帶進重載，免得同一組用兩次；重載後要再按一次登入。
 * - 還停在首頁、開團還沒走完時換回進站網址。重載沒有真的發生（例如按了停止）就在 10 秒後換回來，不讓返回鍵停在專用網址。
 */
export function prepareReload(): void {
  const { url, at, step } = createLanding;
  const { state } = history;
  const plain = location.pathname + dropLoginCode() + location.hash;
  const landing = url && location.pathname === '/' && Date.now() - at <= 600_000;
  try {
    if (landing) {
      // 前一次重載已記的步數不能被蓋小。
      history.replaceState({ ...state, fcbStep: Math.max(step, state?.fcbStep ?? 0) }, '', url + location.hash);
      setTimeout(() => { if (location.pathname === '/create-event') history.replaceState(state, '', plain); }, 10_000);
    } else if (hasLoginCode()) history.replaceState(state, '', plain);
  } catch {
    /* 歷史紀錄受限：照舊重載 */
  }
}

/** 網址上的開團記號（可再帶一個廣告代號），沒有回空字串。登入時只帶這一段，不帶其他參數。 */
export function createMarkQuery(): string {
  const mark = /[?&](fcbCreate=\d{13}(?:&fcbAd=[a-z0-9]{4,5})?)(?=&|$)/.exec(location.search);
  return mark ? `?${mark[1]}` : '';
}
