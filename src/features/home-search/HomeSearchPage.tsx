// 站內搜尋全頁（延後分塊：點首頁搜尋框才下載；站長 12-09 看預覽同意）。
// 索引：search-index-client（REST 匿名讀＋本機快取）；比對：match.ts，全在手機上做。
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useLocation } from 'preact-iso';
import { pushOverlay } from '@/core/overlay-back';
import { getEventsRepo } from '@/features/events/data/events-repo';
import type { EventDoc, RegistrationDoc } from '@/features/events/data/types';
import { loadViewerRegistrations } from '@/features/events/data/viewer-registrations';
import { getVisibleEvents } from '@/features/events/data/visibility';
import { useViewer, type ViewerView } from '@/features/profile/data/viewer';
import { formatDate, useLegacyT } from '@/i18n/i18n';
import { SportIcon } from '@/ui/SportIcon';
import { isDone, norm, searchIndex, suggest, SYNONYMS, type SearchDoc, type SearchHit, type SearchKind } from './match';
import {
  clearRecent,
  fetchSearchIndex,
  isFresh,
  pushRecent,
  readRecent,
  readSearchCache,
  writeSearchCache,
  type SearchIndexData,
} from './search-index-client';
import './home-search.css';

type Lt = ReturnType<typeof useLegacyT>;
const KINDS: SearchKind[] = ['event', 'competition', 'club', 'venue'];
const PREVIEW_N = 3;

function kindLabel(lt: Lt, k: SearchKind): string {
  if (k === 'event') return lt('活動', '活動');
  if (k === 'competition') return lt('賽事', '賽事');
  if (k === 'club') return lt('俱樂部', '俱樂部');
  return lt('場地', '場地');
}

const TONE: Record<string, string> = {
  open: 'ok', full: 'warn', soon: 'info', live: 'brand', closed: 'muted', postponed: 'warn', ended: 'muted', cancelled: 'muted',
};
function statusLabel(lt: Lt, s: string): string {
  if (s === 'open') return lt('報名中', '報名中');
  if (s === 'full') return lt('已額滿', '已額滿');
  if (s === 'soon') return lt('未開放', '未開放');
  if (s === 'live') return lt('進行中', '進行中');
  if (s === 'closed') return lt('報名截止', '報名截止');
  if (s === 'postponed') return lt('延期', '延期');
  if (s === 'cancelled') return lt('已取消', '已取消');
  return lt('已結束', '已結束');
}

