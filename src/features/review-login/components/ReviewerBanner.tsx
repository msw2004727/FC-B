import '@/features/qa-login/qa-login.css';
import '../review-login.css';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { inspectReviewerAccount, signOutReviewer } from '@/data/auth';
import { rememberReviewerUid } from '@/data/reviewer-mode';
import { getCurrentLocale, useT } from '@/i18n/i18n';
import { Text } from '@/ui/Text';
import { toast } from '@/ui/Toast';

// 審查帳號的全站橫幅（3b，站長 12-14 定案＝B4a 預覽）：「示範帳號：Demo Reviewer」＋登出。
// 沿用 .qa-banner 與 --qa-banner-h（TopBar 往下讓位，同 QaBanner）。
// 掛載後核對 token claims：確認不是審查帳號就撤掉本機標記、不顯示；到期時間到了自動登出回登入頁。

/** setTimeout 上限約 24.8 天；到期最長 12 小時，超過上限的值當成資料錯誤不排程。 */
const MAX_TIMER_MS = 2_000_000_000;

export function ReviewerBanner({ uid }: { uid: string }): JSX.Element | null {
  const t = useT();
  const locale = getCurrentLocale();
  const { route } = useLocation();
  const bannerRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expire = (): void => {
      signOutReviewer(uid)
        .then((done) => {
          if (done) route('/review-login');
        })
        .catch(() => undefined);
    };
    inspectReviewerAccount(uid)
      .then((status) => {
        if (!active) return;
        if (status.kind === 'regular') {
          rememberReviewerUid(null);
          setHidden(true);
          return;
        }
        if (status.kind !== 'reviewer' || status.expiresAt === null) return;
        const wait = status.expiresAt - Date.now();
        if (wait <= 0) expire();
        else if (wait < MAX_TIMER_MS) timer = setTimeout(expire, wait);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [uid]);

  useLayoutEffect(() => {
    const rootStyle = document.documentElement.style;
    const node = bannerRef.current;
    if (!node) return undefined;
    const apply = (): void => {
      rootStyle.setProperty('--qa-banner-h', `${Math.ceil(node.getBoundingClientRect().height)}px`);
      rootStyle.setProperty('--qa-topbar-safe', '0px');
    };
    apply();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => apply());
    observer?.observe(node);
    window.addEventListener('resize', apply);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', apply);
      rootStyle.removeProperty('--qa-banner-h');
      rootStyle.removeProperty('--qa-topbar-safe');
    };
  }, [hidden, locale]);

  async function signOut(): Promise<void> {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      const done = await signOutReviewer(uid);
      if (done) route('/');
    } catch {
      toast.show({ message: t('review-login.signOutFailed') });
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  if (hidden) return null;

  return (
    <div ref={bannerRef} class="qa-banner rv-banner" role="status" aria-live="polite">
      <p class="qa-banner__label">
        <Text>{t('review-login.banner')}</Text>
      </p>
      <button
        type="button"
        class="qa-banner__logout"
        disabled={pending}
        aria-disabled={pending ? 'true' : undefined}
        onClick={() => {
          signOut().catch(() => undefined);
        }}
      >
        <Text>{t('review-login.signOut')}</Text>
      </button>
    </div>
  );
}
