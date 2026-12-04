// 站長賽事回饋第 1、4、6、9 項截圖：正式頁面＋記憶體假資料。不連 Firestore、不呼叫 Functions（動作全是假的）。
// ?screen= ?theme=light|dark。畫完設 window.__CPS_READY。只供本機截圖，不進正式 build。
import { render } from 'preact';
import type { ComponentChildren } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/styles/category-tokens.css';
import '@/ui/app-shell.css';
import './cp-step3-real-harness.css';
import { setLocale } from '@/i18n/i18n';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { ToastHost } from '@/ui/ToastHost';
import type { CpInjectedEnv } from '@/features/competitions/env';
import { CpEnvProvider } from '@/features/competitions/env';
import { loadCompetitionsDict } from '@/features/competitions/i18n';
import { adminActor, coHostActor, hostActor, idleActions, memberActor, screenEnv } from '@/features/competitions/testing/screen-fixtures';
import { detailLiveEnv } from '@/features/competitions/testing/p3-public-fixtures';
import CompetitionDetailPage from '@/features/competitions/pages/CompetitionDetailPage';

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') || 'stand';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);

/** 個人主辦的主辦本人（看得到刪除賽事）。 */
function asHost(env: CpInjectedEnv): CpInjectedEnv {
  const b = env.bundle;
  if (!b?.competition) return env;
  return { ...env, actor: hostActor, bundle: { ...b, staff: { uid: 'uid_host', roles: ['host'] }, competition: { ...b.competition, hostType: 'personal', hostTeamId: null, feeNote: null } } };
}

/** 個人主辦的共同主辦（看得到主辦卡，看不到刪除賽事）。 */
function asCoHost(env: CpInjectedEnv): CpInjectedEnv {
  const b = env.bundle;
  if (!b?.competition) return env;
  return { ...env, actor: coHostActor, bundle: { ...b, staff: { uid: 'uid_co', roles: ['coHost'] }, competition: { ...b.competition, hostType: 'personal', hostTeamId: null, feeNote: null } } };
}

function asAdmin(env: CpInjectedEnv, hidden = false): CpInjectedEnv {
  const b = env.bundle;
  const actions = { ...idleActions(), moderate: async () => ({}) };
  const out = { ...env, actor: adminActor, actions };
  if (!hidden || !b?.competition) return out;
  return { ...out, bundle: { ...b, competition: { ...b.competition, hidden: true, hiddenReason: '冒用名義' } } };
}

/** 同一畫面的參賽隊伍卡、賽程、積分榜、射手榜用同一組 5 隊（顧問：隊數與隊名要對得上）。 */
const TEAMS: [string, string][] = [['en_h', '海風隊'], ['en_b', '銀河隊'], ['en_c', '雷霆隊'], ['en_d', '青鳥隊'], ['en_e', '赤焰隊']];
const SIDE_MAP: Record<string, { id: string; n: string }> = {
  en_a: { id: 'en_e', n: '赤焰隊' },
  en_f: { id: 'en_h', n: '海風隊' },
  en_g: { id: 'en_d', n: '青鳥隊' },
};
const PLAYERS = ['劉冠廷', '陳柏宇', '黃信翰', '張家豪', '林志明', '王建民', '李承恩', '吳宗翰', '蔡佳穎', '許書豪'];
const ALIGNED_STATS = {
  stalled: false,
  stalledMt: null,
  players: PLAYERS.map((n, i) => ({ plId: `pl_${i}`, n, e: TEAMS[i % TEAMS.length]![0], g: [7, 5, 5, 4, 3, 2, 2, 1, 1, 0][i]!, y: i % 3 === 0 ? 1 : 0, r: 0 })),
};