function dateText(d?: string): string {
  const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d ?? '');
  if (!mm) return '';
  const y = Number(mm[1]);
  const dt = new Date(y, Number(mm[2]) - 1, Number(mm[3]));
  const sameYear = y === new Date().getFullYear();
  return formatDate(dt, sameYear ? { month: 'numeric', day: 'numeric', weekday: 'short' } : { year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' });
}

function Highlight({ text, marks }: { text: string; marks: string[] }): JSX.Element {
  const ms = marks.map(norm).filter(Boolean);
  if (ms.length === 0) return <>{text}</>;
  // 逐字比對：原文去掉空白與符號後的位置對回原字元（名稱裡的空白、全形符號不影響高亮）。
  const chars = [...text];
  const keep: number[] = [];
  chars.forEach((c, i) => {
    if (norm(c)) keep.push(i);
  });
  const flat = keep.map((i) => norm(chars[i] ?? '')).join('');
  const on = new Array<boolean>(chars.length).fill(false);
  for (const m of ms) {
    let from = 0;
    for (let at = flat.indexOf(m, from); at >= 0; at = flat.indexOf(m, from)) {
      for (let j = at; j < at + m.length; j += 1) {
        const pos = keep[j];
        if (pos !== undefined) on[pos] = true;
      }
      from = at + m.length;
    }
  }
  const out: JSX.Element[] = [];
  let buf = '';
  let cur = false;
  chars.forEach((c, i) => {
    const hit = on[i] === true;
    if (hit !== cur) {
      if (buf) out.push(cur ? <mark key={i}>{buf}</mark> : <span key={i}>{buf}</span>);
      buf = '';
      cur = hit;
    }
    buf += c;
  });
  if (buf) out.push(cur ? <mark key="e">{buf}</mark> : <span key="e">{buf}</span>);
  return <>{out}</>;
}

function KindIcon({ doc }: { doc: SearchDoc }): JSX.Element {
  if (doc.k === 'event') {
    return (
      <span class="hs-ico hs-ico--event">
        <SportIcon sportKey={doc.sp ?? 'football'} />
      </span>
    );
  }
  const path =
    doc.k === 'competition' ? (
      <>
        <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
        <path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3" />
      </>
    ) : doc.k === 'club' ? (
      <>
        <circle cx="9" cy="8" r="3.2" />
        <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
        <circle cx="17" cy="9" r="2.4" />
        <path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5" />
      </>
    ) : (
      <>
        <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
        <circle cx="12" cy="10" r="2.4" />
      </>
    );
  return (
    <span class={`hs-ico hs-ico--${doc.k}`}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        {path}
      </svg>
    </span>
  );
}

function metaText(lt: Lt, doc: SearchDoc): string {
  if (doc.k === 'club') return [doc.p, doc.c ? lt('{n} 位成員', '{n} 位成員', { n: doc.c }) : ''].filter(Boolean).join(' · ');
  if (doc.k === 'venue') return [doc.p, doc.c ? lt('{n} 場活動', '{n} 場活動', { n: doc.c }) : ''].filter(Boolean).join(' · ');
  return [dateText(doc.d), doc.p].filter(Boolean).join(' · ');
}

function Chevron(): JSX.Element {
  return (
    <svg class="hs-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

function Row({ hit, lt, onPick }: { hit: SearchHit; lt: Lt; onPick: (doc: SearchDoc) => void }): JSX.Element {
  const { doc } = hit;
  return (
    <button class={`hs-row${isDone(doc) ? ' is-ended' : ''}`} type="button" onClick={() => onPick(doc)}>
      <KindIcon doc={doc} />
      <span class="hs-row-main">
        <span class="hs-row-title">
          <Highlight text={doc.n} marks={hit.marks} />
        </span>
        <span class="hs-row-meta">
          <Highlight text={metaText(lt, doc)} marks={hit.marks} />
        </span>
      </span>
      {doc.s ? <span class={`hs-pill hs-pill--${TONE[doc.s]}`}>{statusLabel(lt, doc.s)}</span> : <Chevron />}
    </button>
  );
}

interface FoldProps {
  hits: SearchHit[];
  open: boolean;
  onToggle: () => void;
  lt: Lt;
  onPick: (doc: SearchDoc) => void;
}
function EndedFold({ hits, open, onToggle, lt, onPick }: FoldProps): JSX.Element | null {
  if (hits.length === 0) return null;
  return (
    <div class="hs-ended">
      <button class="hs-ended-toggle" type="button" aria-expanded={open} onClick={onToggle}>
        <span>{lt('已結束 {n} 筆', '已結束 {n} 筆', { n: hits.length })}</span>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <div class="hs-list">
          {hits.map((h) => (
            <Row key={`${h.doc.k}:${h.doc.id}`} hit={h} lt={lt} onPick={onPick} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 黑名單（R-EVT-011 四態）：索引只有旗標沒有 UID。訪客一律可見；登入者（含登入還原中）只在首頁已載入的活動清單裡找得到、
 * 而且現有可見性判斷（getVisibleEvents，帶本人在該場的報名紀錄）通過時才顯示，找不到就不顯示（寧可少列，不洩漏）。
 * 被擋的場次才另讀本人在該場的報名（見 blockedForViewer），沒報名過仍不顯示。
 */
export function filterBlocked(
  docs: SearchDoc[],
  viewer: ViewerView,
  active: readonly EventDoc[],
  registrations: readonly RegistrationDoc[] = [],
): SearchDoc[] {
  const guest = !viewer.uid && viewer.authPending !== true;
  if (guest || !docs.some((d) => d.b)) return docs;
  const byId = new Map(active.map((e) => [String(e.id ?? '').trim(), e]));
  return docs.filter((d) => {
    if (!d.b) return true;
    const ev = byId.get(d.id);
    if (!ev || !viewer.uid) return false;
    return getVisibleEvents([ev], viewer, registrations).length > 0;
  });
}

/** 索引帶旗標、首頁清單有、而且本人在 blockedUids 裡的場次：只有這些要讀本人在該場的報名紀錄（R-EVT-011 第三態）。 */
export function blockedForViewer(docs: readonly SearchDoc[], viewer: ViewerView, active: readonly EventDoc[]): EventDoc[] {
  const uid = viewer.uid;
  if (!uid || !docs.some((d) => d.b)) return [];
  const flagged = new Set(docs.filter((d) => d.b).map((d) => d.id));
  return active.filter((e) => flagged.has(String(e.id ?? '').trim())
    && Array.isArray(e.blockedUids) && e.blockedUids.includes(uid));
}

const BLOCKED_REG_LOOKUP_MAX = 5;

export interface HomeSearchPageProps {
  onClose: () => void;
  onOpenFilter: () => void;
}

type LoadState = 'loading' | 'ready' | 'error';

export function HomeSearchPage({ onClose, onOpenFilter }: HomeSearchPageProps): JSX.Element {
  const lt = useLegacyT();
  const location = useLocation();
  const viewer = useViewer();
  const [index, setIndex] = useState<SearchIndexData | null>(() => readSearchCache());
  const [load, setLoad] = useState<LoadState>(() => (index ? 'ready' : 'loading'));
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<SearchKind | 'all'>('all');
  const [endedOpen, setEndedOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const inputRef = useRef<HTMLInputElement>(null);
  // 背景換新的索引：使用者正在看結果時先不換，下一次輸入或清空時才換（結果不跳動）。
  const pendingRef = useRef<SearchIndexData | null>(null);
  const qRef = useRef(q);
  qRef.current = q;

  useEffect(() => {
    inputRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const release = pushOverlay(() => {
      onClose();
      return true;
    });
    return () => {
      document.body.style.overflow = prevOverflow;
      release();
    };
  }, []);

  useEffect(() => {
    if (isFresh(index)) return undefined;
    // 只在開頁時已有（舊快取）索引才延後套用；第一次用（沒索引）要直接套上，否則邊等邊打字會一直停在「找不到」。
    const hadIndex = index !== null;
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
    let alive = true;
    void fetchSearchIndex({ signal: controller?.signal }).then((res) => {
      if (!alive) return;
      if (!res) {
        // 讀不到：有舊快取就照用；沒有才顯示「暫時無法搜尋」（結果未確定前不說「找不到」，R-UI-035）。
        setLoad((prev) => (prev === 'ready' ? 'ready' : 'error'));
        return;
      }
      writeSearchCache(res.cache);
      if (hadIndex && qRef.current.trim()) pendingRef.current = res.data;
      else setIndex(res.data);
      setLoad('ready');
    });
    return () => {
      alive = false;
      controller?.abort();
    };
  }, []);

  function applyPending(): void {
    if (pendingRef.current) {
      setIndex(pendingRef.current);
      pendingRef.current = null;
    }
  }

  // 被擋場次的本人報名（每場只查 events/{docId}/registrations 本人那筆；最多 BLOCKED_REG_LOOKUP_MAX 場，失敗當沒報名）。
  const [blockedRegs, setBlockedRegs] = useState<{ uid: string | null; docs: RegistrationDoc[] }>({ uid: null, docs: [] });
  useEffect(() => {
    const uid = viewer.uid;
    if (!uid || !index) return undefined;
    const need = blockedForViewer(index.docs, viewer, getEventsRepo().getSnapshot().active).slice(0, BLOCKED_REG_LOOKUP_MAX);
    if (need.length === 0) return undefined;
    let cancelled = false;
    void Promise.all(need.map((ev) => loadViewerRegistrations(uid, String(ev._docId ?? ev.id ?? '')).catch(() => [])))
      .then((lists) => {
        if (!cancelled) setBlockedRegs({ uid, docs: lists.flat() });
      });
    return () => {
      cancelled = true;
    };
  }, [index, viewer.uid]);

  const docs = useMemo(
    () => filterBlocked(
      index?.docs ?? [],
      viewer,
      getEventsRepo().getSnapshot().active,
      blockedRegs.uid === viewer.uid ? blockedRegs.docs : [],
    ),
    [index, viewer, blockedRegs],
  );
  const synonyms = index && index.syn.length > 0 ? index.syn : SYNONYMS;
  const popular = index?.hot ?? [];
  const hits = useMemo(() => searchIndex(docs, q, synonyms), [docs, q, synonyms]);
  const byKind = useMemo(() => {
    const m = new Map<SearchKind, SearchHit[]>();
    for (const h of hits) m.set(h.doc.k, [...(m.get(h.doc.k) ?? []), h]);
    // 活動、賽事：直接命中在前、同義詞／容錯命中在後，同一層照日期近的在前；已結束最近結束的在前。俱樂部、場地照相關度。
    const tier = (h: SearchHit): number => (h.fuzzy ? 1 : 0);
    for (const k of ['event', 'competition'] as const) {
      const list = m.get(k);
      if (!list) continue;
      const live = list.filter((h) => !isDone(h.doc)).sort((a, b) => tier(a) - tier(b) || (a.doc.d ?? '').localeCompare(b.doc.d ?? ''));
      const done = list.filter((h) => isDone(h.doc)).sort((a, b) => (b.doc.d ?? '').localeCompare(a.doc.d ?? ''));
      m.set(k, [...live, ...done]);
    }
    return m;
  }, [hits]);
  const also = useMemo(() => {
    const qs = norm(q);
    const s = new Set<string>();
    for (const h of hits) if (h.fuzzy === 'syn' || h.fuzzy === 'typo') for (const m of h.marks) if (norm(m) !== qs) s.add(m);
    return [...s].slice(0, 3);
  }, [hits, q]);
  const typoOnly = hits.length > 0 && hits.every((h) => h.fuzzy === 'typo');

  const trimmed = q.trim();
  const showScopes = trimmed.length > 0 && hits.length > 0;

  function search(term: string): void {
    applyPending();
    setQ(term);
    setScope('all');
    setEndedOpen(false);
    setRecent(pushRecent(term));
  }

  function pick(doc: SearchDoc): void {
    setRecent(pushRecent(trimmed || doc.n));
    if (doc.k === 'venue') {
      // 場地：留在搜尋頁，以場地名搜活動。
      setQ(doc.n);
      setScope('event');
      setEndedOpen(false);
      return;
    }
    const id = encodeURIComponent(doc.id);
    const href = doc.k === 'event' ? `/events/${id}` : doc.k === 'competition' ? `/competitions/${id}` : `/teams/${id}`;
    onClose();
    location.route(href);
  }

  let body: JSX.Element;
  if (load === 'loading' && !index) {
    body = (
      <div class="hs-none" role="status">
        <span class="busy-spinner" aria-hidden="true" />
      </div>
    );
  } else if (load === 'error' && !index) {
    body = (
      <div class="hs-none">
        <p class="hs-none-title">{lt('暫時無法搜尋', '暫時無法搜尋')}</p>
        <button class="hs-outline-btn" type="button" onClick={onOpenFilter}>
          {lt('用條件找活動', '用條件找活動')}
        </button>
      </div>
    );
  } else if (!trimmed) {
    body = (
      <div class="hs-empty">
        {recent.length > 0 ? (
          <section class="hs-block">
            <div class="hs-block-head">
              <h3>{lt('最近搜尋', '最近搜尋')}</h3>
              <button
                class="hs-text-btn"
                type="button"
                onClick={() => {
                  clearRecent();
                  setRecent([]);
                }}
              >
                {lt('清除', '清除')}
              </button>
            </div>
            <div class="hs-recent">
              {recent.map((r) => (
                <button key={r} class="hs-recent-row" type="button" onClick={() => search(r)}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="8.5" />
                    <path d="M12 7.5V12l3 2" />
                  </svg>
                  <span>{r}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
        {popular.length > 0 ? (
          <section class="hs-block">
            <div class="hs-block-head">
              <h3>{lt('熱門搜尋', '熱門搜尋')}</h3>
            </div>
            <div class="hs-chips">
              {popular.map((p) => (
                <button key={p} class="hs-chip" type="button" onClick={() => search(p)}>
                  {p}
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    );
  } else if (hits.length === 0) {
    const sug = suggest(docs, q, popular);
    body = (
      <div class="hs-none">
        <svg class="hs-none-ico" viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5M8.5 8.5l5 5M13.5 8.5l-5 5" />
        </svg>
        <p class="hs-none-title">{lt('找不到「{q}」', '找不到「{q}」', { q: trimmed })}</p>
        {sug.length > 0 ? (
          <>
            <div class="hs-block-head hs-block-head--center">
              <h3>{lt('試試這些', '試試這些')}</h3>
            </div>
            <div class="hs-chips hs-chips--center">
              {sug.map((p) => (
                <button key={p} class="hs-chip" type="button" onClick={() => search(p)}>
                  {p}
                </button>
              ))}
            </div>
          </>
        ) : null}
        <button class="hs-outline-btn" type="button" onClick={onOpenFilter}>
          {lt('用條件找活動', '用條件找活動')}
        </button>
      </div>
    );
  } else if (scope === 'all') {
    const ended = hits.filter((h) => isDone(h.doc));
    body = (
      <div class="hs-results">
        {also.length > 0 ? (
          <p class="hs-also">
            {typoOnly
              ? lt('已幫你找「{q}」', '已幫你找「{q}」', { q: also[0] ?? '' })
              : lt('也找了：{q}', '也找了：{q}', { q: also.join('、') })}
          </p>
        ) : null}
        {KINDS.map((k) => {
          // 每區先列 3 筆未結束的；數字只算未結束的，已結束的一律收在最下面。
          const list = (byKind.get(k) ?? []).filter((h) => !isDone(h.doc));
          if (list.length === 0) return null;
          return (
            <section key={k} class="hs-section">
              <div class="hs-section-head">
                <h3>{kindLabel(lt, k)}</h3>
                <span class="hs-count">{list.length}</span>
              </div>
              <div class="hs-list">
                {list.slice(0, PREVIEW_N).map((h) => (
                  <Row key={`${k}:${h.doc.id}`} hit={h} lt={lt} onPick={pick} />
                ))}
              </div>
              {list.length > PREVIEW_N ? (
                <button
                  class="hs-more"
                  type="button"
                  onClick={() => {
                    setScope(k);
                    setEndedOpen(false);
                  }}
                >
                  <span>{lt('看全部 {n} 筆', '看全部 {n} 筆', { n: list.length })}</span>
                  <Chevron />
                </button>
              ) : null}
            </section>
          );
        })}
        <EndedFold hits={ended} open={endedOpen} onToggle={() => setEndedOpen(!endedOpen)} lt={lt} onPick={pick} />
      </div>
    );
  } else {
    const all = byKind.get(scope) ?? [];
    body = (
      <div class="hs-results">
        {all.some((h) => !isDone(h.doc)) ? (
          <div class="hs-list hs-list--full">
            {all
              .filter((h) => !isDone(h.doc))
              .map((h) => (
                <Row key={`${scope}:${h.doc.id}`} hit={h} lt={lt} onPick={pick} />
              ))}
          </div>
        ) : null}
        <EndedFold hits={all.filter((h) => isDone(h.doc))} open={endedOpen} onToggle={() => setEndedOpen(!endedOpen)} lt={lt} onPick={pick} />
      </div>
    );
  }

  const placeholder = lt('搜尋活動、賽事、俱樂部、場地', '搜尋活動、賽事、俱樂部、場地');
  // 掛到 body：首頁在 .legacy-ui 底下，舊站按鈕重設樣式會蓋掉搜尋頁的邊框與底色；也不受首頁堆疊層影響。
  return createPortal(
    <div class="hs-page" role="dialog" aria-modal="true" aria-label={placeholder}>
      <div class="hs-col">
        <div class="hs-head">
          <button class="hs-back" type="button" aria-label={lt('返回', '返回')} onClick={onClose}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
          <form
            class="hs-field"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              if (trimmed) setRecent(pushRecent(trimmed));
              inputRef.current?.blur();
            }}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              ref={inputRef}
              type="search"
              enterKeyHint="search"
              maxLength={40}
              placeholder={placeholder}
              aria-label={placeholder}
              value={q}
              onInput={(e) => {
                applyPending();
                setQ(e.currentTarget.value);
                setScope('all');
                setEndedOpen(false);
              }}
            />
            {q ? (
              <button
                class="hs-clear"
                type="button"
                aria-label={lt('清除', '清除')}
                onClick={() => {
                  applyPending();
                  setQ('');
                  inputRef.current?.focus();
                }}
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            ) : null}
          </form>
        </div>
        {showScopes ? (
          <div class="hs-scopes" role="tablist" aria-label={lt('搜尋範圍', '搜尋範圍')}>
            <button
              class={`hs-scope${scope === 'all' ? ' is-on' : ''}`}
              type="button"
              role="tab"
              aria-selected={scope === 'all'}
              onClick={() => {
                setScope('all');
                setEndedOpen(false);
              }}
            >
              {lt('全部', '全部')}
            </button>
            {KINDS.map((k) => {
              const all = byKind.get(k) ?? [];
              if (all.length === 0) return null;
              const n = all.filter((h) => !isDone(h.doc)).length;
              return (
                <button
                  key={k}
                  class={`hs-scope${scope === k ? ' is-on' : ''}`}
                  type="button"
                  role="tab"
                  aria-selected={scope === k}
                  onClick={() => {
                    setScope(k);
                    setEndedOpen(false);
                  }}
                >
                  {kindLabel(lt, k)}
                  {n > 0 ? <span class="hs-scope-n">{n}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}
        <div class="hs-body">{body}</div>
      </div>
    </div>,
    document.body,
  );
}

/** HomeSearchEntry 用的延後分塊出口。 */
export { HomeSearchPage as HomeSearchLazy };
