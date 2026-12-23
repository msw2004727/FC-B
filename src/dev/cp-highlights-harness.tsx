// 精華回顧與多直播連結的預覽：全部是正式元件＋假資料，不連 Firestore。
// ?screen=board|lives|single|discord|play|fail|hl|live|host|page  ?theme=light|dark
// 觀眾直播（第二批）的原型不在這裡。
import { render } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/ui/app-shell.css';
import '@/features/competitions/competitions.css';
import { setLocale } from '@/i18n/i18n';
import { groupSchedule } from '@/features/competitions/data/schedule-present';
import type { MatchDoc, SummaryEntry } from '@/features/competitions/data/types';
import { CpEnvProvider } from '@/features/competitions/env';
import { taipeiMs } from '@/features/competitions/format';
import { ctOrKey, loadCompetitionsDict, useCompetitionsT } from '@/features/competitions/i18n';
import type { MatchVideos } from '@/features/competitions/live-link/LiveLinks';
import { LiveLinkSheet } from '@/features/competitions/live-link/LiveLinkSheet';
import type { LiveLink } from '@/features/competitions/live-link/platforms';
import HostMatchesPage from '@/features/competitions/pages/HostMatchesPage';
import LiveMatchPage from '@/features/competitions/pages/LiveMatchPage';
import { liveMatchEnv } from '@/features/competitions/testing/p3-public-fixtures';
import { screenEnv } from '@/features/competitions/testing/screen-fixtures';
import { MatchSchedule, scheduleLabels } from '@/features/competitions/ui/schedule-board';

const q = new URLSearchParams(location.search);
const screenName = q.get('screen') || 'board';
document.documentElement.setAttribute('data-theme', q.get('theme') === 'dark' ? 'dark' : 'light');

const YT = ['4t4AQ15yj1M', 'aqz-KE-bpKQ', 'Rk7uT2nQ9xE', 'dQw4w9WgXcQ'];
const LIVES: LiveLink[] = [
  { p: 'youtube', id: YT[0]!, n: '主鏡頭' }, { p: 'youtube', id: YT[1]!, n: '球門後方' }, { p: 'youtube', id: YT[2]! },
  { p: 'discord', id: 'demo-cup', n: '主播頻道' }, { p: 'discord', id: 'demo-two' }, { p: 'xbotgo', id: 't16k6j' },
];
const HL = [
  { id: YT[0]!, n: '第 12 分鐘　藍鯨隊進球' }, { id: YT[1]!, n: '第 27 分鐘　海風隊扳平' }, { id: YT[2]! }, { id: YT[3]!, n: '第 48 分鐘　致勝球' },
];

function entry(id: string, hour: number, home: string, away: string, s: [number, number], st: string, extra: Partial<SummaryEntry>): SummaryEntry {
  return { id, dv: 'dv_a', r: 1, no: null, k: taipeiMs(2027, 1, 9, hour, 0), v: '河濱一號場', h: { id: `en_${id}h`, n: home }, a: { id: `en_${id}a`, n: away }, s, st, wo: null, ...extra };
}
const ENTRIES: SummaryEntry[] = [
  entry('m1', 8, '藍鯨隊', '海風隊', [2, 1], 'confirmed', { lv: [{ p: 'youtube', id: YT[0]! }], hn: 4 }),
  entry('m2', 9, '雷霆隊', '山貓隊', [1, 1], 'live', { lv: [{ p: 'youtube', id: YT[0]!, c: 3 }, { p: 'discord', id: 'demo-cup', c: 2 }, { p: 'xbotgo', id: 't16k6j' }], hn: 1 }),
  entry('m3', 10, '銀河隊', '一二三四五六七示範隊', [0, 0], 'scheduled', { lv: [{ p: 'youtube', id: YT[0]!, c: 10 }] }),
  entry('m4', 11, '火鳥隊', '北風隊', [0, 0], 'scheduled', {}),
];

const read = async (): Promise<MatchVideos> => {
  if (screenName === 'fail') throw new Error('offline');
  return { live: LIVES, hl: HL };
};

function Board() {
  const ct = ctOrKey(useCompetitionsT());
  const groups = groupSchedule(ENTRIES, taipeiMs(2027, 1, 9, 9, 20), scheduleLabels(ct));
  return <MatchSchedule ct={ct} groups={groups} standings={[]} crests={[]} readMatch={read} />;
}

function Edit({ kind }: { kind: 'hl' | 'live' }) {
  const ct = ctOrKey(useCompetitionsT());
  const hl = kind === 'hl';
  return (
    <>
      <Board />
      <LiveLinkSheet
        ct={ct}
        kind={kind}
        vsText={hl ? '藍鯨隊　vs　海風隊' : '雷霆隊　vs　山貓隊'}
        initial={hl ? HL.slice(0, 3).map((x) => ({ p: 'youtube', ...x })) : [LIVES[0]!, LIVES[1]!, { p: 'discord', id: 'demo-cup' }]}
        onClose={() => {}}
        onSave={() => {}}
      />
    </>
  );
}

function hostEnded() {
  const env = screenEnv('real-host-matches');
  const competition = env.bundle!.competition!;
  return { ...env, bundle: { ...env.bundle!, competition: { ...competition, endedAt: env.now!, endedBy: 'host' as const } }, matches: env.matches as MatchDoc[] };
}

function pageEnv() {
  const base = liveMatchEnv('live');
  const ports = base.audience!;
  return {
    ...base,
    audience: {
      ...ports,
      watchMatch: ((input, onMatch) => ports.watchMatch(input, (r) => onMatch(r.kind === 'ok' ? { kind: 'ok', match: { ...r.match, live: LIVES, hl: HL } } : r))) as typeof ports.watchMatch,
    },
  };
}

const click = (selector: string, nth = 0): void => {
  document.querySelectorAll<HTMLButtonElement>(selector)[nth]?.click();
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function start(): Promise<void> {
  await setLocale('zh-TW');
  await loadCompetitionsDict('zh-TW');
  const body = screenName === 'host' || screenName === 'host-ended'
    ? <CpEnvProvider value={screenName === 'host' ? screenEnv('real-host-matches') : hostEnded()}><HostMatchesPage /></CpEnvProvider>
    : screenName === 'page' ? <CpEnvProvider value={pageEnv()}><LiveMatchPage /></CpEnvProvider>
      : screenName === 'hl' || screenName === 'live' ? <Edit kind={screenName} />
        : <Board />;
  render(
    <LocationProvider><div class="app-shell ui-app-shell"><main class="app-main cps-root">{body}</main></div></LocationProvider>,
    document.getElementById('app')!,
  );
  await wait(200);
  if (screenName === 'lives' || screenName === 'fail') click('.lvl-chip[aria-label*="YouTube"]', 1);
  if (screenName === 'single') click('.lvl-chip[aria-label*="YouTube"]', 0);
  if (screenName === 'discord') click('.lvl-chip[aria-label*="Discord"]');
  if (screenName === 'play') click('.lvl-hl');
  if (screenName.startsWith('host')) click('.cph-mmore button');
  await wait(400);
  (window as unknown as { __CPS_READY?: boolean }).__CPS_READY = true;
}
void start();
