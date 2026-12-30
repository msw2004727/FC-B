import type { JSX } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useLocation } from 'preact-iso';
import { SportIcon } from '@/ui/SportIcon';
import { isIosApp } from '@/core/android-app';
import { isReviewerMode } from '@/data/reviewer-mode';
import { useIosPushView } from '@/features/ios-push/IosPushSlot';
import { lockBody } from '@/ui/Modal';
import { pushOverlay } from '@/core/overlay-back';
import { toast } from '@/ui/Toast';
import { batchCells, batchCount, devicePushOn, favPool, loadSportRank, orderedSports } from './data';
import { saveSportPrefs, SportPrefsCallError, type SaveSportPrefsResult } from './callables';
import { sportText } from '@/features/events/data/sport-name';
import { useSportPrefsT } from './i18n';
import { usePageSwipe } from './use-page-swipe';
import './sport-prefs.css';

function Check(): JSX.Element {
  return (
    <span class="spf-check" aria-hidden="true">
      <svg viewBox="0 0 16 16" width="12" height="12"><path d="M3.6 8.4l2.9 2.8 5.9-6.3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </span>
  );
}

export interface SportPrefsModalProps {
  uid: string;
  /** 已選的運動：開啟時預選，可點取消（站長 11-27） */
  owned: readonly string[];
  onClose: () => void;
  onSaved: (r: SaveSportPrefsResult) => void;
  /** 按 X 或按確認時呼叫一次；返回鍵關閉不呼叫。點背景沒有反應（站長 12-29：避免誤觸關閉） */
  onSeen?: (saved: boolean) => void;
}

