// 改後：賽事管理頁的假資料畫面（管理員、主辦、空狀態）＋主辦抽屜線索。
import type { ComponentChildren } from 'preact';
import { CpEnvProvider, type CpInjectedEnv } from '@/features/competitions/env';
import { createFakeCpRepo } from '@/features/competitions/testing/fake-cp-repo';
import { NOW, adminActor, competition, hostActor, idleActions } from '@/features/competitions/testing/screen-fixtures';
import type { CompetitionDoc } from '@/features/competitions/data/types';
import { MANAGE_PAGE, type ManageItem, type ManageSource, type ManageTab, type ManageVia } from '@/features/competitions/data/manage-list';
import { setCpManageHint } from '@/core/cp-manage-hint';
import CpManageListPage from '@/features/competitions/pages/CpManageListPage';

const D = 86_400_000;
type Kind = 'recruit' | 'soon' | 'warm' | 'live' | 'done';
function comp(id: string, name: string, kind: Kind, extra: Partial<CompetitionDoc> = {}): CompetitionDoc {
  const base: Record<Kind, Partial<CompetitionDoc>> = {
    recruit: { regOpenAt: NOW - 5 * D, regCloseAt: NOW + 10 * D, firstMatchAt: NOW + 30 * D, lastMatchAt: NOW + 31 * D },
    soon: { regOpenAt: NOW + 3 * D, regCloseAt: NOW + 20 * D, firstMatchAt: NOW + 40 * D, lastMatchAt: NOW + 41 * D },
    warm: { regOpenAt: NOW - 20 * D, regCloseAt: NOW - D, firstMatchAt: NOW + 3 * D, lastMatchAt: NOW + 4 * D },
    live: { regOpenAt: NOW - 30 * D, regCloseAt: NOW - 10 * D, firstMatchAt: NOW - 3_600_000, lastMatchAt: NOW + 2 * D },
    done: { regOpenAt: NOW - 90 * D, regCloseAt: NOW - 70 * D, firstMatchAt: NOW - 60 * D, lastMatchAt: NOW - 59 * D },
  };
  return competition({ id, name, hostType: 'personal', hostTeamId: null, hostDisplay: '王示範', venues: [{ name: '示範運動公園' }], ...base[kind], ...extra } as Partial<CompetitionDoc>);
}

const ADMIN_DOCS: CompetitionDoc[] = [
  comp('a01', '示範盃五人制足球賽', 'live', { category: 'cup', hostDisplay: '示範俱樂部', hostType: 'club', hostTeamId: 'club_x' }),
  comp('a02', '冬季社區聯賽', 'warm', { category: 'league', venues: [{ name: '河濱足球場' }] }),
  comp('a03', '新春迎新友誼賽', 'recruit', { category: 'friendly', hostDisplay: '陳教練', venues: [{ name: '示範國小' }] }),
  comp('a04', '秋季社區盃', 'recruit', { hidden: true, hiddenReason: '賽事資訊不實，請主辦更正報名費用後再申請恢復', hiddenAt: NOW - 2 * D, hostDisplay: '李主辦' }),
  comp('a05', '春季青少年盃', 'soon', { category: 'cup', hostDisplay: '青年足球協會', hostType: 'club', hostTeamId: 'club_y' }),
  comp('a06', '週末五人制聯賽', 'warm', { hidden: true, hiddenReason: '冒用名義', hiddenAt: NOW - 6 * D, hostDisplay: '張主辦' }),
  comp('a07', '城市女子足球邀請賽', 'recruit', { status: 'draft', hostDisplay: '林主辦' }),
  comp('a08', '河濱三對三友誼賽', 'warm', { status: 'postponed', hostDisplay: '黃主辦', venues: [{ name: '河濱足球場' }] }),
  comp('a09', '中秋友誼盃', 'done', { hostDisplay: '王示範' }),
  comp('a10', '夏季五人制聯賽', 'done', { status: 'cancelled', hostDisplay: '周主辦' }),
  comp('a11', '去年秋季盃', 'done', { firstMatchAt: NOW - 80 * D, lastMatchAt: NOW - 79 * D }),
  comp('a12', '社區親子足球日', 'done', { firstMatchAt: NOW - 100 * D, lastMatchAt: NOW - 100 * D }),
  comp('a13', '示範企業聯誼賽', 'done', { firstMatchAt: NOW - 120 * D, lastMatchAt: NOW - 119 * D }),
  comp('a14', '早春熱身賽', 'done', { firstMatchAt: NOW - 150 * D, lastMatchAt: NOW - 150 * D }),
];

