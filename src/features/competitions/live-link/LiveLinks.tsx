// 場次直播連結（站長 12-09）與精華回顧：比分列／單場頁的圖示、按鈕，以及延後載入的播放彈窗（VideoDialog）。
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { toast } from '@/ui/Toast';
import type { FanPorts } from '../data/fan-live';
import type { CompetitionsT } from '../i18n';
import { platformOf, type HighlightItem, type LiveLink, type LivePlatformKey, type SummaryLiveLink } from './platforms';
import './live-link.css';

export function PlatformLogo({ p, size = 22 }: { p: LivePlatformKey; size?: number }): JSX.Element {
  if (p === 'youtube') {
    return (
      <svg class="lvl-logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <rect x="1.5" y="4.5" width="21" height="15" rx="4.5" fill="#FF0000" />
        <path d="M10 8.6v6.8l5.8-3.4z" fill="#fff" />
      </svg>
    );
  }
  if (p === 'xbotgo') {
    return (
      <svg class="lvl-logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10.5" fill="#F05A22" />
        <path d="M10 8v8l6.2-4z" fill="#fff" />
      </svg>
    );
  }
  return (
    <svg class="lvl-logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="#5865F2" />
      <path d="M16.9 7.6a11 11 0 0 0-2.8-.9l-.35.7a10 10 0 0 0-3.5 0l-.35-.7a11 11 0 0 0-2.8.9C5.3 10.2 4.8 12.8 5 15.3a11 11 0 0 0 3.4 1.7l.7-1.1a7 7 0 0 1-1.1-.5l.27-.2a7.9 7.9 0 0 0 7.5 0l.27.2a7 7 0 0 1-1.1.5l.7 1.1a11 11 0 0 0 3.4-1.7c.3-2.9-.5-5.5-1.9-7.7zM9.6 13.8c-.66 0-1.2-.6-1.2-1.35s.53-1.35 1.2-1.35 1.2.6 1.2 1.35-.53 1.35-1.2 1.35zm4.8 0c-.66 0-1.2-.6-1.2-1.35s.53-1.35 1.2-1.35 1.2.6 1.2 1.35-.53 1.35-1.2 1.35z" fill="#fff" />
    </svg>
  );
}

/** 點了哪個平台：count＝該平台數量，first＝第一個連結（摘要只有它）。 */
export interface LivePick {
  p: LivePlatformKey;
  count: number;
  first: LiveLink;
}

/**
 * 平台圖示按鈕：同平台一顆，2 個以上右下角標數量；點了不冒泡（比分列整列點擊會進單場頁）。
 * links 收摘要（每平台一筆、帶 c）或場次文件的完整清單。
 */
export function LiveLinkChips({ ct, links, ended = false, onPick }: {
  ct: CompetitionsT;
  links: readonly (SummaryLiveLink | LiveLink)[];
  /** 這一場打完了：朗讀文字的「直播」改「回放」。 */
  ended?: boolean;
  onPick: (pick: LivePick) => void;
}): JSX.Element | null {
  if (links.length === 0) return null;
  const picks: LivePick[] = [];
  for (const link of links) {
    const count = ('c' in link && link.c) || 1;
    const found = picks.find((x) => x.p === link.p);
    if (found) found.count += count;
    else picks.push({ p: link.p, count, first: { p: link.p, id: link.id, ...('n' in link && link.n ? { n: link.n } : {}) } });
  }
  return (
    <span class="lvl-chips">
      {picks.map((pick) => {
        const plat = platformOf(pick.p);
        if (!plat) return null;
        const many = pick.count > 1;
        const key = ended ? (many ? 'liveReplayMany' : 'liveReplay') : many ? 'liveWatchMany' : 'liveWatch';
        return (
          <button
            type="button"
            key={pick.p}
            class="lvl-chip"
            aria-label={ct(key, { name: plat.label, n: pick.count })}
            onClick={(e) => { e.stopPropagation(); onPick(pick); }}
          >
            <PlatformLogo p={pick.p} />
            {many ? <i class="lvl-chip__n" aria-hidden="true">{pick.count}</i> : null}
          </button>
        );
      })}
    </span>
  );
}

/** 比分下方的「精華回顧 N」。 */
export function HighlightButton({ ct, count, onClick }: { ct: CompetitionsT; count: number; onClick: () => void }): JSX.Element {
  return (
    <button type="button" class="lvl-hl" onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" fill-rule="evenodd" d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm6 4.5v7l6-3.5z" />
      </svg>
      <span>{ct('hlTitle')}</span>{' '}<b>{count}</b>
    </button>
  );
}

/** 有人分享寫「觀眾直播 N」，還沒有人分享寫「分享直播」。和精華回顧同一款膠囊。 */
export function FanButton({ ct, count, onClick }: { ct: CompetitionsT; count: number; onClick: () => void }): JSX.Element {
  return (
    <button type="button" class="lvl-hl" onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13M12 12h0" />
      </svg>
      <span>{ct(count > 0 ? 'fanTitle' : 'fanInvite')}</span>
      {count > 0 ? <>{' '}<b>{count}</b></> : null}
    </button>
  );
}

