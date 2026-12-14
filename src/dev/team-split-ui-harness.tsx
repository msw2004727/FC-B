// 分隊區（站長 12-14 選方向 A＋直式球衣選單）：正式元件＋假資料截圖，不連 Firebase、不登入、不寫入。
// ?theme=light|dark；?state=before|after|picker；?teams=2|4|3；?pal=alt（白黑橙紫）；?busy=；?guest=1。畫完設 window.__CPS_READY。
import type { JSX } from 'preact';
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { initLocale } from '@/i18n/i18n';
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
import { TeamSplitPanel } from '@/features/events/components/legacy/TeamSplitSection';
import { AttendanceRosterTable } from '@/features/events/components/AttendanceRosterTable';
import {
  buildTeamAssignments,
  getSplitTeams,
  type SplitTeam,
  type TeamBatchAction,
  type TeamRegistration,
} from '@/features/events/data/team-split';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const state = params.get('state') ?? 'before';
const teamCount = Number(params.get('teams')) === 4 ? 4 : Number(params.get('teams')) === 3 ? 3 : 2;
// ?pal=alt：改用白／黑／橙／紫，確認八色隊名都有字。
const altPalette = params.get('pal') === 'alt';
// ?busy=random|fill|reset：寫入中；?guest=1：未登入訪客（不顯示人數）。
const busyParam = params.get('busy') as TeamBatchAction | null;
const guest = params.get('guest') === '1';
// ?mates=1：思慈代報兩位同行夥伴（站長 12-14：夥伴也能分隊）。
const mates = params.get('mates') === '1';
const noop = (): void => undefined;

const PALETTE = altPalette
  ? ['#FFFFFF', '#1F2937', '#F97316', '#8B5CF6']
  : ['#EF4444', '#3B82F6', '#10B981', '#FBBF24'];
// name 故意填中文：畫面隊名應依色票＋語系查表，不顯示這裡的 name。
const ALL_TEAMS: SplitTeam[] = PALETTE.map((color, i) => ({ key: 'ABCD'[i]!, color, name: '文件存的中文名' }));
const EVENT = {
  id: 'e1', title: '週六早上足球友誼賽', type: 'play', status: 'open', date: '2026/12/19 08:00~10:00',
  location: '台北市大安森林公園', max: 14, current: 11, creator: '示範主辦', creatorUid: 'u_host',
  teamSplit: { enabled: true, mode: 'manual', balanceCap: true, teams: ALL_TEAMS.slice(0, teamCount) },
} as unknown as LegacyDetailEvent & { teamSplit: object };

const NAMES = ['思慈', 'Kai', '阿華教練', '小安', 'Selene', 'Ting', '阿哲', '志明', 'Ray', '小雨', '佳穎'];
function makeRegs(): TeamRegistration[] {
  const regs = NAMES.map((name, i) => ({
    _docId: `r${i}`, id: `r${i}`, userId: `u${i}`, userName: name, status: 'confirmed', participantType: 'self',
    registeredAt: `2026-12-10T10:${String(i).padStart(2, '0')}:00Z`, teamKey: null,
  }) as unknown as TeamRegistration);
  if (!mates) return regs;
  return [...regs, ...['小米', '阿豪'].map((name, i) => ({
    _docId: `m${i}`, id: `m${i}`, userId: 'u0', userName: '思慈', status: 'confirmed', participantType: 'companion',
    companionId: `c${i}`, companionName: name, registeredAt: '2026-12-10T10:00:30Z', teamKey: null,
  }) as unknown as TeamRegistration)];
}
function afterRegs(): TeamRegistration[] {
  const teams = getSplitTeams(EVENT);
  const regs = makeRegs();
  // 固定結果：留最後兩位未分隊，示範「未分隊」狀態。
  return regs.map((reg, i) => {
    if (reg._docId === 'm0') return { ...reg, teamKey: teams[1]!.key };
    if (reg._docId === 'm1') return reg;
    return i < NAMES.length - 2 ? { ...reg, teamKey: teams[i % teams.length]!.key } : reg;
  });
}

function Page(): JSX.Element {
  const [regs, setRegs] = useState<readonly TeamRegistration[]>(() => (state === 'before' ? makeRegs() : afterRegs()));
  const act = (action: TeamBatchAction): void => {
    const changes = buildTeamAssignments(action, getSplitTeams(EVENT), regs);
    const byId = new Map(changes.map(item => [item.reg._docId, item.teamKey]));
    setRegs(regs.map(reg => (byId.has(reg._docId) ? { ...reg, teamKey: byId.get(reg._docId) ?? null } : reg)));
  };
  const slot = (
    <TeamSplitPanel
      event={EVENT as never}
      registrations={guest ? [] : regs}
      showCounts={!guest}
      busyAction={busyParam}
      context={guest ? { uid: '', role: 'user' } as never : { uid: 'u_host', role: 'super_admin', hasPermission: () => true } as never}
      onAction={act}
    />
  );
  return (
    <div class="legacy-ui tsu-root" id="main-content">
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
              canPickTeam={!guest}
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
  render(<Page />, document.getElementById('app')!);
  await new Promise(r => setTimeout(r, 500));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
void boot();
