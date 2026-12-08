import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { getEventsRepo } from '@/features/events/data/events-repo';
import type { ViewerContext } from '@/features/events/data/types';
import { eventStartMs } from '@/features/events/data/terminal';
import { formatDate, lt } from '@/i18n/i18n';
import { Avatar } from '@/ui/Avatar';
import { toast } from '@/ui/Toast';

import {
  loadAvatars,
  loadGraph,
  peekGraph,
  runSocialAction,
  setOpenNotify,
  SocialBusyError,
  subscribeFriends,
} from './friends-cache';
import { openNotifyOff, pickFollowOpen, readSeen, writeSeen } from './follow-open';
import { socialErrorText } from './social-messages';

import './friends.css';

/**
 * 收件匣頂端「關注的人開團」一區（站長 12-08 預覽 07；邏輯見 follow-open.ts）。
 * - 我沒有關注任何人：整區不畫（不讀活動）。
 * - 收件匣打開時重讀自己的 graph 1 次；活動用首頁已讀到的進行中清單，空的或本區上次檢查超過 5 分鐘才自己讀一次。
 * - 預設列 3 場，「還有 N 場」展開；點一列開活動詳情。齒輪：全部開團通知／逐人開關（不影響關注本身）。
 */

const EVENTS_RECHECK_MS = 5 * 60 * 1000;
const COLLAPSED_ROWS = 3;
let lastEventsCheck = 0;

function Toggle({ checked, label, busy, onChange }: { checked: boolean; label: string; busy?: boolean; onChange: (next: boolean) => void }): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      class={checked ? 'ff-sw on' : 'ff-sw'}
      aria-checked={checked ? 'true' : 'false'}
      aria-label={label}
      aria-busy={busy ? 'true' : undefined}
      onClick={() => {
        if (!busy) onChange(!checked);
      }}
    >
      <span class="ff-sw-knob" aria-hidden="true" />
    </button>
  );
}

