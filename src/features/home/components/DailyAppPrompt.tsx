import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isAndroidApp, isIosApp } from '@/core/android-app';
import { createLanding, hasLoginCode } from '@/core/create-landing';
import { taipeiDateKey } from '@/core/taipei-time';
import { readSiteDisplay } from '@/data/site-display';
import { useViewer } from '@/features/profile/data/viewer';

type Store = typeof import('@/features/app-download/StoreModal').StoreModal;
const KEY = 'fcb:app-download-last-shown';

export function promptedToday(): boolean {
  try {
    return localStorage.getItem(KEY) === taipeiDateKey(Date.now());
  } catch {
    return false;
  }
}

// 私訊抽屜收合時仍留在 DOM，與 SportReminder 一樣忽略隱藏面板。
const BLOCKERS = [
  'dialog[open]', '.modal.open', '[aria-modal="true"]', '.app-confirm-overlay',
  '#first-login-modal', '#sw-reload-deferred-prompt', '.ext-transit-overlay',
  '#sport-picker-dropdown.open', '#line-avatar-topbar[aria-expanded="true"]', '[data-submitting]',
].join(',');

function busy(): boolean {
  return location.pathname !== '/' || document.hidden || createLanding.here || hasLoginCode()
    || /[?&](fcbCreate|fcbHandoff|liff\.state|code)=/.test(location.search)
    || document.documentElement.matches('[data-fcb-creating],[data-fcb-reloading],[data-submitting]')
    || [...document.querySelectorAll(BLOCKERS)].some(el => !el.closest('[aria-hidden="true"]'))
    || !!document.activeElement?.matches('input,textarea,select,[contenteditable="true"]');
}

/** 只在首頁延後區塊掛載，與光球的顯示資格無關。此趟有其他操作就讓路。 */
export function DailyAppPrompt(): JSX.Element | null {
  const { uid, authPending, sportPromptDue } = useViewer();
  const [Modal, setModal] = useState<Store | null>(null);
  const skipped = useRef(false);
  const shown = useRef(false);

  useLayoutEffect(() => {
    if (!Modal) return;
    shown.current = true;
    try { localStorage.setItem(KEY, taipeiDateKey(Date.now())); } catch { /* 已顯示，保留關閉功能 */ }
  }, [Modal]);

  useEffect(() => {
    if (shown.current || skipped.current || isIosApp() || isAndroidApp() || promptedToday()) return;
    if (busy()) { skipped.current = true; return; }
    if (authPending || (uid && sportPromptDue === undefined)) return;
    let alive = true;
    const cancel = (): void => { skipped.current = true; };
    // 提示優先權最低，期間出現過其他彈窗，即使很快關閉也留到下次進首頁。
    const observer = new MutationObserver(() => { if (busy()) cancel(); });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'aria-modal'] });
    const free = (): boolean => alive && !skipped.current && !busy() && !promptedToday();
    const run = async (): Promise<void> => {
      if (!free() || !(await readSiteDisplay()).dailyAppPrompt || !free()) return;
      if (uid && sportPromptDue) {
        const prefs = await import('@/features/sport-prefs/data');
        if (!prefs.isSeenLocal(uid) && !sessionStorage.getItem(prefs.SPORT_PREFS_OFF_KEY)) return;
      }
      // 禁止儲存或容量已滿時不自動打擾。探測不更動上一次顯示日期。
      localStorage.setItem(KEY + ':probe', '1');
      localStorage.removeItem(KEY + ':probe');
      if (!free()) return;
      const { StoreModal } = await import('@/features/app-download/StoreModal');
      const show = (): void => { if (free()) setModal(() => StoreModal); };
      if (navigator.locks?.request) await navigator.locks.request(KEY, show);
      else show();
    };
    // 外層 PwaInstallFabLoader 已延遲 1.5 秒。
    const timer = setTimeout(() => { void run().catch(() => {}).finally(stop); }, 1500);
    document.addEventListener('pointerdown', cancel, true);
    document.addEventListener('keydown', cancel, true);
    document.addEventListener('visibilitychange', cancel);
    function stop(): void {
      observer.disconnect();
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('pointerdown', cancel, true);
      document.removeEventListener('keydown', cancel, true);
      document.removeEventListener('visibilitychange', cancel);
    }
    return stop;
  }, [uid, authPending, sportPromptDue]);

  return Modal ? <Modal open daily onClose={() => setModal(null)} /> : null;
}
