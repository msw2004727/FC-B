// 活動列表縮圖 B 案截圖台（只給本機截圖，不參與正式 build）。正式元件＋假資料，未登入，不連 Firestore／Storage。
// ?view=list|profile|team、?theme=light|dark；?gen=1 只提供 window.__TL_GEN（產生假封面與小圖給截圖腳本）。
// 圖片網址是假的 https（img.thumb-harness.test），由截圖腳本攔截後回本機產生的檔案；預設封面網址同樣由腳本回本機檔。
// 改前／改後用同一支 harness：改前在 git archive 取出的基準樹跑（列表卡不認 list，畫面就是改版前）。
import { render } from 'preact';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-line-height.css';
import '@/features/events/legacy/activity.css';
import '@/features/profile/legacy/profile.css';
import '@/features/clubs/legacy/team-detail-v2.css';
import { setLocale } from '@/i18n/i18n';
import { TimelineEventCard, type LegacyEventDoc } from '@/features/events/components/legacy/TimelineEventCard';
import { RelatedActivityCardRow } from '@/features/profile/components/legacy/LegacyProfileSocialAndRelated';
import { renderEventRows } from '@/features/clubs/components/legacy/TeamDetailV2Panels';
import type { EventDoc } from '@/features/events/data/types';

const params = new URLSearchParams(location.search);
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);
const view = params.get('view') ?? 'list';
const HOST = 'https://img.thumb-harness.test';
const DEFAULT_COVER = 'https://toosterx.com/LOGO/Nocoverimage%20set.png';

const SAMPLES: Array<[string, string, string, string]> = [
  ['football', '週六夜場足球', '2030/10/19 19:00~21:00', 'football'],
  ['basketball', '平日籃球鬥牛', '2030/10/21 20:00~22:00', 'basketball'],
  ['pickleball', '匹克球新手團', '2030/10/23 18:30~20:30', 'pickleball'],
];

function events(): LegacyEventDoc[] {
  const rows = SAMPLES.map(([key, title, date, sport], i) => {
    const cover = `${HOST}/${key}-cover.webp`;
    return {
      id: `e${i + 1}`, title, status: 'open', date, location: '台北市大安運動中心', type: 'play',
      sportTag: sport, max: 16, current: 7 + i, image: cover,
      imageVariants: { cover, list: `${HOST}/${key}-list.webp`, listOf: cover },
    };
  });
  rows.push({
    id: 'e4', title: '沒有封面的活動', status: 'open', date: '2030/10/25 09:00~11:00', location: '新北市板橋體育館',
    type: 'play', sportTag: 'football', max: 12, current: 3, image: DEFAULT_COVER,
  } as never);
  return rows as LegacyEventDoc[];
}

function ListView() {
  return (
    <div class="legacy-ui" style="padding:12px;background:var(--bg-page, var(--bg))">
      {events().map((row) => (
        <TimelineEventCard
          key={row.id}
          event={row}
          viewerUid={null}
          viewerRoleLevel={0}
          viewerRegistrations={[]}
          isPending={false}
          isFavorited={false}
          onSelect={() => undefined}
          onToggleFavorite={() => undefined}
        />
      ))}
    </div>
  );
}

function ProfileView() {
  const ctx = { uid: 'viewer', role: 'user', rolePermissions: null, userGrants: null, capabilities: [], customRoles: [] };
  return (
    <div class="legacy-ui" style="padding:12px;background:var(--bg-page, var(--bg))">
      <div class="profile-collapse-content profile-related-activity-list">
        {events().map((row, i) => (
          <RelatedActivityCardRow
            key={row.id}
            event={row as never}
            effectiveStatus="open"
            kind="registered"
            registrationStatus={i === 1 ? 'waitlisted' : 'confirmed'}
            onSelect={() => undefined}
            operateCtx={ctx as never}
            onEditHosted={() => undefined}
            onCancelHosted={() => undefined}
            onCancelRegistration={() => undefined}
            actionBusy={false}
          />
        ))}
      </div>
    </div>
  );
}

function TeamView() {
  return (
    <div class="td-v2-shell" style="min-height:auto;padding:12px">
      <div class="td-v2-card">{renderEventRows(events() as EventDoc[], 4, () => undefined)}</div>
    </div>
  );
}

// 正式站由全域 load 監聽補 img-loaded（legacy base.css 的 img 預設 opacity:0）；harness 自己補。
document.addEventListener('load', (e) => {
  if (e.target instanceof HTMLImageElement) e.target.classList.add('img-loaded');
}, true);

/** 模擬裁圖器輸出 1200×450 WebP q0.9 封面，再用正式的 makeListThumb 產生小圖。 */
async function gen(): Promise<Record<string, string>> {
  const { makeListThumb } = await import('@/features/events/data/event-list-thumb');
  const out: Record<string, string> = {};
  for (const [key] of SAMPLES) {
    const img = new Image();
    img.src = `/assets/og/sports/${key}.jpg`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 450;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('沒有 2d context');
    const scale = Math.max(1200 / img.naturalWidth, 450 / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, (1200 - w) / 2, (450 - h) / 2, w, h);
    if (key === 'pickleball') {
      // 海報型封面：中央疊文字，最考驗小圖清晰度。
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(375, 130, 450, 190);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 64px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('週六夜場', 600, 215);
      ctx.font = 'bold 52px sans-serif';
      ctx.fillText('19:00 開打', 600, 290);
    }
    const cover = canvas.toDataURL('image/webp', 0.9);
    out[`${key}-cover.webp`] = cover;
    out[`${key}-list.webp`] = await makeListThumb(cover);
  }
  return out;
}

void start();

async function start(): Promise<void> {
  const win = window as unknown as {
    __TL_READY?: boolean; __TL_ERROR?: string; __TL_GEN?: () => Promise<Record<string, string>>;
  };
  try {
    if (params.get('gen') === '1') {
      win.__TL_GEN = gen;
      win.__TL_READY = true;
      return;
    }
    await setLocale('zh-TW');
    const root = document.getElementById('app');
    if (!root) throw new Error('沒有 #app');
    render(view === 'profile' ? <ProfileView /> : view === 'team' ? <TeamView /> : <ListView />, root);
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const imgs = Array.from(document.images);
      if (imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0 && img.classList.contains('img-loaded'))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    win.__TL_READY = true;
  } catch (error) {
    win.__TL_ERROR = error instanceof Error ? error.message : String(error);
  }
}
