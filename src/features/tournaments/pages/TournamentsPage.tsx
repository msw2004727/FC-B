// 新增／編輯表單的樣式。
import '../tournaments.css';
// 頁面底色與返回鈕（2026-11-13，與活動頁同一風格；只套 #page-tournaments）
import '../legacy/tournaments-glass.css';
// 清單頁新外觀「記分板」（清-3）：色票子集、標題列、分類分段、篩選列、外部大卡片、骨架。不依賴站內區塊的樣式先載到。
// （外部卡分類膠囊的顏色寫在 list-v2.css 色票裡，不匯入 category-tokens.css。）
import '../list-v2.css';
import '@/styles/legacy/reg-loading.css';
import type { ComponentType, JSX } from 'preact';
import { Button } from '@/ui/Button';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { COMPETITIONS_ENABLED } from '@/feature-overrides';
import { useLocation } from 'preact-iso';
import { shouldLeaveAnchorClick } from '@/core/open-external';
import { isSubmitting } from '@/core/submit-guard';
import { showReloadBusyToast } from '@/core/reload-safety';
import { refreshThenReload } from '@/core/refresh-reload';
import { isChunkReloadScheduled, waitForChunkReloadCancelled } from '@/core/chunk-reload';
import { beginRouteLoad } from '@/core/route-load-pending';
import { lt, useT } from '@/i18n/i18n';
import { getLastKnownAuthUid } from '@/data/auth';
import { useViewer } from '@/features/profile/data/viewer';
import { toast } from '@/ui/Toast';
import { useActiveSport } from '@/core/sport-filter';
import { SPORTS } from '@/features/events/data/sports';
import { sportText } from '@/features/events/data/sport-name';
import { MenuSelect } from '@/features/competitions/ui/menu-select';
import { TournamentCardForm } from '../components/TournamentCardForm';
import {
  TOURNAMENT_CARD_TABS,
  canManageTournamentCards,
  filterTournamentCards,
  formatCardDates,
  isTournamentCardEnded,
  sortTournamentCards,
  sportsOfCards,
  taipeiTodayKey,
  type TournamentCard,
  type TournamentCardTab,
  type TournamentCardWrite,
} from '../data/card-model';
import {
  TournamentCardError,
  deleteTournamentCard,
  loadTournamentCards,
  newTournamentCardId,
  saveTournamentCard,
  uploadTournamentCardImage,
  type UploadedImage,
} from '../data/cards-repo';
import { openCardLink } from '../data/open-card-link';
import { loadInAppSection } from '../load-in-app-section';
import { readCardsCache, writeCardsCache } from '../data/cards-cache';
import {
  COMPETITIONS_DEFAULT_SOURCE,
  tournamentsSourcePath,
  type CompetitionSource,
} from '../source';
import { dangerConfirm } from '../danger-confirm';

/** 讀取超過這麼久沒回來就走既有的錯誤＋重試；晚到的結果照常收尾。 */
export const TOURNAMENTS_LOAD_TIMEOUT_MS = 8_000;

/**
 * 網址 ?src=ext 進頁時，站內賽事閘門（載入站內區塊程式檔＋讀 cpConfig/launch）多久沒回就先補上切換列
 * （顧問 §3.2063，取代 §3.368 P2-1「先當作沒過、不顯示切換」）。外部清單從頭到尾不等閘門；晚到的通過仍停在外部。
 */
export const COMPETITIONS_GATE_TIMEOUT_MS = 2_000;

/**
 * 先畫站內（沒有 ?src=ext）時，從進頁到站內清單畫出的上限；到了還沒好就顯示站內失敗畫面。
 * 12 秒（顧問 11-20 上限裁定：staging 冷開閘門約進頁 7 秒才通過，8 秒餘裕不足；刻意不與外部清單的 8 秒共用，
 * 取代前一版「與 TOURNAMENTS_LOAD_TIMEOUT_MS 同值」與「到上限退回外部」）。
 */
export const COMPETITIONS_PREFER_IN_CAP_MS = 12_000;

/**
 * 外部卡分類膠囊的 class（照 0.20261121a）：閘門通過（有站內／外部切換）時聯賽、盃賽、友誼賽各上分類色，
 * 各給一個字母（list-v2.css 對應 category-tokens.css 的 --cat-*）；閘門沒過時一律主色膠囊。外部字串不進 class。
 */
