import type { JSX } from 'preact';
import { SHOW_EXP } from '@/core/exp-display';
import { useT } from '@/i18n/i18n';
import { lazy, Suspense } from 'preact/compat';
import { SPORTS } from '@/features/events/data/sports';
import { ActionRingButton, useActionRingControl, type ActionRingControl } from '@/ui/action-ring';
import { BusySpinner } from '@/ui/BusySpinner';
import type { ClubViewer, TeamDoc, TeamPrimaryAction } from '../../data/types';
import { canShowInviteQr } from '../../club-policy';
import {
  getTeamCategoryMeta,
  getTeamCoverImageUrl,
  getTeamRank,
  isTeamTeachingTagged,
} from '../../data/team-list-model';
import type { TeamCategoryKey } from '../../data/types';
import { useSubgroupT } from '../../subgroups-i18n';
import { formatReviewBadge } from './join-review-model';
import './team-join-review.css';

// 封鎖與檢舉（3c）：moderation 一律 lazy 載入，不讓入口的動態依賴表多出新檔（入口 +0）。
const ModReportOnlyMenu = lazy(() => import('@/features/moderation/components/menus').then((m) => ({ default: m.ReportOnlyMenu })));

export type V2TabKey = 'overview' | 'courses' | 'events' | 'members' | 'comp' | 'feed';

export interface V2TabDef {
  key: V2TabKey;
  label: string;
  /** 成員頁籤的待審申請數（plan §10.5）：>0 時名稱右上角顯示紅點數字。 */
  badge?: number;
  /** 紅點的無障礙名稱（例：「3 筆待審」），由頁面帶字典文案。 */
  badgeLabel?: string;
}

export function sanitizeHttpImageUrl(rawUrl: unknown): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function getSportLabel(team: TeamDoc | null | undefined): string {
  const key = String(team?.sportTag ?? '').trim();
  if (!key) return '';
  return SPORTS.find((s) => s.sportTag === key)?.label ?? key;
}

/**
 * A `_getTeamDetailAvatarUrl`：先讀 avatarUrl／logoUrl／logo／avatar，
 * 沒有就退回封面圖（`_getTeamCoverImageUrl(t,'cover')`，B 的 `getTeamCoverImageUrl` 已含 image 退回）。
 */
export function getTeamDetailAvatarUrl(team: TeamDoc | null | undefined): string {
  if (!team) return '';
  const record = team as Record<string, unknown>;
  for (const key of ['avatarUrl', 'logoUrl', 'logo', 'avatar']) {
    const value = record[key];
    const text = typeof value === 'string' ? value.trim() : '';
    if (text) return sanitizeHttpImageUrl(text);
  }
  return sanitizeHttpImageUrl(getTeamCoverImageUrl(team, 'cover'));
}

export function canInviteToTeam(
  team: TeamDoc | null | undefined,
  viewer: ClubViewer | null | undefined,
): boolean {
  return canShowInviteQr(viewer, team);
}

type IconName = 'back' | 'more' | 'camera' | 'join' | 'check' | 'link' | 'contact' | 'qr' | 'leave' | 'pin' | 'people' | 'calendar' | 'trophy' | 'book' | 'leaf' | 'spark';

