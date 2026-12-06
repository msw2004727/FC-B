// 退回籌備（unpublish）預覽：正式詳情頁、正式卡片清單、正式讀不到畫面＋記憶體假資料。不連 Firestore、不呼叫 Functions（動作全是假的）。
// ?screen= 與 ?theme=light|dark。畫完設 window.__CPS_READY。只給本機截圖，不參與正式 build。
import { render } from 'preact';
import type { ComponentChildren } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/styles/category-tokens.css';
import '@/ui/app-shell.css';
import '@/features/tournaments/tournaments.css';
import '@/features/tournaments/list-v2.css';
import '@/features/competitions/competitions.css';
import { setLocale } from '@/i18n/i18n';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import { ToastHost } from '@/ui/ToastHost';
import type { CompetitionDoc } from '@/features/competitions/data/types';
import type { InAppListCard } from '@/features/competitions/data/list-cards';
import { CpEnvProvider, type CpInjectedEnv, type CpPreview } from '@/features/competitions/env';
import { ctOrKey, loadCompetitionsDict, useCompetitionsT } from '@/features/competitions/i18n';
import CompetitionDetailPage from '@/features/competitions/pages/CompetitionDetailPage';
import { InAppCardList } from '@/features/competitions/components/InAppCardList';
import { CpLoadFailed } from '@/features/competitions/ui/feedback';
import { createFakeCpRepo } from '@/features/competitions/testing/fake-cp-repo';
import { adultDivision, hostActor, NOW, screenEnv, youthDivision } from '@/features/competitions/testing/screen-fixtures';

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') || 'entry-a';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);

export const UNPUBLISH_SCREENS = [
  'entry-a',
  'entry-b',
  'sheet-unchecked',
  'sheet-checked',
  'sheet-locked',
  'sheet-error',
  'progress-auto',
  'progress-continue',
  'done',
  'list',
  'scorer-gate',
] as const;

const PERSONAL: Partial<CompetitionDoc> = { name: '2027 春季社區足球聯賽', hostType: 'personal', hostTeamId: null, feeNote: null, publishedAt: NOW - 3 * 86_400_000 };

function envOf(screen: string): CpInjectedEnv {
  const base = screenEnv('real-recruit');
  const bundle = base.bundle;
  if (!bundle?.competition) throw new Error('fixture');
  const preview: CpPreview = {};
  let comp: Partial<CompetitionDoc> = {};
  let teams = [5, 3];
  if (screen === 'entry-a') preview.menuOpen = true;
  if (screen === 'entry-b') {
    preview.unpublishEntry = 'status';
    preview.statusDialog = {};
  }
  if (screen === 'sheet-unchecked') preview.unpublishDialog = { ack: false };
  if (screen === 'sheet-checked') preview.unpublishDialog = { ack: true };
  if (screen === 'sheet-error') preview.unpublishDialog = { ack: true, error: 'COMPETITION_STARTED' };
  if (screen === 'sheet-locked') {
    preview.unpublishDialog = {};
    comp = { rostersLockedAt: NOW - 3_600_000 };
  }
  if (screen === 'progress-auto' || screen === 'progress-continue') {
    comp = { status: 'draft', withdrawJob: { id: 'wj_demo', cause: 'unpublished' } };
    preview.unpublishProgress = { processed: 3, total: 8, auto: screen === 'progress-auto' };
    teams = [2, 3];
  }
  if (screen === 'done') {
    comp = { status: 'draft' };
    teams = [0, 0];
  }
  return {
    ...base,
    actor: hostActor,
    repo: createFakeCpRepo(),
    route: { cid: 'cup' },
    preview,
    bundle: {
      ...bundle,
      // 完成：頁面 afterUnpublish 會把組別報隊數與核准數都清成 0（正式重讀後也是 0）
      divisions: [adultDivision, youthDivision].map((division, i) => ({
        ...division,
        entryCount: teams[i] ?? 0,
        ...(screen === 'done' ? { approvedCount: 0 } : {}),
      })),
      staff: { uid: 'uid_host', roles: ['host'] },
      competition: { ...bundle.competition, ...PERSONAL, ...comp },
    },
  };
}