const EXTERNAL_CHIP = { league: 'l', cup: 'c', friendly: 'f' } as const;
export function externalChipClass(type: unknown, themed: boolean): string {
  if (!themed || (type !== 'league' && type !== 'cup' && type !== 'friendly')) return 'cpl-xcard__chip';
  return `cpl-xcard__chip cpl-xcard__chip--${EXTERNAL_CHIP[type]}`;
}

/** 沒有封面圖時的底：聯賽、盃賽、友誼賽各自的分類色漸層（外部卡整張底圖，顧問 §3.577）；外部字串不進 class。 */
function externalCoverClass(type: unknown): string {
  return type === 'league' || type === 'cup' || type === 'friendly' ? `cpl-xcard__img cpl-xcard__img--${EXTERNAL_CHIP[type]}` : 'cpl-xcard__img';
}

interface InAppSlotProps {
  tab: TournamentCardTab;
  /** 人在賽事頁、而且選的是站內：站內區塊就是這頁的主內容（見 InAppCompetitionsLoader 的例外）。 */
  main: boolean;
  /** 閘門開著且目前選站內時才畫卡。外部來源時元件留著，避免重讀。 */
  active: boolean;
  /** 重試掛載時 true：站內第一次讀 launch／tester 不看快取。 */
  fresh?: boolean;
  onGate: (open: boolean, reason?: 'denied' | 'error' | 'chunk') => void;
  onReady?: () => void;
  statusSlot?: HTMLElement | null;
  /** 運動選單選的值；'all' 不篩。 */
  sport: string;
  /** 選的運動站內沒有賽事時的內容；有沒有由站內區塊判斷。 */
  sportEmpty?: JSX.Element | null;
  /** 站內先畫本機快照、還沒讀回時，篩選後沒有卡就畫這個。 */
  listLoading?: JSX.Element | null;
}

/** 站內賽事整區。字面常數關閉時，打包器連 InAppSection 的 chunk 一起刪。 */
function InAppCompetitionsSlot(props: InAppSlotProps): JSX.Element | null {
  if (!COMPETITIONS_ENABLED) return null;
  return <InAppCompetitionsLoader {...props} />;
}

function InAppCompetitionsLoader(props: InAppSlotProps): JSX.Element | null {
  const [Slot, setSlot] = useState<ComponentType<InAppSlotProps> | null>(null);
  const loading = useRef(true);
  const endLoad = useRef<(() => void) | null>(null);
  // 例外（顧問 2026-12-29）：進頁後才下載的程式檔缺檔時，守門一律當背景載入、不重載（§3.263 甲）。
  // 站內區塊是賽事頁的主內容，換版當下缺檔會整頁停在「載入失敗」，所以選站內、下載還沒結束時算「路由正在載入」，
  // 讓守門照共用流程自動重載。只限這一個區塊，其他動態載入不得比照。
  // 取代：缺檔只顯示重試（同頁再 import 會沿用失敗結果，要自己按重試整頁重新整理）。
  // 離頁、卸載、切到外部、下載落定都要立刻結束；用 layout effect，不等畫面畫完。
  useLayoutEffect(() => {
    if (!props.main || !loading.current) return undefined;
    const end = beginRouteLoad();
    endLoad.current = end;
    return end;
  }, [props.main]);
  useEffect(() => {
    let alive = true;
    const load = async (): Promise<void> => {
      let Next: ComponentType<InAppSlotProps> | undefined;
      try {
        Next = (await loadInAppSection())?.InAppSection;
      } catch {
        // 守門沒有接手（輸入中、離線、60 秒內重載過等）：下面直接顯示重試。
      }
      loading.current = false;
      endLoad.current?.();
      // 守門已排重載時 Vite 回空值：骨架留著等頁面重載，重載被取消才顯示重試。
      if (!Next && isChunkReloadScheduled()) await waitForChunkReloadCancelled();
      if (!alive) return;
      if (Next) setSlot(() => Next);
      else props.onGate(false, 'chunk');
    };
    void load();
    return () => {
      alive = false;
    };
  }, []);
  if (!Slot) return null;
  return <Slot {...props} />;
}

type LoadState = 'loading' | 'ready' | 'error';

/** 編輯中的卡片；`card: null` 是新增。 */
interface EditingState {
  card: TournamentCard | null;
  /** 新增時先產生 id，上傳圖片與寫文件共用。 */
  id: string;
}

