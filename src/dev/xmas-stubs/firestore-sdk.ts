// 聖誕裝飾截圖台用：只實作站台顯示設定會用到的 doc／getDoc／setDoc／serverTimestamp。
// 初值由網址決定：?on=1 聖誕開；?cf=0 關首頁右下光球；?pf=0 關首頁左下光球。
const q = new URLSearchParams(location.search);
const data: Record<string, unknown> = { xmas: q.get('on') === '1', snow: q.get('on') === '1', contactFab: q.get('cf') !== '0', pwaFab: q.get('pf') !== '0' };
const sdk = {
  doc: (_db: unknown, c: string, id: string) => ({ path: `${c}/${id}` }),
  getDoc: async () => ({ exists: () => true, data: () => ({ ...data }) }),
  setDoc: async (_ref: unknown, patch: Record<string, unknown>) => {
    Object.assign(data, patch);
  },
  serverTimestamp: () => 'TS',
};
export type FirestoreSdk = typeof import('firebase/firestore');
export async function loadFirestoreSdk(): Promise<FirestoreSdk> {
  return sdk as unknown as FirestoreSdk;
}
