// 主辦釋出他隊團隊名額（站長 12-06）：正式元件＋假資料截圖，不連 Firebase、不登入。
// ?theme=light|dark；?screen=list|modal。畫完設 window.__CPS_READY。
import { render } from 'preact';
import { initLocale } from '@/i18n/i18n';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '@/features/events/legacy/activity.css';
import { EventDetailInfoSection, type LegacyDetailEvent } from '@/features/events/components/legacy/EventDetailMainView';
import { HostTeamReservationList } from '@/features/events/components/legacy/HostTeamReservationList';
import { TeamReservationReleaseModal } from '@/features/events/components/legacy/TeamReservationModals';
import { useActionRingControl } from '@/ui/action-ring';
import { normalizeTeamReservationSummaries } from '@/features/events/data/signup-restrictions';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const screen = params.get('screen') ?? 'list';
const noop = (): void => undefined;
const SUMMARIES = [
  { teamId: 't1', teamName: 'FOOTY GANG', reservedSlots: 3, usedSlots: 0, remainingSlots: 3, occupiedSlots: 3 },
  { teamId: 't2', teamName: '唯新工具俱乐部', reservedSlots: 6, usedSlots: 4, remainingSlots: 2, occupiedSlots: 6 },
];
const EVENT = {
  id: 'e1', title: '週六早上足球友誼賽', type: 'play', status: 'open', date: '2026/12/12 08:00~10:00',
  location: '台北市大安森林公園', max: 27, current: 14, creator: '示範主辦', creatorUid: 'u_host',
  teamReservationSummaries: SUMMARIES,
} as unknown as LegacyDetailEvent;

function Page(): preact.JSX.Element {
  const ring = useActionRingControl();
  const teams = normalizeTeamReservationSummaries(SUMMARIES);
  return (
    <div class="legacy-ui" id="main-content">
      <section class="page active" id="page-activity-detail">
        <div class="detail-body" id="detail-body">
          <EventDetailInfoSection event={EVENT} confirmedCount={10} waitlistCount={0} nowMs={Date.UTC(2026, 11, 6)}
            roles={{}} onOpenProfile={noop} onContactHost={noop} onOpenTeam={noop}
            teamReservationReleaseSlot={<HostTeamReservationList teams={teams} disabled={false} onRelease={noop} />} />
        </div>
      </section>
      {screen === 'modal' && <TeamReservationReleaseModal summary={teams[0]!} busy={false} ring={ring} onClose={noop} onConfirm={noop} />}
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
