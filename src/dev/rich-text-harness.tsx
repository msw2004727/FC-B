// 富文字共用元件真元件預覽（顧問 §3.1567 A5：改用全站 token 後重截）。只畫假資料，不連 Firestore。
// 真的規則頁照常畫；示範卡插在第一張資訊卡後面。卡片外框（CpCard、標題、按鈕列）是賽事自己的樣式，不屬共用元件（A4）。
// ?screen=view|guest|edit  ?theme=light|dark；色盤、@俱樂部、連結由截圖腳本實際點按產生。
import { render, type JSX } from 'preact';
import { useState } from 'preact/hooks';
import { LocationProvider } from 'preact-iso';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/ui/app-shell.css';
import { setLocale } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { loadCompetitionsDict } from '@/features/competitions/i18n';
import { CpEnvProvider } from '@/features/competitions/env';
import CompetitionRulesPage from '@/features/competitions/pages/CompetitionRulesPage';
import { createFakeCpRepo } from '@/features/competitions/testing/fake-cp-repo';
import { adultDivision, competition, hostActor, idleActions, memberActor, NOW } from '@/features/competitions/testing/screen-fixtures';
import { CpCard, PencilIcon } from '@/features/competitions/ui/shell';
import { loadRichTextEditor, RichFileList, RichTextView, type RichDoc, type RichFile } from '@/ui/rich-text';
import type { MentionOption, RichEditorLabels } from '@/ui/rich-text/editor/RichTextEditor';

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') || 'view';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);

const DOC: RichDoc = { v: 1, blocks: [
  { k: 'h', s: [{ t: '報到與裝備 ⚽' }] },
  { k: 'li', s: [{ t: '每場開賽前 ' }, { t: '30 分鐘', b: 1, c: 'red' }, { t: ' 到服務台報到，逾時依棄權規則處理。' }] },
  { k: 'li', s: [{ t: '球員一律穿' }, { t: '護脛', b: 1 }, { t: '，同隊球衣顏色一致；' }, { t: '鞋釘限 TF 碎釘', bg: 'orange' }, { t: '。' }] },
  { k: 'li', s: [{ t: '場地位置見 ' }, { t: '場地地圖', href: 'https://maps.google.com/?q=park' }, { t: '。' }] },
  { k: 'h', s: [{ t: '主辦與協辦 🏆' }] },
  { k: 'p', s: [{ t: '本屆由 ' }, { club: 'tm_blue', name: '藍鯨足球俱樂部' }, { t: ' 主辦、' }, { club: 'tm_sea', name: '海風 FC' }, { t: ' 協辦，場地借用感謝' }, { t: '三重區公所', i: 1 }, { t: '。' }] },
  { k: 'p', s: [{ img: 'https://i.imgur.com/AbCd123.jpeg' }] },
  { k: 'p', s: [{ t: '雨天備案於比賽前一天 21:00 公告。', sz: 's', c: 'muted' }] },
] };

const FILES: RichFile[] = [
  { id: 'f1', name: '2027 春季盃競賽規程.pdf', size: 1887436, at: 1 },
  { id: 'f2', name: '場地配置圖與停車說明.pdf', size: 655360, at: 2 },
];

const VIEW_LABELS = { showImage: '點一下顯示圖片', imageAlt: '規則圖片' };
const FILE_LABELS = { title: '附件', open: '開啟', remove: (n: string) => `刪除 ${n}` };
const EDITOR_LABELS: RichEditorLabels = {
  area: '補充規則內容', toolbar: '文字格式', size: '字級', heading: '小標', sizeLarge: '大字', sizeNormal: '一般', sizeSmall: '小字',
  bold: '粗體', italic: '斜體', color: '字色與底色', textColor: '字色', bgColor: '底色',
  colors: { none: '預設', red: '紅', orange: '橘', green: '綠', blue: '藍', muted: '灰' }, noBg: '無',
  link: '連結', linkUrl: '網址', linkText: '顯示文字', image: '圖片網址', imageWord: '圖片', imageUrl: '圖片網址', mention: '引用俱樂部',
  mentionEmpty: '找不到俱樂部', list: '清單', insert: '插入', cancel: '取消', urlInvalid: '只能用 https 網址',
};
const CLUBS: MentionOption[] = [
  { id: 'tm_blue', name: '藍鯨足球俱樂部', sub: '新北・足球' },
  { id: 'tm_bluesky', name: '藍天少年足球隊', sub: '台北・足球' },
  { id: 'tm_bluewave', name: '藍浪五人制', sub: '桃園・足球' },
];