function card(cid: string, patch: Partial<InAppListCard>): InAppListCard {
  return {
    cid, name: '2027 春季社區足球聯賽', category: 'league', phase: 'recruit', date: '2027/01/09 – 01/10', venue: '新莊運動公園',
    firstMatchAt: 1, line: { kind: 'deadline', date: '12/20 23:59' }, mine: true, ended: false, statusMark: null,
    cover: '', ...patch,
  };
}

/** 主辦看到的「退回籌備」卡（暫不公開）、沒發布過的草稿卡（尚未公開，對照），記分員看到的只有名稱的卡。 */
function ListScreen(): ComponentChildren {
  const ct = ctOrKey(useCompetitionsT());
  const noop = (): void => {};
  const cards: InAppListCard[] = [
    card('c_paused', { statusMark: 'draft', paused: true }),
    card('c_draft', { name: '三重區週末五人制盃', category: 'cup', statusMark: 'draft' }),
    card('c_name', { name: '新莊冬季足球邀請賽', category: 'cup', phase: null, date: '', venue: '', firstMatchAt: null, line: null }),
  ];
  return (
    <div class="legacy-ui tournaments-root" data-d2="1">
      <section class="page active tc-page" id="page-tournaments">
        <InAppCardList cards={cards} ct={ct} status="open" onlyMine={false} showCreate={false}
          onStatus={noop} onOnlyMine={noop} onCreate={noop} onOpen={(_cid, e) => e.preventDefault()} />
      </section>
    </div>
  );
}

function ScorerGate(): ComponentChildren {
  const ct = ctOrKey(useCompetitionsT());
  return <CpLoadFailed title={ct('detailTitle')} fail="hidden" />;
}

function Screen(): ComponentChildren {
  if (screenName === 'list') return <ListScreen />;
  if (screenName === 'scorer-gate') return <ScorerGate />;
  return (
    <CpEnvProvider value={envOf(screenName)}>
      <CompetitionDetailPage />
    </CpEnvProvider>
  );
}

function hasText(text: string): boolean {
  return (document.body.textContent ?? '').includes(text);
}

async function until(label: string, ready: () => boolean): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 4000) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`畫面未出現：${label}`);
}

const OPEN: Record<string, () => Promise<void>> = {
  'entry-a': () => until('選單', () => hasText('退回籌備')),
  'entry-b': () => until('狀態框', () => hasText('退回籌備')),
  'sheet-unchecked': () => until('確認框', () => hasText('我已知悉，退回並退件所有報名')),
  'sheet-checked': () => until('確認框', () => hasText('我已知悉，退回並退件所有報名')),
  'sheet-error': () => until('錯誤', () => hasText('賽事已開始，不能再改')),
  'sheet-locked': () => until('鎖定', () => hasText('請先到報隊管理解鎖名單')),
  'progress-auto': () => until('處理中', () => hasText('已退件 3／8 隊')),
  'progress-continue': () => until('處理中', () => hasText('已退件 3／8 隊')),
  done: async () => {
    await until('詳情', () => hasText('暫不公開'));
    toast.show({ message: '已退回籌備，報名已全部退件', tone: 'success', duration: 600_000 });
    await until('提示', () => hasText('已退回籌備，報名已全部退件'));
  },
  list: () => until('卡片', () => hasText('籌備中・暫不公開')),
  'scorer-gate': () => until('不公開', () => hasText('這場賽事目前不公開')),
};

void start();

async function start(): Promise<void> {
  const win = window as unknown as { __CPS_READY?: boolean; __CPS_ERROR?: string };
  try {
    if (!(UNPUBLISH_SCREENS as readonly string[]).includes(screenName)) throw new Error(`沒有這個 screen：${screenName}`);
    await setLocale('zh-TW');
    await loadCompetitionsDict('zh-TW');
    const root = document.getElementById('app');
    if (!root) return;
    render(
      <LocationProvider>
        <div class="app-shell ui-app-shell">
          <main class="app-main">
            <Screen />
          </main>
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
