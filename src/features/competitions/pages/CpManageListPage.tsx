// 抽屜「賽事管理」（站長 11-30 第 6 項）：照活動管理（MyActivitiesPage）的版面與互動，後台一般風格、不用液態玻璃。
// 誰看什麼：管理員看全部＋已下架；主辦、共同主辦、俱樂部代表看自己的（含已下架與原因）。只是球員的會員沒有入口（drawerCpManage）。
// 讀取：進頁才讀第一頁，切分頁籤不重讀（管理員第一次切到「已下架」才另查一次）；「查看更多」才讀下一頁；不監聽，離開頁面就丟。
// 資料來源：正式頁走 LiveBoundary＋data/manage-source.ts（首屏 ≤30 讀）；測試與 harness 由 CpEnv 注入 manageSource。
import '@/styles/legacy/message.css';
import '@/styles/legacy/manage-status.css';
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { setCpManageHint } from '@/core/cp-manage-hint';
import { useSwipeTabs } from '@/core/use-swipe-tabs';
import { toast } from '@/ui/Toast';
import { Button } from '@/ui/Button';
import { isCpAdmin } from '../access';
import { canDeleteCompetition } from '../delete-access';
import { useInjectedEnv, type CpActor } from '../env';
import { liveCpActions, type CpActions } from '../actions';
import { useCompetitionsT, type CompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { restoreHidden } from '../ui/admin-moderation';
import { dangerConfirm } from '../ui/danger-confirm';
import { DeleteDialog, teamCountOf } from '../ui/delete-competition';
import { CpI18nPending } from '../ui/shell';
import type { CompetitionsRepo } from '../data/cp-repo';
import { getCpFirebase } from '../data/cp-firebase';
import { createManageSource, type ManageSdk } from '../data/manage-source';
import {
  MANAGE_TABS,
  manageMeta,
  managePill,
  sortManage,
  type ManageItem,
  type ManageSource,
  type ManageTab,
} from '../data/manage-list';
import type { CompetitionDoc } from '../data/types';

// 重設計第 3 批：按鈕換成賽事頁的 Button（.cps-fee 排法：常用鈕靠左一組、刪除獨自靠右）；外框掛 .d2-panel.cph-flat 取得賽事色票與平面按鈕。
// 舊站的 `.legacy-ui button { color: inherit }` 比 .ui-button 的字色優先，所以主要鈕自己帶白字。卡片仍是舊站的平面卡（.msg-manage-card）。
const PRIMARY_ON = 'color:var(--d2-accent-on)';
// 舊站 `.legacy-ui *{padding:0}` 與 .ui-button 同特異度、先後不定：卡外的按鈕自己帶左右內距（卡內的由 .cps-fee .ui-button 給）。
const BTN_PAD = 'padding:0 20px';

interface BodyProps {
  ct: CompetitionsT;
  actor: CpActor;
  actions: CpActions;
  repo: CompetitionsRepo;
  source: ManageSource;
  now: number;
  /** 預覽用：一進頁停在哪個分頁。 */
  initialTab?: ManageTab;
}

function ManageCard({ ct, item, actor, now, onRestore, onDelete }: {
  ct: CompetitionsT;
  item: ManageItem;
  actor: CpActor;
  now: number;
  onRestore: (cid: string) => void;
  onDelete: (doc: CompetitionDoc) => void;
}): JSX.Element {
  const { route } = useLocation();
  const doc = item.doc;
  const admin = isCpAdmin(actor.role);
  const pill = managePill(doc, now);
  const canManage = !doc.hidden || admin;
  const canDelete = canDeleteCompetition({
    uid: actor.uid,
    role: actor.role,
    hostType: doc.hostType,
    hostTeamId: doc.hostTeamId,
    staffRoles: item.via === 'host' ? ['host'] : item.via === 'coHost' ? ['coHost'] : [],
    repClubIds: actor.repClubs.map((club) => club.id),
    hidden: doc.hidden,
    deletingAt: doc.deletingAt ?? null,
    endedAt: doc.endedAt,
    firstMatchAt: doc.firstMatchAt,
    now,
  });
  return (
    <div
      class="msg-manage-card"
      data-cid={doc.id}
      style="padding:10px;cursor:pointer"
      onClick={(ev) => {
        if ((ev.target as HTMLElement | null)?.closest('button')) return;
        route(`/competitions/${encodeURIComponent(doc.id)}`);
      }}
    >
      <div style="display:flex;align-items:center;gap:.4rem;margin-bottom:.2rem">
        <span class="msg-manage-title" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{doc.name}</span>
        <span class={`banner-manage-status status-${pill.css}`} style="white-space:nowrap">{ct(pill.key)}</span>
      </div>
      <div style="font-size:.75rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
        {admin && doc.hostDisplay ? `${doc.hostDisplay} ・ ${manageMeta(doc)}` : manageMeta(doc)}
      </div>
      {doc.hidden && doc.hiddenReason ? (
        <div style="font-size:.75rem;color:var(--danger);margin-top:.3rem;overflow-wrap:anywhere">
          {ct('cpm.reason', { reason: doc.hiddenReason })}
        </div>
      ) : null}
      <div class="cps-fee" style="min-height:0;margin-top:8px">
        <span style="display:flex;gap:8px;min-width:0">
          <Button variant="secondary" size="sm" onClick={() => route(`/competitions/${encodeURIComponent(doc.id)}`)}>{ct('cpm.view')}</Button>
          {canManage ? (
            <Button variant="secondary" size="sm" onClick={() => route(`/competitions/${encodeURIComponent(doc.id)}/manage`)}>{ct('manageLink')}</Button>
          ) : null}
          {admin && doc.hidden ? (
            <Button variant="secondary" size="sm" onClick={() => onRestore(doc.id)}>{ct('moderateRestore')}</Button>
          ) : null}
        </span>
        {canDelete ? (
          <Button variant="danger" size="sm" onClick={() => onDelete(doc)}>{ct('cpm.delete')}</Button>
        ) : null}
      </div>
    </div>
  );
}

function ManageBody({ ct, actor, actions, repo, source, now, initialTab }: BodyProps): JSX.Element {
  const { route } = useLocation();
  const goBack = useGoBack('/tournaments');
  const admin = isCpAdmin(actor.role);
  const [tab, setTab] = useState<ManageTab>(initialTab ?? 'all');
  const [items, setItems] = useState<ManageItem[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [hiddenItems, setHiddenItems] = useState<ManageItem[] | null>(null);
  const [hiddenMore, setHiddenMore] = useState(false);
  const [hiddenError, setHiddenError] = useState(false);
  // 世代：換了來源（代表俱樂部晚到等）後，舊來源晚回來的結果不得蓋掉新的（審查 P3-2）。
  const gen = useRef(0);
  const [del, setDel] = useState<CompetitionDoc | null>(null);
  const lock = useRef(false);
  const tabsRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useSwipeTabs({
    contentRef: listRef,
    tabsRef,
    onSwitch: (key) => {
      const next = MANAGE_TABS.find((row) => row.id === key);
      if (next) setTab(next.id);
    },
    getKey: (btn) => btn.dataset.cfilter ?? null,
  });

  async function loadFirst(): Promise<void> {
    const my = gen.current;
    setLoading(true);
    setError(false);
    try {
      const page = await source.first();
      if (my !== gen.current) return;
      setItems(page.items);
      setMore(page.more);
      // 非管理員讀完一無所有（而且沒有讀失敗被略過的）：抽屜線索拿掉（沒在主辦了）。管理員不看線索。
      if (!admin && page.items.length === 0 && !page.more && !page.incomplete) setCpManageHint(actor.uid, false);
    } catch {
      if (my === gen.current) setError(true);
    } finally {
      if (my === gen.current) setLoading(false);
    }
  }

  useEffect(() => {
    // 換來源：已下架清單也作廢。進頁讀一次；不監聽。
    gen.current += 1;
    setHiddenItems(null);
    setHiddenMore(false);
    setHiddenError(false);
    void loadFirst();
    return () => {
      gen.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  // 管理員第一次切到「已下架」才另查（下架的散在全部清單各頁，不能只靠已讀到的）。失敗顯示讀取失敗＋重試（審查 P3-1）。
  const adminHidden = admin && tab === 'hidden' && !!source.firstHidden;
  useEffect(() => {
    if (!adminHidden || hiddenItems || hiddenError) return undefined;
    let alive = true;
    void (async () => {
      try {
        const page = await source.firstHidden!();
        if (!alive) return;
        setHiddenItems(page.items);
        setHiddenMore(page.more);
      } catch {
        if (alive) setHiddenError(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [adminHidden, hiddenItems, hiddenError, source]);

  const pool = adminHidden ? (hiddenItems ?? []) : items;
  const rows = useMemo(() => sortManage(pool, tab, now), [pool, tab, now]);
  const poolMore = adminHidden ? hiddenMore : more;
  const poolLoading = adminHidden ? hiddenItems == null && !hiddenError : loading;
  const poolError = adminHidden ? hiddenError : error && items.length === 0;

  async function loadMore(): Promise<void> {
    if (loadingMore) return;
    const my = gen.current;
    setLoadingMore(true);
    try {
      if (adminHidden && source.nextHidden) {
        const page = await source.nextHidden();
        if (my !== gen.current) return;
        setHiddenItems((prev) => [...(prev ?? []), ...page.items]);
        setHiddenMore(page.more);
      } else {
        const page = await source.next();
        if (my !== gen.current) return;
        setItems((prev) => [...prev, ...page.items]);
        setMore(page.more);
      }
    } catch {
      if (my === gen.current) toast.show({ message: ct('cpm.moreFailed'), tone: 'error' });
    } finally {
      setLoadingMore(false);
    }
  }

  function onRestore(cid: string): void {
    void restoreHidden({
      ct,
      cid,
      moderate: actions.moderate,
      lock,
      onHiddenChange: (hidden) => {
        const patch = (list: ManageItem[]) => list.map((row) => (row.doc.id === cid ? { ...row, doc: { ...row.doc, hidden, hiddenReason: null, hiddenAt: null } } : row));
        setItems(patch);
        setHiddenItems((prev) => (prev ? patch(prev).filter((row) => row.doc.hidden) : prev));
      },
    });
  }

  const replaceDoc = (doc: CompetitionDoc) => {
    const patch = (list: ManageItem[]) => list.map((row) => (row.doc.id === doc.id ? { ...row, doc } : row));
    setItems(patch);
    setHiddenItems((prev) => (prev ? patch(prev) : prev));
  };
  const dropDoc = (cid: string) => {
    setItems((list) => list.filter((row) => row.doc.id !== cid));
    setHiddenItems((prev) => (prev ? prev.filter((row) => row.doc.id !== cid) : prev));
  };

  async function onDelete(doc: CompetitionDoc): Promise<void> {
    const ok = await dangerConfirm(ct('deleteAsk', { name: doc.name }), { okText: ct('deleteComp'), danger: true });
    if (ok) setDel(doc);
  }

  const loadMoreRow = poolMore ? (
    <div style="padding:.85rem 0 1rem;text-align:center">
      <div style="margin-bottom:.45rem;color:var(--text-muted);font-size:.75rem;white-space:nowrap">{ct('cpm.shown', { n: rows.length })}</div>
      <Button variant="secondary" style={BTN_PAD} disabled={loadingMore} onClick={() => void loadMore()}>
        {loadingMore ? ct('cpm.loadingMore') : ct('cpm.more')}
      </Button>
    </div>
  ) : null;

  return (
    <div class="legacy-ui">
      <section class="page active d2-panel cph-flat cph-cmp" id="page-cp-manage">
        <div class="page-header">
          <button type="button" class="back-btn" aria-label={ct('back')} onClick={goBack}>
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <h2>{ct('cpm.title')}</h2>
          <Button variant="primary" size="sm" style={`margin-left:auto;min-inline-size:0;padding:0 12px;${PRIMARY_ON}`} onClick={() => route('/competitions/new')}>{ct('cpm.add')}</Button>
        </div>
        <div class="tab-bar" ref={tabsRef}>
          {MANAGE_TABS.map((row) => (
            <button key={row.id} type="button" class={`tab${tab === row.id ? ' active' : ''}`} data-cfilter={row.id} onClick={() => setTab(row.id)}>
              {ct(row.key)}
            </button>
          ))}
        </div>
        <div class="card-list" ref={listRef}>
          {poolLoading && pool.length === 0 ? (
            <div aria-busy="true">
              <div class="reg-loading" role="status" style="white-space:nowrap">{ct('cpm.loading')}</div>
            </div>
          ) : poolError ? (
            <div role="alert" style="padding:1rem;font-size:.82rem;color:var(--text-muted);text-align:center">
              <div>{ct('loadFailed')}</div>
              <Button variant="secondary" style={`margin-top:.65rem;${BTN_PAD}`} onClick={() => (adminHidden ? setHiddenError(false) : void loadFirst())}>{ct('retry')}</Button>
            </div>
          ) : rows.length === 0 ? (
            <>
              <div style="padding:1rem;font-size:.82rem;color:var(--text-muted);text-align:center">{ct('cpm.empty')}</div>
              {loadMoreRow}
            </>
          ) : (
            <>
              {rows.map((item) => <ManageCard key={item.doc.id} ct={ct} item={item} actor={actor} now={now} onRestore={onRestore} onDelete={(doc) => void onDelete(doc)} />)}
              {loadMoreRow}
            </>
          )}
        </div>
      </section>
      {del ? (
        <DeleteDialog
          ct={ct}
          cid={del.id}
          name={del.name}
          teams={null}
          loadTeams={async () => teamCountOf(await repo.listDivisions(del.id))}
          resume={del.deletingAt != null}
          actions={actions}
          reload={() => repo.getCompetition(del.id)}
          onClose={() => setDel(null)}
          onDeleted={() => {
            const cid = del.id;
            setDel(null);
            toast.show({ message: ct('deleteDone') });
            repo.invalidateCrests(cid);
            dropDoc(cid);
          }}
          onStuck={replaceDoc}
        />
      ) : null}
    </div>
  );
}

function ManageGate({ actor, actions, repo, source, now, initialTab }: Omit<BodyProps, 'ct' | 'source'> & { source: ManageSource | null }): JSX.Element {
  const cpDict = useCompetitionsT();
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  if (!source) {
    return (
      <div class="legacy-ui">
        <section class="page active" id="page-cp-manage">
          <div class="reg-loading" role="status" aria-busy="true" style="white-space:nowrap">{cpDict.ct('cpm.loading')}</div>
        </section>
      </div>
    );
  }
  return <ManageBody ct={cpDict.ct} actor={actor} actions={actions} repo={repo} source={source} now={now} initialTab={initialTab} />;
}

const EMPTY_SOURCE: ManageSource = {
  first: async () => ({ items: [], more: false }),
  next: async () => ({ items: [], more: false }),
};

/** 正式頁：等登入、角色、代表俱樂部都定案才建查詢（避免先照「沒有俱樂部」讀一次）。未登入＝空清單、不讀。 */
function LiveManage({ actor, repo }: { actor: CpActor; repo: CompetitionsRepo }): JSX.Element {
  const nowRef = useRef(Date.now());
  const admin = isCpAdmin(actor.role);
  const settled = !actor.authPending && !actor.rolePending && !actor.repClubsPending;
  const repKey = actor.repClubs.map((club) => club.id).join(',');
  const source = useMemo<ManageSource | null>(() => {
    if (!settled) return null;
    if (!actor.uid) return EMPTY_SOURCE;
    return createManageSource(
      // 一般會員查俱樂部主辦帶 visibility=='public'（同賽事頁籤；不為測試者身分另讀開賽閘門）。
      { uid: actor.uid, admin, repClubs: actor.repClubs, clubPublicOnly: !admin },
      {
        getDb: async () => (await getCpFirebase()).db,
        loadSdk: async () => (await import('firebase/firestore')) as unknown as ManageSdk,
        getCompetition: (cid) => repo.getCompetition(cid),
      },
    );
    // repKey 代表 repClubs 的內容；actor 物件每次 render 都是新的。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, actor.uid, admin, repKey, repo]);
  return <ManageGate actor={actor} actions={liveCpActions} repo={repo} source={source} now={nowRef.current} />;
}

export default function CpManageListPage(): JSX.Element | null {
  const injected = useInjectedEnv();
  const nowRef = useRef(Date.now());
  if (injected) {
    if (!injected.manageSource) return null;
    return (
      <ManageGate
        actor={injected.actor}
        actions={injected.actions}
        repo={injected.repo}
        source={injected.manageSource}
        now={injected.now ?? nowRef.current}
        initialTab={injected.manageTab}
      />
    );
  }
  return <LiveBoundary>{(actor, repo) => <LiveManage actor={actor} repo={repo} />}</LiveBoundary>;
}
