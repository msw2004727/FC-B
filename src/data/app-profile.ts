// iOS App 登入時交來的 LINE 暱稱與頭像。登入送出前存在本機，會員文件同步成功後刪除；
// 建檔途中斷網或關 App，下次開啟接著做。只有會員代號（取自登入憑證）、暱稱、頭像網址，沒有權杖。
// 前綴 toosterx:auth，登出與清除快取時一併清掉。

export const APP_PROFILE_KEY = 'toosterx:auth:app-profile';
export const APP_PROFILE_NAME_MAX = 80;

export interface AppProfile {
  displayName: string | null;
  pictureUrl: string | null;
  /** 存檔原文，刪除時比對用。 */
  raw: string;
}

/** 這一頁剛存、還沒拿去略過失敗等待的那一份。 */
let fresh: string | null = null;

/** 去頭尾空白；超過上限就截短，以完整字元切，不把表情符號切半。沒有內容回 null。 */
function cleanName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length <= APP_PROFILE_NAME_MAX) return name || null;
  const clip = (parts: Iterable<string>): string => {
    let out = '';
    for (const part of parts) {
      if (out.length + part.length > APP_PROFILE_NAME_MAX) break;
      out += part;
    }
    return out;
  };
  const graphemes = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter().segment(name), (s) => s.segment)
    : name;
  return (clip(graphemes) || clip(name)).trimEnd();
}

function cleanPicture(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** 回傳存檔原文（失敗時拿它來刪）；沒帶個人資料或存不進去回 null。 */
export function saveAppProfile(uid: string, profile: unknown): string | null {
  if (!profile || typeof profile !== 'object') return null;
  const { displayName, pictureUrl } = profile as { displayName?: unknown; pictureUrl?: unknown };
  try {
    const raw = JSON.stringify({ uid, displayName: cleanName(displayName), pictureUrl: cleanPicture(pictureUrl) });
    localStorage.setItem(APP_PROFILE_KEY, raw);
    fresh = raw;
    return raw;
  } catch {
    return null;
  }
}

/** 只回傳這個會員代號的那一份；沒有、壞掉或別人的回 null。 */
export function readAppProfile(uid: string): AppProfile | null {
  try {
    const raw = localStorage.getItem(APP_PROFILE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { uid?: unknown; displayName?: unknown; pictureUrl?: unknown };
    if (saved.uid !== uid) return null;
    return { displayName: cleanName(saved.displayName), pictureUrl: cleanPicture(saved.pictureUrl), raw };
  } catch {
    return null;
  }
}

/** 帶 raw 時，內容已換成新的一份就不刪。 */
export function dropAppProfile(raw?: string): void {
  try {
    if (raw === undefined || localStorage.getItem(APP_PROFILE_KEY) === raw) localStorage.removeItem(APP_PROFILE_KEY);
  } catch {
    /* 儲存空間不可用就沒有東西可刪 */
  }
}

/** 這一頁剛用 App 登入過這個帳號嗎；同一份只算一次。 */
export function takeFreshAppProfile(uid: string): boolean {
  const saved = readAppProfile(uid);
  if (!saved || saved.raw !== fresh) return false;
  fresh = null;
  return true;
}