function Viewer({ canEdit }: { canEdit: boolean }): JSX.Element {
  return (
    <CpCard class="rt-card">
      <div class="cps-head-row"><h2 class="cps-h">補充規則</h2></div>
      <RichTextView doc={DOC} labels={VIEW_LABELS} onOpenClub={() => undefined} />
      <RichFileList files={FILES} mode="view" labels={FILE_LABELS} onOpen={() => undefined} />
      {canEdit ? <div class="cps-actions"><Button variant="secondary" leading={<PencilIcon />}>編輯</Button></div> : null}
    </CpCard>
  );
}

function Editor({ Ed }: { Ed: (typeof import('@/ui/rich-text/editor/RichTextEditor'))['default'] }): JSX.Element {
  const [chars, setChars] = useState(0);
  return (
    <CpCard class="rt-card">
      <div class="cps-sheet-body">
        <h2 class="cps-h">補充規則</h2>
        <Ed initial={DOC} labels={EDITOR_LABELS} onChange={(_d, n) => setChars(n)} mentionSource={async (q) => CLUBS.filter((c) => c.name.includes(q))} />
        <RichFileList
          files={FILES}
          mode="edit"
          labels={{ ...FILE_LABELS, add: '上傳 PDF（3/5）' }}
          uploading={{ name: '雨天備案流程.pdf', percent: 62 }}
          onRemove={() => undefined}
          onAdd={() => undefined}
        />
        <div class="cps-footer" data-chars={chars}>
          <Button variant="secondary">取消</Button>
          <Button variant="primary">儲存</Button>
        </div>
      </div>
    </CpCard>
  );
}

async function start(): Promise<void> {
  const root = document.getElementById('app');
  const win = window as unknown as { __CPS_READY?: boolean; __CPS_ERROR?: string };
  if (!root) return;
  try {
    await setLocale('zh-TW');
    await loadCompetitionsDict('zh-TW');
    const host = screenName !== 'guest';
    const repo = createFakeCpRepo({
      competitions: [competition({ id: 'cup', name: '2027 三重春季五人制足球盃' })],
      divisions: { cup: [{ ...adultDivision, dvId: 'dv_open', name: '公開組' }] },
      staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
    });
    const env = { actor: host ? hostActor : memberActor, repo, actions: idleActions(), route: { cid: 'cup' }, now: NOW };
    render(
      <LocationProvider>
        <div class="app-shell ui-app-shell"><main class="app-main"><CpEnvProvider value={env}><CompetitionRulesPage /></CpEnvProvider></main></div>
      </LocationProvider>,
      root,
    );
    for (let i = 0; i < 100 && !document.querySelector('.cps-stack .cps-card'); i += 1) await new Promise((r) => setTimeout(r, 30));
    const first = document.querySelector('.cps-stack .cps-card');
    if (!first) throw new Error('規則頁沒有畫出');
    const slot = document.createElement('div');
    slot.className = 'rt-slot';
    first.after(slot);
    if (screenName === 'edit') {
      const { default: Ed } = await loadRichTextEditor();
      render(<LocationProvider><Editor Ed={Ed} /></LocationProvider>, slot);
    } else {
      render(<LocationProvider><Viewer canEdit={host} /></LocationProvider>, slot);
    }
    await new Promise((r) => setTimeout(r, 80));
    win.__CPS_READY = true;
  } catch (err) {
    win.__CPS_ERROR = err instanceof Error ? err.message : String(err);
  }
}
void start();