function SvgIcon({ name }: { name: IconName }): JSX.Element {
  switch (name) {
    case 'pin':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
          <circle cx="12" cy="9.5" r="2.5" />
        </svg>
      );
    case 'people':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18.5 20a6.5 6.5 0 0 0-2.5-5.1" />
        </svg>
      );
    case 'calendar':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
      );
    case 'trophy':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 4h8v5a4 4 0 0 1-8 0z" />
          <path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M9.5 17h5" />
        </svg>
      );
    case 'book':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" />
          <path d="M4 19V5M9 7h6" />
        </svg>
      );
    case 'leaf':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 19c0-8 5-14 15-14 0 9-6 14-13 14" />
          <path d="M5 19c3-4 6-6 10-8" />
        </svg>
      );
    case 'spark':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
        </svg>
      );
    case 'back':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" />
        </svg>
      );
    case 'more':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="1" />
          <circle cx="19" cy="12" r="1" />
          <circle cx="5" cy="12" r="1" />
        </svg>
      );
    case 'camera':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14.5 4 16 7h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3l1.5-3z" />
          <circle cx="12" cy="13" r="3" />
        </svg>
      );
    case 'join':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="8.5" cy="7" r="4" />
          <path d="M20 8v6" />
          <path d="M23 11h-6" />
        </svg>
      );
    case 'check':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      );
    case 'link':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
          <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
        </svg>
      );
    case 'contact':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z" />
        </svg>
      );
    case 'qr':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 3h7v7H3z" />
          <path d="M14 3h7v7h-7z" />
          <path d="M3 14h7v7H3z" />
          <path d="M14 14h3v3h-3z" />
          <path d="M18 18h3v3h-3z" />
        </svg>
      );
    case 'leave':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
          <path d="M17 16l4-4-4-4" />
          <path d="M21 12H9" />
        </svg>
      );
  }
}

/** 站長 12-07 選定「主場海報」：英雄區依俱樂部分類換調色、下緣形狀與紋理；分類標籤的圖示與文字。 */
const CATEGORY_KICKER: Record<TeamCategoryKey, { label: string; icon: IconName }> = {
  competitive: { label: '競技', icon: 'trophy' },
  education: { label: '教學', icon: 'book' },
  leisure: { label: '休閒', icon: 'leaf' },
  none: { label: '', icon: 'spark' },
};

export function getTeamDetailCategory(team: TeamDoc | null | undefined): TeamCategoryKey {
  return getTeamCategoryMeta(team).key;
}

export interface TeamDetailV2HeaderProps {
  team: TeamDoc;
  viewer: ClubViewer;
  canEdit: boolean;
  primaryAction: TeamPrimaryAction;
  busy: boolean;
  /** 先顯示快取、伺服器資料未到齊（§3.233 ④）：邀請 QR 也一併鎖住（加入、退出由 busy 鎖）。 */
  locked?: boolean;
  memberCount: number;
  eventCount: number;
  /**
   * 勝率格：站內賽事 clubCompStats.club 的 w÷mp，競技類固定出（站長 12-22；取代「mp>0 才出」，沒有完賽時整格消失會被當成沒做）。
   * rate null＝沒有可算的勝率，顯示「—」；ready＝確定讀完，才能說「尚未完賽」，讀取中或讀取失敗只出「—」。
   */
  compWin: { show: boolean; rate: number | null; mp: number; ready?: boolean };
  /** 課程格（只有教學類）：undefined＝不出；null＝讀取中或讀不到，顯示「—」，不可顯示 0。 */
  courseCount?: number | null;
  tabs: readonly V2TabDef[];
  activeTab: V2TabKey;
  onBack: () => void;
  /** C1：只有可編輯者才有「⋯」（開設定）；未提供時不顯示。 */
  onMore?: () => void;
  onContact: () => void;
  onInvite: () => void;
  /** C1：所有人都能複製俱樂部連結（取代未開放的分享鈕）。 */
  onCopyLink: () => void;
  onEditAvatar: () => void;
  onEditCover: () => void;
  imageBusyKind: 'avatar' | 'cover' | null;
  onJoin: () => void;
  /** 「加入俱樂部」的進度環；由頁面在送出申請時 start、依結果 succeed／fail。 */
  joinRing?: ActionRingControl;
  onJoined: () => void;
  onJoinPending: () => void;
  /** 退出俱樂部送出中：退出圖示換成轉圈 */
  leaving?: boolean;
  onLeave: () => void;
  onSelectTab: (tab: V2TabKey) => void;
  teamId?: string;
}

