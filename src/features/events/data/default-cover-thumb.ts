// 活動列表縮圖（48×48）專用：資料裡的封面若是預設封面 `LOGO/Nocoverimage set.png`（496×278、約 120 KB），
// 改用隨程式打包、檔名帶雜湊的 144×144 小圖（48px @3x，中央正方裁切、WebP q90 約 3.2 KB，一年 immutable）。
// 只換顯示來源、不改任何資料；詳情頁、首頁下一場活動、俱樂部封面等大尺寸位置不用這支。
// `?no-inline`：不內嵌進列表卡 JS（避免列表卡分塊變胖、延後所有卡片出現），改成獨立檔平行載入。
import defaultCoverThumbUrl from '../assets/default-cover-thumb.webp?no-inline';

const DEFAULT_COVER_PATH_SUFFIX = '/LOGO/Nocoverimage set.png';

/**
 * 是否為預設封面網址。涵蓋資料可能出現的寫法：
 * - 網域不限（toosterx.com、舊站 A 依 document.baseURI 寫入的其他網域或子路徑如 `/FC/LOGO/...`）、http/https、`//` 開頭；
 * - 相對路徑 `LOGO/...`、`/LOGO/...`；
 * - 空白寫成 `%20`、`+` 或原始空白；
 * - 帶查詢字串（A 會加 `?v=版號`）或 `#`。
 * 路徑大小寫照實比對（伺服器路徑區分大小寫，寫錯大小寫的網址原本就載不到，不在這裡改變行為）。
 */
export function isDefaultEventCoverUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  const raw = url.trim();
  if (!raw) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw, 'https://base.invalid/');
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  let path = parsed.pathname.replace(/\+/g, ' ');
  try {
    path = decodeURIComponent(path);
  } catch {
    return false;
  }
  return path.endsWith(DEFAULT_COVER_PATH_SUFFIX);
}

/** 列表縮圖要用的網址：預設封面換成小圖，其他原樣回傳。 */
export function listThumbSrc(url: string): string {
  return isDefaultEventCoverUrl(url) ? defaultCoverThumbUrl : url;
}
