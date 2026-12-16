// 線上支付預留畫面截圖（站長 12-02）：正式元件＋假資料，不連 Firebase、不登入。
// ?theme=light|dark；?screen=detail|detail-wait|detail-free|form|modal；modal 另帶 &comp=0|2（正取同行者數，另附一位候補同行者驗證不計入）。
// 入口鈕顯示與否、金額都走正式的 getOnlinePaySummary（與活動頁同一支）。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.harness.config.ts --port <埠> → /dev-harness/online-pay.html
import type { JSX } from 'preact';
import { render } from 'preact';
import { initLocale } from '@/i18n/i18n';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-line-height.css';
import '../styles/legacy/edu-info-btn.css';
import '@/ui/app-confirm.css';
import '@/features/events/legacy/activity.css';
import '@/features/events/components/legacy/event-detail-c2.css';
import '@/features/events/components/event-form/event-form-layout.css';
import { createDefaultFormState } from '@/features/events/data/event-form-model';
import { EventFormFields } from '@/features/events/components/event-form/EventFormFields';
import { EventDetailInfoSection, type LegacyDetailEvent } from '@/features/events/components/legacy/EventDetailMainView';
import { EventDetailPrimaryButton } from '@/features/events/components/legacy/EventDetailPrimaryButton';
import { EventDetailToolbarActions } from '@/features/events/components/legacy/EventDetailLoadingShell';
import { lateCancelHint } from '@/features/events/data/late-cancel';
import { makeEventFormT } from '@/features/events/components/event-form/form-i18n';
import type { SignupButtonState } from '@/features/events/data/signup-state';
import type { DetailRegistration } from '@/features/events/data/detail-model';
import { getOnlinePaySummary } from '@/features/events/data/online-pay';
import { OnlinePayButton } from '@/features/events/components/legacy/OnlinePayButton';
import { OnlinePayModal } from '@/features/events/components/legacy/OnlinePayModal';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const screen = params.get('screen') ?? 'detail';
const noop = (): void => undefined;
const zh = makeEventFormT({});
const NOW = Date.parse('2026-12-08T10:00:00+08:00');
const UID = 'u-me';

const free = screen === 'detail-free';
const EVENT = {
  id: 'e1', title: '週三晚羽球團', type: 'play', status: 'open',
  date: '2026/12/10 19:00~21:00', location: '台中市北屯區三村公園羽球館',
  max: 12, current: 8, feeEnabled: !free, fee: free ? 0 : 200,
  creator: '阿華教練', creatorUid: 'u-host', lateCancelHours: 2,
} as unknown as LegacyDetailEvent;

const CANCEL: SignupButtonState = {
  kind: 'cancel', label: '取消報名', labelKey: 'events.detailPage.button.cancel', disabled: false,
  action: 'cancel', tone: 'danger', variant: 'styled', bg: '#dc2626', color: '#fff',
  glow: '#dc2626', glowLight: '#f87171', hint: '正在取消報名', glowWrap: true,
};
const CANCEL_WAIT: SignupButtonState = {
  ...CANCEL, kind: 'cancelWaitlist', label: '取消候補', labelKey: 'events.detailPage.button.cancelWaitlist',
  tone: 'warning', bg: '#7c3aed', glow: '#7c3aed', glowLight: '#a78bfa', hint: '正在取消候補',
};

function reg(id: string, extra: Record<string, unknown> = {}): DetailRegistration {
  return { _docId: id, userId: UID, userName: '我', status: 'confirmed', participantType: 'self', ...extra } as DetailRegistration;
}
const comp = Number(params.get('comp') ?? '2');
const REGS: DetailRegistration[] = [
  reg('r0', screen === 'detail-wait' ? { status: 'waitlisted' } : {}),
  ...Array.from({ length: comp }, (_, i) => reg(`c${i}`, { participantType: 'companion', companionId: `c${i}`, companionName: `夥伴${i}` })),
  reg('cw', { participantType: 'companion', companionId: 'cw', companionName: '候補夥伴', status: 'waitlisted' }),
];
const STATE = screen === 'detail-wait' ? CANCEL_WAIT : CANCEL;
const SUMMARY = getOnlinePaySummary({ stateKind: STATE.kind, fee: free ? 0 : 200, provisional: false, uid: UID, registrations: REGS });

function Detail(): JSX.Element {
  return (
    <div class="detail-body" id="detail-body">
      <EventDetailInfoSection event={EVENT} confirmedCount={8} waitlistCount={screen === 'detail-wait' ? 3 : 0} nowMs={NOW}
        roles={{}} onOpenProfile={noop} onContactHost={noop} onOpenTeam={noop} />
      <div class="detail-action-zone">
        <div class="detail-action-toolbar">
          <div class="signup-glow-wrap" style="--glow-c:#2563eb;--glow-c-light:#60a5fa">
            <div class="signup-glow-border" />
            <div class="signup-glow-shadow" />
            <div class="signup-flipper">
              <button type="button" class="detail-toolbar-btn companion-signup-toolbar-action">幫夥伴報名</button>
            </div>
          </div>
          <EventDetailToolbarActions event={EVENT as never} loggedIn registrations={[]} canScan={() => false} onScan={noop} />
        </div>
        {SUMMARY && <div class="detail-action-primary"><OnlinePayButton onClick={noop} /></div>}
        <div class="detail-action-primary" id="detail-action-primary">
          <EventDetailPrimaryButton state={STATE} disabled={false} busy={false} onClick={noop} />
        </div>
        <div class="detail-late-cancel-hint">{lateCancelHint(EVENT as never, NOW, zh)}</div>
      </div>
    </div>
  );
}

function Form(): JSX.Element {
  return (
    <div id="create-event-modal" class="ce-v2-enabled">
      <EventFormFields
        mode="create"
        state={createDefaultFormState()}
        onPatch={noop}
        titleLimit={16}
        canToggleRegion
        cover={{ previewUrl: '', onPickFile: noop }}
        location={{ statusText: '尚未設定地圖座標', statusState: 'empty', buttonText: '設定地圖座標', buttonDisabled: false, buttonLooksDisabled: false, summary: '', showClear: false, onOpenPicker: noop, onClear: noop }}
        delegates={{ chips: [], canManage: true, query: '', results: [], dropdownOpen: false, dropdownStatus: '', placeholder: '搜尋用戶...', inputDisabled: false, onQuery: noop, onFocus: noop, onPick: noop, onRemove: noop }}
        addons={{ state: createDefaultFormState(), onPatch: noop, guardAddon: () => true, onReservedClick: noop, teamPicker: null, teamOnlyToggleDisabled: false }}
      />
    </div>
  );
}

async function main(): Promise<void> {
  await initLocale();
  const body = screen === 'form' ? <Form />
    : screen === 'modal' ? <><Detail />{SUMMARY && <OnlinePayModal summary={SUMMARY} onClose={noop} />}</>
      : <Detail />;
  render(
    <div class="legacy-ui" id="main-content">
      <section class="page active" id="page-activity-detail" style="min-height:100vh;background:var(--bg-root);color:var(--text-primary);padding:8px 14px">
        {body}
      </section>
    </div>,
    document.getElementById('app')!,
  );
  setTimeout(() => {
    if (screen === 'form') document.getElementById('ce-pay-expand')?.click();
    setTimeout(() => {
      if (screen === 'form') document.getElementById('ce-pay-teaser')?.scrollIntoView({ block: 'center' });
      (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
    }, 250);
  }, 200);
}
void main();
