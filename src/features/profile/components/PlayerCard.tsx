/**
 * T-092 球員卡（DOM）：只負責畫面，數字一律來自 buildPlayerCardModel（與 PNG 產圖同一份）。
 * 三格保留 A 的 `.profile-stats .stat-item` 與 `#profile-stat-*` id，既有個人頁測試與 A 對照仍可用。
 */
import type { ComponentChildren, JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { useTheme } from '@/core/theme';
import { useT } from '@/i18n/i18n';
import {
  PLAYER_CARD_ABBR,
  playerCardLogoUrl,
  resolvePlayerCardTheme,
  type PlayerCardModel,
  type PlayerCardTheme,
} from '../data/player-card-model';
import {
  PLAYER_CARD_GAUGE_MAX_RPM,
  PLAYER_CARD_RPM_REDLINE,
  PLAYER_CARD_TURNING_CLASS,
  readPlayerCardLocked,
  rpmToNeedleDeg,
  usePlayerCardSpin,
  writePlayerCardLocked,
} from './player-card-spin';
import {
  PLAYER_CARD_MOTIF_BOX,
  playerCardMotifColors,
  playerCardMotifStrokes,
  type PlayerCardMotif,
} from '../data/player-card-motifs';
import { popularityStars } from '../data/popularity-tiers';
import { PopularityStars } from './PopularityStars';
import { HOLO_REST_X, HOLO_REST_Y, HoloLayers, useHoloPointer } from '@/ui/HoloFoil';
import './player-card.css';

/** 閃卡彩色反光：轉速達此值（°/ms，約 42 RPM）時光走完整條對角線，慢慢轉時只掃一部分。 */
const HOLO_SWEEP_FULL_DEG_PER_MS = 0.25;

/** 右下身分圖案（裝飾）：路徑與色票都來自 player-card-motifs，與 PNG 同一份；右下圓角裁切由 CSS clip-path 處理。 */
function PlayerCardMotifSvg({ motif, theme }: { motif: PlayerCardMotif; theme: PlayerCardTheme }): JSX.Element {
  const colors = playerCardMotifColors(motif, theme);
  return (
    <svg
      class="player-card-motif"
      data-motif={motif.key}
      data-motif-palette={motif.palette}
      viewBox={`0 0 ${PLAYER_CARD_MOTIF_BOX.width} ${PLAYER_CARD_MOTIF_BOX.height}`}
      aria-hidden="true"
      focusable="false"
    >
      <g stroke-linecap="round" stroke-linejoin="round">
        {playerCardMotifStrokes(motif).map((s, i) => (
          <path
            key={i}
            d={s.d}
            fill={s.fill ? colors[s.fill] : 'none'}
            stroke={s.stroke ? colors[s.stroke] : undefined}
            stroke-width={s.stroke ? s.width : undefined}
            stroke-dasharray={s.dash ? s.dash.join(' ') : undefined}
            opacity={s.petal ? colors.petalOpacity : colors.opacity}
          />
        ))}
      </g>
    </svg>
  );
}

/** 半圓轉速表幾何（viewBox 40×23，圓心 20,20，外弧半徑 17）：0 RPM 在左、上限在右。 */
function gaugePoint(rpm: number, r: number): string {
  const a = Math.PI * (1 - rpm / PLAYER_CARD_GAUGE_MAX_RPM);
  return `${(20 + r * Math.cos(a)).toFixed(2)} ${(20 - r * Math.sin(a)).toFixed(2)}`;
}
function gaugeArc(from: number, to: number): string {
  return `M${gaugePoint(from, 17)}A17 17 0 0 1 ${gaugePoint(to, 17)}`;
}
/** 每 75 RPM 一條細刻度（共 13 條，與 720 版疏密相同），每 225 RPM 主刻度（0／225／450／675／900 共 5 條）。模組層算一次，畫面不重算。 */
const GAUGE_TICKS = Array.from({ length: PLAYER_CARD_GAUGE_MAX_RPM / 75 + 1 }, (_, i) => {
  const rpm = i * 75;
  return {
    d: `M${gaugePoint(rpm, rpm % 225 === 0 ? 12.5 : 14.5)}L${gaugePoint(rpm, 17)}`,
    major: rpm % 225 === 0,
    red: rpm >= PLAYER_CARD_RPM_REDLINE,
  };
});

/** 轉速表（裝飾）：指針角度由 player-card-spin 直寫 transform，靜止指 0。 */
function RpmGauge({ needleRef }: { needleRef: { current: SVGGElement | null } }): JSX.Element {
  return (
    <svg class="player-card-rpm-gauge" viewBox="0 0 40 23" aria-hidden="true" focusable="false">
      <path class="player-card-rpm-gauge-arc" d={gaugeArc(0, PLAYER_CARD_GAUGE_MAX_RPM)} />
      <path class="player-card-rpm-gauge-red" d={gaugeArc(PLAYER_CARD_RPM_REDLINE, PLAYER_CARD_GAUGE_MAX_RPM)} />
      {GAUGE_TICKS.map((tick) => (
        <path
          key={tick.d}
          class={`player-card-rpm-gauge-tick${tick.major ? ' is-major' : ''}${tick.red ? ' is-red' : ''}`}
          d={tick.d}
        />
      ))}
      <g class="player-card-rpm-needle" ref={needleRef} transform={`rotate(${rpmToNeedleDeg(0)} 20 20)`}>
        <path d="M20 20L20 6" />
      </g>
      <circle class="player-card-rpm-gauge-hub" cx="20" cy="20" r="1.8" />
    </svg>
  );
}

function LockIcon({ locked }: { locked: boolean }): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d={locked ? 'M8 11V7a4 4 0 0 1 8 0v4' : 'M8 11V7a4 4 0 0 1 7.75-1.4'} />
    </svg>
  );
}

