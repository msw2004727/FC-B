import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import { openPmDialog } from '@/features/inbox/components/pm-dialog-store';
import { useUserRoles } from '@/data/user-roles';
import { lt } from '@/i18n/i18n';
import { appConfirm } from '@/ui/AppConfirm';
import { Avatar } from '@/ui/Avatar';
import { toast } from '@/ui/Toast';
import { UserTag } from '@/ui/UserTag';

import { deriveAttendanceDisplay } from '../data/attendance-summary';
import { coEventCount, coEventText } from './co-events';
import { peekPublicSummary, primePublicSummaries } from '../data/public-profile-cache';
import { FRIENDS_MAX_ENTRIES, loadAvatars, loadGraph, peekGraph, runSocialAction, SocialBusyError, subscribeFriends } from './friends-cache';
import type { SocialEntry } from './social-callable';
import { socialFailText } from './social-messages';
import { BlockList } from '@/features/moderation/components/BlockList';
import { useBlockedTab } from '@/features/moderation/components/menus';

import './friends.css';

/**
 * 個人頁「好友」頁籤（站長 12-08 預覽 02～04、09；plan-v2 §6.3、§10.2）。
 * - 名單只有本人看得到（Q3）；資料＝自己的 socialGraph（每次打開頁籤重讀 1 次）＋meta/avatars（工作階段 1 次）。
 * - 三格統計和名片共用 public-profile-cache；畫面上的列每 30 人一次 documentId in 查詢，依統計排序才讀全部。
 * - 取消關注／解除好友：確認後整列淡出（樂觀），失敗整列回來並提示。
 * - 360 寬：左欄（圖示、頭像、名字）固定，右邊左右拖曳；1280 全部放得下。
 */

type Filter = 'all' | 'friends' | 'following' | 'blocked';
type SortKey = 'name' | 'co' | 'part' | 'done' | 'rate';
interface SortState {
  key: SortKey;
  dir: 1 | -1;
}
interface Row {
  uid: string;
  entry: SocialEntry;
  name: string;
}

const PAGE = 30;
const FADE_MS = 320;

function relationIcon(friend: boolean): JSX.Element {
  return friend ? (
    <svg class="ff-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="9.5" cy="8.5" r="3.3" />
      <path d="M3.5 19.5c.7-3.3 3-5.1 6-5.1 1.6 0 3 .5 4.1 1.5" />
      <path d="M14.6 17.2l2.2 2.2 4.2-4.5" />
    </svg>
  ) : (
    <svg class="ff-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 3.8l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.2l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z" />
    </svg>
  );
}

const PM_ICON = (
  <svg class="ff-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 5.5h16a1 1 0 011 1V16a1 1 0 01-1 1h-9l-4.5 3.5V17H4a1 1 0 01-1-1V6.5a1 1 0 011-1z" />
    <path d="M7.5 10h9M7.5 13.2h5.5" />
  </svg>
);

/** 「一起」只算互為好友（站長 12-09 預設）；只是關注的列不算。 */
function coValue(owner: string, row: Row): number | null {
  if (!row.entry.fr) return null;
  const count = coEventCount(peekPublicSummary(owner), peekPublicSummary(row.uid));
  return count ? count.n : null;
}

/** 排序值：沒有統計（讀取中、讀不到、沒文件）一律排最後。 */
function statValue(uid: string, key: Exclude<SortKey, 'co'>): number | null {
  const summary = peekPublicSummary(uid);
  if (!summary || !summary.exists) return null;
  const v2 = summary.v2;
  if (key === 'part') return v2 ? v2.participatedCount : summary.expectedCount;
  if (key === 'done') return v2 ? Math.min(v2.countedCompletedCount, v2.countedCount) : summary.completedCount;
  const d = deriveAttendanceDisplay(summary);
  if (!d || (v2 && v2.countedCount === 0)) return null;
  return d.ratio;
}

