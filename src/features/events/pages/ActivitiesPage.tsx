import { taipeiParts } from '@/core/taipei-time';
import { UNAVAILABLE_FEATURE_MSG } from '@/core/unavailable';
import { SHOW_FAVORITES } from '@/core/hidden-features';
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useLocation } from 'preact-iso';
import type { ComponentType } from 'preact';
import { drawerOwnActivityManage } from '@/core/drawer-access';
import {
  getActiveSport,
  normalizeActiveSport,
  useActiveSport,
} from '@/core/sport-filter';
import { useSwipeTabs } from '@/core/use-swipe-tabs';
import { lt, useT, getCurrentLocale } from '@/i18n/i18n';
import { localizedMonth } from '../data/month-label';
import { toast } from '@/ui/Toast';
import { BusySpinner } from '@/ui/BusySpinner';
import { useViewer } from '@/features/profile/data/viewer';
import {
  loadEventFormModal,
  scheduleEventFormPrefetch,
  type EventFormModalComponent,
} from '@/features/home/data/event-form-loader';
import { openEventForm } from '../components/event-form/create-resume-loader';
import { useCreateEventEntry } from '../components/event-form/use-create-event-entry';
import { useEventFormPostSave } from '../components/event-form/use-event-form-post-save';
import {
  TimelineEventCard,
  getEventAllowedGender,
  type LegacyEventDoc,
} from '../components/legacy/TimelineEventCard';
import { EndedFold, endedFoldInstanceKey } from '../components/legacy/EndedFold';
import { shouldFoldTimelineEvent } from '../data/timeline-fold';
import { ExternalTransitCard } from '../components/legacy/ExternalTransitCard';
import {
  NEARBY_DISABLED_MSG,
  SHARED_TOAST_FAIL,
  shareCurrentActivityUrl,
  type ActivityShareFilters,
} from '../data/activity-share';
import { publicEventHref } from '../data/presentation';
import { SPORTS, eventSportTag } from '../data/sports';
import { isEventInEndedTab, normalizeListTab } from '../data/terminal';
import { VISIBLE_ACTIVITY_CATEGORIES, getEventIntensity, isIntensityLevel, type IntensityLevel } from '../data/activity-categories';
import type { RegistrationDoc } from '../data/types';
import { useEvents } from '../data/use-events';
import { loadViewerRegistrations } from '../data/viewer-registrations';
import { getVisibleEvents } from '../data/visibility';
import {
  loadFavorites,
  saveFavorites,
  toggleEventInFavorites,
  type FavoritesDoc,
} from '../data/favorites';
import { useDebouncedValue } from '../data/use-debounced-value';
import { useFemalePetals } from '../components/legacy/use-female-petals';
import '../legacy/activity.css';
import '../components/legacy/activity-search.css';
import '../components/legacy/activity-list-extra.css';
import '../components/legacy/activity-head.css';
import { ActivityRegionPicker } from '../components/legacy/ActivityRegionPicker';
import type { ActivityCalendarProps } from '../components/legacy/ActivityCalendar';

/**
 * 表單 chunk 還沒到：沿用建立活動彈窗殼與列表的 `.reg-loading`，外觀不變。
 * 不加 open 與 aria-modal：重載前的安全檢查會當成開著的彈窗，缺檔時就不會自動重載（只是等待，沒有會遺失的內容）。
 * 打開的樣子由 activity-list-extra.css 的 .ce-form-loading 給。
 */
