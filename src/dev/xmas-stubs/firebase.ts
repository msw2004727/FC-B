// 聖誕裝飾截圖台用：沿用正式 data/firebase 的其他匯出，只把連線入口換成假 db（不連 Firestore）。
export * from '../../data/firebase';
export async function getFirebase(): Promise<{ db: object }> {
  return { db: {} };
}
export async function getFirebaseCore(): Promise<{ db: object }> {
  return { db: {} };
}
