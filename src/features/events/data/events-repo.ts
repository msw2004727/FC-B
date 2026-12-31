/**
 * 唯一直接存取活動 Firestore 的模組。
 * 保留 preview/history、fallback、分頁與過期回應丟棄語意。
 * 查詢失敗會 reject；成功分支仍更新自己的快取，失敗分支保留舊快取。
 * preview／history：active 一拿到就提交（畫面可先畫），terminal 稍後補上；terminal 失敗仍 reject，但不回滾已提交的 active。
 */
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type Firestore,
  type Query,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
// 只讀活動（公開資料），只需要 app＋firestore，不等 auth／functions（T-041）。
import { reportLimitOncePerDay } from '@/core/limit-report';
import { getFirebaseCore as defaultGetFirebase } from '@/data/firebase';
import { events as eventsCollectionPath } from '@/data/paths';
import type { EventDoc } from './types';

export const ACTIVE_EVENT_STATUSES = ['open', 'full', 'upcoming'] as const;
export const TERMINAL_EVENT_STATUSES = ['ended', 'cancelled'] as const;
export const TERMINAL_PREVIEW_LIMIT = 50;
// 活動管理頁歷史模式：原為 10（照 A），會把首頁 preview 已載的 50 筆蓋成 10 筆、每頁也只翻 10 筆，
// 舊活動很難找到；改與 preview 同為 50（2026-11-23 站長同意）。
export const TERMINAL_HISTORY_LIMIT = 50;
export const TERMINAL_PAGE_SIZE_DEFAULT = 100;
// 進行中活動清單上限；查詢多抓一筆偵測超量，超過時只留前 200 筆並送錯誤回報（不含 uid、活動代號）。
export const ACTIVE_EVENTS_LIMIT = 200;
/** 列表沿用剛成功載入的 active（首頁進來）的短時效。對齊活動詳情 session 快取。 */
export const ACTIVE_LIST_REUSE_TTL_MS = 30_000;

export type TerminalMode = 'preview' | 'history' | 'none';

