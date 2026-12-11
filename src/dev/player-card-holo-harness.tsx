// 個人頁球員卡（可撥動翻面）閃卡特效預覽：正式 PlayerCard 元件＋假資料（假名、假 uid），不連 Firebase、不登入。
// ?theme=light|dark。畫完設 window.__PC_READY。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.club-hex.config.ts --port 5781 --strictPort --host 127.0.0.1
//       再開 /dev-harness/player-card-holo.html
import { render } from 'preact';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-line-height.css';
import '@/ui/app-shell.css';
import '@/features/profile/legacy/profile.css';
import '@/features/profile/legacy/profile-glass.css';
import { setLocale } from '@/i18n/i18n';
import { PlayerCard } from '@/features/profile/components/PlayerCard';
import { LegacyAvatar } from '@/features/profile/components/legacy/LegacyProfileHeader';
import { buildPlayerCardModel } from '@/features/profile/data/player-card-model';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
// 正式站由全域圖片淡入處理加 img-loaded（舊版 base.css 的 img 預設 opacity:0）；預覽頁自己補。
document.addEventListener('load', (e) => { const t = e.target; if (t instanceof HTMLImageElement) t.classList.add('img-loaded'); }, true);
try { localStorage.removeItem('toosterx:player-card-locked'); } catch { /* 隱私模式 */ }

async function start(): Promise<void> {
  await setLocale('zh-TW');
  const model = buildPlayerCardModel({
    name: '林小明',
    uid: 'fake-uid-001',
    avatarUrl: null,
    summary: null,
    teamIds: ['club-a', 'club-b'],
    role: 'captain',
    gender: '男',
    popularityStars: null,
  });
  // 假出席數字（summary 結構複雜，直接填顯示文字；數字只為畫面完整）
  Object.assign(model, { attendRate: 92, attendText: '92%', scheduledText: '26', completedText: '24', countedCount: 26, gaugeRatio: 0.92 });
  const root = document.getElementById('app');
  if (!root) return;
  render(
    <div class="app-shell ui-app-shell">
      <main class="app-main">
        <div class="legacy-ui">
          <section class="page active" id="page-profile">
            <div class="profile-header player-card-header">
              <PlayerCard
                model={model}
                popularityViews={128}
                avatar={<LegacyAvatar id="profile-avatar" url={null} name="林小明" baseClass="profile-avatar" imageContainerClass="profile-avatar profile-avatar-img" crown={false} fillCircle />}
                topBar={<div id="profile-role-tag-wrap"><span class="uc-role-tag" style="background:#8b5cf622;color:#8b5cf6">主席</span></div>}
              />
            </div>
          </section>
        </div>
      </main>
    </div>,
    root,
  );
  await new Promise((resolve) => setTimeout(resolve, 600));
  (window as unknown as { __PC_READY: boolean }).__PC_READY = true;
}
void start();