export function PlayerCard({
  model,
  avatar,
  topBar,
  popularityViews,
}: {
  model: PlayerCardModel;
  /** 頭像節點（沿用 LegacyAvatar，含第二身分皇冠）。 */
  avatar: ComponentChildren;
  /** 卡片上方、與鎖頭同一列置中顯示的內容（個人頁放身分標籤）；不進卡面、不進 PNG。 */
  topBar?: ComponentChildren;
  /**
   * 人氣瀏覽人數。省略或 null＝完全不畫（不加元素、不加 class）。
   * 有限非負數才顯示星星與數字。
   */
  popularityViews?: number | null;
}): JSX.Element {
  const t = useT();
  useTheme(); // 深淺色切換時重畫 logo
  const theme = resolvePlayerCardTheme();
  const gaugeWidth = `${Math.round(model.gaugeRatio * 100)}%`;
  const [locked, setLocked] = useState(readPlayerCardLocked);
  const { flipRef, stageRef, rpmRef, bestRef, needleRef, initialBest, handlers } = usePlayerCardSpin(locked);
  // 閃卡特效（站長 12-09）：卡片沒轉時反光不動（預設角度的靜態光澤，不跟滑鼠或手指）；
  // 轉卡時彩色反光沿對角線掃過：角度增加時左上→右下、反方向轉時右下→左上；轉得越快越接近整條對角線，停下平順回到靜態光澤。
  // 只讀 player-card-spin 寫好的 rotateY 與轉動中 class，不改轉卡邏輯、不另排影格。
  const sweepState = useRef({ angle: 0, t: 0, w: 0 });
  useHoloPointer(stageRef, {
    followPointer: false,
    observe: () => flipRef.current,
    sweep: (host) => {
      const flip = flipRef.current;
      const m = /rotateY\((-?[\d.e+-]+)deg\)/.exec(flip?.style.transform ?? '');
      const angle = m ? Number(m[1]) : 0;
      const st = sweepState.current;
      const now = performance.now();
      // 正背兩面在同一次回呼各呼叫一次：4ms 內視為同一格，只算一次轉速，兩面強度一致（Opus 交叉審 P2-1）。
      if (now - st.t >= 4) {
        const dt = now - st.t;
        const speed = dt > 0 && dt < 200 && Number.isFinite(angle) ? Math.abs(angle - st.angle) / dt : 0;
        st.w = st.w * 0.5 + Math.min(1, speed / HOLO_SWEEP_FULL_DEG_PER_MS) * 0.5;
        st.angle = angle;
        st.t = now;
      }
      const turning = flip?.classList.contains(PLAYER_CARD_TURNING_CLASS) === true;
      const w = turning && Number.isFinite(angle) ? st.w : 0;
      if (!turning) st.w = 0;
      // 這一面自己的角度（-180～180）：-90～90 是看得到的範圍，換算成對角線上的位置 -1～1。
      const own = (((angle + (host.classList.contains('player-card-back') ? 180 : 0)) % 360) + 540) % 360 - 180;
      const pos = Math.max(-1, Math.min(1, own / 90));
      return {
        x: HOLO_REST_X + (50 + pos * 62 - HOLO_REST_X) * w,
        y: HOLO_REST_Y + (50 + pos * 62 - HOLO_REST_Y) * w,
        a: w,
      };
    },
  });
  const toggleLock = (): void => {
    const next = !locked;
    setLocked(next);
    writePlayerCardLocked(next);
  };
  const logoUrl = playerCardLogoUrl(theme);
  const popularityCount = typeof popularityViews === 'number'
    && Number.isFinite(popularityViews)
    && popularityViews >= 0
    ? Math.trunc(popularityViews)
    : null;

  // 外層留出鎖頭列；只有舞台吃撥動手勢（鎖頭在舞台外，點它不會翻）。正面仍是 .player-card（既有測試與 PNG 對照不變）。
  return (
    <div class="player-card-spin">
      {topBar != null && <div class="player-card-topbar">{topBar}</div>}
      {/* 轉速：數字由 player-card-spin 直寫 DOM（不重畫整卡）；裝飾性資訊，讀屏略過。 */}
      <div class="player-card-rpm" aria-hidden="true">
        <span class="player-card-rpm-row">
          <span class="player-card-rpm-now">
            <span class="player-card-rpm-num" ref={rpmRef}>0</span>/RPM
          </span>
          <RpmGauge needleRef={needleRef} />
        </span>
        <span class="player-card-rpm-best">
          {t('profile.playerCard.bestRpm')}
          <span class="player-card-rpm-best-num" ref={bestRef}>{String(initialBest)}</span>
        </span>
      </div>
      <button
        type="button"
        class={`player-card-lock${locked ? ' is-locked' : ''}`}
        aria-pressed={locked ? 'true' : 'false'}
        aria-label={t('profile.playerCard.lock')}
        onClick={toggleLock}
      >
        <LockIcon locked={locked} />
      </button>
      <div
        class={`player-card-stage${locked ? ' is-locked' : ''}`}
        ref={stageRef}
        onPointerDown={handlers.onPointerDown}
        onPointerMove={handlers.onPointerMove}
        onPointerUp={handlers.onPointerUp}
        onPointerCancel={handlers.onPointerCancel}
        onLostPointerCapture={handlers.onLostPointerCapture}
        onDragStart={(e) => e.preventDefault()}
      >
        <div class="player-card-flip" ref={flipRef}>
          <div class={popularityCount !== null ? 'player-card holo-host has-popularity' : 'player-card holo-host'} data-theme-variant={theme}>
            <div class="player-card-frame" aria-hidden="true" />
            <div class="player-card-att">
              <span class="player-card-att-num">{model.attendText}</span>
              <span class="player-card-abbr">{PLAYER_CARD_ABBR.attend}</span>
            </div>
            <div class="player-card-title">
              <span class="player-card-title-zh">{t('profile.playerCard.title')}</span>
              <span class="player-card-abbr">{PLAYER_CARD_ABBR.title}</span>
            </div>

            <div class="player-card-avatar-wrap">
              <div class="player-card-ring">
                <div class="player-card-ring-inner">{avatar}</div>
              </div>
              {model.showClubBadge && (
                <div class={`player-card-club${model.clubBadgeWide ? ' is-wide' : ''}`}>
                  <span class="player-card-club-label">{t('profile.playerCard.clubs')}</span>
                  <span class="player-card-club-num">{String(model.clubCount)}</span>
                </div>
              )}
              {popularityCount !== null && (
                <div class="player-card-popularity">
                  <PopularityStars score={popularityStars(popularityCount)} />
                  <span class="player-card-popularity-num">{String(popularityCount)}</span>
                </div>
              )}
            </div>

            <div class="profile-title player-card-name" id="profile-title" data-no-translate>
              <span>{model.name}</span>
            </div>
            <div class="player-card-gauge" aria-hidden="true">
              <div class="player-card-gauge-fill" style={`width:${gaugeWidth}`} />
            </div>

            <div class="profile-stats player-card-stats">
              <div class="stat-item">
                <span class="stat-num" id="profile-stat-total">{model.scheduledText}</span>
                <span class="stat-label">{t('profile.playerCard.scheduled')}</span>
                <span class="player-card-abbr">{PLAYER_CARD_ABBR.scheduled}</span>
              </div>
              <div class="stat-item">
                <span class="stat-num" id="profile-stat-done">{model.completedText}</span>
                <span class="stat-label">{t('profile.playerCard.completed')}</span>
                <span class="player-card-abbr">{PLAYER_CARD_ABBR.completed}</span>
              </div>
              <div class="stat-item">
                <span class="stat-num" id="profile-stat-rate">{model.attendText}</span>
                <span class="stat-label">{t('profile.playerCard.attendRate')}</span>
                {/* v2 計入場數放在 ATT 縮寫的位置，卡面版位與高度不變（站長 11-06 選新版 A）。 */}
                {model.countedCount !== null ? (
                  <span class="player-card-abbr player-card-counted">
                    {t('profile.playerCard.countedGames', { n: model.countedCount })}
                  </span>
                ) : (
                  <span class="player-card-abbr">{PLAYER_CARD_ABBR.attend}</span>
                )}
              </div>
            </div>

            <img
              class="player-card-logo"
              src={logoUrl}
              alt="ToosterX"
              draggable={false}
              decoding="async"
              loading="lazy"
            />
            {model.motif && <PlayerCardMotifSvg motif={model.motif} theme={theme} />}
            <HoloLayers />
          </div>
          <div class="player-card-back holo-host" data-theme-variant={theme} aria-hidden="true">
            <div class="player-card-frame" />
            <img class="player-card-back-logo" src={logoUrl} alt="" draggable={false} decoding="async" loading="lazy" />
            <HoloLayers />
          </div>
        </div>
      </div>
    </div>
  );
}