/** live＝進行中首屏不讀組別（divisions 空），照正式資料形狀。 */
function aligned(env: CpInjectedEnv, live = false): CpInjectedEnv {
  const b = env.bundle;
  if (!b) return env;
  const entries = TEAMS.map(([id, name], i) => ({ ...b.entries[0]!, id, teamId: id, name, dvId: 'dv_adult', status: 'approved' as const, rosterCount: 8 + (i % 3), rosterConfirmed: true, teamLogo: null }));
  const side = (x: { id: string; n: string }) => SIDE_MAP[x.id] ?? x;
  return {
    ...env,
    bundle: {
      ...b,
      entries,
      divisions: live ? [] : b.divisions.map((d) => (d.dvId === 'dv_adult' ? { ...d, approvedCount: 5, entryCount: 5 } : { ...d, approvedCount: 0, entryCount: 0 })),
    },
    schedule: env.schedule ? { ...env.schedule, summary: env.schedule.summary.map((row) => ({ ...row, h: side(row.h), a: side(row.a) })) } : env.schedule,
  };
}

const SCREENS: Record<string, () => CpInjectedEnv> = {
  // 第 1 項：寬版積分榜、射手榜
  stand: () => aligned(screenEnv('real-live-stand'), true),
  scorers: () => aligned(detailLiveEnv({ stats: ALIGNED_STATS }), true),
  // 第 4 項：右上「⋮」三種身分、頁面最下方、各確認框
  'admin-menu': () => asAdmin(screenEnv('real-recruit')),
  'admin-hidden-menu': () => asAdmin(screenEnv('real-recruit'), true),
  'host-menu': () => asHost(screenEnv('real-recruit')),
  'member-menu': () => ({ ...screenEnv('real-recruit'), actor: memberActor }),
  'admin-bottom': () => asAdmin(screenEnv('real-recruit')),
  'admin-reports': () => asAdmin(screenEnv('real-recruit')),
  'admin-hide': () => asAdmin(screenEnv('real-recruit')),
  'admin-restore': () => asAdmin(screenEnv('real-recruit'), true),
  'host-delete': () => asHost(screenEnv('real-recruit')),
  'member-report': () => ({ ...screenEnv('real-recruit'), actor: memberActor }),
  // 第 9 項：主辦專用卡（主辦、共同主辦）
  'host-card': () => asHost(screenEnv('real-recruit')),
  'cohost-card': () => asCoHost(screenEnv('real-recruit')),
  // 站長 11-30 第 2 項預覽：主辦看進行中（主辦專用卡＋公告＋參賽隊伍展開＋全部賽程鈕）
  'host-live': () => asHost(aligned(screenEnv('real-live'), true)),
  // 第 6 項：預熱未排、預熱已排、多組別、進行中（已排、首屏無組別）收合與展開、已結束
  'warm-empty': () => aligned(screenEnv('real-warm-no-schedule')),
  'warm-sched': () => aligned(screenEnv('real-warm')),
  'warm-multi': () => screenEnv('real-warm-no-schedule'),
  'live-sched': () => aligned(screenEnv('real-live'), true),
  'live-open': () => aligned(screenEnv('real-live'), true),
  done: () => screenEnv('real-done'),
};

function Screen(): ComponentChildren {
  const def = SCREENS[screenName];
  if (!def) throw new Error(`沒有這個 screen：${screenName}`);
  return (
    <CpEnvProvider value={def()}>
      <CompetitionDetailPage />
    </CpEnvProvider>
  );
}

function hasText(text: string): boolean {
  return (document.body.textContent ?? '').includes(text);
}

function buttonNamed(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((node) => (node.textContent ?? '').replace(/\s+/g, ' ').trim() === name);
}

async function until(label: string, ready: () => boolean): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 5000) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`畫面未出現：${label}`);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function openMenu(): Promise<void> {
  await until('⋮', () => !!document.querySelector('.cps-iconbtn[aria-label="更多"]'));
  document.querySelector<HTMLButtonElement>('.cps-iconbtn[aria-label="更多"]')?.click();
  await until('選單', () => !!document.querySelector('.cps-menu'));
  // 點開時焦點落在第一列；截圖不要焦點框
  (document.activeElement as HTMLElement | null)?.blur();
}

