import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { isSeenLocal, isSportPrefsEnabled, loadOwnedSports, markSeenLocal, SPORT_PREFS_OFF_KEY } from './data';
import { saveSportPrefs } from './callables';

type Modal = typeof import('./SportPrefsModal').SportPrefsModal;

function rememberOff(off: boolean): void {
  try {
    if (off) sessionStorage.setItem(SPORT_PREFS_OFF_KEY, '1');
    else sessionStorage.removeItem(SPORT_PREFS_OFF_KEY);
  } catch {
    /* 私密模式等：每次重查，不影響功能 */
  }
}

/**
 * 九宮格自動跳出的閘門（延後程式塊）。條件全部通過才下載彈窗本體（顧問 §3.809：開關關時不白下載）；
 * 開關關時在 sessionStorage 記一筆，首頁的 SportPrefsLoader 同分頁之後就不再下載本程式塊、也不再讀 runtime-config。
 * 顯示當下不記；按 X 或按確認（含 0 個）才記本機記號與 promptSeen，點背景或返回鍵不記，下次回首頁再跳。
 */
export function SportPrefsGate({ uid, home, owned, onSaved }: { uid: string; home?: boolean; owned?: readonly string[]; onSaved?: (r: { favSports: string[]; newEventNotify: boolean }) => void }): JSX.Element | null {
  const [Comp, setComp] = useState<Modal | null>(null);
  const [loaded, setLoaded] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      if (isSeenLocal(uid)) return;
      const enabled = await isSportPrefsEnabled();
      rememberOff(!enabled);
      if (!alive || !enabled) return;
      // 正在接續開團，或開團彈窗／表單開著：這次不跳，也不記看過。
      const creating = (): boolean => /[?&]fcbCreate=/.test(location.search)
        || document.documentElement.hasAttribute('data-fcb-creating')
        || document.querySelector('.cets-overlay, #create-event-modal') !== null;
      if (creating()) return;
      if (home) {
        if (location.pathname !== '/') return;
        if (document.querySelector('.modal.open, .app-confirm-overlay, #first-login-modal, #sw-reload-deferred-prompt')) return;
      }
      // 首頁沒帶 owned：要跳時才讀一次本人已選，讓彈窗預選、可取消
      const [mod, got] = await Promise.all([import('./SportPrefsModal'), owned ? Promise.resolve(null) : loadOwnedSports(uid)]);
      // 下載期間可能才開始開團，顯示前再看一次。
      if (!alive || creating()) return;
      setLoaded(got);
      setComp(() => mod.SportPrefsModal);
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [uid, home]);
  return Comp ? <Comp uid={uid} owned={owned ?? loaded ?? []} onClose={() => setComp(null)} onSaved={(r) => onSaved?.(r)} onSeen={(saved) => { markSeenLocal(uid); if (!saved) void saveSportPrefs({ promptSeen: true }).catch(() => {}); }} /> : null;
}
