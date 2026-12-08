// 背號第三階段預覽截圖用：?page=register|pick|roster|join、?theme=light|dark。畫完設 window.__CPS_READY。
// 只畫畫面：不連任何資料庫（fixtures＋假的 units／actions）。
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
import { ctOrKey, loadCompetitionsDict, useCompetitionsT } from '@/features/competitions/i18n';
import { CpEnvProvider } from '@/features/competitions/env';
import RosterPage from '@/features/competitions/pages/RosterPage';
import JoinRosterPage from '@/features/competitions/pages/JoinRosterPage';
import { RegisterSheet } from '@/features/competitions/ui/register-sheet';
import { BulkPickSheet } from '@/features/competitions/ui/bulk-pick-sheet';
import type { BulkMember } from '@/features/competitions/data/bulk-roster';
import type { RosterPublicDoc } from '@/features/competitions/data/types';
import type { EntryUnitsPort } from '@/features/competitions/data/entry-units';
import { adultDivision, screenEnv, youthDivision } from '@/features/competitions/testing/screen-fixtures';

const params = new URLSearchParams(location.search);
const pageName = params.get('page') || 'register';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);

const DAY = 86400000;
const BASE_MS = Date.UTC(2025, 0, 1);
const MEMBERS: BulkMember[] = [
  { uid: 'm01', name: '王示範', role: 'staff', joinedAtMs: BASE_MS },
  { uid: 'm02', name: '陳小明', role: 'coach', joinedAtMs: BASE_MS + DAY * 3 },
  { uid: 'm03', name: '林大偉', role: 'member', joinedAtMs: BASE_MS + DAY * 9 },
  { uid: 'm04', name: '張家豪', role: 'member', joinedAtMs: BASE_MS + DAY * 12 },
  { uid: 'm05', name: '黃志明', role: 'member', joinedAtMs: BASE_MS + DAY * 20 },
  { uid: 'm06', name: '李俊傑', role: 'member', joinedAtMs: BASE_MS + DAY * 31 },
  { uid: 'm07', name: '吳承恩', role: 'member', joinedAtMs: BASE_MS + DAY * 40 },
  { uid: 'm08', name: '蔡宗翰', role: 'member', joinedAtMs: BASE_MS + DAY * 55 },
  { uid: 'm09', name: '鄭宇翔', role: 'member', joinedAtMs: BASE_MS + DAY * 61 },
  { uid: 'm10', name: '謝明哲', role: 'member', joinedAtMs: BASE_MS + DAY * 70 },
  { uid: 'm11', name: '許建宏', role: 'member', joinedAtMs: BASE_MS + DAY * 82 },
  { uid: 'm12', name: '周冠宇', role: 'member', joinedAtMs: BASE_MS + DAY * 90 },
];

const units: EntryUnitsPort = {
  coachClubs: async () => [],
  subgroups: async () => [],
  members: async () => MEMBERS,
};

function RegisterScreen() {
  const dict = useCompetitionsT();
  const ct = ctOrKey(dict);
  if (!dict.ct) return <div />;
  return (
    <RegisterSheet
      ct={ct}
      cid="cp_demo"
      uid="uid_rep"
      divisions={[adultDivision, youthDivision]}
      repClubs={[{ id: 'club_a', name: '示範隊A' }]}
      coachClubs={[]}
      units={units}
      register={async () => ({ enId: 'en_new' })}
      bulkAdd={async (input) => ({ cid: input.cid, enId: input.enId, mode: 'manual', added: [], skipped: [] })}
      onClose={() => undefined}
      onDone={() => undefined}
    />
  );
}

function PickScreen() {
  const dict = useCompetitionsT();
  const ct = ctOrKey(dict);
  if (!dict.ct) return <div />;
  return (
    <BulkPickSheet
      ct={ct}
      members={MEMBERS}
      inRoster={new Set(['m01'])}
      initialPicked={['m03', 'm05', 'm08']}
      onSubmit={() => undefined}
      onClose={() => undefined}
    />
  );
}

function rosterEnv() {
  const env = screenEnv('roster-ready');
  const rows: RosterPublicDoc[] = [
    { id: 'r1', enId: 'en_a', displayName: '王示範', originalName: '王示範', nickname: null, role: 'user', number: 10, position: 'MF', positionText: null, isMinor: false },
    { id: 'r2', enId: 'en_a', displayName: '陳小明', number: 7, position: 'FW', positionText: null, isMinor: false },
    { id: 'r3', enId: 'en_a', displayName: '林大偉', number: 123, position: 'DF', positionText: null, isMinor: false },
    { id: 'r4', enId: 'en_a', displayName: '張家豪', number: 1, position: 'GK', positionText: null, isMinor: false },
    { id: 'r5', enId: 'en_a', displayName: '黃志明', number: 23, position: 'DF', positionText: null, isMinor: false },
    { id: 'r6', enId: 'en_a', displayName: '李俊傑', number: null, position: 'MF', positionText: null, isMinor: false },
    { id: 'r7', enId: 'en_a', displayName: '吳○恩', number: null, position: null, positionText: null, isMinor: true },
  ];
  const bundle = env.bundle
    ? {
      ...env.bundle,
      roster: rows,
      myPlIds: ['r1'],
      divisions: env.bundle.divisions.map((dv) => ({ ...dv, rulesRaw: { equipment: { jerseyNumber: 'required' } } })),
    }
    : undefined;
  const repo = { ...env.repo, listRosterPrivateOfEntry: async () => [{ id: 'r3', uid: null, note: '左腳，可踢定位球' }] };
  return { ...env, repo, bundle, entryUnits: units };
}

function Screen() {
  if (pageName === 'register') return <RegisterScreen />;
  if (pageName === 'pick') return <PickScreen />;
  if (pageName === 'join') {
    const env = screenEnv('form-self-adult');
    return (
      <LocationProvider>
        <CpEnvProvider value={{ ...env, preview: {}, clubJersey: async () => 7 }}>
          <JoinRosterPage />
        </CpEnvProvider>
      </LocationProvider>
    );
  }
  return (
    <LocationProvider>
      <CpEnvProvider value={rosterEnv()}>
        <RosterPage />
      </CpEnvProvider>
    </LocationProvider>
  );
}

async function boot() {
  await setLocale('zh-TW');
  await loadCompetitionsDict('zh-TW');
  const app = document.getElementById('app');
  if (!app) return;
  render(<Screen />, app);
  await new Promise((r) => setTimeout(r, 500));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
void boot();