export function FriendsPanel({ owner, active }: { owner: string; active: boolean }): JSX.Element {
  const { route } = useLocation();
  const [, setTick] = useState(0);
  const blockedTab = useBlockedTab(active);
  const [loadFailed, setLoadFailed] = useState(false);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortState>({ key: 'name', dir: 1 });
  const [visible, setVisible] = useState(PAGE);
  const [leaving, setLeaving] = useState<Record<string, Row>>({});
  const [flash, setFlash] = useState<string | null>(null);
  const [statsTick, setStatsTick] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => subscribeFriends(() => setTick((n) => n + 1)), []);

  // 每次打開頁籤重讀 graph（別人剛同意的申請、別的裝置的改動）；頭像工作階段一次。
  useEffect(() => {
    if (!active || !owner) return;
    let alive = true;
    setLoadFailed(false);
    loadGraph(owner, { force: true }).catch(() => {
      if (alive && !peekGraph(owner)) setLoadFailed(true);
    });
    loadAvatars(owner)
      .then((map) => {
        if (alive) setAvatars(map);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [active, owner]);

  const graph = peekGraph(owner);
  const allRows = useMemo<Row[]>(() => {
    if (!graph) return [];
    const rows: Row[] = Object.entries(graph.entries)
      .filter(([, entry]) => entry.f || entry.fr)
      .map(([uid, entry]) => ({ uid, entry, name: entry.n || lt('會員', '會員') }));
    Object.values(leaving).forEach((row) => {
      if (!rows.some((r) => r.uid === row.uid)) rows.push(row);
    });
    return rows;
  }, [graph, leaving]);

  const friendCount = allRows.filter((r) => r.entry.fr && !leaving[r.uid]).length;
  const followCount = allRows.filter((r) => !r.entry.fr && r.entry.f && !leaving[r.uid]).length;
  const totalCount = friendCount + followCount;
  const atCap = totalCount >= FRIENDS_MAX_ENTRIES;

  const rows = useMemo(() => {
    if (filter === 'blocked') return [];
    const list = allRows.filter((r) =>
      filter === 'all' ? true : filter === 'friends' ? r.entry.fr : !r.entry.fr && r.entry.f,
    );
    const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
    list.sort((a, b) => {
      if (sort.key === 'name') return collator.compare(a.name, b.name) * sort.dir;
      const va = sort.key === 'co' ? coValue(owner, a) : statValue(a.uid, sort.key);
      const vb = sort.key === 'co' ? coValue(owner, b) : statValue(b.uid, sort.key);
      if (va === null && vb === null) return collator.compare(a.name, b.name);
      if (va === null) return 1;
      if (vb === null) return -1;
      return va === vb ? collator.compare(a.name, b.name) : (va - vb) * sort.dir;
    });
    return list;
    // statsTick：統計讀回來後依新數字重排
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allRows, filter, sort, statsTick]);

  const shown = rows.slice(0, visible);
  const shownKey = shown.map((r) => r.uid).join(',');
  const roles = useUserRoles(shown.map((r) => r.uid));

  // 統計：畫面上的列；依統計排序時讀全部（最多 500 人＝17 組，平行）。
  useEffect(() => {
    if (!active) return;
    const uids = sort.key === 'name' ? shown.map((r) => r.uid) : rows.map((r) => r.uid);
    if (uids.length === 0) return;
    // 「一起」要用自己的統計（和名片共用快取，通常已讀過）。
    if (owner) uids.push(owner);
    let alive = true;
    primePublicSummaries(uids)
      .catch(() => undefined)
      .finally(() => {
        if (alive) setStatsTick((n) => n + 1);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, shownKey, sort.key]);

  // 往下捲再畫 30 列
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined' || visible >= rows.length) return;
    const io = new IntersectionObserver((items) => {
      if (items.some((i) => i.isIntersecting)) setVisible((v) => v + PAGE);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [visible, rows.length]);

  const changeFilter = (next: Filter): void => {
    setFilter(next);
    setVisible(PAGE);
  };

  const changeSort = (key: SortKey): void => {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' ? 1 : -1 }));
    setVisible(PAGE);
  };

  const remove = async (row: Row): Promise<void> => {
    const friend = row.entry.fr;
    const ok = await appConfirm(
      friend
        ? lt('解除與 {name} 的好友？\n你對他的關注也會取消。', '解除與 {name} 的好友？\n你對他的關注也會取消。', { name: row.name })
        : lt('取消關注 {name}？', '取消關注 {name}？', { name: row.name }),
      { okText: friend ? lt('解除好友', '解除好友') : lt('取消關注', '取消關注'), danger: false },
    );
    if (!ok) return;
    const action = friend ? 'unfriend' : 'unfollow';
    setLeaving((prev) => ({ ...prev, [row.uid]: row }));
    const drop = window.setTimeout(() => {
      setLeaving((prev) => {
        const next = { ...prev };
        delete next[row.uid];
        return next;
      });
    }, FADE_MS);
    try {
      await runSocialAction(owner, row.uid, action);
    } catch (err) {
      window.clearTimeout(drop);
      setLeaving((prev) => {
        const next = { ...prev };
        delete next[row.uid];
        return next;
      });
      if (err instanceof SocialBusyError) return;
      const code = (err as { code?: Parameters<typeof socialFailText>[0] }).code ?? 'INTERNAL';
      setFlash(row.uid);
      window.setTimeout(() => setFlash((cur) => (cur === row.uid ? null : cur)), 2400);
      toast.show({ message: socialFailText(code, action, row.name), tone: 'error' });
    }
  };

  const tabs: { key: Filter; label: string; count: number | null }[] = [
    { key: 'all', label: lt('全部', '全部'), count: totalCount },
    { key: 'friends', label: lt('好友', '好友'), count: friendCount },
    { key: 'following', label: lt('關注', '關注'), count: followCount },
  ];
  if (blockedTab) tabs.push({ key: 'blocked', label: blockedTab.label, count: blockedTab.count });

  const sortHead = (key: SortKey, label: string, cls: string): JSX.Element => {
    const on = sort.key === key;
    return (
      <th class={cls} scope="col" aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
        <button type="button" class={on ? 'ff-sort on' : 'ff-sort'} onClick={() => changeSort(key)}>
          {label}
          {on && <span class="ff-arrow" aria-hidden="true">{sort.dir === 1 ? '↑' : '↓'}</span>}
        </button>
      </th>
    );
  };

  const loading = !graph && !loadFailed;
  const emptyText =
    filter === 'friends'
      ? lt('還沒有好友', '還沒有好友')
      : filter === 'following'
      ? lt('還沒有關注的人', '還沒有關注的人')
      : lt('還沒有好友或關注的人', '還沒有好友或關注的人');

  return (
    <div class="profile-quick-body ff-panel">
      <div class="ff-seg" role="tablist" aria-label={lt('好友名單篩選', '好友名單篩選')}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={filter === tab.key ? 'true' : 'false'}
            class={filter === tab.key ? 'ff-seg-btn on' : 'ff-seg-btn'}
            onClick={() => changeFilter(tab.key)}
          >
            <span>{tab.label}</span>
            {!loading && tab.count !== null && (
              <span class="ff-seg-n">
                {tab.key === 'all' && atCap ? `${tab.count}/${FRIENDS_MAX_ENTRIES}` : tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {filter === 'blocked' ? (
        <BlockList />
      ) : loadFailed ? (
        <div class="ff-empty">{lt('名單讀取失敗，請稍後再試', '名單讀取失敗，請稍後再試')}</div>
      ) : !loading && rows.length === 0 ? (
        <div class="ff-empty">
          <svg class="ff-empty-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M12 3.8l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.2l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z" />
          </svg>
          <span>{emptyText}</span>
        </div>
      ) : (
        <div
          class={scrolled ? 'ff-scroll is-scrolled' : 'ff-scroll'}
          onScroll={(e) => setScrolled((e.currentTarget as HTMLElement).scrollLeft > 2)}
        >
          <table class="ff-table" aria-busy={loading ? 'true' : undefined}>
            <thead>
              <tr>
                {sortHead('name', lt('名字', '名字'), 'ff-col-name')}
                <th class="ff-col-pm" scope="col"><span class="ff-sr">{lt('私訊', '私訊')}</span></th>
                {sortHead('co', lt('一起', '一起'), 'ff-col-num ff-col-co')}
                {sortHead('part', lt('參與', '參與'), 'ff-col-num')}
                {sortHead('done', lt('完成', '完成'), 'ff-col-num')}
                {sortHead('rate', lt('出席', '出席'), 'ff-col-num ff-col-rate')}
              </tr>
            </thead>
            <tbody>
              {loading
                ? [0, 1, 2, 3].map((i) => (
                    <tr key={`sk${i}`} class="ff-skel" aria-hidden="true">
                      <td class="ff-col-name"><span class="ff-sk ff-sk-ic" /><span class="ff-sk ff-sk-av" /><span class="ff-sk ff-sk-name" /></td>
                      <td class="ff-col-pm"><span class="ff-sk ff-sk-btn" /></td>
                      <td class="ff-col-num ff-col-co"><span class="ff-sk ff-sk-num" /></td>
                      <td class="ff-col-num"><span class="ff-sk ff-sk-num" /></td>
                      <td class="ff-col-num"><span class="ff-sk ff-sk-num" /></td>
                      <td class="ff-col-num ff-col-rate"><span class="ff-sk ff-sk-num" /></td>
                    </tr>
                  ))
                : shown.map((row) => {
                    const summary = peekPublicSummary(row.uid);
                    const d = summary && summary.exists ? deriveAttendanceDisplay(summary) : null;
                    const rateNum = d && d.rateText.endsWith('%') ? d.rateText.slice(0, -1) : null;
                    const cls = ['ff-row', leaving[row.uid] ? 'is-leaving' : '', flash === row.uid ? 'is-flash' : '']
                      .filter(Boolean)
                      .join(' ');
                    const friend = row.entry.fr;
                    return (
                      <tr key={row.uid} class={cls}>
                        <td class="ff-col-name">
                          <div class="ff-who">
                            <button
                              type="button"
                              class={friend ? 'ff-rel is-friend' : 'ff-rel is-follow'}
                              aria-label={
                                friend
                                  ? lt('解除與 {name} 的好友', '解除與 {name} 的好友', { name: row.name })
                                  : lt('取消關注 {name}', '取消關注 {name}', { name: row.name })
                              }
                              disabled={Boolean(leaving[row.uid])}
                              onClick={() => void remove(row)}
                            >
                              {relationIcon(friend)}
                            </button>
                            <Avatar name={row.name} pictureUrl={avatars[row.uid] ?? null} size="sm" decorative />
                            <UserTag
                              uid={row.uid}
                              name={row.name}
                              role={roles[row.uid] ?? 'user'}
                              class="ff-tag"
                              onOpenProfile={(uid) => route(`/profile/${encodeURIComponent(uid)}`)}
                            />
                          </div>
                        </td>
                        <td class="ff-col-pm">
                          <button
                            type="button"
                            class="ff-pm"
                            aria-label={lt('私訊 {name}', '私訊 {name}', { name: row.name })}
                            onClick={() =>
                              openPmDialog({
                                uid: row.uid,
                                name: row.name,
                                ...(avatars[row.uid] ? { pictureUrl: avatars[row.uid] } : {}),
                              })
                            }
                          >
                            {PM_ICON}
                          </button>
                        </td>
                        <td class="ff-col-num ff-col-co">
                          {friend ? coEventText(coEventCount(peekPublicSummary(owner), summary)) : ''}
                        </td>
                        <td class="ff-col-num">{d ? d.participatedText : '--'}</td>
                        <td class="ff-col-num">{d ? d.completedText : '--'}</td>
                        <td class="ff-col-num ff-col-rate">
                          {rateNum !== null ? (
                            <span class="ff-rate">
                              {rateNum}
                              <small>%</small>
                            </span>
                          ) : (
                            d?.rateText ?? '--'
                          )}
                        </td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
          {visible < rows.length && <div ref={sentinelRef} class="ff-sentinel" aria-hidden="true" />}
        </div>
      )}

      {atCap && <div class="ff-cap" role="status">{lt('好友加關注已達 500 人上限', '好友加關注已達 500 人上限')}</div>}
    </div>
  );
}

export default FriendsPanel;
