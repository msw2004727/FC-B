// 批量新增提醒（站長 12-09）預覽截圖用：?page=result|roster|edit|host、?theme=light|dark。畫完設 window.__CPS_READY。
// 只畫畫面：不連任何資料庫（fixtures＋假的 repo／actions）。
import { render } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/styles/category-tokens.css';
import '@/ui/app-shell.css';
import '@/features/tournaments/tournaments.css';
import '@/features/tournaments/list-v2.css';
import '@/features/competitions/competitions.css';
import './jersey-p3-harness.css';
import { setLocale } from '@/i18n/i18n';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { ctOrKey, loadCompetitionsDict, useCompetitionsT } from '@/features/competitions/i18n';
import { CpEnvProvider } from '@/features/competitions/env';
import RosterPage from '@/features/competitions/pages/RosterPage';
import CompetitionManagePage from '@/features/competitions/pages/CompetitionManagePage';
import { BulkResultView } from '@/features/competitions/ui/bulk-result';
import { RosterEditSheet } from '@/features/competitions/ui/roster-edit-sheet';
import { groupBulkResult, type BulkMember } from '@/features/competitions/data/bulk-roster';
import type { CpBulkAddRosterResult } from '@/features/competitions/data/cp-callables';
import type { RosterPrivateOfEntry, RosterPublicDoc } from '@/features/competitions/data/types';
import { screenEnv } from '@/features/competitions/testing/screen-fixtures';

const params = new URLSearchParams(location.search);
const pageName = params.get('page') || 'result';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);

const MEMBERS: BulkMember[] = [
  ['m01', '王示範'], ['m02', '陳小明'], ['m03', '林小傑'], ['m04', '黃怡君'], ['m05', '李阿德'],
  ['m06', '吳承恩'], ['m07', '蔡宗翰'], ['m08', '鄭宇翔'], ['m09', '謝明哲'],
].map(([uid, name]) => ({ uid: uid!, name: name!, role: 'member' as const, joinedAtMs: 0 }));

const RESULT = {
  added: [
    { uid: 'm01', plId: 'p1', number: 10, attn: [] },
    { uid: 'm02', plId: 'p2', number: 7, attn: [] },
    { uid: 'm03', plId: 'p3', number: 12, attn: ['minor'] },
    { uid: 'm04', plId: 'p4', number: 15, attn: ['birthdayMissing'] },
    { uid: 'm05', plId: 'p5', number: 21, attn: ['ageMismatch'] },
  ],
  skipped: [
    { uid: 'm06', reason: 'ALREADY_IN_ROSTER' },
    { uid: 'm07', reason: 'NOT_MEMBER', detail: 'NOT_CLUB_MEMBER' },
    { uid: 'm08', reason: 'SELF_LEFT' },
    { uid: 'm09', reason: 'ROSTER_FULL' },
  ],
} as unknown as CpBulkAddRosterResult;

function ResultScreen() {
  const dict = useCompetitionsT();
  const ct = ctOrKey(dict);
  if (!dict.ct) return <div />;
  return (
    <BottomSheet open class="d2-panel" title={ct('bulkAdd')} onClose={() => undefined}
      footer={<div class="cps-footer"><Button variant="primary">{ct('bulkDone')}</Button></div>}>
      <div class="cps-sheet-body">
        <BulkResultView ct={ct} groups={groupBulkResult(RESULT)} members={MEMBERS} division={{ minAge: 8, maxAge: 20, rosterMax: 20 }} onGoProxy={() => undefined} />
      </div>
    </BottomSheet>
  );
}

const PRIV = (over: Partial<RosterPrivateOfEntry>): RosterPrivateOfEntry => ({
  id: 'x', uid: 'u', note: null, isMinor: false, guardianConsent: null, hasRealName: false, ageEligible: null, ageUnknown: false, source: 'bulk-club', ...over,
});

