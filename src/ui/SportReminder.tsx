// 右上角切換運動後的提醒泡泡（站長 2026-12-22；規則見顧問 §3.2073）。
// 由 SideDrawer 掛載，跟著側邊選單的延後檔一起下載：不多一個檔、不多一次載入失敗（失敗會讓 chunk-reload 整頁重整）。
// 還沒載到或載入失敗時 sportReminder.pick 是空的，TopBar 照原本顯示吐司。
import './sport-reminder.css';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { getActiveSport, sportReminder, useActiveSport } from '@/core/sport-filter';
import { sportText } from '@/features/events/data/sport-name';
import { useT, lt } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';

/** 內容會跟著右上角運動篩選變動的頁面。 */
const FILTERED_PATHS = new Set(['/', '/activities', '/teams', '/team-manage', '/tournaments']);
/** 可能整頁沒有這項運動的清單：畫面自己有「看全部運動」（[data-sport-all]），泡泡先等清單套用篩選再決定。 */
const EMPTY_AWARE_PATHS = new Set(['/teams', '/tournaments']);
const EMPTY_WAIT_MS = 500;
/** 開站提醒晚一點出現：首頁的興趣九宮格約 1.2 秒後才跳，先讓它。 */
export const BOOT_DELAY_MS = 2_500;
export const VISIBLE_MS = 6_000;
const CHECK_MS = 300;
/** 顯示滿這麼久就算看過；更早被彈窗蓋住，等彈窗關掉再出現一次。 */
const SEEN_MS = 3_000;

const BLOCKERS = [
  '[aria-modal="true"]',
  'dialog[open]',
  '.modal.open',
  '.app-confirm-overlay',
  '.ext-transit-overlay',
  '#first-login-modal',
  '#sport-picker-dropdown.open',
  '#line-avatar-topbar[aria-expanded="true"]',
].join(',');

const trimPath = (path: string): string => path.replace(/\/+$/, '') || '/';

function isFiltered(path: string): boolean {
  return FILTERED_PATHS.has(trimPath(path));
}

/** 有彈窗或面板開著，或運動鈕正被東西蓋住（沒有標記的全螢幕面板也算）。 */
function isBlocked(): boolean {
  // 收合的面板可能常駐在畫面外（私訊抽屜），外層標 aria-hidden，不算開著。
  if ([...document.querySelectorAll(BLOCKERS)].some((el) => !el.closest('[aria-hidden="true"]'))) return true;
  const rect = document.getElementById('sport-picker-btn')?.getBoundingClientRect();
  if (!rect?.width) return false;
  const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  // 私訊來訊卡會停到使用者關掉，不等它；泡泡層級比它高。
  return !top?.closest('#top-bar, .pm-incoming-bubble');
}