export function FollowOpenSection({
  owner,
  viewer,
  onOpenEvent,
}: {
  owner: string;
  viewer: ViewerContext;
  onOpenEvent: (eventId: string) => void;
}): JSX.Element | null {
  const [, setTick] = useState(0);
  const [eventsReady, setEventsReady] = useState(false);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState(false);
  const [settings, setSettings] = useState(false);
  const [busyKeys, setBusyKeys] = useState<Record<string, boolean>>({});
  // 這次打開收件匣之前的「上次看過」：本次停留期間紅點不消失，離開才更新。
  const seenRef = useRef<number>(readSeen(owner));

  useEffect(() => subscribeFriends(() => setTick((n) => n + 1)), []);

  useEffect(() => {
    let alive = true;
    seenRef.current = readSeen(owner);
    loadGraph(owner, { force: true })
      .then(async (g) => {
        if (!alive) return;
        const following = Object.values(g.entries).some((e) => e.f);
        if (!following) return;
        loadAvatars(owner)
          .then((map) => {
            if (alive) setAvatars(map);
          })
          .catch(() => undefined);
        const repo = getEventsRepo();
        const stale = Date.now() - lastEventsCheck > EVENTS_RECHECK_MS;
        if (repo.getSnapshot().active.length === 0 || (lastEventsCheck > 0 && stale)) {
          try {
            await repo.loadEventsStatic({ terminalMode: 'none', reuseActiveIfFresh: true });
          } catch {
            // 讀不到：照現有快照（可能是空的＝「最近沒有新開團」）
          }
        }
        lastEventsCheck = Date.now();
        if (alive) setEventsReady(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      writeSeen(owner, Date.now());
    };
  }, [owner]);

  const graph = peekGraph(owner);
  const following = useMemo(
    () => (graph ? Object.entries(graph.entries).filter(([, e]) => e.f).map(([uid, e]) => ({ uid, name: e.n || lt('會員', '會員'), muted: Boolean(e.m) })) : []),
    [graph],
  );
  const off = openNotifyOff(graph);
  const items = useMemo(
    () => (eventsReady && graph ? pickFollowOpen(getEventsRepo().getSnapshot().active, graph, viewer, seenRef.current) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [eventsReady, graph, viewer.uid],
  );

  if (!graph || following.length === 0) return null;

  const newCount = items.filter((i) => i.isNew).length;
  const shown = expanded ? items : items.slice(0, COLLAPSED_ROWS);
  const more = items.length - shown.length;

  const setBusy = (key: string, on: boolean): void =>
    setBusyKeys((prev) => {
      const next = { ...prev };
      if (on) next[key] = true;
      else delete next[key];
      return next;
    });

  const fail = (err: unknown): void => {
    if (err instanceof SocialBusyError) return;
    const code = (err as { code?: Parameters<typeof socialErrorText>[0] }).code ?? 'INTERNAL';
    toast.show({ message: socialErrorText(code) || lt('設定沒有儲存，請稍後再試', '設定沒有儲存，請稍後再試'), tone: 'error' });
  };

  const toggleAll = (next: boolean): void => {
    setBusy('*', true);
    setOpenNotify(owner, next)
      .catch(fail)
      .finally(() => setBusy('*', false));
  };

  const togglePerson = (uid: string, notify: boolean): void => {
    setBusy(uid, true);
    runSocialAction(owner, uid, 'setPrefs', { prefs: { mute: !notify } })
      .catch(fail)
      .finally(() => setBusy(uid, false));
  };

  const timeText = (ms: number): string =>
    ms > 0
      ? formatDate(ms, { month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' })
      : '';

  return (
    <section class="ff-open" aria-label={lt('關注的人開團', '關注的人開團')}>
      <div class="ff-open-hd">
        <svg class="ff-open-flag" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M5 21V4" />
          <path d="M5 4h11l-2 3.5L16 11H5" />
        </svg>
        <span class="ff-open-title">{lt('關注的人開團', '關注的人開團')}</span>
        {!off && newCount > 0 && <span class="ff-open-badge">{newCount > 99 ? '99+' : newCount}</span>}
        {off && <span class="ff-open-off">{lt('已關閉', '已關閉')}</span>}
        <button
          type="button"
          class={settings ? 'ff-open-gear on' : 'ff-open-gear'}
          aria-expanded={settings ? 'true' : 'false'}
          aria-label={lt('開團通知設定', '開團通知設定')}
          onClick={() => setSettings((v) => !v)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="3" />
            <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
          </svg>
        </button>
      </div>

      {settings ? (
        <ul class="ff-open-set">
          <li class="ff-open-set-all">
            <span>{lt('全部開團通知', '全部開團通知')}</span>
            <Toggle checked={!off} label={lt('全部開團通知', '全部開團通知')} busy={busyKeys['*']} onChange={toggleAll} />
          </li>
          {following.map((p) => (
            <li key={p.uid} class={off ? 'is-dim' : ''}>
              <Avatar name={p.name} pictureUrl={avatars[p.uid] ?? null} size="sm" decorative />
              <span class="ff-open-set-name" data-no-translate>{p.name}</span>
              <Toggle
                checked={!p.muted}
                label={lt('{name} 的開團通知', '{name} 的開團通知', { name: p.name })}
                busy={busyKeys[p.uid] || off}
                onChange={(next) => togglePerson(p.uid, next)}
              />
            </li>
          ))}
        </ul>
      ) : off ? null : !eventsReady ? (
        <div class="ff-open-empty" aria-busy="true">{lt('讀取中…', '讀取中…')}</div>
      ) : items.length === 0 ? (
        <div class="ff-open-empty">{lt('最近沒有新開團', '最近沒有新開團')}</div>
      ) : (
        <>
          <ul class="ff-open-list">
            {shown.map((item) => {
              const host = graph.entries[item.creatorUid]?.n || String(item.event.creatorName ?? '') || lt('會員', '會員');
              return (
                <li key={item.eventId}>
                  <button type="button" class="ff-open-row" onClick={() => onOpenEvent(item.eventId)}>
                    <Avatar name={host} pictureUrl={avatars[item.creatorUid] ?? null} size="sm" decorative />
                    <span class="ff-open-main">
                      <span class="ff-open-ev">{String(item.event.title ?? '')}</span>
                      <span class="ff-open-meta">
                        <span data-no-translate>{host}</span>
                        <span>{timeText(eventStartMs(item.event))}</span>
                      </span>
                    </span>
                    {item.isNew && <span class="ff-open-dot" aria-label={lt('新', '新')} />}
                  </button>
                </li>
              );
            })}
          </ul>
          {(more > 0 || expanded) && items.length > COLLAPSED_ROWS && (
            <button type="button" class="ff-open-more" aria-expanded={expanded ? 'true' : 'false'} onClick={() => setExpanded((v) => !v)}>
              {expanded ? lt('收合', '收合') : lt('還有 {n} 場', '還有 {n} 場', { n: more })}
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" class={expanded ? 'up' : ''}>
                <path d="M6 9.5l6 6 6-6" />
              </svg>
            </button>
          )}
        </>
      )}
    </section>
  );
}

export default FollowOpenSection;
