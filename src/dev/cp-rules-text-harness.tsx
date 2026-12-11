// 賽事規則頁「補充規則」預覽。渲染正式規則頁，資料是記憶體假資料，不連 Firestore、不呼叫 Functions。
// ?screen=view|host|edit|empty|flow|flowview 與 ?theme=light|dark；flow／flowview 是代測用：寫入存在 localStorage，主辦存檔後換觀眾重開可讀到同一份。
// ?frame=1 包正式 App 的內容容器（1280 寬用）。截圖腳本等 window.__CPS_READY。
import { render } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import './cp-step2-harness.css';
import '@/ui/app-shell.css';
import { setLocale } from '@/i18n/i18n';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { ToastHost } from '@/ui/ToastHost';
import { checkRichDoc, type RichDoc } from '@/ui/rich-text';
import { CpCallError } from '@/features/competitions/data/cp-callables';
import { CpEnvProvider, type CpInjectedEnv } from '@/features/competitions/env';
import type { DivisionDoc, RulesTextDoc } from '@/features/competitions/data/types';
import { createFakeCpRepo } from '@/features/competitions/testing/fake-cp-repo';
import { competition, hostActor, idleActions, memberActor, NOW } from '@/features/competitions/testing/screen-fixtures';
import CompetitionRulesPage from '@/features/competitions/pages/CompetitionRulesPage';
import '@/features/competitions/step4b/step4b.css';

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') ?? 'view';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const framed = params.get('frame') === '1';
document.documentElement.setAttribute('data-theme', theme);

const DOC: RichDoc = { v: 1, blocks: [
  { k: 'h', s: [{ t: '報到與裝備' }] },
  { k: 'li', s: [{ t: '每場開賽前 ' }, { t: '30 分鐘', b: 1, c: 'red' }, { t: ' 到服務台報到，逾時依棄權規則處理。' }] },
  { k: 'li', s: [{ t: '球員一律穿' }, { t: '護脛', b: 1 }, { t: '，同隊球衣顏色一致；' }, { t: '鞋釘限 TF 碎釘', bg: 'orange' }, { t: '。' }] },
  { k: 'li', s: [{ t: '場地位置見 ' }, { t: '場地地圖', href: 'https://maps.google.com/?q=park' }, { t: '。' }] },
  { k: 'h', s: [{ t: '主辦與協辦' }] },
  { k: 'p', s: [{ t: '本屆由 ' }, { club: 'tm_blue', name: '藍鯨足球俱樂部' }, { t: ' 主辦、' }, { club: 'tm_sea', name: '海風 FC' }, { t: ' 協辦。' }] },
  { k: 'p', s: [{ t: '雨天備案於比賽前一天 21:00 公告。', sz: 's', c: 'muted' }] },
] };

const TEXT: RulesTextDoc = {
  doc: DOC,
  files: [
    { id: 'pf_aaaaaaaaaaaaaaaaaaaa', name: '2027 春季盃競賽規程.pdf', size: 1887436, at: NOW, bucket: 'bk' },
    { id: 'pf_bbbbbbbbbbbbbbbbbbbb', name: '場地配置圖與停車說明.pdf', size: 655360, at: NOW, bucket: 'bk' },
  ],
  rev: 3,
  updatedAt: NOW,
};

const DIVISION: DivisionDoc = {
  dvId: 'dv_open', name: '公開組', playersOnField: 5, maxTeams: 8, rosterMin: 7, rosterMax: 12, minAge: null, maxAge: null,
  requireRealName: false, allowDupJersey: false, feePerTeam: 0, entryCount: 0, approvedCount: 0, order: 0, ranking: null,
};

const FLOW_KEY = 'cp-rules-text-flow';
function flowLoad(): RulesTextDoc | null {
  const raw = localStorage.getItem(FLOW_KEY);
  return raw ? (JSON.parse(raw) as RulesTextDoc) : null;
}
function flowSave(next: RulesTextDoc | null): void {
  if (next) localStorage.setItem(FLOW_KEY, JSON.stringify(next));
  else localStorage.removeItem(FLOW_KEY);
}