function rosterEnv() {
  const env = screenEnv('roster-ready');
  const rows: RosterPublicDoc[] = [
    { id: 'r1', enId: 'en_a', displayName: '王示範', originalName: '王示範', nickname: null, role: 'user', number: 10, position: 'MF', positionText: null, isMinor: false },
    { id: 'r2', enId: 'en_a', displayName: '陳小明', role: 'coach', number: 7, position: 'FW', positionText: null, isMinor: false },
    // 版面檢查用（顧問 §3.1555）：正式資料的保護列 role 一律是 user，這裡刻意給職稱看最擠的情況
    { id: 'r3', enId: 'en_a', displayName: '林○傑', role: 'coach', number: 12, position: 'DF', positionText: null, isMinor: true },
    { id: 'r4', enId: 'en_a', displayName: '黃○君', role: 'super_admin', number: 15, position: null, positionText: null, isMinor: true },
    { id: 'r5', enId: 'en_a', displayName: '李阿德', role: 'admin', number: 21, position: 'GK', positionText: null, isMinor: false },
    { id: 'r6', enId: 'en_a', displayName: '歐陽大文大文', role: 'super_admin', number: 88, position: 'MF', positionText: null, isMinor: false },
    { id: 'r7', enId: 'en_a', displayName: '張場地', role: 'venue_owner', number: 99, position: null, positionText: null, isMinor: false },
  ];
  const bundle = env.bundle
    ? { ...env.bundle, roster: rows, myPlIds: [], divisions: env.bundle.divisions.map((dv) => ({ ...dv, minAge: 8, maxAge: 20, requireRealName: true })) }
    : undefined;
  const privs = [
    PRIV({ id: 'r1', source: 'self', hasRealName: true }),
    PRIV({ id: 'r2' }),
    PRIV({ id: 'r3', isMinor: true, guardianConsent: false }),
    PRIV({ id: 'r4', isMinor: true, guardianConsent: false, ageUnknown: true }),
    PRIV({ id: 'r5', ageEligible: false, hasRealName: true }),
    PRIV({ id: 'r6', ageEligible: false }),
    PRIV({ id: 'r7' }),
  ];
  const repo = { ...env.repo, listRosterPrivateOfEntry: async () => privs };
  return { ...env, repo, bundle };
}

function EditScreen() {
  const dict = useCompetitionsT();
  const ct = ctOrKey(dict);
  if (!dict.ct) return <div />;
  const player = { id: 'r3', enId: 'en_a', displayName: '林○傑', number: 12, position: 'DF', positionText: null, isMinor: true } as RosterPublicDoc;
  return (
    <RosterEditSheet ct={ct} cid="cp_demo" player={player} note={{ state: 'ready', note: null }}
      fill={{ attn: ['minor'], range: null, realName: true, consent: true }}
      save={async () => ({ ok: true })} onClose={() => undefined} onSaved={() => undefined} />
  );
}

function hostEnv() {
  const env = screenEnv('host-pending');
  const bundle = env.bundle
    ? {
      ...env.bundle,
      divisions: env.bundle.divisions.map((dv) => ({ ...dv, requireRealName: true })),
      entries: env.bundle.entries.map((entry) => ({ ...entry, rosterCount: entry.status === 'pending' ? 9 : entry.rosterCount })),
    }
    : undefined;
  const repo = {
    ...env.repo,
    listRosterPrivateOfEntry: async () => [PRIV({ id: 'a', ageEligible: false, hasRealName: true }), PRIV({ id: 'b', isMinor: true, guardianConsent: false }), PRIV({ id: 'c', isMinor: true, guardianConsent: false }), PRIV({ id: 'd' }), PRIV({ id: 'e' }), PRIV({ id: 'f' })],
  };
  return { ...env, repo, bundle, preview: { ...env.preview, manageTab: 'pending' as const } };
}

function Screen() {
  if (pageName === 'result') return <ResultScreen />;
  if (pageName === 'edit') return <EditScreen />;
  if (pageName === 'host') {
    return <LocationProvider><CpEnvProvider value={hostEnv()}><CompetitionManagePage /></CpEnvProvider></LocationProvider>;
  }
  return <LocationProvider><CpEnvProvider value={rosterEnv()}><RosterPage /></CpEnvProvider></LocationProvider>;
}

async function boot() {
  await setLocale('zh-TW');
  await loadCompetitionsDict('zh-TW');
  const app = document.getElementById('app');
  if (!app) return;
  render(<Screen />, app);
  await new Promise((r) => setTimeout(r, 700));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
void boot();