/**
 * 新站「賽事」頁（路由 `/tournaments`，T-089）：外部連結的賽事卡片清單。
 * - 讀取：進頁只發 1 個查詢；頁籤與「顯示已結束」在前端篩，寫入後直接更新本機清單，不重讀。
 * - 管理：「＋ 新增賽事」、卡片鉛筆與所有寫入共用 `canManageTournamentCards`（R-IAM-011）。
 */
export default function TournamentsPage(): JSX.Element {
  const t = useT();
  const location = useLocation();
  const viewer = useViewer();
  // 只在登入狀態已確定、且與畫面帳號一致時才用快取（同活動詳情先畫的規則）。
  const [cards, setCards] = useState<TournamentCard[]>(() => {
    const uid = viewer.uid ?? null;
    return getLastKnownAuthUid() === uid ? readCardsCache(uid) ?? [] : [];
  });
  const [state, setState] = useState<LoadState>('loading');
  // 管理入口等伺服器結果與權限都到齊才出現（§3.232 (d)）；先顯示的快取期間不出現。
  const canManage = state === 'ready' && canManageTournamentCards(viewer);
  const [tab, setTab] = useState<TournamentCardTab>('all');
  const [showEnded, setShowEnded] = useState(true);
  const [sport, setSport] = useActiveSport();
  // 開關打開時閘門在背景判定。closed 只代表伺服器明確判定看不到（denied）：不畫切換、只看外部。
  // 讀取失敗、程式檔載入失敗、逾時都留在 pending 並記 inFailed：切換列保留，站內顯示失敗與重試
  // （顧問 §3.2062／§3.2063，站長 12-22 同意；取代 §3.368 P2-1「失敗或逾時當作沒過」）。
  const [gate, setGate] = useState<'pending' | 'open' | 'closed'>(COMPETITIONS_ENABLED ? 'pending' : 'closed');
  const gateRef = useRef(gate);
  gateRef.current = gate;
  // attempt 加一就重掛站內區塊重讀；capTick 加一就重新起算 12 秒上限。讀取失敗自動重試只一次。
  const [inFailed, setInFailed] = useState<'read' | 'chunk' | null>(null);
  const inFailedRef = useRef(inFailed);
  inFailedRef.current = inFailed;
  const [attempt, setAttempt] = useState(0);
  const [capTick, setCapTick] = useState(0);
  const autoRetried = useRef(false);
  const autoRetryTimer = useRef<number | null>(null);
  // 非法 ?src 只影響畫面預設，這裡不改網址。
  const rawSrc = location.query?.src;
  // 網址沒有指定外部：一進來就先畫站內（切換列＋站內骨架），不先閃外部清單。只在進頁當下判斷一次。
  // 站長 11-21 指示「預設是站內賽事」：取代顧問 11-20 方案 2「這台裝置上次閘門有過、上次是登入狀態才先畫站內」，
  // 訪客、第一次來、清過快取的人也一樣（站內賽事 11-21 已對外開放，閘門對訪客也會通過）。
  const [preferIn] = useState(() => COMPETITIONS_ENABLED && rawSrc !== 'ext');
  // 沒有 ?src 時的來源。閘門先判定看不到（denied）之後才通過（例如換帳號）時留在外部、只補切換，
  // 不把畫面整個換成站內。使用者點選後改回點選的那一側。
  const [fallbackSource, setFallbackSource] = useState<CompetitionSource>(COMPETITIONS_DEFAULT_SOURCE);
  const inAppOpen = gate === 'open';
  const onGate = useCallback((open: boolean, reason?: 'denied' | 'error' | 'chunk') => {
    if (open) {
      if (gateRef.current === 'closed') setFallbackSource('ext');
      gateRef.current = 'open';
      setGate('open');
      setInFailed(null);
      return;
    }
    if (reason === 'denied') {
      gateRef.current = 'closed';
      setGate('closed');
      setInFailed(null);
      return;
    }
    gateRef.current = 'pending';
    setGate('pending');
    setInAppReady(false);
    // 程式檔載入失敗時同一頁再 import 會沿用失敗結果（顧問 §3.268），不自動重試，由使用者按重試整頁重新整理。
    if (reason === 'chunk') {
      setInFailed('chunk');
      return;
    }
    // 讀取失敗：1 秒後自動重試一次，再失敗才顯示失敗畫面。網址指定外部時不自動重試，點「站內」才重讀。
    if (preferIn && !autoRetried.current) {
      autoRetried.current = true;
      if (autoRetryTimer.current != null) clearTimeout(autoRetryTimer.current);
      autoRetryTimer.current = window.setTimeout(() => {
        autoRetryTimer.current = null;
        setAttempt((n) => n + 1);
      }, 1000);
    } else {
      setInFailed('read');
    }
  }, [preferIn]);
  useEffect(() => () => {
    if (autoRetryTimer.current != null) clearTimeout(autoRetryTimer.current);
  }, []);
  // 閘門延後開始（顧問 §3.377）：外部清單讀取結束（成功、失敗、8 秒逾時都算，即 state 離開 loading）之後，
  // 才掛站內區塊、才 import 它的程式檔、才讀 cpConfig/launch；2 秒逾時從那時起算。網址帶 ?src=in 也一樣先等。
  // 有本機快取時也一樣等伺服器結果（顧問 §3.381：快取畫出時伺服器讀取與 8 秒逾時仍在進行，
  // 此時啟動閘門又會搶資源；取代「有快取就在下一個 idle 開始」）。
  // 在那之前開關開或關走同一條路徑。（11-20 staging 冷開實測：閘門同時載入 chunk＋第二條連線，
  // 把外部清單既有的 8 秒逾時推過界；取代「進頁立刻開始」。）
  // 先畫站內（preferIn，沒有 ?src=ext）時一進頁就開始；只有網址明確 ?src=ext 才等外部清單讀完。
  const [gateArmed, setGateArmed] = useState(preferIn);
  useEffect(() => {
    if (!COMPETITIONS_ENABLED || gateArmed) return;
    if (state !== 'loading') setGateArmed(true);
  }, [gateArmed, state]);
  // 2 秒逾時只給 ?src=ext 的路徑：仍停在外部，但補上切換列，點「站內」就重讀（顧問 §3.2063）。
  // 先畫站內時改用下面從進頁起算的單一上限（顧問 11-20 staging 冷開實測：
  // 內部期閘門要等登入還原＋角色讀到，冷開約 7～8 秒，2 秒必定逾時，變成骨架→外部→切換列晚到三段跳動）。
  useEffect(() => {
    if (!COMPETITIONS_ENABLED || !gateArmed || preferIn) return undefined;
    const timer = setTimeout(() => {
      if (gateRef.current !== 'pending' || inFailedRef.current) return;
      setInFailed('read');
    }, COMPETITIONS_GATE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [gateArmed]);
  const source: CompetitionSource = rawSrc === 'in' || rawSrc === 'ext' ? rawSrc : fallbackSource;
  const showInApp = inAppOpen && source === 'in';
  // 先畫站內、停在站內、閘門判定中或已通過但站內清單還沒讀好：先畫切換列與站內的載入骨架，不畫外部清單，
  // 避免先閃外部再切站內；骨架留到站內卡出現，中間不空白（11-20 實測骨架消失到卡片出現之間有一段空白）。
  const [inAppReady, setInAppReady] = useState(false);
  const onInAppReady = useCallback(() => {
    setInFailed(null);
    setInAppReady(true);
  }, []);
  const showInFailure = source === 'in' && inFailed !== null && !inAppReady;
  const pendingIn = COMPETITIONS_ENABLED && !showInFailure && source === 'in' && (gate === 'pending' || (gate === 'open' && !inAppReady));
  // 先畫站內時的單一上限：從進頁或手動重試起算（capTick），自動重試不重新起算；涵蓋「閘門定案＋站內清單讀好」。
  // 到上限還沒好就顯示站內失敗畫面，不再退回外部或關掉 ?src=in 的閘門（取代顧問 11-20 上限裁定）。
  const inAppReadyRef = useRef(false);
  inAppReadyRef.current = inAppReady;
  useEffect(() => {
    // ?src=ext 進頁時，點「站內」（capTick）才開始算。
    if (!preferIn && capTick === 0) return undefined;
    const timer = setTimeout(() => {
      if (inAppReadyRef.current || inFailedRef.current) return;
      setInFailed('read');
    }, COMPETITIONS_PREFER_IN_CAP_MS);
    return () => clearTimeout(timer);
  }, [preferIn, capTick]);
  // 先畫站內、閘門還在判定：不論選哪一側都留著切換列，點「外部」立刻看外部清單、再點「站內」回到骨架。
  // ?src=ext 進頁時，判定中不畫；讀取失敗、逾時或已改看站內才畫（顧問 §3.2063）。
  const showSourceTabs = inAppOpen || (gate === 'pending' && (preferIn || inFailed !== null || capTick > 0 || source === 'in'));
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<'save' | 'delete' | null>(null);
  // 站內的狀態下拉選單放在分類分段同一列右邊（站長 11-24，取代狀態頁籤獨立一列）；站內區塊用 portal 畫進這一格。
  // 骨架期間就留好這一格的寬度，站內清單出現時分類分段不再縮。看外部時沒有這一格，分類分段照舊整列。
  const [statusSlot, setStatusSlot] = useState<HTMLDivElement | null>(null);
  const showStatusSlot = source === 'in' && !showInFailure && (showInApp || pendingIn);

  const viewerRef = useRef(viewer);
  viewerRef.current = viewer;
  const busyRef = useRef(false);
  const loadSeq = useRef(0);
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  // 目前這份清單是替哪個帳號讀的；寫快取一律用它，不用寫入當下的帳號（避免換帳號後寫錯格）。
  const loadedUid = useRef<string | null>(viewer.uid ?? null);

  const load = useCallback(async (): Promise<void> => {
    const seq = ++loadSeq.current;
    const uid = viewerRef.current.uid ?? null;
    setState('loading');
    const timer = setTimeout(() => {
      if (seq === loadSeq.current) setState('error');
    }, TOURNAMENTS_LOAD_TIMEOUT_MS);
    try {
      const list = await loadTournamentCards();
      if (seq !== loadSeq.current) return;
      // 只有伺服器確認過的清單（與之後寫入的本機更新）才寫進快取。
      // 進頁後立刻離開時，晚到的結果被序號丟棄、也不寫快取；下次進頁照常重讀（顧問 §3.233 ① MiMo P3-5，接受）。
      loadedUid.current = uid;
      writeCardsCache(uid, list);
      setCards(list);
      setState('ready');
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[tournaments] load failed', err);
      if (seq !== loadSeq.current) return;
      setState('error');
    } finally {
      clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      loadSeq.current += 1;
    };
  }, [load]);

  // 停在頁面上時換帳號或登出：清掉前一個帳號的清單並重讀（只有換帳號時才多這一次讀取）。
  const mountedUid = useRef(viewer.uid ?? null);
  useEffect(() => {
    const uid = viewer.uid ?? null;
    if (uid === mountedUid.current) return;
    mountedUid.current = uid;
    setCards([]);
    // 換帳號不沿用上一個人的讀取失敗；站內區塊自己會為新帳號重讀。登入還原時沒有失敗就不動 12 秒上限。
    autoRetried.current = false;
    if (autoRetryTimer.current != null) {
      clearTimeout(autoRetryTimer.current);
      autoRetryTimer.current = null;
    }
    if (inFailedRef.current === 'read') {
      setInFailed(null);
      setCapTick((n) => n + 1);
    }
    void load();
  }, [viewer.uid, load]);

  const todayKey = taipeiTodayKey(Date.now());
  const extSports = useMemo(() => sportsOfCards(cards), [cards]);
  // 看畫面實際畫的是哪一側：閘門沒過時 source 仍是 'in'，畫的卻是外部清單。
  const showExt = !(showInApp || pendingIn || showInFailure);
  // 運動和右上角是同一個值（站長 12-23，取代原本這頁自己選、清單沒有就退回全部）：清單沒有這項運動時不改選擇，改給一顆「看全部運動」。
  // 站內有沒有由站內區塊看自己的清單判斷，這裡只管外部。
  const noSport = sport !== 'all' && !extSports.includes(sport);
  const showAllSports = (): void => {
    // 這顆按鈕按下就消失，焦點先交給運動選單。
    document.querySelector<HTMLElement>('.cpl-headdd button')?.focus({ preventScroll: true });
    setSport('all');
  };
  const sportEmpty = sport !== 'all' ? (
    <>
      <p>{t('tournaments.emptySport', { sport: sportText(sport) })}</p>
      <Button variant="secondary" size="sm" data-sport-all="" onClick={showAllSports}>{t('tournaments.showAllSports')}</Button>
    </>
  ) : null;
  // 站內載入骨架：閘門與清單讀好前由這頁畫；先畫快照但篩選後沒有卡時由站內區塊畫。
  const listLoading = (
    <div class="cpl-skel" aria-busy="true" data-cp-pending-in="1">
      <div class="reg-loading" role="status" style="white-space:nowrap">{t('tournaments.loading')}</div>
      <div aria-hidden="true">
        <div class="cpl-skel__card" />
        <div class="cpl-skel__card" />
        <div class="cpl-skel__card" />
      </div>
    </div>
  );
  const visible = useMemo(
    () => filterTournamentCards(cards, tab, showEnded, todayKey, sport),
    [cards, tab, showEnded, todayKey, sport],
  );

  const openEditor = (card: TournamentCard | null): void => {
    if (!canManageTournamentCards(viewerRef.current)) {
      toast.show({ message: t('tournaments.toast.denied'), tone: 'error' });
      return;
    }
    setEditing({ card, id: card ? card.id : newTournamentCardId() });
  };

  const closeEditor = (): void => {
    if (busyRef.current) return;
    setEditing(null);
  };

  const handleSubmit = async (write: TournamentCardWrite, imageDataUrl: string | null): Promise<void> => {
    const target = editing;
    if (!target || busyRef.current) return;
    const actor = viewerRef.current;
    if (!canManageTournamentCards(actor)) {
      toast.show({ message: t('tournaments.toast.denied'), tone: 'error' });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setBusyAction('save');
    try {
      let image: UploadedImage | null = null;
      if (imageDataUrl) {
        toast.show({ message: t('tournaments.toast.uploading'), tone: 'info' });
        image = await uploadTournamentCardImage(target.id, imageDataUrl, actor);
        if (!image) {
          toast.show({ message: t('tournaments.toast.saveError'), tone: 'error' });
          return;
        }
      }
      const saved = await saveTournamentCard(
        { existing: target.card, id: target.id, write, image },
        actor,
      );
      const next = sortTournamentCards([saved, ...cardsRef.current.filter((card) => card.id !== saved.id)]);
      writeCardsCache(loadedUid.current, next);
      setCards(next);
      toast.show({ message: t('tournaments.toast.saved'), tone: 'success' });
      busyRef.current = false;
      setEditing(null);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[tournaments] save failed', err);
      const message = err instanceof TournamentCardError && err.code === 'image-too-large'
        ? t('tournaments.toast.imageTooLarge')
        : t('tournaments.toast.saveError');
      toast.show({ message, tone: 'error' });
    } finally {
      busyRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
  };

  const handleDelete = async (card: TournamentCard): Promise<void> => {
    if (busyRef.current) return;
    const actor = viewerRef.current;
    if (!canManageTournamentCards(actor)) {
      toast.show({ message: t('tournaments.toast.denied'), tone: 'error' });
      return;
    }
    // 危險確認框（清-5）：確定鈕畫成紅框；訊息、流程照舊。
    if (!(await dangerConfirm(t('tournaments.confirmDelete', { name: card.name })))) return;
    busyRef.current = true;
    setBusy(true);
    setBusyAction('delete');
    try {
      await deleteTournamentCard(card, actor);
      const next = cardsRef.current.filter((item) => item.id !== card.id);
      writeCardsCache(loadedUid.current, next);
      setCards(next);
      toast.show({ message: t('tournaments.toast.deleted'), tone: 'success' });
      busyRef.current = false;
      setEditing(null);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[tournaments] delete failed', err);
      toast.show({ message: t('tournaments.toast.deleteError'), tone: 'error' });
    } finally {
      busyRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
  };

  const handleCardClick = (event: JSX.TargetedMouseEvent<HTMLAnchorElement>, url: string): void => {
    if (shouldLeaveAnchorClick(event)) return;
    event.preventDefault();
    openCardLink(url);
  };

  const retryInApp = (): void => {
    if (inFailed === 'chunk') {
      if (isSubmitting()) {
        showReloadBusyToast();
        return;
      }
      // 與 App.tsx 路由錯誤畫面的重試同一套。
      void refreshThenReload({ onBlocked: () => showReloadBusyToast() });
      return;
    }
    // 讀取失敗：重掛站內區塊並以 fresh 重讀，12 秒上限重新起算。
    if (autoRetryTimer.current != null) {
      clearTimeout(autoRetryTimer.current);
      autoRetryTimer.current = null;
    }
    setInFailed(null);
    setInAppReady(false);
    gateRef.current = 'pending';
    setGate('pending');
    setAttempt((n) => n + 1);
    setCapTick((n) => n + 1);
  };

  const chooseSource = (next: CompetitionSource): void => {
    const path = tournamentsSourcePath(window.location.pathname, window.location.search, next);
    const go = location.route as undefined | ((url: string, replace?: boolean) => void);
    setFallbackSource(next);
    if (next === 'in' && source !== 'in') {
      if (inFailed === 'read') retryInApp();
      else if (!preferIn && !inAppReady) setCapTick((n) => n + 1);
    }
    if (typeof go === 'function') go(path, true);
  };

  const onSourceKey = (event: JSX.TargetedKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: CompetitionSource = source === 'in' ? 'ext' : 'in';
    chooseSource(next);
    const nextId = next === 'in' ? 'tournaments-source-in' : 'tournaments-source-ext';
    queueMicrotask(() => document.getElementById(nextId)?.focus());
  };

  // 新外觀對所有人一次到位（清-3）：最外層一律 data-d2；有切換而且正在看外部時 #page-tournaments 加 d2-ext（只換顏色）。
  // 沒有切換時（功能開關關閉、閘門沒過、?src=ext 判定中）標題「賽事」看得見，其餘版面與有切換時相同。
  const extTinted = showSourceTabs && source === 'ext';
  const editIcon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
    </svg>
  );

  return (
    <div class="legacy-ui tournaments-root" data-d2="1" data-cp-gate={COMPETITIONS_ENABLED ? gate : undefined}>
      <section class={`page active tc-page${extTinted ? ' d2-ext' : ''}`} id="page-tournaments">
        <div class="page-header cpl-head">
          <button
            class="back-btn"
            type="button"
            aria-label={lt('返回', '返回')}
            data-i18n-aria-label="返回"
            onClick={() => location.route('/')}
          >
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                d="M15 6l-6 6 6 6"
                fill="none"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <h2 class={`page-header-title${showSourceTabs ? ' cpl-vh' : ''}`}>{t('tournaments.heading')}</h2>
          {showSourceTabs ? (
            <div class="cpl-src" role="tablist" aria-label={t('tournaments.sourceLabel')}>
              <button
                id="tournaments-source-in"
                type="button"
                role="tab"
                aria-selected={source === 'in'}
                aria-controls="tournaments-source-panel"
                class={source === 'in' ? 'on' : ''}
                onClick={() => chooseSource('in')}
                onKeyDown={onSourceKey}
              >
                {t('tournaments.sourceIn')}
              </button>
              <button
                id="tournaments-source-ext"
                type="button"
                role="tab"
                aria-selected={source === 'ext'}
                aria-controls="tournaments-source-panel"
                class={source === 'ext' ? 'on' : ''}
                onClick={() => chooseSource('ext')}
                onKeyDown={onSourceKey}
              >
                {t('tournaments.sourceOut')}
              </button>
            </div>
          ) : null}
          <div class="cpl-headdd">
            <MenuSelect
              label={t('tournaments.sport')}
              value={sport}
              options={[
                { value: 'all', label: t('tournaments.sportAll') },
                ...SPORTS.map((item) => ({ value: item.key, label: sportText(item.key) })),
              ]}
              onChange={setSport}
              buttonText={sport === 'all' ? t('tournaments.sport') : undefined}
              active={sport !== 'all'}
            />
          </div>
        </div>

        <div class="cpl-segrow">
        <div class="cpl-seg" role="tablist">
          {TOURNAMENT_CARD_TABS.map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              class={`cpl-seg__tab${tab === value ? ' on' : ''}`}
              aria-selected={tab === value}
              onClick={() => setTab(value)}
            >
              {t(`tournaments.tab.${value}`)}
            </button>
          ))}
        </div>
        {showStatusSlot ? <div class="cpl-segdd" ref={setStatusSlot} /> : null}
        </div>
        <div class="cpl-panel" role="tabpanel" id={showSourceTabs ? 'tournaments-source-panel' : undefined}>
          {gateArmed ? <InAppCompetitionsSlot key={attempt} sport={sport} sportEmpty={sportEmpty} listLoading={listLoading} tab={tab} main={source === 'in' && location.path === '/tournaments'} active={showInApp} fresh={attempt > 0} onGate={onGate} onReady={onInAppReady} statusSlot={showStatusSlot ? statusSlot : null} /> : null}
          {showInFailure ? (
            <div class="cpl-xstatus" role="alert">
              <p>{t('tournaments.loadError')}</p>
              <button type="button" class="outline-btn" onClick={retryInApp}>
                {t('tournaments.retry')}
              </button>
            </div>
          ) : null}
          {pendingIn ? listLoading : null}
          {!showExt ? null : (
          <div class="cpl-xpanel">
            {/* 外部清單的外觀照 0.20261121a（8bbf5cea，11-21 01:00 正式站）：玻璃面板、「＋ 新增賽事」一列靠右、
                「顯示已結束」一列靠右、大卡片（站長 11-22，取代 cpl-xlist 淡底框＋cpl-xrow 橫列小縮圖）。
                class 改名 cpl-x*，不與俱樂部卡 .tc-card 撞名；「＋ 新增賽事」只在外部分頁（站長 11-20）。 */}
            {/* 站長 11-22：「顯示已結束」與「＋ 新增賽事」同一列（取代各佔一列靠右，左側留白太多），共用站內的篩選列樣式 */}
            <div class="cpl-bar">
              <label class="cpl-sw">
                <span>{t('tournaments.showEnded')}</span>
                <span class="toggle-switch">
                  <input
                    type="checkbox"
                    id="tc-show-ended"
                    checked={showEnded}
                    onChange={(event) => setShowEnded(event.currentTarget.checked)}
                  />
                  <span class="toggle-slider" />
                </span>
              </label>
              {canManage ? (
                <Button variant="primary" size="sm" id="tc-add-btn" onClick={() => openEditor(null)}>{t('tournaments.add')}</Button>
              ) : null}
            </div>

            {/* 舊快取裡沒有這項運動，不代表伺服器也沒有：讀完前照樣畫載入中 */}
            {state === 'loading' && (cards.length === 0 || noSport) ? (
              <div aria-busy="true">
                <div class="reg-loading" role="status" style="white-space:nowrap">{t('tournaments.loading')}</div>
                <div class="reg-loading-skeleton" aria-hidden="true">
                  <div class="reg-loading-skeleton-row" />
                  <div class="reg-loading-skeleton-row" />
                  <div class="reg-loading-skeleton-row" />
                </div>
              </div>
            ) : null}
            {state === 'error' ? (
              <div class="cpl-xstatus" role="alert">
                <p>{t('tournaments.loadError')}</p>
                <button type="button" class="outline-btn" onClick={() => void load()}>
                  {t('tournaments.retry')}
                </button>
              </div>
            ) : null}
            {state === 'ready' && visible.length === 0 ? (
              noSport ? <div class="cpl-xstatus">{sportEmpty}</div> : <p class="cpl-xstatus">{t('tournaments.empty')}</p>
            ) : null}

            {visible.map((card) => {
              const ended = isTournamentCardEnded(card, todayKey);
              return (
                <div key={card.id} class={`cpl-xcard${ended ? ' ended' : ''}`} data-card-id={card.id}>
                  <a
                    class="cpl-xcard__link"
                    href={card.url}
                    onClick={(event) => handleCardClick(event, card.url)}
                  >
                    {card.image
                      ? <img class="cpl-xcard__img" src={card.image} alt="" loading="lazy" />
                      : <div class={externalCoverClass(card.type)} aria-hidden="true" />}
                    <div class="cpl-xcard__body">
                      <div class="cpl-xcard__text">
                        <div class="cpl-xcard__name">{card.name}</div>
                        <div class="cpl-xcard__date">{formatCardDates(card)}</div>
                      </div>
                      <span class={externalChipClass(card.type, inAppOpen)}>{t(`tournaments.tab.${card.type}`)}</span>
                    </div>
                  </a>
                  {canManage ? (
                    <button
                      type="button"
                      class="cpl-xcard__edit"
                      aria-label={t('tournaments.edit')}
                      onClick={() => openEditor(card)}
                    >
                      {editIcon}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
          )}
        </div>

        {editing ? (
          <TournamentCardForm
            key={editing.id}
            card={editing.card}
            busy={busy}
            busyAction={busyAction}
            onSubmit={(write, imageDataUrl) => void handleSubmit(write, imageDataUrl)}
            onDelete={(card) => void handleDelete(card)}
            onClose={closeEditor}
          />
        ) : null}
      </section>
    </div>
  );
}