// 代測：狀態放 localStorage；寫入照後端檢查文件格式與 rev，PDF 上傳只記檔名與大小。
function flowEnv(): CpInjectedEnv {
  const cur = flowLoad();
  const repo = createFakeCpRepo({
    competitions: [competition({ id: 'cup', rulesTextAt: cur ? NOW : null })],
    divisions: { cup: [DIVISION] },
    staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
  });
  repo.getRulesText = async () => flowLoad();
  const revOf = () => flowLoad()?.rev ?? 0;
  const actions = {
    ...idleActions(),
    setRulesText: async ({ doc, expectedRev }: { doc: RichDoc | null; expectedRev: number }) => {
      if (expectedRev !== revOf()) throw new CpCallError('REV_CONFLICT', { rev: revOf() });
      const now = flowLoad();
      let clean: RichDoc | null = null;
      if (doc) {
        const checked = checkRichDoc(doc);
        if (!checked.ok) throw new CpCallError(checked.issue.reason, { field: checked.issue.field });
        clean = checked.doc;
      }
      const rev = revOf() + 1;
      flowSave({ doc: clean, files: now?.files ?? [], rev, updatedAt: Date.now() });
      (window as unknown as { __FLOW_LAST?: unknown }).__FLOW_LAST = clean;
      return { rev };
    },
    addRulesFile: async ({ name, expectedRev, bucket }: { name: string; expectedRev: number; bucket: string }) => {
      if (expectedRev !== revOf()) throw new CpCallError('REV_CONFLICT', { rev: revOf() });
      const now = flowLoad();
      const file = { id: `pf_${String(Date.now()).padStart(20, '0').slice(-20)}`, name, size: (window as unknown as { __FLOW_SIZE?: number }).__FLOW_SIZE ?? 1, at: Date.now() };
      const rev = revOf() + 1;
      flowSave({ doc: now?.doc ?? null, files: [...(now?.files ?? []), { ...file, bucket }], rev, updatedAt: Date.now() });
      return { rev, file };
    },
    removeRulesFile: async ({ fileId, expectedRev }: { fileId: string; expectedRev: number }) => {
      if (expectedRev !== revOf()) throw new CpCallError('REV_CONFLICT', { rev: revOf() });
      const now = flowLoad();
      const rev = revOf() + 1;
      flowSave({ doc: now?.doc ?? null, files: (now?.files ?? []).filter((f) => f.id !== fileId), rev, updatedAt: Date.now() });
      return { rev };
    },
  } as unknown as CpInjectedEnv['actions'];
  return {
    actor: screenName === 'flowview' ? memberActor : hostActor,
    repo,
    actions,
    route: { cid: 'cup' },
    now: NOW,
    clubSearch: async (q) => [{ id: 'tm_blue', name: '藍鯨足球俱樂部' }, { id: 'tm_sea', name: '海風 FC' }].filter((c) => c.name.includes(q)),
    rulesPdfUpload: async (_uid, file, onProgress) => {
      (window as unknown as { __FLOW_SIZE?: number }).__FLOW_SIZE = file.size;
      onProgress(50);
      await new Promise((r) => setTimeout(r, 100));
      onProgress(100);
      return { bucket: 'demo-bucket', tmpPath: 'uploads/pdf/uid_host/AAAAAAAAAAAAAAAAAAAA.pdf' };
    },
  };
}

function envOf(): CpInjectedEnv {
  if (screenName === 'flow' || screenName === 'flowview') return flowEnv();
  const empty = screenName === 'empty';
  const repo = createFakeCpRepo({
    competitions: [competition({ id: 'cup', rulesTextAt: empty ? null : NOW })],
    divisions: { cup: [DIVISION] },
    staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
    rulesTexts: empty ? {} : { cup: TEXT },
  });
  return {
    actor: screenName === 'view' ? memberActor : hostActor,
    repo,
    actions: idleActions(),
    route: { cid: 'cup' },
    now: NOW,
    clubSearch: async (q) => [{ id: 'tm_blue', name: '藍鯨足球俱樂部' }].filter((c) => c.name.includes(q)),
  };
}

async function until(label: string, check: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`等不到：${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function open(): Promise<void> {
  if (screenName === 'flow' || screenName === 'flowview') return;
  if (screenName === 'empty') {
    await until('新增鈕', () => [...document.querySelectorAll('button')].some((b) => (b.textContent ?? '').includes('新增補充規則')));
    return;
  }
  await until('補充規則卡', () => document.querySelector('[data-cp-rules-text]') != null);
  if (screenName !== 'edit') return;
  const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('編輯補充規則'));
  btn?.click();
  await until('編輯器', () => document.querySelector('[data-cp-rules-text-editor] [contenteditable]') != null);
}

void start();

async function start(): Promise<void> {
  await setLocale('zh-TW');
  const root = document.getElementById('app');
  if (!root) return;
  const env = envOf();
  render(
    <LocationProvider>
      {framed ? (
        <div class="app-shell ui-app-shell">
          <main class="app-main">
            <CpEnvProvider value={env}><CompetitionRulesPage /></CpEnvProvider>
          </main>
        </div>
      ) : (
        <CpEnvProvider value={env}><CompetitionRulesPage /></CpEnvProvider>
      )}
      <ToastHost />
      <AppConfirmHost />
    </LocationProvider>,
    root,
  );
  const win = window as unknown as { __CPS_READY: boolean; __CPS_ERROR?: string };
  try {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    await open();
    document.querySelector('[data-cp-rules-text], [data-cp-rules-text-editor]')?.scrollIntoView({ block: 'start' });
    win.__CPS_READY = true;
  } catch (err) {
    win.__CPS_ERROR = err instanceof Error ? err.message : String(err);
    win.__CPS_READY = true;
  }
}
