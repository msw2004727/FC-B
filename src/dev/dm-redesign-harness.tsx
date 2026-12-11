// 私訊改版截圖台（只給本機截圖，不參與正式 build）。正式元件＋記憶體假資料，不連 Firestore、不呼叫 Functions、不登入。
// ?scene=dialog｜inbox｜dock｜chat｜group｜menu｜scroll  ?graph=full|empty  ?theme=light|dark
// 第二版起：頁面外框用正式的 TopBar／BottomNav，表情與群組用 pm-chat-memory 記憶體假實作。
// 改前（基底）沒有新模組時，用 import.meta.glob 取不到就略過，同一份檔案兩邊都能跑。畫完設 window.__CPS_READY。
import { render } from 'preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-body-state.css';
import '../styles/legacy-line-height.css';
import '@/styles/legacy/message.css';
import '@/ui/app-shell.css';
import { registerFeatures } from '@/core/feature-registry';
import { ALL_FEATURES } from '@/features.config';
import { setLocale } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { ToastHost } from '@/ui/ToastHost';
import { TopBar } from '@/ui/TopBar';
import { BottomNav } from '@/ui/BottomNav';
import { SideDrawer } from '@/ui/SideDrawer';
import InboxPage from '@/features/inbox/pages/InboxPage';
import { PmDialogHost } from '@/features/inbox/components/PmDialogHost';
import { openPmDialog } from '@/features/inbox/components/pm-dialog-store';
import { setInboxBadgeCounts } from '@/features/inbox/data/inbox-badge';

import { DB, seed } from './friends-harness/store';
import { ME, P } from './dm-redesign-fakes/data';
import * as fakeData from './dm-redesign-fakes/data';

type Mod = Record<string, unknown>;
const dockMods = import.meta.glob<Mod>('../features/inbox/dock/DmDock.tsx');
const outboxMods = import.meta.glob<Mod>('../features/inbox/data/pm-outbox.ts');
const chatApiMods = import.meta.glob<Mod>('../features/inbox/data/pm-chat-api.ts');
const chatMemMods = import.meta.glob<Mod>('../features/inbox/data/pm-chat-memory.ts');
const groupStoreMods = import.meta.glob<Mod>('../features/inbox/components/pm-group-store.ts');

const params = new URLSearchParams(location.search);
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);
const scene = params.get('scene') || 'dialog';
seed(params.get('graph') === 'empty' ? 'empty' : 'full');
// 第三版：多幾種身分，看名單卡片色調與身分標籤（store 原本有 coach／captain／venue_owner）。
const setRole = (uid: string, role: string): void => {
  const doc = DB[`users/${uid}`];
  if (doc) doc.role = role;
};
setRole(P.betty, 'admin');
setRole(P.ann, 'captain');
setRole(P.lee, 'super_admin');

const USER = { uid: ME, displayName: '我自己', pictureUrl: null } as never;
const DIRECTORY: Record<string, { name: string; role?: string }> = {
  [ME]: { name: '我自己' }, [P.ming]: { name: '阿明' }, [P.betty]: { name: 'Betty Chen', role: 'admin' }, [P.mei]: { name: '小美' },
  [P.coach]: { name: '陳教練', role: 'coach' }, [P.hank]: { name: '黃志豪', role: 'captain' },
  [P.longName]: { name: '羽球打到天亮的阿哲同學' }, [P.ann]: { name: '安安', role: 'captain' }, [P.joe]: { name: '周杰' },
  [P.lee]: { name: '李大華', role: 'super_admin' }, [P.yuki]: { name: 'Yuki' },
};

void start();