async function pick(name: string): Promise<void> {
  await openMenu();
  const item = [...document.querySelectorAll<HTMLButtonElement>('.cps-menu [role="menuitem"]')].find((node) => node.textContent === name);
  if (!item) throw new Error(`選單沒有：${name}`);
  item.click();
}

const OPEN: Record<string, () => Promise<void>> = {
  stand: async () => {
    await until('積分分頁', () => !!buttonNamed('積分'));
    buttonNamed('積分')?.click();
    await until('積分表', () => !!document.querySelector('[role="tabpanel"]:not([hidden]) .cp3-st'));
  },
  scorers: async () => {
    await until('射手榜入口', () => !!buttonNamed('射手榜'));
    buttonNamed('射手榜')?.click();
    await until('射手榜展開', () => !!document.querySelector('.cp-scb table'));
  },
  'admin-menu': openMenu,
  'admin-hidden-menu': openMenu,
  'host-menu': openMenu,
  'member-menu': openMenu,
  'admin-bottom': () => until('頁面', () => hasText('報名期間')),
  'admin-reports': async () => {
    await pick('檢舉紀錄');
    await until('紀錄', () => !!document.querySelector('[data-reports]') && !hasText('讀取中'));
    (document.activeElement as HTMLElement | null)?.blur();
    await wait(300);
  },
  'admin-hide': async () => {
    await pick('下架');
    await until('下架對話框', () => hasText('下架賽事'));
    await wait(400);
  },
  'admin-restore': async () => {
    await pick('恢復顯示');
    await until('確認框', () => !!document.querySelector('.app-confirm-overlay.open'));
    await wait(400);
  },
  'host-delete': async () => {
    await pick('刪除賽事');
    await until('確認框', () => hasText('我了解刪除後無法復原'));
    await wait(900);
  },
  'member-report': async () => {
    await pick('檢舉');
    await until('檢舉表單', () => !!document.querySelector('[role="dialog"]'));
    await wait(400);
  },
  'host-card': () => until('主辦專用', () => hasText('主辦專用')),
  'cohost-card': () => until('主辦專用', () => hasText('主辦專用')),
  'host-live': async () => {
    await until('進行中', () => hasText('主辦專用') && hasText('參賽隊伍') && hasText('14:30'));
    [...document.querySelectorAll<HTMLButtonElement>('button.cp3-fold')].find((node) => (node.textContent ?? '').startsWith('參賽隊伍'))?.click();
    await until('隊伍列', () => !!document.querySelector('[data-teams]'));
    (document.activeElement as HTMLElement | null)?.blur();
  },
  'warm-empty': () => until('預熱', () => hasText('參賽隊伍')),
  'warm-sched': () => until('預熱', () => hasText('參賽隊伍')),
  'warm-multi': () => until('預熱', () => hasText('參賽隊伍')),
  'live-sched': () => until('進行中', () => hasText('參賽隊伍') && hasText('14:30')),
  'live-open': async () => {
    await until('進行中', () => hasText('參賽隊伍') && hasText('14:30'));
    [...document.querySelectorAll<HTMLButtonElement>('button.cp3-fold')].find((node) => (node.textContent ?? '').startsWith('參賽隊伍'))?.click();
    await until('隊伍列', () => !!document.querySelector('[data-teams]'));
    (document.activeElement as HTMLElement | null)?.blur();
  },
  done: () => until('已結束', () => hasText('已結束')),
};

void start();

async function start(): Promise<void> {
  const win = window as unknown as { __CPS_READY?: boolean; __CPS_ERROR?: string };
  try {
    await setLocale('zh-TW');
    await loadCompetitionsDict('zh-TW');
    const root = document.getElementById('app');
    if (!root) return;
    render(
      <LocationProvider>
        <div class="app-shell ui-app-shell">
          <main class="app-main"><Screen /></main>
        </div>
        <ToastHost />
        <AppConfirmHost />
      </LocationProvider>,
      root,
    );
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    await OPEN[screenName]?.();
    win.__CPS_READY = true;
  } catch (err) {
    win.__CPS_ERROR = err instanceof Error ? err.message : String(err);
  }
}
