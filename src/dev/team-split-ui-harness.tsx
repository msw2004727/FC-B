// 分隊區 UI 重設計預覽（站長 12-14）：正式元件＋假資料截圖，不連 Firebase、不登入、不寫入。
// ?v=base|a|b；?theme=light|dark；?state=before|after|picker；?teams=2|4。畫完設 window.__CPS_READY。
// base＝現行正式元件；a／b＝只在預覽裡的新呈現（資料、權限、寫入流程沿用正式 helper，未改任何正式檔）。
import type { JSX } from 'preact';
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { initLocale, lt, getCurrentLocale } from '@/i18n/i18n';
import { teamColorLabel, teamCancelLabel } from './team-color-labels';
import { TEAM_SPLIT_COLORS } from '@/features/events/components/event-form/TeamJerseyIcon';

// 白、黑等淺／深色隊在卡片底色上會消失：一律加上色票的描邊色當外框線。
function teamVars(team: SplitTeam): string {
  const line = TEAM_SPLIT_COLORS.find(c => c.hex === team.color.toUpperCase())?.stroke ?? team.color;
  return `--tc:${team.color};--tc-line:${line}`;
}
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-line-height.css';
import '@/ui/user-capsule.css';
import '@/features/events/legacy/activity.css';
import '@/features/events/components/legacy/event-detail-c2.css';
import './team-split-ui-harness.css';
import { EventDetailInfoSection, type LegacyDetailEvent } from '@/features/events/components/legacy/EventDetailMainView';
import { Jersey, TeamBatchButtons, TeamInfoCards } from '@/features/events/components/legacy/TeamSplitSection';
import { AttendanceRosterTable } from '@/features/events/components/AttendanceRosterTable';
import {
  buildTeamAssignments,
  countTeamRegistrations,
  getSplitTeams,
  getTeamCap,
  type SplitTeam,
  type TeamBatchAction,
  type TeamRegistration,
} from '@/features/events/data/team-split';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const variant = params.get('v') ?? 'base';
const state = params.get('state') ?? 'before';
const teamCount = params.get('teams') === '4' ? 4 : 2;
// ?pal=alt：改用白／黑／橙／紫，確認八色隊名都有字。
const altPalette = params.get('pal') === 'alt';
const noop = (): void => undefined;

const PALETTE = altPalette
  ? ['#FFFFFF', '#1F2937', '#F97316', '#8B5CF6']
  : ['#EF4444', '#3B82F6', '#10B981', '#FBBF24'];
const ALL_TEAMS: SplitTeam[] = PALETTE.map((color, i) => ({ key: 'ABCD'[i]!, color }));
const EVENT = {
  id: 'e1', title: '週六早上足球友誼賽', type: 'play', status: 'open', date: '2026/12/19 08:00~10:00',
  location: '台北市大安森林公園', max: 14, current: 11, creator: '示範主辦', creatorUid: 'u_host',
  teamSplit: { enabled: true, mode: 'manual', balanceCap: true, teams: ALL_TEAMS.slice(0, teamCount) },
} as unknown as LegacyDetailEvent & { teamSplit: object };

const NAMES = ['思慈', 'Kai', '阿華教練', '小安', 'Selene', 'Ting', '阿哲', '志明', 'Ray', '小雨', '佳穎'];
function makeRegs(): TeamRegistration[] {
  return NAMES.map((name, i) => ({
    _docId: `r${i}`, id: `r${i}`, userId: `u${i}`, userName: name, status: 'confirmed', participantType: 'self',
    registeredAt: `2026-12-10T10:${String(i).padStart(2, '0')}:00Z`, teamKey: null,
  }) as unknown as TeamRegistration);
}
function afterRegs(): TeamRegistration[] {
  const teams = getSplitTeams(EVENT);
  const regs = makeRegs();
  // 固定結果：留最後兩位未分隊，示範「未分隊」狀態。
  return regs.map((reg, i) => (i < regs.length - 2
    ? { ...reg, teamKey: teams[i % teams.length]!.key } : reg));
}

