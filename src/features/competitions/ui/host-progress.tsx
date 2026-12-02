/**
 * 主辦卡進度列（籤位模型 S0，顧問 §3.1111）：四項「賽事資料＋封面／組別與隊數／賽程＋名單鎖定／記分員＋發布」，
 * 完成畫打勾實心圓、未完成畫空圈，旁邊一段短字。只用詳情頁已讀到的資料判斷；
 * 記分員那項要另讀 staff 清單與全部摘要片（呼叫端決定要不要讀，沒讀或讀不到就傳 null＝未完成）。
 */
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { CompetitionPhase } from '../data/present';
import type { CompetitionDoc, DivisionDoc, StaffAssignment, SummaryEntry } from '../data/types';
import { slotPending } from '../data/slot-lock';

export type HostProgressKey = 'info' | 'teams' | 'schedule' | 'publish';
export interface HostProgressItem { key: HostProgressKey; done: boolean }

/** 只在開賽前（招募／預熱，詳情頁已讀組別）畫給主辦或共同主辦（含管理員、俱樂部目前代表）。 */
export function hostProgressShown(input: { canHost: boolean; phase: CompetitionPhase }): boolean {
  return input.canHost && (input.phase === 'recruit' || input.phase === 'warm');
}

/** 要不要為記分員那項另讀 staff 清單與摘要片：會畫進度列、而且至少一組已有賽程（沒有賽程這項一定未完成，不必讀）。 */
export function hostProgressNeedsStaff(input: {
  canHost: boolean;
  phase: CompetitionPhase;
  divisions: readonly Pick<DivisionDoc, 'scheduledMatches'>[];
}): boolean {
  return hostProgressShown(input) && input.divisions.some((d) => (d.scheduledMatches ?? 0) > 0);
}

/**
 * 記分員覆蓋（顧問 §3.1114 採 B）：目前每一場（摘要片裡的場次，已取消的不算）都有至少一位未過期的記分員（scorer）被指派。
 * 用場次 id 精確比對：清除或重新產生賽程後 staff 可能還留著舊的 matchIds，只比數量會誤判。
 * staff 或場次沒讀到（null）、或沒有場次，一律未完成（讀取失敗不能打勾）。
 */
export function scorersCover(
  staff: readonly StaffAssignment[] | null,
  matches: readonly Pick<SummaryEntry, 'id' | 'st'>[] | null,
  now: number,
): boolean {
  if (staff == null || matches == null) return false;
  const need = matches.filter((m) => m.st !== 'cancelled').map((m) => m.id);
  if (need.length === 0) return false;
  const covered = new Set<string>();
  for (const row of staff) {
    if (!row.roles.includes('scorer')) continue;
    if (row.expiresAt != null && row.expiresAt <= now) continue;
    for (const id of row.matchIds) covered.add(id);
  }
  return need.every((id) => covered.has(id));
}

export function hostProgressOf(input: {
  competition: Pick<CompetitionDoc, 'status' | 'cover' | 'venues' | 'rostersLockedAt'>;
  divisions: readonly Pick<DivisionDoc, 'maxTeams' | 'approvedCount' | 'entryCount' | 'scheduledMatches' | 'slotMode' | 'slotDrawn'>[];
  staff: readonly StaffAssignment[] | null;
  matches: readonly Pick<SummaryEntry, 'id' | 'st'>[] | null;
  now: number;
}): HostProgressItem[] {
  const { competition, divisions } = input;
  const locked = competition.rostersLockedAt != null;
  const info = competition.cover != null && competition.venues.length > 0;
  // 隊數到位＝每組核准數等於報隊上限、沒有待審（籤位模型 Q1／Q2／Q4 的鎖定前提）；已鎖定就算完成
  const teams = locked || (divisions.length > 0 && divisions.every((d) =>
    d.approvedCount === d.maxTeams && d.entryCount === d.approvedCount));
  // 籤位模型 S2（顧問 §3.1133）：任一組還待抽籤（slot 模式、沒有 draw）就不算完成
  const schedule = locked && divisions.length > 0 && divisions.every((d) => (d.scheduledMatches ?? 0) > 0)
    && !divisions.some(slotPending);
  const publish = competition.status !== 'draft' && scorersCover(input.staff, input.matches, input.now);
  return [
    { key: 'info', done: info },
    { key: 'teams', done: teams },
    { key: 'schedule', done: schedule },
    { key: 'publish', done: publish },
  ];
}

