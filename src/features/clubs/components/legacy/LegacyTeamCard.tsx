import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { lt, useT } from '@/i18n/i18n';
import { SPORTS } from '@/features/events/data/sports';
import {
  getTeamCategoryMeta,
  getTeamCoverImageUrl,
  getTeamThemeColor,
} from '../../data/team-list-model';
import type { MyClubRole } from '../../data/team-list-model';
import type { TeamCategoryKey, TeamDoc } from '../../data/types';

export interface LegacyTeamCardProps {
  team: TeamDoc;
  onSelect: (teamId: string) => void;
  /** M-115：150ms 後才為 true；進度條 DOM 在這時才輸出。 */
  isPending?: boolean;
  /** 由列表頁管理的偽進度（0–85），套在 .tc-loading-fill 的 width。 */
  pendingProgress?: number;
  /** 站長 12-07：登入者在此俱樂部的身分；有值時置頂並顯示圖釘＋身分。 */
  myRole?: MyClubRole | null;
}

const MY_ROLE_KEYS: Record<MyClubRole, string> = {
  captain: 'clubs.role.captain',
  leader: 'clubs.role.leader',
  coach: 'clubs.role.coach',
  member: 'clubs.roster.member',
};

function renderPinSvgIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  );
}

const CATEGORY_LABELS: Record<TeamCategoryKey, string> = {
  none: '',
  competitive: '競技',
  education: '教學',
  leisure: '休閒',
};

function normalizeAttentionColor(value: unknown): string {
  const raw = String(value ?? '').trim();
  return /^#[0-9a-f]{6}$/i.test(raw) ? raw : '#fbbf24';
}

function sanitizeHttpImageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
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

function getSportLabel(sportTag: string | undefined): string {
  const key = String(sportTag ?? '').trim();
  if (!key) return '';
  return SPORTS.find((s) => s.sportTag === key)?.label ?? '';
}

/**
 * C1 乙案「單列」俱樂部卡：縮圖（無圖用首字色塊）＋名稱＋「運動 · 地區 · 人數」＋類型標籤。
 * 拿掉 EXP 徽章（SHOW_EXP=false）、斜緞帶、「俱樂部圖片」佔位字、成員／地區欄名與載入面板說明句（R-UI-026）。
 * 置頂、光跡、主題色、點卡載入條的行為與資料欄位不變。
 */
export function LegacyTeamCard({
  team,
  onSelect,
  isPending = false,
  pendingProgress = 0,
  myRole = null,
}: LegacyTeamCardProps): JSX.Element {
  const t = useT();
  const teamId = String(team.id || team._docId || '').trim();
  const showAdminPin = Boolean(team.pinned) && !myRole;
  const pinnedClass = myRole ? ' tc-mine' : showAdminPin ? ' tc-pinned' : '';
  const categoryMeta = getTeamCategoryMeta(team);
  const categoryLabel = CATEGORY_LABELS[categoryMeta.key] || '';

  const attentionEnabled = team.attentionEffectEnabled === true;
  const attentionClass = attentionEnabled ? ' tc-attention-effect' : '';
  const attentionColor = normalizeAttentionColor(team.attentionEffectColor);
  const themeColor = getTeamThemeColor(team).toLowerCase();
  const themeClass = themeColor ? ' tc-themed' : '';

  const styleVars: Record<string, string> = {};
  if (attentionEnabled) {
    styleVars['--tc-attention-color'] = attentionColor;
  }
  if (themeColor) {
    styleVars['--team-theme-color'] = themeColor;
  }

  const rawCardImage = getTeamCoverImageUrl(team, 'card');
  const cardImage = sanitizeHttpImageUrl(rawCardImage);
  // 站長 12-07：右側破框浮水印。有封面就鋪封面（跟縮圖同一張，不多下載），沒有就用名稱巨字。
  // 封面要等縮圖 <img loading="lazy"> 載好才開：CSS 背景圖沒有 lazy，不支援 content-visibility 的
  // 舊 iOS 會在進頁時把所有封面一次抓完（獨立 Opus 審 P2）。等縮圖載好再用同一張，抓圖節奏跟著縮圖走。
  const [loadedCover, setLoadedCover] = useState<string | null>(null);
  const coverReady = cardImage !== '' && loadedCover === cardImage;
  const memberCount = typeof team.members === 'number' && Number.isFinite(team.members)
    ? team.members
    : 0;
  const name = team.name ?? '';
  const initial = name.trim().charAt(0) || 'T';
  const region = String(team.region ?? '').trim();
  const meta = [
    getSportLabel(team.sportTag),
    region ? lt(region, region) : '',
    `${memberCount} ${lt('人', '人')}`,
  ].filter(Boolean).join(' · ');

  const handleActivate = (): void => {
    if (!teamId) return;
    onSelect(teamId);
  };

  const loadingBar = isPending ? (
    <div class="tc-loading-bar">
      <div class="tc-loading-fill" style={{ width: `${pendingProgress}%` }} />
    </div>
  ) : null;

  return (
    <div
      class={`tc-card tc-row${pinnedClass}${attentionClass}${themeClass}${isPending ? ' is-pending' : ''}`}
      style={Object.keys(styleVars).length > 0 ? styleVars : undefined}
      data-team-id={teamId}
      data-cat={categoryMeta.key}
      role="link"
      tabIndex={0}
      aria-label={myRole
        ? `${team.name || '未命名俱樂部'}（${t(MY_ROLE_KEYS[myRole])}）`
        : team.name || '未命名俱樂部'}
      aria-busy={isPending ? 'true' : undefined}
      onClick={handleActivate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleActivate();
        }
      }}
    >
      {cardImage ? (
        coverReady ? (
          <span
            class="tc-wm-cover"
            aria-hidden="true"
            // cardImage 已限定 http(s) 並經 URL 正規化（" 會變 %22）；雙引號與反斜線再編碼一次，多一層保險。
            style={{ '--tc-wm-img': `url("${cardImage.replace(/["\\]/g, encodeURIComponent)}")` }}
          />
        ) : null
      ) : name.trim() ? (
        <span class="tc-wm" aria-hidden="true">{name}</span>
      ) : null}
      <div class={`tc-card-media tc-row-thumb${cardImage ? '' : ' tc-img-placeholder'}`}>
        {cardImage ? (
          <img
            src={cardImage}
            alt=""
            width={104}
            height={104}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoadedCover(cardImage)}
          />
        ) : (
          <span class="tc-row-initial" aria-hidden="true">{initial}</span>
        )}
        {loadingBar}
      </div>
      <div class="tc-row-main">
        <div class="tc-name">{name}</div>
        <div class="tc-row-meta">{meta}</div>
      </div>
      {myRole || showAdminPin || categoryLabel ? (
        <div class="tc-row-side">
          {myRole ? (
            <span class="tc-mine-chip">
              {renderPinSvgIcon()}
              <span>{t(MY_ROLE_KEYS[myRole])}</span>
            </span>
          ) : null}
          {showAdminPin && (
            <div class="tc-pin-rail" aria-label="置頂俱樂部">
              <span class="tc-pin-mark" aria-hidden="true" />
              <span>置頂</span>
            </div>
          )}
          {categoryLabel ? (
            <span class={`tc-row-tag tc-row-tag-${categoryMeta.key}`}>{categoryLabel}</span>
          ) : null}
        </div>
      ) : null}
      {isPending && <span class="tc-loading-spinner tc-row-spinner" aria-hidden="true" />}
    </div>
  );
}
