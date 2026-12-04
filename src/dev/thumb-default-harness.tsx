// 活動列表預設封面縮圖截圖台（列表縮圖 A 案；只給本機截圖，不參與正式 build）。正式 TimelineEventCard＋假資料，未登入（不查留言數），不連 Firestore。
// ?view=list|big、?src=before|after、?theme=light|dark。
// before：圖片網址指向改版前原檔（dev-harness/.orig-nocover.png，截圖時從 git HEAD 取出、拍完刪除）；
//   這個網址不是預設封面寫法，列表卡照舊直接縮放大圖，等於改版前的畫面。
// after：資料寫法照正式（https://…/LOGO/Nocoverimage%20set.png 換成本機路徑同檔名），列表卡改用打包小圖；大圖位置載重新壓縮的 PNG。
// big：詳情頁封面（#detail-img-placeholder／.detail-cover-image）與首頁下一場（.home-next-cover）同 class 與 CSS，元件程式本批未改。
import { render } from 'preact';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-line-height.css';
import '@/features/events/legacy/activity.css';
import '@/features/home/legacy/home.css';
import { setLocale } from '@/i18n/i18n';
import { TimelineEventCard, type LegacyEventDoc } from '@/features/events/components/legacy/TimelineEventCard';

const params = new URLSearchParams(location.search);
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);
const view = params.get('view') === 'big' ? 'big' : 'list';
const before = params.get('src') === 'before';
const IMAGE = before ? '/dev-harness/.orig-nocover.png' : '/LOGO/Nocoverimage%20set.png?v=0.20261020';

function ev(id: string, title: string, date: string): LegacyEventDoc {
  return {
    id, title, status: 'open', date, location: '台北市大安運動中心', type: 'play',
    sportTag: 'pickleball', max: 16, current: 7, image: IMAGE,
  } as LegacyEventDoc;
}

function List() {
  const rows = [ev('e1', '週末匹克球交流', '2030/10/19 18:00~20:00'), ev('e2', '平日夜間練球', '2030/10/21 19:00~21:00')];
  return (
    <div class="legacy-ui" style="padding:12px;background:var(--bg-page, var(--bg))">
      {rows.map((row) => (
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

function Big() {
  return (
    <div class="legacy-ui" style="padding:12px;display:grid;gap:16px">
      <div id="detail-img-placeholder" data-shot="detail" style="border:none;aspect-ratio:8/3;border-radius:12px">
        <div class="detail-cover-media">
          <img class="detail-cover-image" src={IMAGE} alt="" width={1200} height={450} />
        </div>
      </div>
      <div class="home-next-event" data-shot="home">
        <button class="home-next-cover" type="button">
          <img src={IMAGE} alt="" width={1000} height={750} />
        </button>
        <div class="home-next-event-main">首頁下一場活動</div>
      </div>
    </div>
  );
}

// 正式站由全域 load 監聽補 img-loaded（legacy base.css 的 img 預設 opacity:0）；harness 自己補。
document.addEventListener('load', (e) => {
  if (e.target instanceof HTMLImageElement) e.target.classList.add('img-loaded');
}, true);

void start();

async function start(): Promise<void> {
  const win = window as unknown as { __TD_READY?: boolean; __TD_ERROR?: string };
  try {
    await setLocale('zh-TW');
    const root = document.getElementById('app');
    if (!root) throw new Error('沒有 #app');
    render(view === 'big' ? <Big /> : <List />, root);
    // 等每張圖載完並補上 img-loaded（列表卡是 loading="lazy"，要等版面排好才開始載）。
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const imgs = Array.from(document.images);
      if (imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0 && img.classList.contains('img-loaded'))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    win.__TD_READY = true;
  } catch (error) {
    win.__TD_ERROR = error instanceof Error ? error.message : String(error);
  }
}