async function start(): Promise<void> {
  const win = window as unknown as { __CPS_READY?: boolean; __CPS_ERROR?: string; __DM_PLAN?: string[]; __HAS_NEW?: boolean };
  try {
    registerFeatures(ALL_FEATURES);
    await setLocale((params.get('lang') || 'zh-TW') as Locale);
    const dockLoader = Object.values(dockMods)[0];
    const outboxLoader = Object.values(outboxMods)[0];
    win.__HAS_NEW = Boolean(dockLoader && outboxLoader);
    const Dock = dockLoader ? ((await dockLoader()).DmDock as ComponentType<{ uid: string }>) : null;
    const apiLoader = Object.values(chatApiMods)[0];
    const memLoader = Object.values(chatMemMods)[0];
    if (apiLoader && memLoader) {
      const apiMod = await apiLoader();
      const memMod = await memLoader();
      const create = memMod.createMemoryPmChatApi as (o: unknown) => unknown;
      const groups = (fakeData as unknown as { GROUP_SEEDS?: unknown[] }).GROUP_SEEDS ?? [];
      // ?slow=1：模擬後端慢（建群／加人／退出等 60 秒、群組訊息延後），截轉圈畫面用。
      const slow = params.get('slow') === '1';
      const api = create({ me: ME, directory: DIRECTORY, groups, latencyMs: slow ? 60000 : 300 }) as Record<string, unknown>;
      if (slow) {
        const sub = api.subscribeGroupMessages as (...a: unknown[]) => () => void;
        api.subscribeGroupMessages = (...a: unknown[]) => {
          let off: (() => void) | null = null;
          const t = setTimeout(() => { off = sub(...a); }, 60000);
          return () => { clearTimeout(t); off?.(); };
        };
      }
      (apiMod.setPmChatApi as (a: unknown) => void)(api);
    }
    setInboxBadgeCounts({ inboxUnread: 0, pmUnread: 0 });
    const withChrome = scene !== 'dialog' && scene !== 'inbox';

    const root = document.getElementById('app');
    if (!root) return;
    render(
      <LocationProvider>
        <div class="app-shell ui-app-shell">
          {withChrome && <TopBar onMenuClick={() => undefined} drawerOpen={scene === 'menu'} user={USER} />}
          <main class="app-main">
            <div class="legacy-ui"><InboxPage /></div>
            {scene === 'scroll' && <div style={{ height: '1400px' }} aria-hidden="true" />}
          </main>
          {withChrome && <BottomNav user={USER} />}
        </div>
        {scene === 'menu' && <SideDrawer open onClose={() => undefined} user={USER} />}
        {withChrome && Dock ? <Dock uid={ME} /> : null}
        <PmDialogHost />
        <ToastHost />
        <AppConfirmHost />
      </LocationProvider>,
      root,
    );

    if (scene === 'dialog' || scene === 'chat') {
      const peer = scene === 'chat' ? P.mei : P.ming;
      // ?slow=1 截「訊息載入中...」：不預置傳送中訊息（有本機待送訊息時清單不是空的，本來就不顯示載入中）。
      if (outboxLoader && params.get('slow') !== '1') {
        const outbox = await outboxLoader();
        const enqueue = outbox.enqueuePm as (o: string, p: string, b: string, base: string[]) => void;
        win.__DM_PLAN = ['fail-rate', 'hang'];
        const ids = scene === 'chat' ? ['mm1', 'mm2', 'mm3', 'mm4', 'mm5'] : ['pm1', 'pm2', 'pm3', 'pm4', 'pm5', 'pm6', 'pm7'];
        if (scene === 'chat') {
          enqueue(ME, peer, '下週六要不要一起打？', ids);
          enqueue(ME, peer, '我可以帶球', ids);
        } else {
          enqueue(ME, peer, '晚上要不要一起吃飯？', ids);
          enqueue(ME, peer, '我七點到', ids);
        }
      }
      openPmDialog(scene === 'chat' ? { uid: P.mei, name: '小美' } : { uid: P.ming, name: '阿明' });
    }
    if (scene === 'group') {
      const storeLoader = Object.values(groupStoreMods)[0];
      if (storeLoader) {
        const store = await storeLoader();
        (store.openPmGroupDialog as (t: unknown) => void)({ groupId: 'pmg_sat', name: '週六羽球固定團' });
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    win.__CPS_READY = true;
  } catch (err) {
    win.__CPS_ERROR = err instanceof Error ? err.message : String(err);
  }
}
