// 參賽隊伍支持（站長 12-10）正式資料層。讀取一律 getDoc 一次，監聽這支不放 onSnapshot。
// competitions/{cid}/cheer/count：{ n: { [enId]: number } }
// competitions/{cid}/cheerers/{uid}：{ u: uid, ids: string[], t: 這次加入或收回的 enId, at: serverTimestamp }
// 新增或收回＝writeBatch 兩筆（count.increment／increment(-1)＋cheerers.set／update(arrayUnion/arrayRemove)）。

import { tallyWrite } from '@/core/tally';
import { getCpFirebase } from './cp-firebase';

export interface MyCheers { exists: boolean; ids: string[] }

export interface CheerPorts {
  readCounts(cid: string): Promise<Record<string, number>>;
  readMine(cid: string, uid: string): Promise<MyCheers>;
  toggle(cid: string, uid: string, enId: string, op: 'add' | 'remove', first: boolean): Promise<void>;
}

function isSafeId(id: string): boolean {
  return id.length > 0 && !id.includes('/') && id !== '.' && id !== '..';
}

async function open() {
  const [{ db }, sdk] = await Promise.all([
    getCpFirebase(),
    import('firebase/firestore'),
  ]);
  return { db, sdk };
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null;
}

/** 只收 raw.n 裡值為「有限、≥0 的整數」的鍵；其餘（含非物件）一律略過。 */
export function cheerCountsFromDoc(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) return {};
  const n = raw.n;
  if (!isRecord(n)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(n)) {
    if (typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0) {
      out[key] = value;
    }
  }
  return out;
}

/** 只收 raw.ids 裡的字串；不是陣列回空。 */
export function myCheersFromDoc(raw: unknown): string[] {
  if (!isRecord(raw)) return [];
  const ids = raw.ids;
  if (!Array.isArray(ids)) return [];
  return ids.filter((id): id is string => typeof id === 'string');
}

/** 正式頁用。測試注入 CheerPorts，不走這裡。 */
export function createCheerPorts(): CheerPorts {
  return {
    async readCounts(cid) {
      if (!isSafeId(cid)) return {};
      const { db, sdk } = await open();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/cheer/count`));
      return snap.exists() ? cheerCountsFromDoc(snap.data()) : {};
    },

    async readMine(cid, uid) {
      if (!isSafeId(cid) || !isSafeId(uid)) return { exists: false, ids: [] };
      const { db, sdk } = await open();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/cheerers/${uid}`));
      if (!snap.exists()) return { exists: false, ids: [] };
      return { exists: true, ids: myCheersFromDoc(snap.data()) };
    },

    async toggle(cid, uid, enId, op, first) {
      if (!isSafeId(cid) || !isSafeId(uid) || !isSafeId(enId)) throw new Error('BAD_ID');
      if (op === 'remove' && first) throw new Error('BAD_STATE');
      const { db, sdk } = await open();
      const cheerersRef = sdk.doc(db, `competitions/${cid}/cheerers/${uid}`);
      const countRef = sdk.doc(db, `competitions/${cid}/cheer/count`);
      const batch = sdk.writeBatch(db);
      if (op === 'add' && first) {
        batch.set(cheerersRef, { u: uid, ids: [enId], t: enId, at: sdk.serverTimestamp() });
      } else if (op === 'add') {
        batch.update(cheerersRef, { ids: sdk.arrayUnion(enId), t: enId, at: sdk.serverTimestamp() });
      } else {
        batch.update(cheerersRef, { ids: sdk.arrayRemove(enId), t: enId, at: sdk.serverTimestamp() });
      }
      batch.set(countRef, { n: { [enId]: sdk.increment(op === 'add' ? 1 : -1) } }, { merge: true });
      await tallyWrite('cp_cheer', () => batch.commit());
    },
  };
}
