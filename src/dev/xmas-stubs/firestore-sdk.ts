// 聖誕裝飾截圖台用：只實作開關會用到的 doc／getDoc／setDoc／serverTimestamp；值由網址 ?on=1 決定。
const on = new URLSearchParams(location.search).get('on') === '1';
let enabled = on;
const sdk = {
  doc: (_db: unknown, c: string, id: string) => ({ path: `${c}/${id}` }),
  getDoc: async () => ({ exists: () => true, data: () => ({ enabled }) }),
  setDoc: async (_ref: unknown, data: { enabled: boolean }) => {
    enabled = data.enabled;
  },
  serverTimestamp: () => 'TS',
};
export type FirestoreSdk = typeof import('firebase/firestore');
export async function loadFirestoreSdk(): Promise<FirestoreSdk> {
  return sdk as unknown as FirestoreSdk;
}