// 六語：預覽新增的兩個字串（施工時進 legacy 字典）。
const NEW_TEXT: Record<string, { title: string; unassigned: string }> = {
  'zh-TW': { title: '分隊', unassigned: '未分隊' },
  en: { title: 'Teams', unassigned: 'Unassigned' },
  ja: { title: 'チーム分け', unassigned: '未割当' },
  ko: { title: '팀 나누기', unassigned: '미배정' },
  th: { title: 'แบ่งทีม', unassigned: 'ยังไม่จัดทีม' },
  vi: { title: 'Chia đội', unassigned: 'Chưa chia đội' },
};
function nt(): { title: string; unassigned: string } {
  return NEW_TEXT[getCurrentLocale()] ?? NEW_TEXT['zh-TW']!;
}
function person(): string {
  return lt('common.person', '人');
}

const ICONS: Record<TeamBatchAction, JSX.Element> = {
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
const LABEL: Record<TeamBatchAction, () => string> = {
  random: () => lt('teamSplit.batch.random', '隨機'),
  fill: () => lt('teamSplit.batch.fill', '補齊'),
  reset: () => lt('teamSplit.batch.reset', '重置'),
};

interface PanelProps {
  regs: readonly TeamRegistration[];
  onAction: (action: TeamBatchAction) => void;
}

function useSummary(regs: readonly TeamRegistration[]): {
  teams: readonly SplitTeam[]; counts: Record<string, number>; cap: number | null; total: number; unassigned: number;
} {
  const teams = getSplitTeams(EVENT);
  const counts = countTeamRegistrations(teams, regs);
  const total = regs.filter(reg => reg.status === 'confirmed').length;
  const assigned = teams.reduce((sum, team) => sum + (counts[team.key] || 0), 0);
  return { teams, counts, cap: getTeamCap(EVENT), total, unassigned: total - assigned };
}

// ── 方向 A：計分板 ──
function PanelA({ regs, onAction }: PanelProps): JSX.Element {
  const { teams, counts, cap, total, unassigned } = useSummary(regs);
  return (
    <section class="evd-card tsa" style="grid-column:1/-1">
      <div class="tsa-head">
        <h3 class="evd-card-title">{nt().title}</h3>
        {unassigned > 0 && <span class="tsa-pending">{nt().unassigned} <b>{unassigned}</b></span>}
      </div>
      <div class={`tsa-teams${teams.length > 2 ? ' tsa-teams--many' : ''}`}>
        {teams.map(team => {
          const count = counts[team.key] || 0;
          return (
            <div class="tsa-team" key={team.key} style={teamVars(team)}>
              <Jersey color={team.color} letter={team.key} width={30} />
              <span class="tsa-num">
                <b class={cap && count > cap ? 'over' : ''}>{count}</b>
                {cap ? <i>/{cap}</i> : null}
                <small>{person()}</small>
              </span>
            </div>
          );
        })}
      </div>
      <div class="tsa-bar" aria-hidden="true">
        {teams.filter(team => counts[team.key]).map(team => (
          <span key={team.key} style={`flex:${counts[team.key]};background:${team.color};${teamVars(team)}`} />
        ))}
        <span class="tsa-bar-rest" style={`flex:${total > 0 ? unassigned : 1}`} />
      </div>
      <div class="tsa-actions">
        <button type="button" class="tsa-btn tsa-btn--primary" onClick={() => onAction('random')}>
          {ICONS.random}<span>{LABEL.random()}</span>
        </button>
        <button type="button" class="tsa-btn" onClick={() => onAction('fill')}>
          {ICONS.fill}<span>{LABEL.fill()}</span>
        </button>
        <button type="button" class="tsa-btn tsa-btn--danger" onClick={() => onAction('reset')}>
          {ICONS.reset}<span>{LABEL.reset()}</span>
        </button>
      </div>
    </section>
  );
}

// ── 方向 B：球衣看板（含名單摘要）──
function PanelB({ regs, onAction }: PanelProps): JSX.Element {
  const { teams, counts, cap, unassigned } = useSummary(regs);
  const confirmed = regs.filter(reg => reg.status === 'confirmed');
  const namesOf = (key: string | null): string[] => confirmed
    .filter(reg => (key ? reg.teamKey === key : !reg.teamKey))
    .map(reg => String((reg as unknown as { userName: string }).userName));
  const summary = (names: string[]): string => (names.length > 3
    ? `${names.slice(0, 3).join('、')} +${names.length - 3}` : names.join('、'));
  return (
    <section class="tsb" style="grid-column:1/-1">
      <div class={`tsb-grid${teams.length > 2 ? ' tsb-grid--many' : ''}`}>
        {teams.map(team => {
          const count = counts[team.key] || 0;
          const names = namesOf(team.key);
          return (
            <div class="tsb-card" key={team.key} style={teamVars(team)}>
              <div class="tsb-top">
                <Jersey color={team.color} letter={team.key} width={34} />
                <span class="tsb-count">
                  <b class={cap && count > cap ? 'over' : ''}>{count}</b>
                  {cap ? <i>/{cap}</i> : null}
                  <small>{person()}</small>
                </span>
              </div>
              <div class={`tsb-names${names.length ? '' : ' empty'}`}>{names.length ? summary(names) : '—'}</div>
            </div>
          );
        })}
      </div>
      {unassigned > 0 && (
        <div class="tsb-rest">
          <Jersey color="" letter="?" width={20} ariaLabel={nt().unassigned} />
          <span class="tsb-rest-label">{nt().unassigned} {unassigned}{person()}</span>
          <span class="tsb-rest-names">{summary(namesOf(null))}</span>
        </div>
      )}
      <div class="tsb-actions">
        <button type="button" class="tsb-btn" onClick={() => onAction('random')}>{ICONS.random}<span>{LABEL.random()}</span></button>
        <button type="button" class="tsb-btn" onClick={() => onAction('fill')}>{ICONS.fill}<span>{LABEL.fill()}</span></button>
        <span class="tsb-sep" aria-hidden="true" />
        <button type="button" class="tsb-btn tsb-btn--danger" onClick={() => onAction('reset')} aria-label={LABEL.reset()}>
          {ICONS.reset}<span>{LABEL.reset()}</span>
        </button>
      </div>
    </section>
  );
}

function Page(): JSX.Element {
  const [regs, setRegs] = useState<readonly TeamRegistration[]>(() => (state === 'before' ? makeRegs() : afterRegs()));
  const act = (action: TeamBatchAction): void => {
    const changes = buildTeamAssignments(action, getSplitTeams(EVENT), regs);
    const byId = new Map(changes.map(item => [item.reg._docId, item.teamKey]));
    setRegs(regs.map(reg => (byId.has(reg._docId) ? { ...reg, teamKey: byId.get(reg._docId) ?? null } : reg)));
  };
  const slot = variant === 'a' ? <PanelA regs={regs} onAction={act} />
    : variant === 'b' ? <PanelB regs={regs} onAction={act} />
      : (
        <>
          <TeamInfoCards event={EVENT} registrations={regs} />
          <TeamBatchButtons
            event={EVENT as never}
            context={{ uid: 'u_host', role: 'super_admin', hasPermission: () => true } as never}
            onAction={act}
          />
        </>
      );
  return (
    <div class={`legacy-ui tsu-root tsu-${variant}`} id="main-content">
      <section class="page active" id="page-activity-detail">
        <div class="detail-body" id="detail-body">
          <EventDetailInfoSection event={EVENT} confirmedCount={regs.length} waitlistCount={0}
            nowMs={Date.UTC(2026, 11, 14)} roles={{}} onOpenProfile={noop} onContactHost={noop} onOpenTeam={noop}
            teamSplitSlot={slot} />
          <div class="tsu-roster">
            <AttendanceRosterTable
              event={EVENT as never}
              registrations={regs as never}
              attendanceRecords={[]}
              roles={{ u2: 'coach' }}
              onOpenProfile={noop}
              canPickTeam
              onPickTeam={(regDocId, teamKey) => {
                setRegs(list => list.map(reg => (reg._docId === regDocId ? { ...reg, teamKey } : reg)));
              }}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

async function boot(): Promise<void> {
  await initLocale();
  // 隊名依色票＋語系顯示（不用文件裡存的中文 name）。
  ALL_TEAMS.forEach(team => { team.name = teamColorLabel(team, getCurrentLocale()); });
  document.documentElement.style.setProperty('--tsu-cancel', JSON.stringify(teamCancelLabel(getCurrentLocale())));
  render(<Page />, document.getElementById('app')!);
  await new Promise(r => setTimeout(r, 500));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
void boot();