export function SportPrefsModal({ uid, owned, onClose, onSaved, onSeen }: SportPrefsModalProps): JSX.Element {
  const t = useSportPrefsT();
  const { route } = useLocation();
  const [rank, setRank] = useState<string[]>([]);
  const [batch, setBatch] = useState(0);
  /** 按鈕從最後一頁繞回時，暫時把這一頁掛在下一頁的位置 */
  const [wrapTo, setWrapTo] = useState<number | null>(null);
  // 只預選九宮格清單內的運動：清單外的舊代碼送 removeSports 會被伺服器整筆拒絕（伺服器任何寫入都會順手清掉它）
  const [initial] = useState<string[]>(() => {
    const pool = favPool().map((s) => s.key);
    return owned.filter((k, i) => pool.includes(k) && owned.indexOf(k) === i);
  });
  const [picked, setPicked] = useState<string[]>(initial);
  const [step, setStep] = useState<'pick' | 'saved'>('pick');
  const [savedTags, setSavedTags] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const dirtyRef = useRef(false);
  const mountedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  const seenRef = useRef(false);
  const seen = (saved: boolean): void => {
    if (seenRef.current) return;
    seenRef.current = true;
    onSeenRef.current?.(saved);
  };

  // 手機的已選標籤是單排左右捲：新選的接在最後面，捲過去才看得到
  const tagsRef = useRef<HTMLDivElement | null>(null);
  const tagCount = useRef(picked.length);
  useEffect(() => {
    const el = tagsRef.current;
    if (el && picked.length > tagCount.current) el.scrollLeft = el.scrollWidth;
    tagCount.current = picked.length;
  }, [picked]);

  const list = useMemo(() => orderedSports(rank), [rank]);
  const pages = batchCount(list.length);
  const prevPage = wrapTo == null && batch > 0 ? batch - 1 : null;
  const nextPage = wrapTo ?? (batch < pages - 1 ? batch + 1 : null);

  const close = useCallback(() => {
    onCloseRef.current();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const unlock = lockBody(document.body);
    document.body.classList.add('sport-prefs-open');
    const pop = pushOverlay(() => {
      close();
      return true;
    });
    return () => {
      mountedRef.current = false;
      pop();
      document.body.classList.remove('sport-prefs-open');
      unlock();
    };
  }, [close]);

  useEffect(() => {
    let alive = true;
    loadSportRank()
      .then((r) => {
        if (!alive) return;
        if (!dirtyRef.current) setRank(r);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (k: string): void => {
    dirtyRef.current = true;
    setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  };

  const swipe = usePageSwipe(batch, pages, (next) => {
    dirtyRef.current = true;
    setWrapTo(null);
    setBatch(next);
  });

  const onMore = (): void => {
    if (swipe.busy()) return;
    dirtyRef.current = true;
    if (pages < 2) return;
    // 站長 12-01 定案：按鈕也連續滑動。最後一頁繞回時，第一頁照樣從右邊接上往前滑（「下一批」的方向不變，不倒著掃過每一頁）
    const to = (batch + 1) % pages;
    if (to === 0) setWrapTo(0);
    swipe.slide(to);
  };

  /** 一頁九宮格；相鄰頁只是畫面（不能點、不能聚焦、讀屏略過） */
  const grid = (idx: number, side: 'prev' | 'next' | null): JSX.Element => (
    <div
      key={`pg${idx}`}
      class={side ? `spf-grid spf-peek spf-peek-${side}` : 'spf-grid'}
      role={side ? undefined : 'group'}
      aria-label={side ? undefined : t('group')}
      aria-hidden={side ? 'true' : undefined}
      inert={side ? true : undefined}
    >
      {batchCells(list, idx).map((s, i) => {
        if (!s) return <span key={`e${i}`} class="spf-tile is-empty" aria-hidden="true" />;
        const on = picked.includes(s.key);
        return (
          <button
            key={s.key}
            type="button"
            role="checkbox"
            aria-checked={on ? 'true' : 'false'}
            class={`spf-tile${on ? ' is-on' : ''}`}
            tabIndex={side ? -1 : undefined}
            onClick={side ? undefined : () => toggle(s.key)}
          >
            <SportIcon sportKey={s.key} className="spf-icon" />
            <span class={`spf-name${sportText(s.key).length > 6 ? ' is-long' : ''}`}>{sportText(s.key)}</span>
            {on ? <Check /> : null}
          </button>
        );
      })}
    </div>
  );

  const onConfirm = async (): Promise<void> => {
    if (saving) return;
    const add = picked.filter((k) => !initial.includes(k));
    const remove = initial.filter((k) => !picked.includes(k));
    if (add.length === 0 && remove.length === 0) {
      seen(false);
      close();
      return;
    }
    setSaving(true);
    try {
      // 一律帶 promptSeen：只取消不新增時也要記看過
      const result = await saveSportPrefs({
        ...(add.length > 0 ? { addSports: add } : {}),
        ...(remove.length > 0 ? { removeSports: remove } : {}),
        promptSeen: true,
      });
      // 存檔成功就算看過；存檔途中彈窗被關掉也照記（伺服器已記下）
      seen(true);
      if (!mountedRef.current) return;
      setSavedTags(result.favSports);
      setStep('saved');
      onSaved(result);
    } catch (err) {
      if (!mountedRef.current) return;
      const code = err instanceof SportPrefsCallError
        ? err.code
        : err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
          ? (err as { code: string }).code
          : 'internal';
      toast.show({ message: code === 'resource-exhausted' ? t('limit') : t('saveFailed'), tone: 'error' });
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const onPush = (): void => {
    close();
    // focus=push：個人頁展開通知面板後捲到「手機／電腦通知」列（profile/components/legacy/push-focus.ts；2026-11-27）。
    route('/profile?open=line&focus=push');
  };

  // iPhone App 沒有網頁通知：能開手機通知（還沒開或被系統封鎖）才顯示這句與按鈕。審查帳號沒有推播頁籤。
  const phonePush = useIosPushView(uid);
  const phoneAsk = (phonePush === 'off' || phonePush === 'blocked') && !isReviewerMode();
  const pushOn = step === 'saved' ? (isIosApp() ? !phoneAsk : devicePushOn()) : false;

  return createPortal(
    <div class="legacy-ui">
      <div class="modal-overlay open spf-overlay" />
      <div class="modal open" id="sport-prefs-modal" role="dialog" aria-modal="true" aria-labelledby="spf-title">
        <div class="modal-header">
          <h3 id="spf-title">{step === 'pick' ? t('title') : t('saved')}</h3>
          <button type="button" class="modal-close" aria-label={t('close')} onClick={() => { seen(false); close(); }}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="M3.5 3.5l9 9m0-9l-9 9" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" /></svg>
          </button>
        </div>
        {step === 'pick' ? (
          <>
            <div class="modal-body spf-body">
              <div class="spf-pager" ref={swipe.ref} {...swipe.props}>
                <div class="spf-track">
                  {prevPage != null ? grid(prevPage, 'prev') : null}
                  {grid(batch, null)}
                  {nextPage != null ? grid(nextPage, 'next') : null}
                </div>
              </div>
              <div class="spf-dots" aria-label={t('batch', { n: batch + 1, total: pages })}>
                {Array.from({ length: pages }, (_, i) => <span key={i} class={i === batch ? 'on' : undefined} />)}
              </div>
              <div class="spf-tags" ref={tagsRef} aria-live="polite">
                {picked.map((k) => (
                  <button
                    key={k}
                    type="button"
                    class="spf-tag"
                    aria-label={t('unpick', { name: sportText(k) })}
                    onClick={() => toggle(k)}
                  >
                    {sportText(k)}<span class="spf-tag-x" aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
            </div>
            <div class="modal-actions spf-actions">
              <button type="button" class="outline-btn spf-more" onClick={onMore}>{t('more')}</button>
              <button
                type="button"
                class={`primary-btn spf-ok${saving ? ' is-saving' : ''}`}
                disabled={saving}
                aria-busy={saving || undefined}
                onClick={() => {
                  void onConfirm();
                }}
              >
                <span class="spf-ok-label">{t('confirm')}</span>
                {saving ? (
                  // 同 ui/Button.tsx 載入中的 ui-button__spinner（裝飾性 inline SVG）
                  <svg class="spf-ok-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false">
                    <path d="M12 3a9 9 0 1 1-9 9" />
                  </svg>
                ) : null}
              </button>
            </div>
          </>
        ) : (
          <div class="modal-body spf-saved">
            <div class="spf-saved-tags">
              {savedTags.map((k) => <span key={k} class="spf-tag is-owned">{sportText(k)}</span>)}
            </div>
            {pushOn ? null : (
              <>
                <p class="spf-saved-hint">{t('pushHint')}</p>
                <button type="button" class="primary-btn spf-push-btn" onClick={onPush}>{t('pushBtn')}</button>
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export default SportPrefsModal;
