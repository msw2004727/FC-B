import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { lt } from '@/i18n/i18n';
import { Avatar } from '@/ui/Avatar';

import './friends.css';

/**
 * 收件匣「關注通知」（flw_YYYYMMDD，plan-v2.1 §20.2，站長 12-08 預覽 10 同意）：
 * 資訊類訊息，沒有同意／拒絕鈕；詳情列出關注者（最多 20 位、新的在前），點一列開對方名片。
 * 頭像：訊息只存 uid 與暱稱，打開詳情才逐一讀 users/{uid}.pictureUrl（最多 20 讀、本工作階段記住）；讀不到顯示首字。
 */

export interface FollowNoticeFollower {
  uid: string;
  n: string;
}

const UID_RE = /^U[0-9a-f]{32}$/i;
const pictureCache = new Map<string, string | null>();

/** 這封是不是關注通知（只認 flw_ 開頭的伺服器專用 ID）。 */
export function isFollowNotice(msg: { id?: unknown; _docId?: unknown } | null | undefined): boolean {
  const id = String(msg?._docId ?? msg?.id ?? '');
  return /^flw_/i.test(id);
}

export function readFollowers(meta: unknown): FollowNoticeFollower[] {
  const list = meta && typeof meta === 'object' ? (meta as { followers?: unknown }).followers : null;
  if (!Array.isArray(list)) return [];
  const out: FollowNoticeFollower[] = [];
  const seen = new Set<string>();
  list.forEach((f) => {
    if (!f || typeof f !== 'object') return;
    const uid = String((f as { uid?: unknown }).uid ?? '');
    if (!UID_RE.test(uid) || seen.has(uid)) return;
    seen.add(uid);
    const n = String((f as { n?: unknown }).n ?? '').trim();
    out.push({ uid, n });
  });
  return out.slice(0, 20);
}

async function loadPictures(uids: string[]): Promise<void> {
  const todo = uids.filter((uid) => !pictureCache.has(uid));
  if (todo.length === 0) return;
  const [{ getFirebase }, fs] = await Promise.all([import('@/data/firebase'), import('firebase/firestore')]);
  const { db } = await getFirebase();
  await Promise.all(
    todo.map(async (uid) => {
      try {
        const snap = await fs.getDoc(fs.doc(db, 'users', uid));
        const url = snap.exists() ? (snap.data() as { pictureUrl?: unknown }).pictureUrl : null;
        pictureCache.set(uid, typeof url === 'string' && /^https:\/\//i.test(url) ? url : null);
      } catch {
        pictureCache.set(uid, null);
      }
    }),
  );
}

export function FollowNoticeList({
  meta,
  onOpenProfile,
}: {
  meta: unknown;
  onOpenProfile: (uid: string) => void;
}): JSX.Element | null {
  const followers = readFollowers(meta);
  const key = followers.map((f) => f.uid).join(',');
  const [, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    loadPictures(followers.map((f) => f.uid))
      .then(() => {
        if (alive) setTick((n) => n + 1);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (followers.length === 0) return null;
  return (
    <ul class="ff-notice-list">
      {followers.map((f) => {
        const name = f.n || lt('會員', '會員');
        return (
          <li key={f.uid}>
            <button type="button" class="ff-notice-row" onClick={() => onOpenProfile(f.uid)}>
              <Avatar name={name} pictureUrl={pictureCache.get(f.uid) ?? null} size="sm" decorative />
              <span class="ff-name-chip" data-no-translate>{name}</span>
              <svg class="ff-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M9.5 6l6 6-6 6" />
              </svg>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