export interface FanRequest {
  cid: string;
  mtId: string;
  vs: string;
}

export interface FanContext {
  ports: FanPorts;
  uid: string | null;
  /** 主辦、協辦、管理員。彈窗打開時才問。 */
  moderator: () => Promise<boolean>;
  signIn: () => Promise<void>;
  now?: number;
}

type FanView = typeof import('./FanDialog').FanDialog;

/** 觀眾直播彈窗：第一次打開才載入程式。 */
export function FanDialogHost({ ct, context, request, onCount, onClose }: {
  ct: CompetitionsT;
  context: FanContext | null;
  request: FanRequest | null;
  onCount?: (mtId: string, count: number) => void;
  onClose: () => void;
}): JSX.Element | null {
  const [View, setView] = useState<FanView | null>(null);
  useEffect(() => {
    if (!request || View) return undefined;
    let alive = true;
    import('./FanDialog').then(
      (mod) => { if (alive) setView(() => mod.FanDialog); },
      () => {
        if (!alive) return;
        toast.show({ message: ct('loadFailed'), tone: 'error' });
        onClose();
      },
    );
    return () => { alive = false; };
  }, [request, View]);
  return request && context && View
    ? <View key={request.mtId} ct={ct} context={context} request={request} onCount={onCount} onClose={onClose} />
    : null;
}

export interface VideoRequest {
  /** 每次打開換一個，彈窗整個重建。 */
  key: number;
  mode: 'live' | 'hl';
  title: string;
  /** 只有一個直播：照原本的彈窗直接播放（不顯示隊名列與清單）。 */
  solo?: boolean;
  vs?: string;
  /** 手上已經有完整清單。 */
  items?: LiveLink[];
  /** 沒有清單：打開時讀一次；失敗可重試。 */
  load?: () => Promise<LiveLink[]>;
}

/** 場次文件裡彈窗要用的兩欄。 */
export interface MatchVideos {
  live?: LiveLink[];
  hl?: HighlightItem[];
}

let requestSeq = 0;
const asVideos = (items: readonly HighlightItem[]): LiveLink[] => items.map((item) => ({ p: 'youtube', ...item }));

async function readVideos(read: (() => Promise<MatchVideos | null>) | undefined): Promise<MatchVideos> {
  const found = read ? await read() : null;
  if (!found) throw new Error('match unavailable');
  return found;
}

/**
 * known＝手上的清單（摘要只有每平台第一個，單場頁是完整的）。
 * 數量對得上就直接用；對不上（摘要且 2 個以上）才用 read 讀場次文件。
 */
export function liveRequest(
  ct: CompetitionsT,
  pick: LivePick,
  [home, away]: readonly [string, string],
  known: readonly (SummaryLiveLink | LiveLink)[],
  read?: () => Promise<MatchVideos | null>,
): VideoRequest {
  requestSeq += 1;
  const base = { key: requestSeq, mode: 'live' as const };
  if (pick.count <= 1) return { ...base, solo: true, title: `${home} vs ${away}`, items: [pick.first] };
  const title = ct('liveSheetTitle', { name: platformOf(pick.p)?.label ?? '' });
  const vs = `${home}　vs　${away}`;
  const items = known.filter((x) => x.p === pick.p);
  if (items.length === pick.count) return { ...base, title, vs, items: items as LiveLink[] };
  return { ...base, title, vs, load: async () => ((await readVideos(read)).live ?? []).filter((x) => x.p === pick.p) };
}

export function highlightRequest(
  ct: CompetitionsT,
  vs: string,
  known: readonly HighlightItem[] | null,
  read?: () => Promise<MatchVideos | null>,
): VideoRequest {
  requestSeq += 1;
  const base = { key: requestSeq, mode: 'hl' as const, title: ct('hlTitle'), vs };
  if (known) return { ...base, items: asVideos(known) };
  return { ...base, load: async () => asVideos((await readVideos(read)).hl ?? []) };
}

type Dialog = typeof import('./VideoDialog').VideoDialog;

/** 彈窗第一次打開才載入程式。 */
export function VideoDialogHost({ ct, request, onClose }: { ct: CompetitionsT; request: VideoRequest | null; onClose: () => void }): JSX.Element | null {
  const [View, setView] = useState<Dialog | null>(null);
  useEffect(() => {
    if (!request || View) return undefined;
    let alive = true;
    import('./VideoDialog').then(
      (mod) => { if (alive) setView(() => mod.VideoDialog); },
      () => {
        if (!alive) return;
        toast.show({ message: ct('loadFailed'), tone: 'error' });
        onClose();
      },
    );
    return () => { alive = false; };
  }, [request, View]);
  return request && View ? <View key={request.key} ct={ct} request={request} onClose={onClose} /> : null;
}