const HOST_ITEMS: ManageItem[] = [
  { via: 'host', doc: comp('h01', '冬季社區聯賽', 'warm', { category: 'league', venues: [{ name: '河濱足球場' }] }) },
  { via: 'host', doc: comp('h02', '秋季社區盃', 'recruit', { hidden: true, hiddenReason: '賽事資訊不實，請主辦更正報名費用後再申請恢復', hiddenAt: NOW - 2 * D }) },
  { via: 'coHost', doc: comp('h03', '新春迎新友誼賽', 'recruit', { category: 'friendly', hostDisplay: '陳教練', venues: [{ name: '示範國小' }] }) },
  { via: 'club', doc: comp('h04', '示範俱樂部邀請賽', 'live', { hostType: 'club', hostTeamId: 'club_host', hostDisplay: '示範俱樂部' }) },
  { via: 'host', doc: comp('h05', '中秋友誼盃', 'done') },
];

type Page = { items: ManageItem[]; more: boolean };
/** 依首場新到舊切頁（模擬正式版 orderBy firstMatchAt desc ＋ startAfter 游標）。 */
function pager(all: ManageItem[], size: number): { first: () => Promise<Page>; next: () => Promise<Page> } {
  const sorted = [...all].sort((a, b) => b.doc.firstMatchAt - a.doc.firstMatchAt);
  let at = 0;
  const take = async (): Promise<Page> => {
    const items = sorted.slice(at, at + size);
    at += items.length;
    return { items, more: at < sorted.length };
  };
  return { first: async () => { at = 0; return take(); }, next: take };
}

function adminSource(): ManageSource {
  const all = ADMIN_DOCS.map((doc) => ({ doc, via: 'admin' as ManageVia }));
  const main = pager(all, MANAGE_PAGE.admin);
  const hid = pager(all.filter((row) => row.doc.hidden), MANAGE_PAGE.admin);
  return { first: main.first, next: main.next, firstHidden: hid.first, nextHidden: hid.next };
}

function hostSource(items: ManageItem[]): ManageSource {
  const main = pager(items, 20);
  return { first: main.first, next: main.next };
}

function env(kind: 'admin' | 'host' | 'host-empty', tab: ManageTab): CpInjectedEnv {
  const actor = kind === 'admin' ? adminActor : { ...hostActor, repClubs: [{ id: 'club_host', name: '示範俱樂部' }] };
  const source = kind === 'admin' ? adminSource() : hostSource(kind === 'host' ? HOST_ITEMS : HOST_ITEMS.filter((row) => !row.doc.hidden));
  return {
    actor,
    repo: createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] } }),
    actions: idleActions(),
    now: NOW,
    manageSource: source,
    manageTab: tab,
  };
}

function hasText(text: string): boolean {
  return (document.body.textContent ?? '').includes(text);
}
async function until(label: string, ready: () => boolean): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 8000) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error(`畫面未出現：${label}`);
}

function page(kind: 'admin' | 'host' | 'host-empty', tab: ManageTab, waitText: string) {
  return {
    view: (): ComponentChildren => (
      <CpEnvProvider value={env(kind, tab)}>
        <div class="ui-app-shell">
          <main class="app-main" style="padding-top:8px;padding-bottom:24px">
            <CpManageListPage />
          </main>
        </div>
      </CpEnvProvider>
    ),
    ready: async () => {
      await until(waitText, () => hasText(waitText) && !hasText('賽事資料載入中'));
      await new Promise((r) => setTimeout(r, 200));
    },
  };
}

export const EXTRA_SCREENS: Record<string, { view: () => ComponentChildren; ready: () => Promise<void> }> = {
  'manage-admin-all': page('admin', 'all', '查看更多'),
  'manage-admin-recruit': page('admin', 'recruit', '新春迎新友誼賽'),
  'manage-admin-running': page('admin', 'running', '示範盃五人制足球賽'),
  'manage-admin-done': page('admin', 'done', '中秋友誼盃'),
  'manage-admin-hidden': page('admin', 'hidden', '下架原因'),
  'manage-host-all': page('host', 'all', '示範俱樂部邀請賽'),
  'manage-host-hidden': page('host', 'hidden', '下架原因'),
  'manage-empty': page('host-empty', 'hidden', '此分類沒有賽事'),
};

export function extraBoot(screen: string): void {
  // 主辦：賽事頁讀到自己主辦的賽事後記下的線索（真實流程由 InAppSection 寫入）。
  if (screen === 'drawer-host') setCpManageHint('uid_host', true);
}