export interface EventsRepoLogger {
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

export interface EventsRepoDeps {
  getFirebase: () => Promise<{ db: Firestore }>;
  logger?: EventsRepoLogger;
  /** 測試注入時鐘；預設 Date.now。 */
  now?: () => number;
}

export interface EventsSnapshot {
  active: EventDoc[];
  terminal: EventDoc[];
  /**
   * 目前 active 清單是不是從本機快取回來的（離線時 getDocs 會回持久快取）。false＝確認向伺服器新取得；
   * true 或 undefined（還沒載入成功、或讀不到 metadata）都不算確認。給首頁快照決定能不能更新新鮮度用（T-042）。
   */
  activeFromCache?: boolean;
  /** 已結束／已取消是否已全部載完（最後一頁不足一頁）。給活動管理頁決定要不要顯示「查看更多」。 */
  terminalAllLoaded?: boolean;
}

export interface LoadEventsStaticOptions {
  terminalMode?: TerminalMode;
  forceTerminalRefresh?: boolean;
  /**
   * 短 TTL 內若 active 已成功載入，略過 active 查詢，只補 terminal。
   * `forceTerminalRefresh` 時不沿用（手動重新整理）。
   * 沿用成功的回條是 `['terminal']`，不是 `['events']`：這次沒有確認新取得 active。
   */
  reuseActiveIfFresh?: boolean;
  /** active 已可畫（含沿用）且這次 active 沒失敗時呼叫。此時 terminal 可能還沒回來。 */
  onActiveCommitted?: () => void;
}

export interface EnsureTerminalEventsLoadedOptions {
  mode?: 'preview' | 'history';
  force?: boolean;
}

export interface EventsRepo {
  loadEventsStatic(options?: LoadEventsStaticOptions): Promise<string[]>;
  ensureTerminalEventsLoaded(options?: EnsureTerminalEventsLoadedOptions): Promise<string[]>;
  loadMoreTerminalEvents(): Promise<number>;
  /** 活動取消或刪除成功：從清單拿掉、下次進行中與已結束都重讀；已發出的讀取回來也不會把它放回進行中。 */
  dropEvent(docId: string): void;
  getSnapshot(): EventsSnapshot;
}

type SnapshotResult =
  | { ok: true; docs: QueryDocumentSnapshot<DocumentData>[]; fromCache?: boolean }
  | { ok: false; docs: QueryDocumentSnapshot<DocumentData>[] };

interface TerminalResult {
  result: SnapshotResult;
  ordered: boolean;
  pageSize: number;
}

interface InternalState {
  active: EventDoc[];
  activeFromCache: boolean | undefined;
  terminal: EventDoc[];
  terminalLoadedMode: 'none' | 'preview' | 'history';
  terminalLastDoc: QueryDocumentSnapshot<DocumentData> | null;
  terminalPageSize: number;
  terminalAllLoaded: boolean;
  terminalOrderedByDate: boolean | null;
  loadingMoreTerminal: boolean;
  loadSeq: number;
  moreSeq: number;
  /** 最近一次「真的查到並提交」active 的時間。沿用不更新，TTL 才不會被延長。 */
  activeLoadedAt: number | null;
  /** 已取消或刪除的活動 → 當時最後一次讀取的序號；序號不大於它的讀取都可能是處理前的結果。 */
  dropped: Map<string, number>;
}

export class EventsLoadError extends Error {
  constructor(
    readonly activeFailed: boolean,
    readonly terminalFailed: boolean,
  ) {
    super('Events could not be loaded.');
    this.name = 'EventsLoadError';
  }
}

export function createEventsRepo(deps: EventsRepoDeps): EventsRepo {
  const logger = deps.logger ?? console;
  const state: InternalState = {
    active: [],
    activeFromCache: undefined,
    terminal: [],
    terminalLoadedMode: 'none',
    terminalLastDoc: null,
    terminalPageSize: TERMINAL_PAGE_SIZE_DEFAULT,
    terminalAllLoaded: false,
    terminalOrderedByDate: null,
    loadingMoreTerminal: false,
    loadSeq: 0,
    moreSeq: 0,
    activeLoadedAt: null,
    dropped: new Map(),
  };

  function nowMs(): number {
    return deps.now?.() ?? Date.now();
  }

  function mapDoc(snapshot: QueryDocumentSnapshot<DocumentData>): EventDoc {
    return {
      ...(snapshot.data() as Record<string, unknown>),
      _docId: snapshot.id,
    } as EventDoc;
  }

  async function fetchSnapshot(
    label: string,
    request: Query<DocumentData>,
  ): Promise<SnapshotResult> {
    try {
      const snapshot = await getDocs(request);
      return { ok: true, docs: snapshot.docs, fromCache: snapshot.metadata?.fromCache };
    } catch {
      // 不輸出 SDK 原始錯誤、查詢內容或使用者資料。
      logger.warn(`[EventsRepo] ${label} query failed.`);
      return { ok: false, docs: [] };
    }
  }

  async function fetchTerminal(db: Firestore, count: number): Promise<TerminalResult> {
    const safeLimit = Math.max(1, Number(count) || 200);
    const ordered = await fetchSnapshot(
      'terminal:recent',
      query(
        collection(db, eventsCollectionPath),
        where('status', 'in', [...TERMINAL_EVENT_STATUSES]),
        orderBy('date', 'desc'),
        limit(safeLimit),
      ),
    );
    if (ordered.ok) {
      return { result: ordered, ordered: true, pageSize: safeLimit };
    }

    const pageSize = Math.min(safeLimit, TERMINAL_PAGE_SIZE_DEFAULT);
    const fallback = await fetchSnapshot(
      'terminal:fallback',
      query(
        collection(db, eventsCollectionPath),
        where('status', 'in', [...TERMINAL_EVENT_STATUSES]),
        limit(pageSize),
      ),
    );
    // Metadata 同樣須經 loadSeq 驗證後才能提交（L-02）。
    return { result: fallback, ordered: false, pageSize };
  }

  function canReuseActive(options: LoadEventsStaticOptions): boolean {
    if (options.reuseActiveIfFresh !== true || options.forceTerminalRefresh === true) return false;
    if (state.activeLoadedAt === null) return false;
    const age = nowMs() - state.activeLoadedAt;
    return age >= 0 && age < ACTIVE_LIST_REUSE_TTL_MS;
  }

  async function loadEventsStatic(
    options: LoadEventsStaticOptions = {},
  ): Promise<string[]> {
    const mode = options.terminalMode ?? 'preview';
    const shouldLoadTerminal = mode !== 'none' && !(
      mode === 'preview' &&
      state.terminalLoadedMode === 'history' &&
      !options.forceTerminalRefresh
    );
    const terminalLimit = mode === 'history'
      ? TERMINAL_HISTORY_LIMIT
      : TERMINAL_PREVIEW_LIMIT;
    const sequence = ++state.loadSeq;
    const reuseActive = canReuseActive(options);

    let db: Firestore;
    try {
      ({ db } = await deps.getFirebase());
    } catch {
      if (sequence !== state.loadSeq) return [];
      throw new EventsLoadError(true, shouldLoadTerminal);
    }
    if (sequence !== state.loadSeq) return [];

    // 兩個查詢仍平行發出。active 先提交，不等 terminal，畫面才能先畫進行中的活動。
    const activePromise = reuseActive
      ? null
      : fetchSnapshot(
          'active',
          query(
            collection(db, eventsCollectionPath),
            where('status', 'in', [...ACTIVE_EVENT_STATUSES]),
            limit(ACTIVE_EVENTS_LIMIT + 1),
          ),
        );
    const terminalPromise = shouldLoadTerminal ? fetchTerminal(db, terminalLimit) : null;

    let activeFailed = false;
    if (activePromise) {
      const active = await activePromise;
      if (sequence !== state.loadSeq) return [];
      if (active.ok) {
        if (active.docs.length > ACTIVE_EVENTS_LIMIT) {
          logger.warn('[EventsRepo] active query exceeded the limit; list is incomplete.');
          reportLimitOncePerDay('events-active-limit', `active events exceed ${ACTIVE_EVENTS_LIMIT}`);
        }
        for (const [docId, at] of state.dropped) if (at < sequence) state.dropped.delete(docId);
        state.active = active.docs.slice(0, ACTIVE_EVENTS_LIMIT).map(mapDoc)
          .filter((event) => !state.dropped.has(event._docId ?? ''));
        state.activeFromCache = active.fromCache;
        // 這次讀取發出後才取消或刪除的，結果不夠新，下次照樣重讀。
        state.activeLoadedAt = state.dropped.size > 0 ? null : nowMs();
      } else {
        activeFailed = true;
      }
    }

    if (!activeFailed && sequence === state.loadSeq) {
      try {
        options.onActiveCommitted?.();
      } catch {
        /* 畫面更新失敗不影響載入 */
      }
    }
    if (sequence !== state.loadSeq) return [];

    const terminal = terminalPromise ? await terminalPromise : null;
    if (sequence !== state.loadSeq) return [];

    if (terminal?.result.ok) {
      state.terminal = terminal.result.docs.map(mapDoc);
      state.terminalLoadedMode = state.dropped.size > 0 ? 'none' : mode;
      state.terminalOrderedByDate = terminal.ordered;
      state.terminalPageSize = terminal.pageSize;
      state.terminalLastDoc = terminal.result.docs.at(-1) ?? null;
      state.terminalAllLoaded = terminal.result.docs.length < terminal.pageSize;
      // 已替換分頁基準，舊分頁結果不得再追加進來。
      state.moreSeq += 1;
    }

    const terminalFailed = terminal !== null && !terminal.result.ok;
    if (activeFailed || terminalFailed) {
      throw new EventsLoadError(activeFailed, terminalFailed);
    }
    // 沿用 active 時這次沒有確認新取得，回條用 terminal，呼叫端才不會把它當成新的 active。
    return reuseActive ? ['terminal'] : ['events'];
  }

  async function ensureTerminalEventsLoaded(
    options: EnsureTerminalEventsLoadedOptions = {},
  ): Promise<string[]> {
    const mode = options.mode ?? 'history';
    if (!options.force && (
      (mode === 'history' && state.terminalLoadedMode === 'history') ||
      (mode === 'preview' && state.terminalLoadedMode !== 'none')
    )) {
      return ['events'];
    }
    return loadEventsStatic({ terminalMode: mode, forceTerminalRefresh: true });
  }

  async function loadMoreTerminalEvents(): Promise<number> {
    if (!state.terminalLastDoc && state.terminalLoadedMode !== 'history') {
      await ensureTerminalEventsLoaded({ mode: 'history', force: true });
    }
    if (state.terminalAllLoaded || !state.terminalLastDoc) return 0;
    if (state.loadingMoreTerminal) return -1;

    state.loadingMoreTerminal = true;
    const sequence = ++state.moreSeq;
    try {
      const cursor = state.terminalLastDoc;
      const pageSize = state.terminalPageSize || TERMINAL_PAGE_SIZE_DEFAULT;
      const ordered = state.terminalOrderedByDate;
      const { db } = await deps.getFirebase();
      const constraints: QueryConstraint[] = [
        where('status', 'in', [...TERMINAL_EVENT_STATUSES]),
      ];
      if (ordered !== false) constraints.push(orderBy('date', 'desc'));
      constraints.push(startAfter(cursor), limit(pageSize));

      const snapshot = await getDocs(
        query(collection(db, eventsCollectionPath), ...constraints),
      );
      if (sequence !== state.moreSeq) return 0;

      const docs = snapshot.docs.map(mapDoc);
      if (docs.length > 0) {
        state.terminal = state.terminal.concat(docs);
        state.terminalLastDoc = snapshot.docs.at(-1) ?? null;
      }
      if (docs.length < pageSize) state.terminalAllLoaded = true;
      return docs.length;
    } catch {
      if (sequence !== state.moreSeq) return 0;
      logger.error('[EventsRepo] terminal pagination failed.');
      throw new EventsLoadError(false, true);
    } finally {
      state.loadingMoreTerminal = false;
    }
  }

  function dropEvent(docId: string): void {
    state.dropped.set(docId, state.loadSeq);
    state.active = state.active.filter((event) => event._docId !== docId);
    state.terminal = state.terminal.filter((event) => event._docId !== docId);
    state.activeLoadedAt = null;
    state.terminalLoadedMode = 'none';
  }

  return {
    loadEventsStatic,
    ensureTerminalEventsLoaded,
    loadMoreTerminalEvents,
    dropEvent,
    getSnapshot: () => ({
      active: [...state.active],
      terminal: [...state.terminal],
      activeFromCache: state.activeFromCache,
      terminalAllLoaded: state.terminalAllLoaded,
    }),
  };
}

let singleton: EventsRepo | null = null;

export function getEventsRepo(): EventsRepo {
  singleton ??= createEventsRepo({ getFirebase: defaultGetFirebase });
  return singleton;
}
