import type { JSX } from 'preact';
import { parseEventStartMs } from '@/core/event-time';
import { formatTaipei, taipeiParts } from '@/core/taipei-time';
import { Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { TeamDetailWeekStrip } from './TeamDetailWeekStrip';
import { BusySpinner } from '@/ui/BusySpinner';
import { openHttpAnchor } from '@/core/open-external';
import { t as translate, useT } from '@/i18n/i18n';
import { effectiveEventStatus } from '@/features/events/data/my-activities-model';
import { buildCapacityTagModel } from '@/features/events/data/capacity-tag';
import { CapacityTag } from '@/features/events/components/legacy/CapacityTag';
import { UserTag } from '@/ui/UserTag';
// 俱樂部活動／成員載入沿用 .reg-loading。不整檔引入 activity.css（.back-btn 等副作用）。
import '@/styles/legacy/reg-loading.css';
import type { EventDoc } from '@/features/events/data/types';
import {
  getTeamStaffIdentity,
  isTeamDetailSectionVisible,
} from '../../data/team-detail-model';
import { normalizeTeamContactLinks } from '../../data/team-contact-links';
import type { TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard, type LegacyTeamMembersCardProps } from './LegacyTeamMembersCard';
import { TeamCompTab } from './TeamCompTab';
import { buildLeaders, type ClubCompStats } from '../../comp-stats/club-comp-view';
import { memberStatsKey, type ClubCompMembers } from '../../data/club-comp-members';
import {
  buildClubCompRows,
  loadClubCompDocs,
  mergeClubActivities,
  type ClubActivityKind,
  type ClubActivityRow,
  type ClubCompDocs,
  type ClubCompRow,
  type ClubCompStatus,
} from '../../data/club-activities';
import { useSubgroupT, type SubgroupT } from '../../subgroups-i18n';
import { PlatformGlyph } from './TeamContactGlyph';
import {
  sanitizeHttpImageUrl,
  type V2TabKey,
} from './TeamDetailV2Header';

function getDateKey(ms: number | null): string {
  return ms === null ? '' : formatTaipei(ms, 'YYYY-MM-DD');
}

function getEventCoverImage(event: EventDoc): string {
  const variants = (event as Record<string, unknown>)['imageVariants'] as
    | Record<string, unknown>
    | undefined;
  return sanitizeHttpImageUrl(
    variants?.['cover'] ||
      (event as Record<string, unknown>)['coverImage'] ||
      (event as Record<string, unknown>)['image'] ||
      '',
  );
}

const KIND_FALLBACK: Record<ClubActivityKind, string> = { own: '專屬', group: '團報', comp: '賽事' };
const COMP_STATUS_FALLBACK: Record<ClubCompStatus, string> = {
  upcoming: '即將開賽', live: '進行中', postponed: '已延期', done: '已結束',
};

function KindTag({ kind, t }: { kind: ClubActivityKind; t: SubgroupT | null }): JSX.Element {
  return <span class={`td-v2-kind is-${kind}`}>{t?.(`clubActivity.${kind}`) ?? KIND_FALLBACK[kind]}</span>;
}

function CompActivityRow({ row, t, onOpen }: { row: ClubCompRow; t: SubgroupT | null; onOpen: (cid: string) => void }): JSX.Element {
  const date = row.startMs === null ? null : taipeiParts(row.startMs);
  const month = date ? `${date.month}月` : '';
  return (
    <button class="td-v2-event-card" type="button" data-td-v2-action="competition" data-cid={row.cid} onClick={() => onOpen(row.cid)}>
      <span class={`td-v2-event-cover has-kind${row.cover ? '' : ' empty'}`}>
        {row.cover ? <img src={row.cover} alt="" loading="lazy" decoding="async" />
          : date ? <><em>{month}</em><strong>{date.day}</strong></>
          : <svg class="td-v2-comp-ph" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8.5 20h7" /></svg>}
        <KindTag kind="comp" t={t} />
        {row.cover && date ? <span class="td-v2-cover-date">{`${date.month}/${date.day}`}</span> : null}
      </span>
      <span class="td-v2-event-card-body">
        {date ? <span class="td-v2-event-date"><em>{month}</em><strong>{date.day}</strong></span> : null}
        <span class="td-v2-event-main">
          <strong>{row.name}</strong>
          {row.status ? (
            <em class="td-v2-comp-status"><i>{t?.(`clubActivity.${row.status}`) ?? COMP_STATUS_FALLBACK[row.status]}</i></em>
          ) : null}
          {row.place ? <em>{row.place}</em> : null}
        </span>
        <b>›</b>
      </span>
    </button>
  );
}

/** 活動頁籤的一張清單：專屬、團報、賽事依日期排在一起，縮圖角標分類（站長 12-22）。全部列出，筆數與標題一致。 */
function ActivityRows({ rows, t, onSelectEvent, onOpenComp }: {
  rows: readonly ClubActivityRow[];
  t: SubgroupT | null;
  onSelectEvent: (eventId: string) => void;
  onOpenComp: (cid: string) => void;
}): JSX.Element {
  if (!rows.length) return renderEventRows([], 0, onSelectEvent);
  return (
    <>
      {rows.map((row) => row.kind === 'comp'
        ? <CompActivityRow key={`c-${row.comp.cid}`} row={row.comp} t={t} onOpen={onOpenComp} />
        : <Fragment key={`e-${row.event._docId || row.event.id}`}>{renderEventRows([row.event], 1, onSelectEvent, <KindTag kind={row.kind} t={t} />)}</Fragment>)}
    </>
  );
}

export function renderEventRows(
  events: readonly EventDoc[],
  limit: number,
  onSelectEvent: (eventId: string) => void,
  /** 活動頁籤的類別角標；總覽不傳。 */
  kindTag?: JSX.Element,
): JSX.Element {
  const visible = events.slice(0, limit);
  if (!visible.length) {
    return <div class="td-v2-empty">目前沒有即將開始的俱樂部活動</div>;
  }
  return (
    <>
      {visible.map((e, idx) => {
        const eventId = String(e.id || e._docId || '').trim();
        const startMs = parseEventStartMs(e.date);
        const date = startMs === null ? null : taipeiParts(startMs);
        const dateStr = String(e.date ?? '');
        const month = date ? `${date.month}月` : dateStr.split(' ')[0] || '';
        const day = date ? String(date.day) : '';
        const statusKey = effectiveEventStatus(e);
        const status =
          statusKey === 'full' ? '已額滿' : statusKey === 'upcoming' ? '即將開放' : '報名中';
        // 2026-11-13 站長定案：「N/M 名」文字改成與活動頁同款人數標籤（風格三），口徑改用實際正取
        // （原本讀 current，含團隊保留未報；同健檢 B2-01），放在時間行尾。
        const capModel = buildCapacityTagModel(e, statusKey);
        const capSr = capModel
          ? (capModel.max > 0
            ? translate('events.listCard.barConfirmed', { confirmed: capModel.confirmed, max: capModel.max })
            : translate('events.listCard.barConfirmedNoMax', { confirmed: capModel.confirmed }))
          : '';
        const image = getEventCoverImage(e);
        // C1（R-UI-027）：原本「時間 · 地點 · 人數」一行在 375px 會被折行；改在語意斷點分兩行：
        // 時間＋人數標籤／地點（地點過長以「…」收尾），人數不會被截掉。
        const timeText = dateStr.split(' ')[1] || '';
        const locationText = String(e.location ?? '').trim();
        return (
          <button
            key={eventId || `ev-${idx}`}
            class="td-v2-event-card"
            type="button"
            data-td-v2-action="event"
            data-event-id={eventId}
            onClick={() => {
              if (eventId) onSelectEvent(eventId);
            }}
          >
            {image ? (
              <span class="td-v2-event-cover">
                <img src={image} alt="" loading="lazy" decoding="async" />
                {kindTag}
                {date ? <span class="td-v2-cover-date">{`${date.month}/${date.day}`}</span> : null}
              </span>
            ) : (
              <span class={`td-v2-event-cover empty${kindTag ? ' has-kind' : ''}`}>
                <em>{month}</em>
                <strong>{day}</strong>
                {kindTag}
              </span>
            )}
            <span class="td-v2-event-card-body">
              <span class="td-v2-event-date">
                <em>{month}</em>
                <strong>{day}</strong>
              </span>
              <span class="td-v2-event-main">
                <strong>
                  {e.title || '未命名活動'}
                  <i class={statusKey === 'full' ? 'full' : ''}>{status}</i>
                </strong>
                {timeText || capModel ? (
                  <em>
                    {timeText}
                    {capModel ? <CapacityTag model={capModel} srText={capSr} /> : null}
                  </em>
                ) : null}
                {locationText ? <em>{locationText}</em> : null}
              </span>
              <b>›</b>
            </span>
          </button>
        );
      })}
    </>
  );
}



function resolvePersonName(
  uid: string,
  roster: readonly TeamRosterRow[],
  fallbackName?: string,
): string {
  const row = roster.find((r) => r.uid === uid);
  if (row && row.name) return row.name;
  const trimmed = String(fallbackName ?? '').trim();
  return trimmed || uid;
}

const NO_EVENTS: readonly EventDoc[] = [];
const NO_COMPS: ClubCompStats['active'] = [];
const NO_DOCS: ClubCompDocs = new Map();

export interface TeamDetailV2PanelsProps {
  team: TeamDoc;
  activeTab: V2TabKey;
  /** C1：頁籤由頁面決定（課程依開關、沒資料的戰績與動態不出），面板跟著同一份清單。 */
  tabKeys: ReadonlySet<V2TabKey>;
  /** K1：課程頁籤內容（頁面按需載入後傳入；切到課程頁籤才有值）。 */
  courseSlot?: import('preact').ComponentChildren;
  roster: readonly TeamRosterRow[];
  membersStatus: 'loading' | 'error' | 'guest' | 'ready';
  /** 俱樂部專屬的未來活動（總覽只列這些）。 */
  events: readonly EventDoc[];
  /** 本俱樂部團報的未來活動（已過可見性檢查），只在活動頁籤列。 */
  groupEvents?: readonly EventDoc[];
  eventsStatus: 'loading' | 'error' | 'ready';
  /** 俱樂部層級賽事數據（頁面讀一次 clubCompStats，頁首共用）；null＝沒有紀錄或讀不到。 */
  compStats: ClubCompStats | null;
  /** 競技類才出勝率環。 */
  competitive: boolean;
  onOpenComp: (cid: string) => void;
  // ASSUMPTION: 未附介面原文，既有宣告為此單行；使用 import type 運算式避免假設檔頭 import 排列。
  viewer: import('../../data/types').ClubViewer;
  onTeamChanged: () => void | Promise<void>;
  /** K4：剔除成功後就地移除該列。 */
  onMemberRemoved?: (uid: string) => void;
  /** 加入申請審核（plan §10.5）：只有能審的人才傳。 */
  joinReview?: LegacyTeamMembersCardProps['joinReview'];
  /** 非職員從站內信「前往審核」進來的提示（plan §10.11）。 */
  reviewDenied?: LegacyTeamMembersCardProps['reviewDenied'];
  canCreateEvent: boolean;
  onCreateEvent: () => void;
  /** 「新增俱樂部活動」按下後讀個人資料中：「+」換成轉圈、aria-busy（站長 12-01，與首頁同做法）。取代：原本固定顯示「+」，按下後沒有回饋。 */
  creatingEvent?: boolean;
  busy: boolean;
  onSelectTab: (tab: V2TabKey) => void;
  onSelectEvent: (eventId: string) => void;
  onOpenProfile: (uid: string) => void;
  onRetryMembers: () => void;
  onRetryEvents: () => void;
  onLogin: () => void;
}

export function TeamDetailV2Panels({
  team,
  activeTab,
  tabKeys,
  courseSlot,
  roster,
  membersStatus,
  events,
  groupEvents = NO_EVENTS,
  eventsStatus,
  compStats,
  competitive,
  onOpenComp,
  // ASSUMPTION: 未附完整解構，既有成員管理 prop 採此單行解構。
  viewer,
  onTeamChanged,
  onMemberRemoved,
  joinReview,
  reviewDenied,
  canCreateEvent,
  onCreateEvent,
  creatingEvent = false,
  busy,
  onSelectTab,
  onSelectEvent,
  onOpenProfile,
  onRetryMembers,
  onRetryEvents,
  onLogin,
}: TeamDetailV2PanelsProps): JSX.Element {
  const t = useT();
  // 參加的賽事：名稱來自頁面已讀的投影；日期、封面要讀賽事文件，第一次打開活動頁籤才讀，同一份投影只讀一次。
  const activeComps = compStats?.active ?? NO_COMPS;
  const [compDocs, setCompDocs] = useState<{ source: ClubCompStats['active']; docs: ClubCompDocs } | null>(null);
  const requestedComps = useRef<ClubCompStats['active'] | null>(null);
  const currentComps = useRef(activeComps);
  currentComps.current = activeComps;
  useEffect(() => {
    if (activeTab !== 'events' || !activeComps.length || requestedComps.current === activeComps) return;
    requestedComps.current = activeComps;
    void loadClubCompDocs(activeComps.map((c) => c.cid)).then((docs) => {
      if (currentComps.current === activeComps) setCompDocs({ source: activeComps, docs });
    });
  }, [activeTab, activeComps]);
  const activityRows = useMemo(
    () => mergeClubActivities(
      events,
      groupEvents,
      buildClubCompRows(activeComps, compDocs?.source === activeComps ? compDocs.docs : NO_DOCS, Date.now()),
    ),
    [events, groupEvents, activeComps, compDocs],
  );
  const activityT = useSubgroupT(activeTab === 'events');
  const eventDaySet = useMemo(() => {
    const days = new Set<string>();
    for (const row of activityRows) {
      const key = getDateKey(row.startMs);
      if (key) days.add(key);
    }
    return days;
  }, [activityRows]);
  const showEvents = tabKeys.has('events');
  const showMembers = tabKeys.has('members');
  const showComp = tabKeys.has('comp');
  // 個人榜用成員卡已讀的 clubCompMembers（只給登入者），查表鍵＝users 文件 id（R-ID-002）；成員頁籤沒出現就沒有個人榜。
  const [compMembers, setCompMembers] = useState<ClubCompMembers | null>(null);
  const leaders = useMemo(() => {
    if (!compMembers || membersStatus !== 'ready') return null;
    // 只列目前成員（buildLeaders 契約）；roster 也含非成員職員。
    const rows = roster.filter((row) => row.isMember).map((row) => {
      const key = memberStatsKey(row);
      return { name: row.name, stats: (key && compMembers[key]) || {} };
    });
    return { g: buildLeaders(rows, 'g'), reg: buildLeaders(rows, 'reg') };
  }, [compMembers, membersStatus, roster]);
  const showFeed = tabKeys.has('feed');
  const showBio = isTeamDetailSectionVisible(team, 'bio');
  const showInfo = isTeamDetailSectionVisible(team, 'info');

  const staff = getTeamStaffIdentity(team);
  const captainUids = [...staff.captainUids];
  const leaderUids = [...staff.leaderUids];
  const coachUids = [...staff.coachUids];
  const coachNames = Array.isArray(team.coaches)
    ? team.coaches.map((n) => String(n ?? '').trim())
    : [];
  // A：contactLinksEnabled 才輸出社群按鈕（team-detail-v2-panels.js _buildTeamDetailV2InfoGrid）。
  const contactLinks = team.contactLinksEnabled ? normalizeTeamContactLinks(team.contactLinks) : [];
  const leaderNames = Array.isArray(team.leaders)
    ? team.leaders.map((n) => String(n ?? '').trim())
    : team.leader
      ? [String(team.leader).trim()]
      : [];

  const contactText = String(team['contact'] ?? '').trim();
  const bioText = typeof team.bio === 'string' ? team.bio : '';


  const rawFeed = team['feed'];
  const feedPosts = Array.isArray(rawFeed) ? rawFeed.slice(0, 10) : [];

  return (
    <main class="td-v2-content">
      {/* 總覽（C1：拿掉與數字列重複的「快速導覽」） */}
      <section
        class={`td-v2-panel td-v2-panel-overview${activeTab === 'overview' ? ' active' : ''}`}
        data-panel="overview"
      >
        {showBio &&
          (bioText ? (
            <div class="td-v2-card">
              <div class="td-v2-section-head">
                <h3>關於我們</h3>
              </div>
              <p class="td-v2-bio">{bioText}</p>
            </div>
          ) : (
            <div class="td-v2-card td-v2-empty-card">尚未填寫俱樂部簡介</div>
          ))}

        {showInfo && (
          <div class="td-v2-card td-v2-info-card">
            <div class="td-v2-section-head">
              <h3>俱樂部資訊</h3>
            </div>
            <div class="td-v2-info-staff-grid">
              <div class="td-v2-staff-row">
                <span class="td-v2-staff-label">主席</span>
                <div class="td-v2-person-tags">
                  {captainUids.length > 0 ? (
                    captainUids.map((uid) => (
                      <UserTag
                        key={uid}
                        uid={uid}
                        name={resolvePersonName(uid, roster, team.captain)}
                        role="captain"
                        onOpenProfile={onOpenProfile}
                      />
                    ))
                  ) : (
                    <strong>未設定</strong>
                  )}
                </div>
              </div>
              <div class="td-v2-staff-row">
                <span class="td-v2-staff-label">經理</span>
                <div class="td-v2-person-tags">
                  {leaderUids.length > 0 ? (
                    leaderUids.map((uid, idx) => (
                      <UserTag
                        key={uid}
                        uid={uid}
                        name={resolvePersonName(uid, roster, leaderNames[idx])}
                        role="team_leader"
                        onOpenProfile={onOpenProfile}
                      />
                    ))
                  ) : (
                    <strong>未設定</strong>
                  )}
                </div>
              </div>
              {coachUids.length > 0 ? (
                <div class="td-v2-staff-row td-v2-staff-row-wide" data-staff="coach">
                  <span class="td-v2-staff-label">{t('clubs.info.coach')}</span>
                  <div class="td-v2-person-tags">
                    {coachUids.map((uid, idx) => (
                      <UserTag
                        key={uid}
                        uid={uid}
                        name={resolvePersonName(uid, roster, coachNames[idx])}
                        role="coach"
                        onOpenProfile={onOpenProfile}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
            {contactText ? (
              <div class="td-v2-contact-card">
                <span class="td-v2-contact-label">聯繫方式</span>
                <div class="td-v2-contact-actions">
                  <span class="td-v2-contact-text">{contactText}</span>
                </div>
              </div>
            ) : null}
            {contactLinks.length > 0 ? (
              <div class="td-v2-contact-card" data-detail-field="social-links">
                <span class="td-v2-contact-label">{t('clubs.info.social')}</span>
                <div class="td-v2-social-list">
                  {contactLinks.map((link) => (
                    <a
                      key={link.url}
                      class="td-v2-social-btn"
                      data-platform={link.platform}
                      href={link.url}
                      rel="noopener noreferrer"
                      onClick={(event) => openHttpAnchor(event, link.url)}
                    >
                      <PlatformGlyph platform={link.platform} />
                      <span>{link.label}</span>
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}

        {/* 熱門課程：B 沒有課程資料，不輸出 */}

        {showEvents && events.length > 0 && (
          <div class="td-v2-card">
            <div class="td-v2-section-head">
              <h3>近期活動</h3>
              <button
                type="button"
                data-td-v2-action="tab"
                data-tab="events"
                onClick={() => onSelectTab('events')}
              >
                全部
              </button>
            </div>
            {renderEventRows(events, 2, onSelectEvent)}
          </div>
        )}
      </section>

      {/* 課程：K1 依課程開關顯示（K3 驗收後才對一般用戶打開）。 */}
      {tabKeys.has('courses') && (
        <section
          class={`td-v2-panel td-v2-panel-courses${activeTab === 'courses' ? ' active' : ''}`}
          data-panel="courses"
        >
          {courseSlot}
        </section>
      )}

      {/* 活動 */}
      {showEvents && (
        <section
          class={`td-v2-panel td-v2-panel-events${activeTab === 'events' ? ' active' : ''}`}
          data-panel="events"
        >
          <div class="td-v2-card">
            <div class="td-v2-section-head">
              <h3>本週行事曆</h3>
              <span>{`${activityRows.length} 場活動`}</span>
            </div>
            <TeamDetailWeekStrip eventDays={eventDaySet} />
          </div>
          <div class="td-v2-card">
            <div class="td-v2-section-head">
              <h3>即將舉辦</h3>
              <span>{`${activityRows.length} 場`}</span>
            </div>
            {eventsStatus === 'loading' ? (
              <div class="td-v2-empty">
                <div class="reg-loading" role="status" style="white-space:nowrap;justify-content:center">載入中…</div>
                <div class="reg-loading-skeleton" aria-hidden="true">
                  <div class="reg-loading-skeleton-row" />
                  <div class="reg-loading-skeleton-row" />
                </div>
              </div>
            ) : eventsStatus === 'error' ? (
              <div class="td-v2-empty" role="alert">
                <div>載入失敗</div>
                <button
                  type="button"
                  class="primary-btn small"
                  style="margin-top:8px"
                  onClick={onRetryEvents}
                >
                  重試
                </button>
              </div>
            ) : (
              <ActivityRows rows={activityRows} t={activityT} onSelectEvent={onSelectEvent} onOpenComp={onOpenComp} />
            )}
            {canCreateEvent && (
              <button
                class="td-v2-ghost"
                type="button"
                data-td-v2-action="create-event"
                aria-busy={creatingEvent ? 'true' : undefined}
                onClick={onCreateEvent}
              >
                {creatingEvent ? <BusySpinner tone="current" class="busy-spinner--gap" /> : '+ '}
                新增俱樂部活動
              </button>
            )}
          </div>
        </section>
      )}

      {/* 成員 */}
      {showMembers && (
        <section
          class={`td-v2-panel td-v2-panel-members${activeTab === 'members' ? ' active' : ''}`}
          data-panel="members"
        >
          <div class="td-v2-member-management">
            {membersStatus === 'loading' ? (
              <div class="td-v2-empty">
                <div class="reg-loading" role="status" style="white-space:nowrap;justify-content:center">載入中…</div>
                <div class="reg-loading-skeleton" aria-hidden="true">
                  <div class="reg-loading-skeleton-row" />
                  <div class="reg-loading-skeleton-row" />
                </div>
              </div>
            ) : membersStatus === 'error' ? (
              <div class="td-v2-empty" role="alert">
                <div>載入失敗</div>
                <button
                  type="button"
                  class="primary-btn small"
                  style="margin-top:8px"
                  onClick={onRetryMembers}
                >
                  重試
                </button>
              </div>
            ) : membersStatus === 'guest' ? (
              <div class="td-v2-empty">
                <div>登入後查看成員</div>
                <button
                  type="button"
                  class="primary-btn small"
                  style="margin-top:8px"
                  disabled={busy}
                  onClick={onLogin}
                >
                  登入
                </button>
              </div>
            ) : (
              <LegacyTeamMembersCard
                team={team}
                roster={roster}
                viewer={viewer}
                onTeamChanged={onTeamChanged}
                onOpenProfile={onOpenProfile}
                onMemberRemoved={onMemberRemoved}
                joinReview={joinReview}
                reviewDenied={reviewDenied}
                onCompMembers={setCompMembers}
              />
            )}
          </div>
        </section>
      )}

      {/* 賽事（第二期，取代舊戰績頁籤） */}
      {showComp && (
        <section
          class={`td-v2-panel td-v2-panel-comp${activeTab === 'comp' ? ' active' : ''}`}
          data-panel="comp"
        >
          <TeamCompTab stats={compStats} competitive={competitive} leaders={leaders} onOpenComp={onOpenComp} />
        </section>
      )}

      {/* 動態：C1 沒有貼文就不出頁籤 */}
      {showFeed && (
      <section
        class={`td-v2-panel td-v2-panel-feed${activeTab === 'feed' ? ' active' : ''}`}
        data-panel="feed"
      >
          <div class="td-v2-card">
            <div class="td-v2-section-head">
              <h3>俱樂部動態</h3>
              <span>{`${feedPosts.length} 則`}</span>
            </div>
            {feedPosts.map((rawPost, idx) => {
              const post =
                rawPost && typeof rawPost === 'object'
                  ? (rawPost as Record<string, unknown>)
                  : {};
              const name = String(
                post['name'] || post['authorName'] || post['author'] || '俱樂部',
              );
              const text = String(post['text'] || post['body'] || post['content'] || '');
              const time = String(post['time'] || post['createdAtText'] || post['date'] || '');
              const initial = name.charAt(0) || '俱';
              return (
                <article key={idx} class="td-v2-post">
                  <div class="td-v2-post-head">
                    <span>{initial}</span>
                    <div>
                      <strong>{name}</strong>
                      <em>{time}</em>
                    </div>
                  </div>
                  <p>{text}</p>
                </article>
              );
            })}
          </div>
      </section>
      )}
    </main>
  );
}
