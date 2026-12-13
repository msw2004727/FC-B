// 場次直播連結預覽（站長 12-09）。只畫真元件與假資料，不連 Firestore。
// ?screen=board|yt|yt-video|dc|xb|host|host-two|host-three|page|page-yt|menu  ?theme=light|dark  ?yt=<影片 ID>  ?xb=<XbotGo 代碼>
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { LocationProvider } from 'preact-iso';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/ui/app-shell.css';
import { setLocale } from '@/i18n/i18n';
import { groupSchedule } from '@/features/competitions/data/schedule-present';
import type { SummaryEntry } from '@/features/competitions/data/types';
import { taipeiMs } from '@/features/competitions/format';
import { ctOrKey, loadCompetitionsDict, useCompetitionsT } from '@/features/competitions/i18n';
import { MatchSchedule, scheduleLabels } from '@/features/competitions/ui/schedule-board';
import { LiveLinkSheet } from '@/features/competitions/live-link/LiveLinkSheet';
import { CpEnvProvider } from '@/features/competitions/env';
import LiveMatchPage from '@/features/competitions/pages/LiveMatchPage';
import HostMatchesPage from '@/features/competitions/pages/HostMatchesPage';
import { screenEnv } from '@/features/competitions/testing/screen-fixtures';
import { liveMatchEnv } from '@/features/competitions/testing/p3-public-fixtures';
import type { LiveLink } from '@/features/competitions/live-link/platforms';

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') || 'board';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const YT_LIVE = params.get('yt') || '4t4AQ15yj1M';
document.documentElement.setAttribute('data-theme', theme);

const NOW = taipeiMs(2027, 1, 9, 9, 20);
function entry(id: string, h: number, m: number, home: string, away: string, s: [number, number], st: string): SummaryEntry {
  return { id, dv: 'dv_a', r: 1, no: null, k: taipeiMs(2027, 1, 9, h, m), v: '河濱一號場', h: { id: `en_${id}h`, n: home }, a: { id: `en_${id}a`, n: away }, s, st, wo: null };
}
const ENTRIES: SummaryEntry[] = [
  entry('m1', 8, 0, '藍鯨隊', '海風隊', [2, 1], 'confirmed'),
  entry('m2', 9, 0, '雷霆隊', '山貓隊', [1, 1], 'live'),
  entry('m3', 10, 0, '銀河隊', '一二三四五六七示範隊', [0, 0], 'scheduled'),
  entry('m4', 11, 0, '火鳥隊', '北風隊', [0, 0], 'scheduled'),
];
const LINKS: Record<string, LiveLink[]> = {
  m1: [{ p: 'youtube', id: 'aqz-KE-bpKQ' }],
  m2: [{ p: 'youtube', id: YT_LIVE }, { p: 'discord', id: 'demo-cup' }, { p: 'xbotgo', id: params.get('xb') || 't16k6j' }],
  m3: [{ p: 'discord', id: 'demo-cup' }],
};

function Board() {
  const ct = ctOrKey(useCompetitionsT());
  const groups = groupSchedule(ENTRIES, NOW, scheduleLabels(ct)).map((g) => ({
    ...g,
    days: g.days.map((d) => ({ ...d, matches: d.matches.map((mt) => ({ ...mt, liveLinks: LINKS[mt.id] ?? [] })) })),
  }));
  return <MatchSchedule ct={ct} groups={groups} standings={[]} crests={[]} />;
}

const INIT: Record<string, LiveLink[]> = {
  host: [{ p: 'youtube', id: '4t4AQ15yj1M' }],
  'host-two': [{ p: 'youtube', id: '4t4AQ15yj1M' }, { p: 'discord', id: 'demo-cup' }],
  'host-three': [{ p: 'youtube', id: '4t4AQ15yj1M' }, { p: 'discord', id: 'demo-cup' }, { p: 'xbotgo', id: 't16k6j' }],
};
function Host() {
  const ct = ctOrKey(useCompetitionsT());
  const [saved, setSaved] = useState<string>('');
  return (
    <>
      <Board />
      <LiveLinkSheet
        ct={ct}
        vsText="雷霆隊　vs　山貓隊"
        initial={INIT[screenName] ?? []}
        onClose={() => {}}
        onSave={(urls) => setSaved(JSON.stringify(urls))}
      />
      <pre id="saved" style="display:none">{saved}</pre>
    </>
  );
}

function pageEnv() {
  const base = liveMatchEnv('live');
  const ports = base.audience!;
  return {
    ...base,
    audience: {
      ...ports,
      watchMatch: ((input, onMatch) => ports.watchMatch(input, (r) => onMatch(r.kind === 'ok' ? { kind: 'ok', match: { ...r.match, live: LINKS.m2 } } : r))) as typeof ports.watchMatch,
    },
  };
}

function clickChip(label: string, nth = 0): void {
  const btns = [...document.querySelectorAll<HTMLButtonElement>('.lvl-chip')].filter((b) => b.getAttribute('aria-label')?.includes(label));
  btns[nth]?.click();
}

async function start(): Promise<void> {
  const root = document.getElementById('app');
  const win = window as unknown as { __CPS_READY?: boolean; __CPS_ERROR?: string };
  if (!root) return;
  try {
    await setLocale('zh-TW');
    await loadCompetitionsDict('zh-TW');
    const body = screenName === 'menu' ? <CpEnvProvider value={screenEnv('real-host-matches')}><HostMatchesPage /></CpEnvProvider>
      : screenName.startsWith('host') ? <Host />
      : screenName.startsWith('page') ? <CpEnvProvider value={pageEnv()}><LiveMatchPage /></CpEnvProvider>
        : <Board />;
    render(
      <LocationProvider>
        <div class="app-shell ui-app-shell"><main class="app-main">{body}</main></div>
      </LocationProvider>,
      root,
    );
    await new Promise((r) => setTimeout(r, 50));
    if (screenName === 'yt') clickChip('YouTube', 1);
    if (screenName === 'yt-video') clickChip('YouTube', 0);
    if (screenName === 'dc') clickChip('Discord', 1);
    if (screenName === 'xb') clickChip('XbotGo', 0);
    if (screenName === 'page-yt') { await new Promise((r) => setTimeout(r, 300)); clickChip('YouTube', 0); }
    win.__CPS_READY = true;
  } catch (err) {
    win.__CPS_ERROR = err instanceof Error ? err.message : String(err);
  }
}
void start();
