// 好友／關注截圖台（只給本機截圖，不參與正式 build）。正式元件＋記憶體假資料（store.ts），不連 Firestore、不呼叫 Functions。
// ?scene=card&peer=<P 的 key>｜profile｜profile-empty｜inbox｜inbox-off｜picker  ?theme=light|dark  ?lang=zh-TW|en|ja|ko|th|vi
// 畫完設 window.__CPS_READY。
import { render } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../../styles/legacy-vars.css';
import '../../styles/tokens.css';
import '../../styles/base.css';
import '../../styles/legacy/base.css';
import '../../styles/legacy/layout.css';
import '../../styles/legacy-body-state.css';
import '../../styles/legacy-line-height.css';
// 正式站由全域的 PmBubbleHost 載入（收件匣列表、審核鈕都靠它）。
import '@/styles/legacy/message.css';
import { registerFeatures } from '@/core/feature-registry';
import { ALL_FEATURES } from '@/features.config';
import { setLocale } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { ToastHost } from '@/ui/ToastHost';
import { LegacyUserCard } from '@/features/profile/components/legacy/LegacyUserCard';
import ProfilePage from '@/features/profile/pages/ProfilePage';
import InboxPage from '@/features/inbox/pages/InboxPage';
import { MessageComposeModal } from '@/features/inbox/admin/components/MessageComposeModal';

import { ME, P, seed } from './store';

const params = new URLSearchParams(location.search);
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);
const scene = params.get('scene') || 'card';
seed(scene === 'profile-empty' ? 'empty' : scene === 'inbox-off' ? 'open-off' : 'full');

function Scene() {
  if (scene === 'card') {
    const peer = P[(params.get('peer') || 'stranger') as keyof typeof P] ?? P.stranger;
    return (
      <div class="legacy-ui">
        <section class="page active" id="page-user-card">
          <div class="page-header"><h2 class="page-header-title">用戶資料卡片</h2></div>
          <LegacyUserCard key={peer} uid={peer} />
        </section>
      </div>
    );
  }
  if (scene === 'profile' || scene === 'profile-empty') return <div class="legacy-ui"><ProfilePage /></div>;
  if (scene === 'inbox' || scene === 'inbox-off') return <div class="legacy-ui"><InboxPage /></div>;
  if (scene === 'picker') {
    return (
      <div class="legacy-ui">
        <MessageComposeModal
          viewer={{ uid: ME, role: 'super_admin', hasPermission: () => true } as never}
          onClose={() => undefined}
          onSaved={() => undefined}
        />
      </div>
    );
  }
  return <div>unknown scene</div>;
}

void start();

async function start(): Promise<void> {
  const win = window as unknown as { __CPS_READY?: boolean; __CPS_ERROR?: string };
  try {
    registerFeatures(ALL_FEATURES);
    await setLocale((params.get('lang') || 'zh-TW') as Locale);
    const root = document.getElementById('app');
    if (!root) return;
    render(
      <LocationProvider>
        <Scene />
        <ToastHost />
        <AppConfirmHost />
      </LocationProvider>,
      root,
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    win.__CPS_READY = true;
  } catch (err) {
    win.__CPS_ERROR = err instanceof Error ? err.message : String(err);
  }
}
