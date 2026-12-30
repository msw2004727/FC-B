// 跨年預覽台用：記憶體裡的「站台顯示」文件，切開關就改這份。初值：跨年開、煙火開；?ny=0 ?fw=0 可關。
const q = new URLSearchParams(location.search);
const data: Record<string, unknown> = { xmas: q.get('xmas') === '1', newYear: q.get('ny') !== '0' && q.get('xmas') !== '1', snow: q.get('snow') !== '0', fireworks: q.get('fw') !== '0', contactFab: true, pwaFab: true };
const sdk = {
  doc: (_db: unknown, c: string, id: string) => ({ path: `${c}/${id}` }),
  getDoc: async () => ({ exists: () => true, data: () => ({ ...data }) }),
  setDoc: async (_ref: unknown, patch: Record<string, unknown>) => { Object.assign(data, patch); },
  serverTimestamp: () => 'TS',
};
export type FirestoreSdk = typeof import('firebase/firestore');
export async function loadFirestoreSdk(): Promise<FirestoreSdk> { return sdk as unknown as FirestoreSdk; }
