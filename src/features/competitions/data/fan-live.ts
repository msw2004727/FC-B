// 觀眾直播：公開清單與本人歸屬的解析，以及讀寫接點。讀取一律 getDoc 一次，不監聽。
// competitions/{cid}/matches/{mt}/media/fans：{ items: [{ f, id, n, at }] }
// competitions/{cid}/matches/{mt}/fanOwners/{uid}：{ f }（只有本人讀得到）

import { clipCodePoints } from '../format';
import { FAN_LIVE_MAX, platformOf } from '../live-link/platforms';
import { loadMyRosterProfile, loadRepClubs } from '../rep-clubs';
import {
  cpHostRemoveFanLive,
  cpHostSetFanLiveOpen,
  cpParticipantReportFanLive,
  cpParticipantShareFanLive,
  cpParticipantWithdrawFanLive,
} from './cp-callables';
import { getCpFirebase } from './cp-firebase';
import type { CompetitionDoc, ReportReason } from './types';

const NAME_MAX = 20;
const F_RE = /^[A-Za-z0-9_-]{16}$/;

export interface FanItem { f: string; id: string; n: string; at: number | null }

export interface FanPorts {
  readList(cid: string, mtId: string): Promise<FanItem[]>;
  /** 本人目前公開那筆的代號；沒有就是 null。 */
  readMine(cid: string, mtId: string, uid: string): Promise<string | null>;
  /** 分享時會公開的暱稱（只供提示，實際以伺服器為準）。 */
  myName(uid: string): Promise<string | null>;
  /** 本人代表的俱樂部 id（單場頁判斷主辦方用）。 */
  repClubIds(uid: string): Promise<string[]>;
  share(input: { cid: string; mtId: string; url: string }): Promise<{ f: string; id: string; n: string; count: number }>;
  withdraw(input: { cid: string; mtId: string }): Promise<{ count: number }>;
  remove(input: { cid: string; mtId: string; f: string }): Promise<{ count: number }>;
  report(input: { cid: string; mtId: string; f: string; reason: ReportReason; detail?: string }): Promise<unknown>;
  setOpen(input: { cid: string; open: boolean }): Promise<unknown>;
}

// 單場頁要知道主辦有沒有關閉分享。從詳情頁進來時用它剛讀過的賽事文件，不再讀一次；直接開網址才讀。
const SEEN_MS = 300_000;
const seen = new WeakMap<object, Map<string, { doc: CompetitionDoc; at: number }>>();

export function rememberFanComp(repo: object, doc: CompetitionDoc): void {
  const byCid = seen.get(repo) ?? new Map<string, { doc: CompetitionDoc; at: number }>();
  seen.set(repo, byCid.set(doc.id, { doc, at: Date.now() }));
}

export function recallFanComp(repo: object, cid: string): CompetitionDoc | null {
  const hit = seen.get(repo)?.get(cid);
  return hit && Date.now() - hit.at < SEEN_MS ? hit.doc : null;
}

function millisOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const toMillis = (value as { toMillis?: unknown } | null | undefined)?.toMillis;
  return typeof toMillis === 'function' ? (value as { toMillis(): number }).toMillis() : null;
}

/** 公開清單：欄位缺少或型別不對的整筆丟掉，重複代號丟掉，最多 20 筆。 */
export function fanItemsOf(raw: unknown): FanItem[] {
  const items = (raw as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(items)) return [];
  const idOk = platformOf('youtube')!.idOk;
  const out: FanItem[] = [];
  for (const x of items) {
    if (out.length >= FAN_LIVE_MAX) break;
    if (!x || typeof x !== 'object') continue;
    const { f, id, n, at } = x as Record<string, unknown>;
    if (typeof f !== 'string' || !F_RE.test(f) || typeof id !== 'string' || !idOk(id) || typeof n !== 'string') continue;
    const name = clipCodePoints(n.trim(), NAME_MAX);
    if (!name || out.some((o) => o.f === f)) continue;
    out.push({ f, id, n: name, at: millisOf(at) });
  }
  return out;
}

export function fanMineOf(raw: unknown): string | null {
  const f = (raw as { f?: unknown } | null | undefined)?.f;
  return typeof f === 'string' && F_RE.test(f) ? f : null;
}

// 檢舉過的那支影片只在這台裝置藏起來。代號加影片代號：對方換了影片就會再出現。
const HIDDEN_KEY = 'tx_cp_fan_hidden';
const HIDDEN_MAX = 100;
export const fanHiddenId = (cid: string, mtId: string, item: { f: string; id: string }): string => `${cid}/${mtId}/${item.f}/${item.id}`;

export function readFanHidden(): string[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function addFanHidden(key: string): string[] {
  const next = [...readFanHidden().filter((x) => x !== key), key].slice(-HIDDEN_MAX);
  try { window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)); } catch { /* 寫不進去就只在這次隱藏 */ }
  return next;
}

async function read(path: string): Promise<unknown> {
  const [{ db }, sdk] = await Promise.all([getCpFirebase(), import('firebase/firestore')]);
  const snap = await sdk.getDoc(sdk.doc(db, path));
  return snap.exists() ? snap.data() : null;
}

const safe = (id: string): boolean => id.length > 0 && !id.includes('/') && id !== '.' && id !== '..';
const matchPath = (cid: string, mtId: string): string => {
  if (!safe(cid) || !safe(mtId)) throw new Error('BAD_ID');
  return `competitions/${cid}/matches/${mtId}`;
};

/** 正式頁用。測試注入 FanPorts，不走這裡。 */
export function createFanPorts(): FanPorts {
  return {
    async readList(cid, mtId) { return fanItemsOf(await read(`${matchPath(cid, mtId)}/media/fans`)); },
    async readMine(cid, mtId, uid) {
      if (!safe(uid)) return null;
      return fanMineOf(await read(`${matchPath(cid, mtId)}/fanOwners/${uid}`));
    },
    async myName(uid) {
      const me = await loadMyRosterProfile(uid);
      const name = (me.lineDisplayName ?? '').trim() || (me.displayName ?? '').trim();
      return name ? clipCodePoints(name, NAME_MAX) : null;
    },
    async repClubIds(uid) { return (await loadRepClubs(uid)).map((club) => club.id); },
    share: cpParticipantShareFanLive,
    withdraw: cpParticipantWithdrawFanLive,
    remove: cpHostRemoveFanLive,
    report: cpParticipantReportFanLive,
    setOpen: cpHostSetFanLiveOpen,
  };
}