export function TeamDetailV2Header({
  team,
  viewer,
  canEdit,
  primaryAction,
  busy,
  locked = false,
  memberCount,
  eventCount,
  compWin,
  courseCount,
  tabs,
  activeTab,
  onBack,
  onMore,
  onContact,
  onInvite,
  onCopyLink,
  onEditAvatar,
  onEditCover,
  imageBusyKind,
  onJoin,
  joinRing,
  onJoined,
  onJoinPending,
  leaving = false,
  onLeave,
  onSelectTab,
  teamId,
}: TeamDetailV2HeaderProps): JSX.Element {
  const t = useT();
  const activityT = useSubgroupT(compWin.show || courseCount !== undefined);
  const idleJoinRing = useActionRingControl();
  const ring = joinRing ?? idleJoinRing;
  const sportLabel = getSportLabel(team);
  const logoUrl = getTeamDetailAvatarUrl(team);
  const coverUrl = sanitizeHttpImageUrl(getTeamCoverImageUrl(team, 'cover'));
  const detailRank = getTeamRank(Number(team.teamExp || 0));
  const exp = Number(team.teamExp || 0);
  const initial = String(team.name || 'T').trim().charAt(0) || 'T';
  const category = getTeamDetailCategory(team);
  const kicker = CATEGORY_KICKER[category];
  const teaching = isTeamTeachingTagged(team);
  // 主場海報（12-07）：運動項目併進分類標籤；教學俱樂部的招生狀態改成英雄區的小標籤（取代原本整行招募句與「教學俱樂部」標籤）。
  const regionText = team.region || (typeof team['nationality'] === 'string' ? team['nationality'] : '') || '';
  const foundedText = team['founded'] ? `${String(team['founded'])} 創立` : '';
  const recruitChip = teaching ? (team.eduSettings?.acceptingStudents !== false ? '招生中' : '暫停招生') : '';

  const isMember = primaryAction === 'leave';
  const canInvite = !locked && canInviteToTeam(team, viewer);
  const viewerUid = viewer.uid ?? '';
  const canReport = !onMore && !!teamId && !!viewerUid && viewerUid !== String(team.captainUid ?? '').trim();

  // C1：數字列點了切到對應頁籤（頁籤沒開就不能點）。勝率只在競技類、課程只在教學類，不分誰建的（顧問 §3.1365 N3、站長 12-22）。
  const tabKeys = new Set(tabs.map((item) => item.key));
  // 主場海報（12-07）：每格加圖示。
  const compSub = compWin.rate !== null ? `${compWin.mp} 場` : compWin.ready ? activityT?.('clubActivity.noResult') ?? '尚未完賽' : '';
  const allStats: ReadonlyArray<[string, string | number, string, V2TabKey, IconName]> = [
    ['成員', memberCount, '', 'members', 'people'],
    ['活動', eventCount, '', 'events', 'calendar'],
    ['勝率', compWin.rate === null ? '—' : `${compWin.rate}%`, compSub, 'comp', 'trophy'],
    [activityT?.('clubActivity.courses') ?? '課程', courseCount ?? '—', '', 'courses', 'book'],
  ];
  const stats = allStats.filter(([, , , tab]) =>
    (tab !== 'comp' || compWin.show) && (tab !== 'courses' || courseCount !== undefined));

  return (
    <>
      <div class="td-v2-topbar">
        <button
          class="td-v2-icon-btn"
          type="button"
          data-td-v2-action="back"
          aria-label="返回"
          onClick={onBack}
        >
          <SvgIcon name="back" />
        </button>
        <span class="td-v2-topbar-fill" />
        {onMore ? (
          <button
            class="td-v2-icon-btn"
            type="button"
            data-td-v2-action="more"
            aria-label="更多操作"
            onClick={onMore}
          >
            <SvgIcon name="more" />
          </button>
        ) : canReport ? (
          <Suspense fallback={<span class="td-v2-icon-spacer" aria-hidden="true" />}>
            <ModReportOnlyMenu target={{ targetType: 'team', teamId: teamId! }} triggerClass="td-v2-icon-btn" />
          </Suspense>
        ) : (
          <span class="td-v2-icon-spacer" aria-hidden="true" />
        )}
      </div>

      <section class="td-v2-hero">
        <div class="td-v2-hero-media">
          {coverUrl && (
            <img
              class="td-v2-hero-cover"
              src={coverUrl}
              alt=""
              loading="eager"
              decoding="async"
            />
          )}
          <div class="td-v2-hero-shade" />
          <span class="td-v2-hero-motif" />
        </div>
        {canEdit && (
          <button
            class="td-v2-cover-edit"
            type="button"
            data-td-v2-action="edit-cover"
            aria-label="更換俱樂部封面"
            title="更換俱樂部封面"
            onClick={onEditCover}
            disabled={imageBusyKind !== null}
            aria-busy={imageBusyKind === 'cover' ? 'true' : undefined}
          >
            {imageBusyKind === 'cover' ? <BusySpinner tone="current" /> : <SvgIcon name="camera" />}
          </button>
        )}
        <div class="td-v2-hero-inner">
          <div class="td-v2-hero-logo-wrap">
            {logoUrl ? (
              <div class="td-v2-hero-logo has-img">
                <img src={logoUrl} alt={team.name || ''} />
              </div>
            ) : (
              <div class="td-v2-hero-logo">
                <span>{initial}</span>
              </div>
            )}
            {canEdit && (
              <button
                class="td-v2-avatar-edit"
                type="button"
                data-td-v2-action="edit-avatar"
                aria-label="更換俱樂部頭像"
                title="更換俱樂部頭像"
                onClick={onEditAvatar}
                disabled={imageBusyKind !== null}
                aria-busy={imageBusyKind === 'avatar' ? 'true' : undefined}
              >
                {imageBusyKind === 'avatar' ? <BusySpinner tone="current" /> : <SvgIcon name="camera" />}
              </button>
            )}
          </div>
          <div class="td-v2-hero-text">
            {kicker.label || sportLabel ? (
              <span class="td-v2-kicker">
                <SvgIcon name={kicker.icon} />
                {kicker.label ? <span>{kicker.label}</span> : null}
                {kicker.label && sportLabel ? <i aria-hidden="true">·</i> : null}
                {sportLabel ? <span>{sportLabel}</span> : null}
              </span>
            ) : null}
            <h1 class="td-v2-title">{team.name || '俱樂部名稱'}</h1>
            {team.nameEn ? <div class="td-v2-subtitle">{team.nameEn}</div> : null}
          </div>
        </div>
        {regionText || foundedText || recruitChip ? (
          <div class="td-v2-hero-meta">
            {regionText ? (
              <span class="td-v2-hero-chip">
                <SvgIcon name="pin" />
                <span>{regionText}</span>
              </span>
            ) : null}
            {foundedText ? <span class="td-v2-hero-chip">{foundedText}</span> : null}
            {recruitChip ? (
              <span class={`td-v2-hero-chip td-v2-recruit-chip${recruitChip === '招生中' ? ' is-open' : ''}`}>
                <i aria-hidden="true" />
                <span>{recruitChip}</span>
              </span>
            ) : null}
          </div>
        ) : null}
        {/* C1：EXP 徽章跟著全站 SHOW_EXP。 */}
        {SHOW_EXP ? (
          <div class="td-v2-hero-status">
            <span
              class="td-v2-hero-rank"
              style={{ '--td-v2-rank-color': detailRank.color || '#94a3b8' }}
            >
              <span>{exp.toLocaleString()}</span>
              <strong>{detailRank.rank || 'E'}</strong>
            </span>
          </div>
        ) : null}
      </section>

      <div
        class="td-v2-stats"
        style={`grid-template-columns:repeat(${stats.length},minmax(0,1fr))`}
      >
        {stats.map(([label, val, sub, tab, icon]) => {
          const linked = tabKeys.has(tab);
          return (
            <button
              key={label}
              type="button"
              class={`td-v2-stat${linked ? ' is-link' : ''}${sub ? ' has-sub' : ''}`}
              data-td-v2-action="tab"
              data-tab={tab}
              disabled={!linked}
              onClick={() => onSelectTab(tab)}
            >
              <span class="td-v2-stat-num">{val}</span>
              <span class="td-v2-stat-ico">
                <SvgIcon name={icon} />
              </span>
              <span class="td-v2-stat-label">
                {label}
                {sub ? <span>{sub}</span> : null}
              </span>
            </button>
          );
        })}
      </div>

      <div class={`td-v2-cta-bar${isMember ? ' has-leave' : ''}`}>
        {primaryAction === 'pending' ? (
          <ActionRingButton
            control={ring}
            busyLabel="送出申請中..."
            class="td-v2-cta-primary pending"
            type="button"
            data-td-v2-action="join-pending"
            disabled={busy}
            onClick={onJoinPending}
          >
            <SvgIcon name="check" />
            <span>審核中</span>
          </ActionRingButton>
        ) : isMember ? (
          <ActionRingButton
            control={ring}
            busyLabel="送出申請中..."
            class="td-v2-cta-primary joined"
            type="button"
            data-td-v2-action="joined"
            disabled={busy}
            onClick={onJoined}
          >
            <SvgIcon name="check" />
            <span>已加入</span>
          </ActionRingButton>
        ) : (
          <ActionRingButton
            control={ring}
            busyLabel="送出申請中..."
            class="td-v2-cta-primary"
            type="button"
            data-td-v2-action="join"
            disabled={busy}
            onClick={onJoin}
          >
            <SvgIcon name="join" />
            <span>加入俱樂部</span>
          </ActionRingButton>
        )}
        {/* C1：LINE 分享留 C2 與邀請合併；先讓所有人都能複製俱樂部連結。 */}
        <button
          class="td-v2-cta-icon"
          type="button"
          data-td-v2-action="copy-link"
          aria-label={t('clubs.copyLink.label')}
          title={t('clubs.copyLink.label')}
          onClick={onCopyLink}
        >
          <SvgIcon name="link" />
        </button>
        <button
          class="td-v2-cta-icon"
          type="button"
          data-td-v2-action="contact"
          aria-label="聯繫負責人"
          onClick={onContact}
        >
          <SvgIcon name="contact" />
        </button>
        <button
          class="td-v2-cta-icon"
          type="button"
          data-td-v2-action="invite"
          disabled={!canInvite}
          aria-disabled={!canInvite ? 'true' : undefined}
          aria-label="邀請 QR"
          onClick={onInvite}
        >
          <SvgIcon name="qr" />
        </button>
        {isMember && (
          <button
            class="td-v2-cta-icon danger"
            type="button"
            data-td-v2-action="leave"
            aria-label="退出俱樂部"
            title="退出俱樂部"
            disabled={busy}
            aria-busy={leaving ? 'true' : undefined}
            onClick={onLeave}
          >
            {leaving ? <BusySpinner tone="current" /> : <SvgIcon name="leave" />}
          </button>
        )}
      </div>

      <div class="td-v2-tab-rail">
        <div class="td-v2-tab-list" role="tablist">
          {tabs.map((item) => {
            const isActive = activeTab === item.key;
            const cls = isActive ? 'active' : '';
            return (
              <button
                key={item.key}
                class={cls}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-td-v2-action="tab"
                data-tab={item.key}
                onClick={() => onSelectTab(item.key)}
              >
                {formatReviewBadge(item.badge ?? 0) ? (
                  <span class="td-review-badge-host">
                    {item.label}
                    <span class="notif-badge td-review-badge" aria-label={item.badgeLabel}>
                      {formatReviewBadge(item.badge ?? 0)}
                    </span>
                  </span>
                ) : item.label}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
