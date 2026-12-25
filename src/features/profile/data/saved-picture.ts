// 本人剛存好的主頭像。會員文件由後端寫入，本機的 Firestore 快取要等下一次連上伺服器才會更新；
// 連不上時 getDoc 會改給快取裡的舊文件，這裡把舊頭像換成剛存好的那一個。只留在記憶體。

let saved: { uid: string; url: string } | null = null;

export function keepSavedPicture(uid: string, url: string): void {
  saved = { uid, url };
}

/** 伺服器給的資料原樣回傳；伺服器已經是同一個頭像時，快取也跟上了，不用再記。 */
export function withSavedPicture<T extends Record<string, unknown>>(uid: string, data: T, fromCache: boolean | undefined): T {
  if (saved?.uid !== uid) return data;
  if (fromCache) return { ...data, pictureUrl: saved.url };
  if ((data['pictureUrl'] || '') === saved.url) saved = null;
  return data;
}