function Ring({ done }: { done: boolean }): JSX.Element {
  return done ? (
    <svg class="d2-prog__ico d2-prog__ico--done" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" />
      <path d="M7 12.5l3.2 3.2L17 9" />
    </svg>
  ) : (
    <svg class="d2-prog__ico" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10.25" />
    </svg>
  );
}

export function HostProgress({ items, label, open, onPick }: {
  items: readonly HostProgressItem[];
  label: (key: string) => string;
  /** 目前打開說明的那一項（沒有＝null）。 */
  open: HostProgressKey | null;
  /** 點某一項：打開或關掉那一項的說明。 */
  onPick: (key: HostProgressKey) => void;
}): JSX.Element {
  // 看得到的是短字；讀屏另讀隱藏的「全名：狀態」（不靠 li 的 aria-label，部分讀屏不唸一般 li 的 aria-label）
  return (
    <ol class="d2-prog" aria-label={label('progAria')}>
      {items.map((item) => (
        <li key={item.key} class={item.done ? 'is-done' : undefined} data-key={item.key}>
          <button type="button" class="d2-prog__btn" aria-expanded={open === item.key} onClick={() => onPick(item.key)}>
            <Ring done={item.done} />
            <span aria-hidden="true">{label(`prog_${item.key}`)}</span>
            <span class="d2-prog__sr">{`${label(`prog_${item.key}_full`)}：${label(item.done ? 'progDone' : 'progTodo')}`}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/**
 * 進度項目說明小窗（站長 12-01 選卡內氣泡）：箭頭指著點的那一項。點外面、按 × 或 Esc 關閉；× 與 Esc 關閉後焦點回那一項。
 * 只放一句說明，不加標題（箭頭已指著那一項，R-UI-026）。
 */
export function HostProgressTip({ itemKey, label, onClose }: {
  itemKey: HostProgressKey;
  label: (key: string) => string;
  onClose: () => void;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [arrow, setArrow] = useState<number | null>(null);
  const pickBtn = (): HTMLElement | null | undefined =>
    ref.current?.parentElement?.querySelector<HTMLElement>(`.d2-prog > li[data-key="${itemKey}"] > .d2-prog__btn`);
  useLayoutEffect(() => {
    // 量按鈕本身（320 寬兩欄時 li 撐滿整欄，量 li 會偏）；轉向或改視窗寬度重算
    const measure = (): void => {
      const tip = ref.current;
      const btn = pickBtn();
      if (!tip || !btn) return;
      const box = tip.getBoundingClientRect();
      const at = btn.getBoundingClientRect();
      setArrow(Math.min(Math.max(at.left + at.width / 2 - box.left, 16), box.width - 16));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [itemKey]);
  useEffect(() => {
    // 點外面在 click（放開）才關：按下就關會讓下面入口整排上移，放開時點到別列或點空（審查 P2）
    const click = (event: MouseEvent): void => {
      const target = event.target as Node | null;
      // 點氣泡裡面不關；點進度列的項目交給按鈕自己切換（同一項＝關、別項＝換）。
      // 不能先在這裡關：真機點擊時監聽器之間會先重繪，按鈕拿到新 closure 會把同一項又打開（審查 R2 P1）
      if (ref.current?.contains(target) || ref.current?.parentElement?.querySelector('.d2-prog')?.contains(target)) return;
      onClose();
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      const btn = pickBtn();
      onClose();
      btn?.focus();
    };
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key);
    };
  }, [onClose, itemKey]);
  return (
    <div ref={ref} class="d2-prog__tip" role="note" style={arrow == null ? undefined : { '--tip-x': `${arrow}px` }}>
      <p>{label(`prog_${itemKey}_tip`)}</p>
      <button
        type="button"
        class="d2-prog__x"
        aria-label={label('progClose')}
        onClick={() => {
          const btn = pickBtn();
          onClose();
          btn?.focus();
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  );
}