function EventFormLoadingShell(props: { onClose: () => void }): JSX.Element {
  return createPortal(
    <div class="legacy-ui create-event-modal-open ce-form-loading">
      <div id="modal-overlay" class="modal-overlay" />
      <div
        class="modal create-event-modal-v2-shell ce-v2-enabled"
        id="create-event-modal"
        role="dialog"
        aria-busy="true"
        aria-labelledby="ce-form-loading-title"
        data-no-backdrop-close="1"
      >
        <div class="modal-header">
          <h3 id="ce-form-loading-title" style="white-space:nowrap">
            {lt('新增活動', '新增活動')}
          </h3>
          <button type="button" class="modal-close" aria-label={lt('關閉', '關閉')} onClick={props.onClose}>✕</button>
        </div>
        <div class="modal-body">
          <div class="reg-loading" role="status" data-i18n="活動資料載入中..." style="white-space:nowrap">
            {lt('活動資料載入中...', '活動資料載入中...')}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// M-071：月曆載入中骨架（同 A pages/activity.html #activity-calendar 內容）。
function CalendarSkeleton(): JSX.Element {
  return (
    <div class="evt-cal-skeleton" aria-hidden="true">
      <div class="evt-cal-skeleton-cell" />
      <div class="evt-cal-skeleton-cell" />
      <div class="evt-cal-skeleton-cell" />
      <div class="evt-cal-skeleton-cell" />
      <div class="evt-cal-skeleton-cell" />
      <div class="evt-cal-skeleton-cell" />
      <div class="evt-cal-skeleton-cell" />
    </div>
  );
}

interface ViewerRegistrationsState {
  uid: string | null;
  docs: RegistrationDoc[];
}

interface DayGroup {
  day: number;
  dayName: string;
  events: LegacyEventDoc[];
}

const DAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'] as const;
// U-020：共用 core/unavailable 的提示文字。
const UNAVAILABLE_MSG = UNAVAILABLE_FEATURE_MSG;

const REGION_SLUGS: Readonly<Record<string, string>> = {
  all: '全部',
  north: '北部',
  central: '中部',
  south: '南部',
  'east-islands': '東部&外島',
};

const ACTIVITY_URL_TYPES = ['play', 'camp', 'watch', 'external'] as const;
const ACTIVITY_URL_FILTER_KEYS = ['region', 'sport', 'tab', 'type'] as const;

function normalizeActivityUrlRegion(value: string | null | undefined): string {
  const raw = String(value ?? '').trim().replace(/&amp;/g, '&');
  if (!raw) return '全部';
  const lower = raw.toLowerCase();
  if (REGION_SLUGS[lower]) return REGION_SLUGS[lower]!;
  return Object.values(REGION_SLUGS).includes(raw) ? raw : '全部';
}

function getActivityRegionSlug(region: string): string {
  const normalized = normalizeActivityUrlRegion(region);
  const found = Object.entries(REGION_SLUGS).find(([, label]) => label === normalized);
  return found ? found[0] : 'all';
}

function normalizeActivityUrlType(value: string | null | undefined): string {
  const raw = String(value ?? '').trim();
  return (ACTIVITY_URL_TYPES as readonly string[]).includes(raw) ? raw : '';
}

type ActivityListTab = 'normal' | 'female' | 'calendar' | IntensityLevel;

/** 已開放的頁籤；分類頁籤由 activity-categories 設定表決定（預留未顯示的不算）。 */
function isKnownActivityTab(tab: string): tab is ActivityListTab {
  return tab === 'normal' || tab === 'female' || tab === 'calendar' || isIntensityLevel(tab);
}

function readUrlFilters(urlStr: string): {
  hasExplicit: boolean;
  hasSportParam: boolean;
  region: string;
  sport: string;
  tab: ActivityListTab;
  type: string;
} {
  const parsed = new URL(urlStr || '/activities', 'https://toosterx.invalid');
  const params = parsed.searchParams;
  const hasExplicit = ACTIVITY_URL_FILTER_KEYS.some((key) => params.has(key));
  const hasSportParam = params.has('sport');
  const requestedTab = params.get('tab');
  const normalizedTab = normalizeListTab(requestedTab);
  return {
    hasExplicit,
    hasSportParam,
    region: normalizeActivityUrlRegion(params.get('region')),
    sport: normalizeActiveSport(params.get('sport')),
    tab: isKnownActivityTab(normalizedTab) ? normalizedTab : 'normal',
    type: normalizeActivityUrlType(params.get('type')),
  };
}

function normalizeActivitySearchValue(value: unknown): string {
  return String(value || '')
    .replace(/\u81fa/g, '\u53f0')
    .toLowerCase()
    .replace(/[^\w\u3400-\u9fff]+/g, '');
}

function fuzzyTextContains(text: string, keyword: string): boolean {
  const hay = normalizeActivitySearchValue(text);
  const needle = normalizeActivitySearchValue(keyword);
  if (!needle) return true;
  if (!hay) return false;
  if (hay.includes(needle)) return true;
  let pos = 0;
  for (let i = 0; i < needle.length; i++) {
    const ch = needle[i];
    if (!ch) continue;
    pos = hay.indexOf(ch, pos);
    if (pos === -1) return false;
    pos++;
  }
  return true;
}

function getActivitySearchText(e: LegacyEventDoc): string {
  const tag = eventSportTag(e) || e.sport || '';
  const sportLabel = SPORTS.find((s) => s.sportTag === tag)?.label ?? '';
  return [
    e.title,
    e.location,
    e.venue,
    e.region,
    e.date,
    e.hostName,
    e.creatorName,
    e.organizer,
    e.host,
    e.type,
    e.sportTag,
    sportLabel,
  ].filter(Boolean).join(' ');
}

function matchesActivityKeyword(e: LegacyEventDoc, keyword: string): boolean {
  const tokens = String(keyword || '')
    .trim()
    .split(/\s+/)
    .map((token) => normalizeActivitySearchValue(token))
    .filter(Boolean);
  if (!tokens.length) return true;
  const text = getActivitySearchText(e);
  return tokens.every((token) => fuzzyTextContains(text, token));
}

function filterByRegionTab(events: LegacyEventDoc[], tab: string): LegacyEventDoc[] {
  const active = tab || '全部';
  if (active === '全部') return events;
  return events.filter((e) => {
    if (!e.regionEnabled && !e.region) return true;
    if (e.regionEnabled === false) return true;
    return e.region === active;
  });
}

function filterBySportTag(events: LegacyEventDoc[], tag: string): LegacyEventDoc[] {
  const active = tag || 'all';
  if (active === 'all') return events;
  return events.filter((e) => (eventSportTag(e) || 'football') === active);
}

export default function ActivitiesPage(): JSX.Element {
  const t = useT();
  const viewer = useViewer();
  const location = useLocation();
  const data = useEvents(viewer.uid);

  const initialUrlFilters = useMemo(() => readUrlFilters(location.url), []);
  const [globalSport, setGlobalSport] = useActiveSport();

  const [searchOpen, setSearchOpen] = useState(false);
  const createEntry = useCreateEventEntry(viewer);
  const onFormSaved = useEventFormPostSave({
    viewer,
    close: createEntry.closeForm,
    refresh: () => data.retry(),
  });
  const [filterType, setFilterType] = useState<string>(() => initialUrlFilters.type);
  // U-027：輸入框即時顯示，實際篩選延遲 150ms。
  const [keywordInput, setKeywordInput] = useState('');
  const debouncedKeyword = useDebouncedValue(keywordInput, 150);
  const filterKeyword = debouncedKeyword.value;
  const keywordInputRef = useRef<HTMLInputElement>(null);
  const [regionTab, setRegionTab] = useState<string>(() => initialUrlFilters.region);
  const [pendingEventId, setPendingEventId] = useState<string | null>(null);
  const [viewerRegistrations, setViewerRegistrations] = useState<ViewerRegistrationsState>({
    uid: null,
    docs: [],
  });
  const registrationRequestSeq = useRef(0);
  const lastSyncedUrlRef = useRef<string>(location.url);
  // M-076：卡片收藏狀態（心／資料同步都以此為準）
  const [favorites, setFavorites] = useState<FavoritesDoc>({ events: [], tournaments: [] });
  const favoritesRequestSeq = useRef(0);
  const favoritesRef = useRef<FavoritesDoc>({ events: [], tournaments: [] });
  const [transitEvent, setTransitEvent] = useState<LegacyEventDoc | null>(null);
  const activityListRef = useRef<HTMLDivElement>(null);
  const activityTabsRef = useRef<HTMLDivElement>(null);
  // 2026-11-13 黏頂：量篩選列實際高度（字級、語系、換行都會變），月份標題貼在它下方。
  const stickyFiltersRef = useRef<HTMLDivElement>(null);
  const [stickyFiltersHeight, setStickyFiltersHeight] = useState(0);
  useEffect(() => {
    const el = stickyFiltersRef.current;
    if (!el) return undefined;
    const measure = (): void => setStickyFiltersHeight(Math.ceil(el.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const showCreateButton = createEntry.canCreate;
  const showManageEntry = useMemo(
    () => drawerOwnActivityManage(viewer),
    [viewer],
  );

  const urlFilters = readUrlFilters(location.url);
  const activeTab = urlFilters.tab;
  // M-024：網址帶 ?sport= 時優先並同步回全站；沒帶時套用全站記憶的 activeSport
  const effectiveSport = urlFilters.hasSportParam
    ? urlFilters.sport
    : (globalSport || getActiveSport() || 'all');

  // 2026-11-13 頂部 C 方案：頁籤列可左右滑，右邊地區鈕會隨地區名變寬；切頁籤或地區後把目前頁籤捲進可見範圍（右緣 16px 淡出不算）。
  useEffect(() => {
    const box = activityTabsRef.current;
    const current = box?.querySelector<HTMLElement>('.tab.active');
    if (!box || !current) return undefined;
    const raf = requestAnimationFrame(() => {
      const b = box.getBoundingClientRect();
      const a = current.getBoundingClientRect();
      if (a.left < b.left) box.scrollLeft -= b.left - a.left + 4;
      else if (a.right > b.right - 16) box.scrollLeft += a.right - (b.right - 16) + 4;
    });
    return () => cancelAnimationFrame(raf);
  }, [activeTab, regionTab]);

  const petalsCanvasRef = useRef<HTMLCanvasElement>(null);
  // M-074：切到女生專屬頁籤時在既有 canvas 上飄花瓣（照 A `_startActivityFemalePetals`）。
  useFemalePetals(petalsCanvasRef, activeTab === 'female');

  // 開團表單改為打開時才下載，與首頁共用 loadEventFormModal（單例；失敗清掉 inflight，L-08）。
  // 列表的 activity.css 仍由本頁直接引入，不跟表單 chunk 走。
  const [FormModal, setFormModal] = useState<EventFormModalComponent | null>(null);
  const formOpen = createEntry.formOpen;
  const closeForm = createEntry.closeForm;
  useEffect(() => {
    if (!formOpen || FormModal) return undefined;
    return openEventForm(
      loadEventFormModal,
      // 元件是函式，包一層才不會被 setState 當成 updater。
      (component) => setFormModal(() => component),
      () => toast.show({
        message: lt('活動建立功能載入失敗，請稍後再試', '活動建立功能載入失敗，請稍後再試'),
      }),
      closeForm,
    );
  }, [formOpen, FormModal]);
  useEffect(() => {
    if (!createEntry.canCreate) return undefined;
    return scheduleEventFormPrefetch();
  }, [createEntry.canCreate]);

  async function handleOpenCreateEvent(): Promise<void> {
    // chunk 還沒到時再點會重開類型選擇。只擋這次等待，表單掛上後恢復原行為。
    if (formOpen && !FormModal) return;
    // 個人資料（含 editors 程式）讀完、開出類型選擇後才下載表單，不跟按下後必要的那段搶頻寬（站長 12-01，與首頁同做法）。
    // 取代：原本一按就同時下載表單。空閒預載（scheduleEventFormPrefetch）照舊。
    if (await createEntry.onClick()) loadEventFormModal().catch(() => undefined);
  }

  // 當外部改變 location.url（例如首次進入帶 ?sport=、?region=、?type=、?tab=）時同步進狀態與全站運動
  useEffect(() => {
    const parsed = readUrlFilters(location.url);
    const current = new URL(location.url, 'https://toosterx.invalid');
    const requestedTab = current.searchParams.get('tab');
    if (requestedTab !== null && !isKnownActivityTab(requestedTab)) {
      const nextTab = normalizeListTab(requestedTab);
      current.searchParams.set('tab', isKnownActivityTab(nextTab) ? nextTab : 'normal');
      location.route(`${current.pathname}${current.search}${current.hash}`, true);
      return;
    }

    if (parsed.hasSportParam && parsed.sport !== getActiveSport()) {
      setGlobalSport(parsed.sport);
    }
    if (location.url !== lastSyncedUrlRef.current && parsed.hasExplicit) {
      setRegionTab(parsed.region);
      setFilterType(parsed.type);
      lastSyncedUrlRef.current = location.url;
    }
  }, [location.url, location.route, setGlobalSport]);

  // M-024：當運動／地區／類型在活動頁變動時，照 A `_syncActivityUrlFilters` 同步到網址
  // 全站運動是這次 render 才改的（使用者從頂部下拉選）→ 用全站值寫網址；
  // 否則（剛進頁、網址帶 ?sport=）保留網址上的值，避免讀網址的同步還沒跑完就把分享連結的運動參數清掉。
  const prevGlobalSportRef = useRef(globalSport);
  useEffect(() => {
    const globalChanged = prevGlobalSportRef.current !== globalSport;
    prevGlobalSportRef.current = globalSport;
    const current = new URL(location.url, 'https://toosterx.invalid');
    if (current.pathname && current.pathname !== '/activities') return;

    const regionSlug = getActivityRegionSlug(regionTab);
    if (regionSlug !== 'all') {
      current.searchParams.set('region', regionSlug);
    } else {
      current.searchParams.delete('region');
    }

    const normSport = normalizeActiveSport(globalChanged ? globalSport : effectiveSport);
    if (normSport !== 'all') {
      current.searchParams.set('sport', normSport);
    } else {
      current.searchParams.delete('sport');
    }

    if (filterType) {
      current.searchParams.set('type', filterType);
    } else {
      current.searchParams.delete('type');
    }

    const target = `${current.pathname || '/activities'}${current.search}${current.hash}`;
    lastSyncedUrlRef.current = target;
    if (target !== location.url) {
      location.route(target, true);
    }
  }, [regionTab, globalSport, effectiveSport, filterType, location.url, location.route]);

  useEffect(() => {
    const sequence = ++registrationRequestSeq.current;
    const uid = viewer.uid;

    if (!uid) {
      setViewerRegistrations({ uid: null, docs: [] });
      return;
    }

    setViewerRegistrations({ uid, docs: [] });
    let cancelled = false;

    loadViewerRegistrations(uid)
      .then((docs) => {
        if (cancelled || sequence !== registrationRequestSeq.current) return;
        setViewerRegistrations({ uid, docs });
      })
      .catch(() => {
        if (cancelled || sequence !== registrationRequestSeq.current) return;
        setViewerRegistrations({ uid, docs: [] });
      });

    return () => {
      cancelled = true;
    };
  }, [viewer.uid]);

  // M-076：viewer.uid 變動時讀取 `users/{uid}.favorites`（照 A `_getFavorites`；失敗視為空收藏）
  useEffect(() => {
    if (!SHOW_FAVORITES) return;
    const sequence = ++favoritesRequestSeq.current;
    const uid = viewer.uid;
    if (!uid) {
      favoritesRef.current = { events: [], tournaments: [] };
      setFavorites({ events: [], tournaments: [] });
      return;
    }
    favoritesRef.current = { events: [], tournaments: [] };
    setFavorites({ events: [], tournaments: [] });
    let cancelled = false;
    loadFavorites(uid)
      .then((fav) => {
        if (cancelled || sequence !== favoritesRequestSeq.current) return;
        favoritesRef.current = fav;
        setFavorites(fav);
      })
      .catch(() => {
        if (cancelled || sequence !== favoritesRequestSeq.current) return;
        favoritesRef.current = { events: [], tournaments: [] };
        setFavorites({ events: [], tournaments: [] });
      });
    return () => { cancelled = true; };
  }, [viewer.uid]);

  function switchActivityTab(nextTab: string, e?: MouseEvent): void {
    if (e) e.stopPropagation();
    // 照 A _setActivityTab：切到月曆捲回頂端
    if (nextTab === 'calendar') {
      try { window.scrollTo(0, 0); } catch { /* 環境未提供捲動。 */ }
    }
    const next = new URL(location.url, 'https://toosterx.invalid');
    next.searchParams.set('tab', normalizeListTab(nextTab));
    const target = `${next.pathname}${next.search}${next.hash}`;
    lastSyncedUrlRef.current = target;
    location.route(target);
  }

  function handleUnavailableFeature(e?: MouseEvent): void {
    if (e) e.stopPropagation();
    // 下一批補：收藏愛心、主辦方排行
    toast.show({ message: UNAVAILABLE_MSG });
  }

  // M-073：分享當前活動分類網址，照 A `shareCurrentActivityUrl`
  function handleShareCurrentActivityUrl(e?: MouseEvent): void {
    if (e) e.stopPropagation();
    const filters: ActivityShareFilters = {
      region: regionTab,
      sport: effectiveSport || 'all',
      tab: activeTab,
      type: filterType,
    };
    shareCurrentActivityUrl(filters, {
      showToast: (message) => toast.show({ message }),
    }).catch(() => {
      // L-07：獨立非同步 Promise 自行捕捉錯誤
      toast.show({ message: SHARED_TOAST_FAIL });
    });
  }

  // M-073：附近活動地圖在 B 一律停用外觀，點擊照 A 停用分支原文
  function handleNearbyActivity(e?: MouseEvent): void {
    if (e) e.stopPropagation();
    toast.show({ message: NEARBY_DISABLED_MSG });
  }

  function handleSelectCard(event: LegacyEventDoc): void {
    // M-078：外部活動開中繼卡、不換頁，照 A `openTimelineEventDetail` 開頭
    if (event.type === 'external' && event.externalUrl) {
      setTransitEvent(event);
      return;
    }
    // 連帶 M-077：同一張卡已在開啟中時直接 return，不重複 route
    if (pendingEventId === event.id) return;
    const href = publicEventHref(event);
    if (!href) return;
    setPendingEventId(event.id ?? null);
    location.route(href);
  }


  // M-076：卡片愛心切換收藏（樂觀更新；失敗還原）。點擊前先阻擋「未登入」。
  function handleToggleFavorite(targetEvent: LegacyEventDoc): void {
    const eventId = targetEvent.id;
    if (!eventId) return;
    const uid = viewer.uid;
    if (!uid) {
      // 照 A `_requireProtectedActionLogin(..., { suppressToast: true })`：不提示直接登入
      void import('@/data/auth')
        .then((m) => m.signIn())
        .catch(() => { /* 登入失敗不處理 */ });
      return;
    }
    // 用 ref 讀最新狀態，避免連點時拿舊閉包。
    const current = favoritesRef.current;
    const { next, added } = toggleEventInFavorites(current, eventId);
    favoritesRef.current = next;
    setFavorites(next);
    saveFavorites(uid, next)
      .then(() => {
        toast.show({
          message: added
            ? lt('toast.favoriteAdded', '已加入收藏')
            : lt('toast.favoriteRemoved', '已取消收藏'),
        });
      })
      .catch(() => {
        // ASSUMPTION：A 是 fire-and-forget；B 失敗時還原（期間若又點過，以後來的狀態為準不還原）。
        if (favoritesRef.current === next) {
          favoritesRef.current = current;
          setFavorites(current);
        }
        toast.show({ message: t('events.detailPage.actionError') });
      });
  }

  function handleCloseTransitCard(): void {
    setTransitEvent(null);
  }

  // U-027：點清除鈕清空關鍵字並立即套用，焦點回到輸入框。
  function handleClearKeyword(): void {
    setKeywordInput('');
    debouncedKeyword.setImmediate('');
    keywordInputRef.current?.focus();
  }

  // U-026：空狀態一鍵清除地區、運動、類型、關鍵字
  function handleClearAllFilters(): void {
    setRegionTab('全部');
    setFilterType('');
    // U-027：清除輸入框與延遲中的計時器。
    setKeywordInput('');
    debouncedKeyword.setImmediate('');
    setGlobalSport('all');
    const next = new URL(location.url, 'https://toosterx.invalid');
    next.searchParams.delete('region');
    next.searchParams.delete('sport');
    next.searchParams.delete('type');
    const target = `${next.pathname}${next.search}${next.hash}`;
    lastSyncedUrlRef.current = target;
    if (target !== location.url) {
      location.route(target, true);
    }
  }

  const registrations = viewerRegistrations.uid === viewer.uid
    ? viewerRegistrations.docs
    : [];

  const filteredEvents = useMemo(() => {
    const nowMs = Date.now();
    let list = getVisibleEvents(data.events, viewer, registrations) as LegacyEventDoc[];
    list = filterByRegionTab(list, regionTab);
    list = filterBySportTag(list, effectiveSport || 'all');
    list = list.filter((e) => !isEventInEndedTab(e, nowMs));
    if (activeTab === 'female') {
      list = list.filter((e) => getEventAllowedGender(e) === '女');
    } else if (isIntensityLevel(activeTab)) {
      // 在已載入清單上篩，不另查詢（顧問 §3.183）。
      list = list.filter((e) => getEventIntensity(e as { intensityLevel?: unknown }) === activeTab);
    }
    if (filterType) {
      list = list.filter((e) => e.type === filterType);
    }
    const kw = filterKeyword.trim().toLowerCase();
    if (kw) {
      list = list.filter((e) => matchesActivityKeyword(e, kw));
    }
    return list;
  }, [data.events, viewer, registrations, regionTab, effectiveSport, activeTab, filterType, filterKeyword]);

  // 照 A _groupEventsByDateForMonth：包含已結束活動，不套女生專屬，也不套活動分類。
  const calendarVisibleEvents = useMemo(
    () => getVisibleEvents(data.events, viewer, registrations) as LegacyEventDoc[],
    [data.events, viewer, registrations],
  );
  const calendarEvents = useMemo(() => {
    let list = calendarVisibleEvents;
    list = filterByRegionTab(list, regionTab);
    list = filterBySportTag(list, effectiveSport || 'all');
    if (filterType) list = list.filter((event) => event.type === filterType);
    const keyword = filterKeyword.trim().toLowerCase();
    if (keyword) list = list.filter((event) => matchesActivityKeyword(event, keyword));
    return list;
  }, [calendarVisibleEvents, regionTab, effectiveSport, filterType, filterKeyword]);

  // M-071：照 A _loadAndRenderCalendar，切到月曆才下載月曆模組；失敗提示，再切回月曆會重試。
  const [CalendarView, setCalendarView] = useState<ComponentType<ActivityCalendarProps> | null>(null);
  useEffect(() => {
    if (activeTab !== 'calendar' || CalendarView) return;
    let alive = true;
    import('../components/legacy/ActivityCalendar')
      .then((mod) => {
        if (alive) setCalendarView(() => mod.default);
      })
      .catch(() => {
        if (alive) toast.show({ message: lt('月曆載入失敗，請重試') });
      });
    return () => {
      alive = false;
    };
  }, [activeTab, CalendarView]);

  const monthGroups = useMemo(() => {
    const groups: Record<string, Record<number, DayGroup>> = {};
    for (const e of filteredEvents) {
      const datePart = (e.date || '').split(' ')[0] || '';
      const parts = datePart.split('/');
      if (parts.length < 3) continue;
      const y = parseInt(parts[0] ?? '', 10);
      const m = parseInt(parts[1] ?? '', 10);
      const day = parseInt(parts[2] ?? '', 10);
      if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(day)) continue;
      const monthKey = `${parts[0]}/${parts[1]}`;
      const dateObj = new Date(y, m - 1, day);
      const dayName = DAY_NAMES[dateObj.getDay()] ?? '日';
      if (!groups[monthKey]) groups[monthKey] = {};
      if (!groups[monthKey]![day]) {
        groups[monthKey]![day] = { day, dayName, events: [] };
      }
      groups[monthKey]![day]!.events.push(e);
    }
    return groups;
  }, [filteredEvents]);

  const today = taipeiParts(Date.now());
  const todayStr = `${today.year}/${today.month}/${today.day}`;
  const sortedMonthKeys = Object.keys(monthGroups).sort((a, b) => a.localeCompare(b));
  const nowMs = Date.now();
  // 頂欄高度算法同 activity-list-extra.css 的篩選列 top；往上疊 2px 藏進篩選列底下，避免小數像素漏出一條卡片。
  const monthHeaderStyle = stickyFiltersHeight > 0
    ? `top:calc(var(--topbar-h) + var(--qa-banner-h, 0px) + var(--qa-topbar-safe, env(safe-area-inset-top, 0px)) + ${stickyFiltersHeight - 2}px)`
    : undefined;

  function renderCard(ev: LegacyEventDoc, idx: number): JSX.Element {
    return (
      <TimelineEventCard
        key={ev.id ?? ev._docId ?? `ev-${idx}`}
        event={ev}
        viewerUid={viewer.uid}
        viewerRoleLevel={viewer.roleLevel}
        viewerRegistrations={registrations}
        isPending={Boolean(ev.id && pendingEventId === ev.id)}
        isFavorited={Boolean(ev.id && favorites.events.includes(ev.id))}
        onSelect={handleSelectCard}
        onToggleFavorite={handleToggleFavorite}
      />
    );
  }

  // M-075：左右滑切頁籤，照 A `_bindSwipeTabs`；分類頁籤 2026-11-16 開放後一併可滑
  useSwipeTabs({
    contentRef: activityListRef,
    tabsRef: activityTabsRef,
    onSwitch: (key) => switchActivityTab(key),
    getKey: (btn) => {
      const key = btn.dataset.atab;
      if (!key) return null;
      return key;
    },
  });

  // 看圖審查 P2（2026-11-13）：頁籤列右緣被裁掉或落在 16px 淡出區、看不到字的頁籤，不畫它左側的分隔線，
  // 免得兩條線之間一段空白像空按鈕（activity-head.css [data-divider-off]）。捲動、尺寸改變、每次重繪後重算。
  const dividerSyncRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const box = activityTabsRef.current;
    if (!box) return undefined;
    let raf = 0;
    const update = (): void => {
      raf = 0;
      const edge = box.getBoundingClientRect().right - 16;
      box.querySelectorAll<HTMLElement>('.tab').forEach((tab) => {
        if (tab.getBoundingClientRect().left + 20 > edge) tab.setAttribute('data-divider-off', '');
        else tab.removeAttribute('data-divider-off');
      });
    };
    const schedule = (): void => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    dividerSyncRef.current = schedule;
    schedule();
    box.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(box);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      box.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
      dividerSyncRef.current = () => undefined;
    };
  }, []);
  useEffect(() => {
    dividerSyncRef.current();
  });

  return (
    <div class="legacy-ui activities-root">
      <section
        class={`page active${activeTab === 'female' ? ' activity-female-theme' : ''}`}
        id="page-activities"
      >
        <canvas
          ref={petalsCanvasRef}
          id="activity-female-petals"
          class="activity-female-petals"
          aria-hidden="true"
        />
        <div class="page-header activity-page-header">
          <div class="activity-page-heading">
          {/* 2026-11-13 站長：返回、搜尋、分享做成一整片液態玻璃（分隔線區分），標題接在後面 */}
          <div class="activity-head-tools">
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
            {/* 照 A theme.js#bindFilterToggle：展開或有篩選時加 active、開啟時焦點到關鍵字；面板靠 .visible 才顯示（layout.css） */}
            <button
              type="button"
              class={`page-search-toggle-btn activity-filter-toggle-btn${searchOpen || filterType || keywordInput.trim() ? ' active' : ''}`}
              id="filter-toggle"
              aria-label={lt('搜尋與篩選活動', '搜尋與篩選活動')}
              aria-expanded={searchOpen ? 'true' : 'false'}
              aria-controls="filter-bar"
              data-i18n-aria-label="搜尋與篩選活動"
              onClick={() => {
                const nextOpen = !searchOpen;
                setSearchOpen(nextOpen);
                if (nextOpen) {
                  requestAnimationFrame(() => keywordInputRef.current?.focus({ preventScroll: true }));
                }
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m16.2 16.2 4 4" />
              </svg>
            </button>
            {/* M-073：分享當前活動分類網址，照 A `shareCurrentActivityUrl` */}
            <button
              type="button"
              class="page-search-toggle-btn activity-share-url-btn"
              id="activity-share-url-btn"
              aria-label={lt('分享當前活動分類網址', '分享當前活動分類網址')}
              title={lt('分享當前活動分類網址', '分享當前活動分類網址')}
              data-i18n-aria-label="分享當前活動分類網址"
              data-i18n-title="分享當前活動分類網址"
              onClick={handleShareCurrentActivityUrl}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.1"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="18" cy="5" r="3" />
                <circle cx="6" cy="12" r="3" />
                <circle cx="18" cy="19" r="3" />
                <path d="m8.6 10.5 6.8-4" />
                <path d="m8.6 13.5 6.8 4" />
              </svg>
            </button>
          </div>
            <h2 class="page-header-title" data-i18n="活動行事曆">
              {lt('活動行事曆', '活動行事曆')}
            </h2>
          </div>
          <div class="activity-page-actions">
            <button
              type="button"
              class="page-header-doc-btn"
              title={lt('主辦方排行', '主辦方排行')}
              style="display:none;"
              data-i18n-title="主辦方排行"
              onClick={handleUnavailableFeature}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="#F59E0B"
                stroke="#D97706"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <circle cx="12" cy="8" r="6" />
                <path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11" />
              </svg>
            </button>
            {/* 2026-11-13：開團鈕點擊高度補到 44px（點這塊等於點按鈕；外觀不變，activity-head.css） */}
            {showCreateButton && (
              <label class="activity-create-hit" for="activity-create-btn" aria-hidden="true" />
            )}
            <button
              type="button"
              class={`primary-btn small${createEntry.buttonProps.lockedClass ? ` ${createEntry.buttonProps.lockedClass}` : ''}`}
              id="activity-create-btn"
              style={showCreateButton ? undefined : 'display:none'}
              aria-label={lt('＋我要開團', '＋我要開團')}
              aria-disabled={createEntry.buttonProps['aria-disabled']}
              data-profile-incomplete={createEntry.buttonProps['data-profile-incomplete']}
              title={createEntry.buttonProps.title}
              data-i18n-aria-label="＋我要開團"
              aria-busy={createEntry.busy ? 'true' : undefined}
              onClick={handleOpenCreateEvent}
            >
              {/* 2026-11-13 液態光澤：上半光澤＋頂緣亮線（activity-head.css），疊在金框內的藍底上、文字下 */}
              <span class="activity-create-gloss" aria-hidden="true" />
              {/* 按下後讀個人資料中：加號換成轉圈（站長 12-01，與首頁同做法；取代原本固定加號、按下沒回饋） */}
              {createEntry.busy ? (
                <BusySpinner />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </svg>
              )}
              <span data-i18n="我要開團">{lt('我要開團', '我要開團')}</span>
            </button>
          </div>
        </div>

        <div
          class={`filter-bar collapsible-search-panel activity-filter-panel${searchOpen ? ' visible' : ''}`}
          id="filter-bar"
          hidden={!searchOpen}
          aria-hidden={searchOpen ? 'false' : 'true'}
        >
          <select
            id="activity-filter-type"
            value={filterType}
            onChange={(e) => setFilterType(e.currentTarget.value)}
          >
            <option value="" data-i18n="全部類別">{lt('全部類別', '全部類別')}</option>
            <option value="play">PLAY</option>
            <option value="camp" data-i18n="教學">{lt('教學', '教學')}</option>
            <option value="watch" data-i18n="觀賽">{lt('觀賽', '觀賽')}</option>
            <option value="external" data-i18n="外部">{lt('外部', '外部')}</option>
          </select>
          <div class="filter-search-wrap">
            <input
              type="text"
              id="activity-filter-keyword"
              ref={keywordInputRef}
              value={keywordInput}
              onInput={(e) => setKeywordInput(e.currentTarget.value)}
              placeholder={lt('模糊搜尋名稱 / 地點 / 主辦 / 日期...', '模糊搜尋名稱 / 地點 / 主辦 / 日期...')}
              autocomplete="off"
              data-i18n-placeholder="模糊搜尋名稱 / 地點 / 主辦 / 日期..."
            />
            {keywordInput.length > 0 && (
              <button
                type="button"
                class="activity-filter-clear-btn"
                aria-label={lt('清除', '清除')}
                onClick={handleClearKeyword}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                  <path d="M6 6l12 12" />
                  <path d="M18 6L6 18" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {showManageEntry && (
          <div class="my-section" id="own-activity-manage-entry" data-min-role="coach">
            <button
              type="button"
              class="action-btn"
              data-i18n="活動管理"
              onClick={() => location.route('/my-activities')}
            >
              {lt('活動管理', '活動管理')}
            </button>
          </div>
        )}

        {/* 2026-11-13：頁籤列＋地區下拉同一列，捲動時黏在頂欄下方（activity-list-extra.css、activity-head.css） */}
        <div class="activity-sticky-filters" ref={stickyFiltersRef}>
        {/* 2026-11-13 站長：頁籤＋地區做成一整片液態玻璃，按鈕之間以分隔線區分（activity-head.css） */}
        <div class="activity-filter-slab">
        <div class="tab-bar" id="activity-tabs" ref={activityTabsRef}>
          <button
            type="button"
            class={`tab${activeTab === 'calendar' ? ' active' : ''}`}
            data-atab="calendar"
            onClick={(e) => switchActivityTab('calendar', e)}
          >
            <svg
              class="activity-tab-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.1"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="3.5" y="4.5" width="17" height="16" rx="3" />
              <path d="M8 2.8v4" />
              <path d="M16 2.8v4" />
              <path d="M3.8 9h16.4" />
            </svg>
            <span data-i18n="月曆">{lt('月曆', '月曆')}</span>
          </button>
          <button
            type="button"
            class={`tab${activeTab === 'normal' ? ' active' : ''}`}
            data-atab="normal"
            onClick={(e) => switchActivityTab('normal', e)}
          >
            <svg
              class="activity-tab-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.1"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M8 6h12" />
              <path d="M8 12h12" />
              <path d="M8 18h12" />
              <path d="m3.8 6 .9 .9 1.7-1.9" />
              <path d="m3.8 12 .9 .9 1.7-1.9" />
              <path d="m3.8 18 .9 .9 1.7-1.9" />
            </svg>
            <span data-i18n="報名中">{lt('報名中', '報名中')}</span>
          </button>
          <span class="activity-tab-separator" aria-hidden="true">|</span>
          <button
            type="button"
            class={`tab activity-tab-female${activeTab === 'female' ? ' active' : ''}`}
            data-atab="female"
            data-i18n="女生專屬"
            onClick={(e) => switchActivityTab('female', e)}
          >
            {lt('女生專屬', '女生專屬')}
          </button>
          {VISIBLE_ACTIVITY_CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              type="button"
              class={`tab activity-tab-${cat.key}${activeTab === cat.key ? ' active' : ''}`}
              data-atab={cat.key}
              data-i18n={cat.label}
              onClick={(e) => switchActivityTab(cat.key, e)}
            >
              {lt(cat.label, cat.label)}
            </button>
          ))}
        </div>

        {/* 2026-11-13 C 方案：地區由整列頁籤改成右側固定的下拉（含尋找附近活動） */}
        <ActivityRegionPicker value={regionTab} onChange={setRegionTab} onNearby={handleNearbyActivity} />
        </div>
        </div>

        <div
          class="timeline-calendar"
          id="activity-list"
          ref={activityListRef}
          hidden={activeTab === 'calendar'}
        >
          {data.loading ? (
            <div
              class="activity-list-loading"
              data-activity-loading="initial"
              aria-live="polite"
              aria-busy="true"
            >
              <div class="activity-list-loading-bar" aria-hidden="true"><span /></div>
              <div class="reg-loading" data-i18n="活動資料載入中...">
                {lt('活動資料載入中...', '活動資料載入中...')}
              </div>
              <div class="reg-loading-skeleton">
                <div class="reg-loading-skeleton-row" />
                <div class="reg-loading-skeleton-row" />
                <div class="reg-loading-skeleton-row" />
              </div>
            </div>
          ) : data.error ? (
            <div
              role="alert"
              style="padding:1.5rem;font-size:.82rem;color:var(--text-muted);text-align:center"
            >
              <div>{t('events.loadError')}</div>
              <button
                type="button"
                class="outline-btn"
                style="margin-top:.65rem"
                onClick={data.retry}
              >
                {t('events.retry')}
              </button>
            </div>
          ) : sortedMonthKeys.length === 0 ? (
            <div style="padding:1.5rem;font-size:.82rem;color:var(--text-muted);text-align:center">
              <div>{lt('請確認「右上角」活動類別，當前沒有活動')}</div>
              <button
                type="button"
                id="activity-clear-filters-btn"
                style="margin-top:.5rem;background:none;border:none;color:var(--text-muted);font-size:.78rem;text-decoration:underline;cursor:pointer;padding:.25rem .5rem"
                onClick={handleClearAllFilters}
              >
                {lt('清除篩選')}
              </button>
            </div>
          ) : (
            sortedMonthKeys.map((monthKey) => {
              const [y, m] = monthKey.split('/');
              const monthInt = parseInt(m ?? '1', 10);
              // 中文照原本格式；其他語系用該語系的年月寫法。
              const monthLabel = getCurrentLocale() === 'zh-TW' ? `${y} 年 ${monthInt} 月`
                : localizedMonth(Number(y), monthInt);
              const dayMap = monthGroups[monthKey] ?? {};
              const days = Object.values(dayMap).sort((a, b) => a.day - b.day);

              return (
                <div class="tl-month-group" key={monthKey}>
                  <div class="tl-month-header" style={monthHeaderStyle}>{monthLabel}</div>
                  {days.map((dayInfo) => {
                    const isToday = todayStr === `${y}/${monthInt}/${dayInfo.day}`;
                    const anchorKey = `${y}-${String(monthInt).padStart(2, '0')}-${String(dayInfo.day).padStart(2, '0')}`;
                    const sortedDayEvents = [...dayInfo.events].sort((a, b) => {
                      const ap = a.pinned ? 1 : 0;
                      const bp = b.pinned ? 1 : 0;
                      if (ap !== bp) return bp - ap;
                      if (ap && bp) {
                        const ao = Number(a.pinOrder) || 0;
                        const bo = Number(b.pinOrder) || 0;
                        if (ao !== bo) return ao - bo;
                      }
                      const ta = (a.date || '').split(' ')[1] || '';
                      const tb = (b.date || '').split(' ')[1] || '';
                      return ta.localeCompare(tb);
                    });

                    return (
                      <div class="tl-day-group" data-date-anchor={anchorKey} key={anchorKey}>
                        <div class={`tl-date-col${isToday ? ' today' : ''}`}>
                          <div class="tl-day-num">{String(dayInfo.day)}</div>
                          <div class="tl-day-name">{lt(`週${dayInfo.dayName}`)}</div>
                        </div>
                        <div class="tl-events-col">
                          {(() => {
                            // 同一天結束時間已過或已取消的場次收成一行放在當天最前面（點開才畫卡片），進行中的不收（顧問 §3.136）。
                            const ended = sortedDayEvents.filter((ev) => shouldFoldTimelineEvent(ev, nowMs));
                            const rest = ended.length > 0
                              ? sortedDayEvents.filter((ev) => !ended.includes(ev))
                              : sortedDayEvents;
                            return (
                              <>
                                {ended.length > 0 && (
                                  <EndedFold
                                    key={endedFoldInstanceKey(ended)}
                                    listId={`tl-ended-${anchorKey}`}
                                    events={ended}
                                    renderCard={renderCard}
                                  />
                                )}
                                {rest.map(renderCard)}
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <div id="activity-calendar" hidden={activeTab !== 'calendar'}>
          {activeTab === 'calendar' && !CalendarView && <CalendarSkeleton />}
          {activeTab === 'calendar' && CalendarView && (
              <CalendarView
                events={calendarEvents}
                registeredSourceEvents={calendarVisibleEvents}
                viewerUid={viewer.uid}
                viewerRegistrations={registrations}
                onSelectEvent={handleSelectCard}
                onJumpToDate={(dateKey: string) => {
                  switchActivityTab('normal');
                  // 照 A _jumpToTimelineDate；確認頁面仍存在才定位。
                  requestAnimationFrame(() => {
                    const list = document.getElementById('activity-list');
                    if (!list || list.hidden) return;
                    list.querySelector<HTMLElement>(`[data-date-anchor="${dateKey}"]`)
                      ?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
                  });
                }}
              />
          )}
        </div>

        {createEntry.overlays}
        {formOpen && !FormModal ? <EventFormLoadingShell onClose={closeForm} /> : null}
        {FormModal && (
          <FormModal
            open={createEntry.formOpen}
            mode="create"
            initialIntensity={createEntry.intensity}
            viewer={viewer}
            onClose={createEntry.closeForm}
            onSaved={onFormSaved}
          />
        )}

        {/* M-078：外部活動中繼卡，照 A `event-external-transit.js`。
            照 A 掛到 body：留在 #page-activities 裡會被 `#page-activities > :not(...)` 改成 relative 而跑出畫面，
            且被 .activities-root 的 isolation 壓在頂部列／底部導覽（900）之下。 */}
        {transitEvent && createPortal(
          <div class="legacy-ui">
            <ExternalTransitCard
              event={transitEvent}
              onClose={handleCloseTransitCard}
            />
          </div>,
          document.body,
        )}
      </section>
    </div>
  );
}
