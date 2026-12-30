import type { JSX } from 'preact';
import { presetCountOf } from '../../data/participant-stats';
import { useEffect, useRef, useState } from 'preact/hooks';
import { lt, useT } from '@/i18n/i18n';
import {
  countTeamRegistrations,
  getSplitTeams,
  getTeamCap,
  getTeamSplit,
  type SplitTeam,
  type TeamBatchAction,
  type TeamRegistration,
} from '../../data/team-split';
import {
  canManageTeamSplit,
  type OperateContext,
  type OperateEvent,
} from '../../data/operate-permissions';
import { teamLabel, teamLineColor, teamSplitText } from '../../data/team-split-labels';

const JERSEY_PATH = 'M10 1L1 6.5L4.5 9L5 25C5 26.1 5.9 27 7 27H25C26.1 27 27 26.1 27 25V9L30.5 6.5L22 1C22 1 20 5 16 5C12 5 10 1 10 1Z';

function parseHex(hex: string): { r: number; g: number; b: number } | null {
  const value = (hex || '').replace(/[^0-9a-fA-F]/g, '');
  if (value.length !== 6) return null;
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

function darkenHex(hex: string): string {
  if (hex === '#FFFFFF' || hex === '#ffffff') return '#D1D5DB';
  if (hex === '#1F2937' || hex === '#000000') return '#9CA3AF';
  const rgb = parseHex(hex);
  if (!rgb) return '#999999';
  return '#' + [rgb.r, rgb.g, rgb.b]
    .map(value => Math.round(Math.min(255, Math.max(0, value * 0.85)))
      .toString(16).padStart(2, '0'))
    .join('');
}

// 照 A _tsJerseySvg；文字由 JSX 跳脫。
export function Jersey({ color, letter, width, inline = true, ariaLabel }: {
  color: string;
  letter: string;
  width: number;
  /** 資訊卡／選隊鈕沿用行內位置；名單徽章交給 A 的右上角 CSS。 */
  inline?: boolean;
  ariaLabel?: string;
}): JSX.Element {
  const empty = !color || color === 'transparent';
  const safeColor = empty ? 'transparent' : color.replace(/[^#0-9a-fA-F]/g, '');
  const stroke = empty ? '#9CA3AF' : darkenHex(color).replace(/[^#0-9a-fA-F]/g, '');
  const rgb = parseHex(safeColor);
  const light = empty || Boolean(rgb
    && (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255 > 0.5);
  const label = ariaLabel || (letter ? lt('{letter} 隊', undefined, { letter }) : lt('未分配'));
  return (
    <svg
      class="uc-team-jersey"
      style={`${inline ? 'position:relative;top:0;right:0;' : ''}width:${width}px;height:${Math.round(width * 0.875)}px`}
      viewBox="0 0 32 28"
      fill="none"
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      <path
        d={JERSEY_PATH}
        fill={safeColor}
        stroke={stroke}
        stroke-width={empty ? 1.5 : 1}
        stroke-dasharray={empty ? '2 1.5' : undefined}
      />
      {!empty && !light && <circle cx="16" cy="17" r="7" fill="rgba(0,0,0,0.35)" />}
      <text
        x="16"
        y="21"
        text-anchor="middle"
        font-size="12"
        font-weight="700"
        fill={empty ? '#9CA3AF' : light ? '#1F2937' : '#fff'}
      >
        {letter || '?'}
      </text>
    </svg>
  );
}

interface TeamDisplayProps {
  event: object;
  registrations: readonly TeamRegistration[];
}

const BATCH_ICONS: Record<TeamBatchAction, JSX.Element> = {
  random: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M16 3h5v5" /><path d="M4 20 21 3" /><path d="M21 16v5h-5" /><path d="M15 15l6 6" /><path d="M4 4l5 5" />
    </svg>
  ),
  fill: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5" /><path d="M19 8v6" /><path d="M16 11h6" />
    </svg>
  ),
  reset: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" />
    </svg>
  ),
};

function safeColor(color: string): string {
  return (color || '').replace(/[^#0-9a-fA-F]/g, '');
}

/**
 * 分隊卡（站長 12-14 選方向 A「計分板」）：取代 A 的 _tsRenderTeamInfoCards＋_tsRenderBatchButtons 兩塊。
 * 人數、上限與超額警告照舊；另顯示未分隊人數與比例條。批次鈕只在 canManageTeamSplit 時出現，handler 不變。
 * 站長 12-14：未登入訪客讀不到名單，只顯示球衣與隊名、不顯示人數；寫入中批次鈕停用，整批那顆顯示「處理中」。
 */
export function TeamSplitPanel({
  event, registrations, context, onAction, showCounts = true, busyAction = null,
}: TeamDisplayProps & {
  event: OperateEvent;
  context: OperateContext;
  onAction: (action: TeamBatchAction) => void;
  /** false＝訪客：不顯示人數、未分隊與比例條。 */
  showCounts?: boolean;
  /** 分隊寫入進行中：整批動作或 'pick'（名單單筆選隊）。 */
  busyAction?: TeamBatchAction | 'pick' | null;
}): JSX.Element | null {
  useT();
  if (!getTeamSplit(event)?.enabled) return null;
  const teams = getSplitTeams(event);
  const counts = countTeamRegistrations(teams, registrations);
  const cap = getTeamCap(event);
  const total = registrations.filter(reg => reg.status === 'confirmed').length;
  const assigned = teams.reduce((sum, team) => sum + (counts[team.key] || 0), 0);
  const unassigned = Math.max(0, total - assigned);
  const canManage = canManageTeamSplit(context, event);
  // 團主已約好的人不在名單、不參與分隊；每隊上限照平台名額算（站長 12-30）。
  const presetCount = presetCountOf(event);
  const vars = (team: SplitTeam): string =>
    `--tc:${safeColor(team.color)};--tc-line:${safeColor(teamLineColor(team))}`;
  const button = (action: TeamBatchAction, label: string, tone: string): JSX.Element => {
    const running = busyAction === action;
    return (
      <button
        type="button"
        class={`tsp-btn${tone}${running ? ' is-busy' : ''}`}
        disabled={busyAction !== null}
        aria-busy={running ? 'true' : undefined}
        onClick={() => onAction(action)}
      >
        {running ? <span class="tsp-spinner" aria-hidden="true" /> : BATCH_ICONS[action]}
        <span>{running ? teamSplitText('busy') : label}</span>
      </button>
    );
  };
  return (
    <section class="evd-card tsp" data-evd-card="team-split">
      <div class="tsp-head">
        <h3 class="evd-card-title">{teamSplitText('title')}</h3>
        {showCounts && unassigned > 0 && (
          <span class="tsp-pending">{teamSplitText('unassigned')} <b>{unassigned}</b></span>
        )}
      </div>
      <div class={`tsp-teams${showCounts ? '' : ' tsp-teams--plain'}`}>
        {teams.map(team => {
          const count = counts[team.key] || 0;
          return (
            <div class="team-stat-card tsp-team" key={team.key} style={vars(team)}>
              <Jersey color={team.color} letter={team.key} width={30} ariaLabel={teamLabel(team)} />
              {showCounts ? (
                <span class={`team-stat-text tsp-num${cap && count > cap ? ' over' : ''}`}>
                  <b>{count}</b>{cap ? <i>/{cap}</i> : null}<small> {lt('common.person', '人')}</small>
                </span>
              ) : <span class="tsp-name">{teamLabel(team)}</span>}
            </div>
          );
        })}
      </div>
      {showCounts && total > 0 && (
        <div class="tsp-bar" aria-hidden="true">
          {teams.filter(team => counts[team.key]).map(team => (
            <span key={team.key} style={`flex:${counts[team.key]};background:${safeColor(team.color)};${vars(team)}`} />
          ))}
          {unassigned > 0 && <span class="tsp-bar-rest" style={`flex:${unassigned}`} />}
        </div>
      )}
      {presetCount > 0 && showCounts && <p class="evd-preset-note">{lt('不含團主已約 {n} 人', undefined, { n: presetCount })}</p>}
      {canManage && (
        <div class="tsp-actions">
          {button('random', lt('teamSplit.batch.random', '隨機'), ' tsp-btn--primary')}
          {button('fill', lt('teamSplit.batch.fill', '補齊'), '')}
          {button('reset', lt('teamSplit.batch.reset', '重置'), ' tsp-btn--danger')}
        </div>
      )}
    </section>
  );
}

// 照 A _tsRenderTeamSelectUI。
export function TeamSelectUI({
  event,
  registrations,
  selectedKey,
  onSelect,
}: TeamDisplayProps & {
  selectedKey: string | null;
  onSelect: (key: string) => void;
}): JSX.Element | null {
  const [shaking, setShaking] = useState<ReadonlySet<string>>(() => new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      timers.current.forEach(timer => clearTimeout(timer));
      timers.current.clear();
    };
  }, []);

  const split = getTeamSplit(event);
  const teams = getSplitTeams(event);
  if (!split?.enabled || split.mode !== 'self-select' || !teams.length) return null;
  const counts = countTeamRegistrations(teams, registrations);
  const cap = getTeamCap(event);

  function select(key: string, full: boolean): void {
    if (!alive.current) return;
    if (!full) {
      onSelect(key);
      return;
    }
    const previous = timers.current.get(key);
    if (previous !== undefined) clearTimeout(previous);
    setShaking(value => new Set([...value, key]));
    timers.current.set(key, setTimeout(() => {
      timers.current.delete(key);
      if (!alive.current) return;
      setShaking(value => {
        const next = new Set(value);
        next.delete(key);
        return next;
      });
    }, 300));
  }

  return (
    <div class="team-select-zone">
      <div class="team-select-title">{lt('teamSplit.select.title', '選擇你的隊伍')}</div>
      <div class="team-select-cards">
        {teams.map(team => {
          const count = counts[team.key] || 0;
          const full = Boolean(cap && count >= cap);
          return (
            <div
              key={team.key}
              class={`team-select-card${selectedKey === team.key ? ' selected' : ''}${full ? ' full' : ''}${shaking.has(team.key) ? ' shake' : ''}`}
              onClick={() => select(team.key, full)}
            >
              <Jersey color={team.color} letter={team.key} width={32} />
              <div class="team-select-name">{team.name || lt('{letter} 隊', undefined, { letter: team.key })}</div>
              <div class="team-select-count">
                {count}{cap ? `/${cap}` : ''}{lt('common.person', '人')}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