export function SportReminder(): JSX.Element {
  const t = useT();
  const path = useLocation().path || '/';
  const [sport, setSport] = useActiveSport();
  const [phase, setPhase] = useState<'idle' | 'waiting' | 'open'>(() => (getActiveSport() === 'all' ? 'idle' : 'waiting'));
  const notBefore = useRef(Date.now() + BOOT_DELAY_MS);
  const openedAt = useRef(0);
  // 這次提醒說的是哪一項：開站時的，或右上角剛選的。頁內選單改了就不是它的事。
  const reminding = useRef(getActiveSport());
  // 泡泡讓給空白畫面時，仍讓螢幕閱讀器聽到一句。
  const [quiet, setQuiet] = useState(false);
  const filtered = isFiltered(path);

  useLayoutEffect(() => {
    const pick = (next: string, targetPath: string): boolean => {
      reminding.current = next;
      setQuiet(false);
      if (next === 'all') {
        setPhase('idle');
        return false;
      }
      notBefore.current = EMPTY_AWARE_PATHS.has(trimPath(targetPath)) ? Date.now() + EMPTY_WAIT_MS : 0;
      setPhase('waiting');
      return isFiltered(targetPath);
    };
    sportReminder.pick = pick;
    return () => {
      if (sportReminder.pick === pick) sportReminder.pick = undefined;
    };
  }, []);

  // 從別處（首頁入口、頁內選單、網址）改了運動就收掉：使用者自己在頁面上選的，不必提醒。
  useEffect(() => {
    if (sport !== 'all' && sport === reminding.current) return;
    setPhase('idle');
    setQuiet(false);
  }, [sport]);

  // 換到不受影響的頁就當作唸過，回來不重複。
  useEffect(() => {
    if (!filtered) setQuiet(false);
  }, [filtered]);

  useEffect(() => {
    if (phase === 'idle') return undefined;
    if (!filtered) {
      if (phase === 'open') setPhase('idle');
      return undefined;
    }
    const check = (): void => {
      // 空白畫面已經有同樣作用的按鈕（站長 12-23 看過的預覽），不重複提醒。
      if (Date.now() >= notBefore.current && document.querySelector('[data-sport-all]')) {
        setQuiet(true);
        setPhase('idle');
        return;
      }
      const blocked = isBlocked();
      if (phase === 'waiting') {
        if (blocked || document.hidden || Date.now() < notBefore.current) return;
        openedAt.current = Date.now();
        setPhase('open');
      } else if (blocked) {
        setPhase(Date.now() - openedAt.current < SEEN_MS ? 'waiting' : 'idle');
      }
    };
    check();
    const timer = setInterval(check, CHECK_MS);
    return () => clearInterval(timer);
  }, [phase, filtered]);

  // aria-live 的外框常駐、只換內容，螢幕閱讀器才會唸。
  return (
    <div aria-live="polite">
      {quiet && filtered && sport !== 'all' && (
        <span class="sport-reminder-sr">{t('ui.sportReminder.only', { sport: sportText(sport) })}</span>
      )}
      {phase === 'open' && filtered && sport !== 'all' && (
        <Bubble
          label={sportText(sport)}
          onClose={() => setPhase('idle')}
          onShowAll={() => {
            setPhase('idle');
            toast.show({ message: lt('已切換為 {sport}', undefined, { sport: sportText(setSport('all')) }) });
          }}
        />
      )}
    </div>
  );
}

function Bubble({ label, onClose, onShowAll }: { label: string; onClose: () => void; onShowAll: () => void }): JSX.Element {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number; arrow: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const place = (): void => {
      const button = document.getElementById('sport-picker-btn');
      if (!button) return;
      const rect = button.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      // 左右至少離螢幕邊 8px；箭頭一律對準運動鈕。
      const right = Math.max(8, Math.min(width - rect.right - 60, width - 8 - (ref.current?.offsetWidth ?? 0)));
      setPos({ top: rect.bottom + 12, right, arrow: width - right - (rect.left + rect.width / 2) - 7 });
    };
    place();
    window.addEventListener('resize', place);
    // 登入狀態確認後，頂欄右側寬度會變，運動鈕跟著移位。
    const bar = document.querySelector('.top-bar-right');
    const observer = bar && typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    if (bar) observer?.observe(bar);
    return () => {
      window.removeEventListener('resize', place);
      observer?.disconnect();
    };
  }, [label]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const expire = (): void => {
      // 鍵盤焦點還在泡泡裡就不收，避免焦點憑空消失。
      if (ref.current?.contains(document.activeElement)) timer = setTimeout(expire, 1_000);
      else closeRef.current();
    };
    timer = setTimeout(expire, VISIBLE_MS);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') leave(() => closeRef.current());
    };
    // 點頂欄任何按鈕就收，不蓋住它展開的選單。頂欄按鈕會停止冒泡，所以在捕獲階段聽。
    const onClick = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest('#top-bar')) closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onClick, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  /** 焦點在泡泡裡時，關掉前先還給運動鈕。 */
  const leave = (action: () => void): void => {
    if (ref.current?.contains(document.activeElement)) {
      document.getElementById('sport-picker-btn')?.focus({ preventScroll: true });
    }
    action();
  };

  return (
    <div
      class="sport-reminder"
      ref={ref}
      style={pos ? { top: `${pos.top}px`, right: `${pos.right}px` } : { visibility: 'hidden' }}
    >
      <i class="sport-reminder__arrow" style={{ right: `${pos?.arrow ?? 0}px` }} aria-hidden="true" />
      <strong>{t('ui.sportReminder.only', { sport: label })}</strong>
      <button type="button" class="sport-reminder__all" onClick={() => leave(onShowAll)}>
        {t('ui.sportReminder.showAll')}
      </button>
      <button type="button" class="sport-reminder__close" aria-label={t('ui.sportReminder.close')} onClick={() => leave(onClose)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  );
}
