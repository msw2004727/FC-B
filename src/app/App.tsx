import '@/ui/app-shell.css';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import { Component, Fragment } from 'preact';
import type { ComponentChildren, ComponentType } from 'preact';
import { Suspense, lazy as lazyComponent } from 'preact/compat';
import { LocationProvider, Router, Route, lazy, useLocation } from 'preact-iso';
// 型別宣告說主檔有 exec，實際沒有匯出；要從子路徑引用。
import { exec } from 'preact-iso/router';
import { TopBar } from '@/ui/TopBar';
import { useQaSession } from '@/features/qa-login/data/qa-session';
import { BottomNav } from '@/ui/BottomNav';
import { Text } from '@/ui/Text';
import { ErrorFallback } from '@/ui/ErrorFallback';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { ToastHost } from '@/ui/ToastHost';
import { toast } from '@/ui/Toast';
import { isIosApp } from '@/core/android-app';
import { createLanding } from '@/core/create-landing';
import { isChunkReloadScheduled, waitForChunkReloadCancelled } from '@/core/chunk-reload';
import { holdForSignIn, leavingEnded } from '@/core/leaving';
import { isModuleLoadFailure, moduleLoadFailedError } from '@/core/module-load-error';
import { isSubmitting } from '@/core/submit-guard';
import { showReloadBusyToast } from '@/core/reload-safety';
import { refreshThenReload } from '@/core/refresh-reload';
import { useT } from '@/i18n/i18n';
import { getActiveRoutes, useRegistryVersion } from '@/core/feature-registry';
import { on } from '@/core/events';
import { initFontSize } from '@/core/font-size';
import { initBackGuard, markHistoryRoot, normalizeRoutePath, trackHistoryEntry } from '@/core/back-guard';
import {
  isScrollRestoreListPath,
  markListScrollForRestore,
  resetPageScrollToTop,
  saveListScrollPosition,
  scheduleAutoListScrollRestore,
} from '@/core/scroll-restore';
import {
  beginRouteLoading,
  endRouteLoading,
  getRouteFailureToast,
  ROUTE_STEP_TIMEOUT,
  ROUTE_TIMEOUT_MS,
} from '@/core/route-loading';
import { beginRouteLoad } from '@/core/route-load-pending';
import { applyRouteMeta } from '@/core/route-meta';
import { hurryTally, tally, tallyPage } from '@/core/tally';
import {
  markContentReady,
  setContentStallRetryHandler,
  startContentStallCheck,
} from '@/core/content-stall';
import { reportClientError } from '@/core/error-report';
import { installOfflineWriteGuard } from '@/core/sync-status';
import { scheduleIdleRoutePrefetch } from '@/core/route-prefetch';
import { startMiniAppLiffPreinit } from '@/data/liff-preinit';
import { initPwaInstallListener, isStandalonePwa } from '@/features/pwa/pwa-install';
import { RESTRICTED_ACCOUNT_MSG } from '@/core/unavailable';
import type { FeatureRoute, RouteAccessContext } from '@/core/feature-types';
import {
  acknowledgeMobileLoginHint,
  isLoginRedirectingError,
  type AuthUser,
} from '@/data/auth';
import { readAuthHint } from '@/data/auth-hint';
import {
  carryLoginRedirectParams,
  cleanLoginParamsFromUrl,
  consumeAutoLoginSuppressed,
  hasHandoffParam,
  hasLoginCancelParams,
  isAutoLoginSuppressedThisPage,
  isIosStandaloneNow,
  LOGIN_HANDOFF_ENABLED,
  LOGIN_HANDOFF_STORAGE_KEY,
  markAutoLoginSuppressed,
  hasLoginRedirectParams,
  readReauthFlag,
  suppressAutoLoginThisPage,
} from '@/data/login-redirect';
import { resolveShareLink } from './share-link';
import { readAppVersion } from '@/core/app-meta';
import {
  firebaseTargetLabel,
  releaseFirebaseAuthHold,
  whenFirebaseAuthAllowed,
} from '@/data/firebase';
import { isInternalTestMode } from '@/data/internal-test';
import { readReviewerUid } from '@/data/reviewer-mode';
import { useViewer, type ViewerView } from '@/features/profile/data/viewer';
import { getEffectiveIdentity } from '@/data/identity-resolver';
import {
  startIdentitySettings,
  stopIdentitySettings,
  useIdentitySettings,
} from '@/data/identity-settings';
import { LazyUidQrModal } from './LazyUidQrModal';
import { LazySideDrawer } from './LazySideDrawer';
import { SyncStatusBar } from './SyncStatusBar';
import { LazyDiagLoadsBadge } from './LazyDiagLoadsBadge';
import { LazySeasonalDeco } from './LazySeasonalDeco';
import { MobileLineLoginHintModal } from './MobileLineLoginHintModal';

// M-139：全站私訊即時泡泡與浮層外框一律 lazy 載入，避免首屏帶入 firestore。
const LazyPmBubbleHost = lazyComponent(() =>
  import('@/features/inbox/components/PmBubbleHost').then((m) => ({ default: m.PmBubbleHost })),
);
const LazyPmDialogHost = lazyComponent(() =>
  import('@/features/inbox/components/PmDialogHost').then((m) => ({ default: m.PmDialogHost })),
);
// 右側私訊書籤（好友／關注抽屜）：lazy，書籤本身不讀資料，名單在抽屜打開時才載入。
const LazyDmDock = lazyComponent(() => import('@/features/inbox/dock/DmDock'));
// 收件匣共用訂閱（鈴鐺紅點與收件匣頁共用）：同樣 lazy，避免首屏帶入資料層。
const LazyInboxStoreHost = lazyComponent(() =>
  import('@/features/inbox/components/InboxStoreHost').then((m) => ({ default: m.InboxStoreHost })),
);
// 入口瘦身 C 案（顧問 §3.290／§3.293）：QA 橫幅只在 QA 身分時才載入，一般使用者不下載。
// 載入失敗退回不顯示，不讓殼層進錯誤畫面。取代：原本直接 import QaBanner 進入口。
const LazyQaBanner = lazyComponent(() =>
  import('@/features/qa-login/components/QaBanner').then(
    (m) => ({ default: m.QaBanner }),
    () => ({ default: () => null }),
  ),
);

function QaBannerGate({ uid }: { uid: string | null }): preact.JSX.Element | null {
  const session = useQaSession(uid);
  if (session == null) return null;
  return (
    <Suspense fallback={null}>
      <LazyQaBanner uid={uid} />
    </Suspense>
  );
}

// 審查帳號橫幅（3b）：只在本機記下的審查 uid 等於目前登入者時才載入，一般使用者不下載。
const LazyReviewerBanner = lazyComponent(() =>
  import('@/features/review-login/components/ReviewerBanner').then(
    (m) => ({ default: m.ReviewerBanner }),
    () => ({ default: () => null }),
  ),
);

function ReviewerBannerGate({ uid }: { uid: string | null }): preact.JSX.Element | null {
  if (uid === null || readReviewerUid() !== uid) return null;
  return (
    <Suspense fallback={null}>
      <LazyReviewerBanner uid={uid} />
    </Suspense>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lazyCache = new Map<FeatureRoute['load'], ComponentType<any>>();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getRouteComponent(load: FeatureRoute['load'], routePath = ''): ComponentType<any> {
  const cached = lazyCache.get(load);
  if (cached) return cached;
  // M-047：載入超過 10 秒照 A 提示「網路較慢…」，但不中斷下載（晚到仍會顯示，不把頁面卡在失敗）；
  // L-08：失敗時從快取移除以便重試。
  const wrappedLoad = (): ReturnType<FeatureRoute['load']> => {
    // 顧問 §3.263：load 進行中才算「路由正在載入」；任何落定（成功、失敗、回 undefined）都移除。
    const settled = beginRouteLoad();
    const timer = setTimeout(() => {
      toast.show({ message: getRouteFailureToast(routePath, { code: ROUTE_STEP_TIMEOUT }) });
    }, ROUTE_TIMEOUT_MS);
    const p = Promise.resolve().then(() => load());
    p.then(
      (mod) => {
        clearTimeout(timer);
        // 守門已排重載時 Vite 回 undefined：不把這個停在載入中的 lazy 留在快取，重載沒生效時換頁回來可重新載入（Flash 差異審 P2）。
        if (!mod) lazyCache.delete(load);
        settled();
      },
      () => {
        clearTimeout(timer);
        lazyCache.delete(load);
        settled();
      },
    );
    // preact-iso 的 lazy 在 load 被拒絕時不會重繪、也不會把錯誤丟給錯誤邊界，主內容會一直空白。
    // 改成 render 時丟出原錯誤，讓 RouteErrorBoundary 顯示錯誤畫面、吐司並上報一次（顧問 §3.260 第②項）。
    // 取代：直接回傳會被拒絕的 p（實測主內容空白、錯誤變成沒人接的 rejection）。
    // 守門回 undefined 時也不能把 promise 停在載入中：已排重整就等頁面重整，沒排程或重整被擋就改丟載入失敗。
    const resolveRoute = async (): Promise<Awaited<ReturnType<FeatureRoute['load']>>> => {
      try {
        const mod = await p;
        if (mod) return mod;
        // 守門已排重整時 Vite 回 undefined：等頁面重整；若重整被擋（§3.297 P2），改丟載入失敗交給 RouteErrorBoundary。
        if (isChunkReloadScheduled()) await waitForChunkReloadCancelled();
        const error = moduleLoadFailedError(routePath || 'route');
        return { default: () => { throw error; } } as Awaited<ReturnType<FeatureRoute['load']>>;
      } catch (error: unknown) {
        // 離站中被取消的下載：停在載入中，離站沒成才顯示可重試的錯誤畫面（顧問 §3.2078）。
        await leavingEnded();
        return { default: () => { throw error; } } as Awaited<ReturnType<FeatureRoute['load']>>;
      }
    };
    return resolveRoute() as ReturnType<FeatureRoute['load']>;
  };
  const component = lazy(wrappedLoad);
  lazyCache.set(load, component);
  return component;
}

/** 取第一個「去空白後不為空」的字串；都沒有回 null（空字串、全空白、null、undefined 都算沒有資料）。 */
function firstNonBlank(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return null;
}

export interface AppProps {
  onLogin?: () => void | Promise<void>;
  loginPending?: boolean;
}

export function App({
  onLogin,
  loginPending: externalPending = false,
}: AppProps = {}): preact.JSX.Element {
  const t = useT();
  const registryVersion = useRegistryVersion();
  const routes = useMemo<FeatureRoute[]>(() => getActiveRoutes(), [registryVersion]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  // 登入狀態確認前，上次已登入的人先顯示頭像位置（與 index.html 骨架一致），確認後才換成真頭像或登入按鈕。
  const [authKnown, setAuthKnown] = useState(false);
  const expectSignedIn = useMemo(() => readAuthHint(), []);
  const [loginPending, setLoginPending] = useState(false);
  // 'expired'＝LINE 權杖已失效（B1-02），顯示專屬文案；true＝一般登入失敗。
  const [loginError, setLoginError] = useState<boolean | 'expired'>(false);
  const [mobileHintOpen, setMobileHintOpen] = useState(false);
  const [IosLoginSheet, setIosLoginSheet] = useState<ComponentType<{ onClose: () => void }> | null>(null);
  // iOS App 才有：補充說明的同意框（延後載入）。
  const [IosGate, setIosGate] = useState<ComponentType<{ uid: string | null }> | null>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const pendingRef = useRef(false);
  const authRevision = useRef(0);
  const loginSequence = useRef(0);
  const currentUid = useRef<string | null>(null);
  // 內測模式只剩角落浮水印（2026-10-20 站長取消白名單閘門與寫入守門）。
  const internalTest = useMemo(() => isInternalTestMode(), []);
  // 從 LINE 授權回來（網址帶 code＋liffClientId 或 liff.state）：登入狀態確認後自動接手登入一次。
  // T-093：index.html 開頁已在 Mini App 內消掉 liff.state 時，以它設的旗標視同回跳（站長定案分享開頁要自動登入）。
  // 旗標整頁有效；App 只掛載一次、useRef 初值只取第一次，所以只會接手一次。
  const resumeLoginRef = useRef(
    (typeof location !== 'undefined' && hasLoginRedirectParams(location.href))
      || (typeof window !== 'undefined'
        && (window as Window & { __fcbLiffStateConsumed?: boolean }).__fcbLiffStateConsumed === true),
  );
  // 這次開頁略過「頁面自動要求登入」（auto）：剛在 LINE 授權頁取消、剛登出重整，或本次接手失敗過（Grok 第二輪 P1）。
  // 使用者自己按的登入不受影響。旗標在開頁讀一次就刪，下一次開頁恢復。
  const skipAutoLoginRef = useRef<boolean | null>(null);
  if (skipAutoLoginRef.current === null) {
    if (typeof location !== 'undefined' && hasLoginCancelParams(location.href)) {
      markAutoLoginSuppressed('cancel'); // 清取消參數之前寫
      tally('fx_login_failed'); // 回站仍未登入
    }
    skipAutoLoginRef.current = consumeAutoLoginSuppressed();
  }
  // 自動要求登入要等 Auth 還原結果（authKnown）：整頁打開時 Auth 晚一步才知道是已登入者，
  // 先發的自動要求記下，還原後仍是訪客才登入、已有人就丟掉（Grok 第三輪 P1）。
  const authKnownRef = useRef(false);
  const pendingAutoLoginRef = useRef(false);

  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  useEffect(() => {
    // 回跳接手登入要等 Auth 還原結果，不等首頁公開讀取（T-041 暫緩）；冪等。
    if (resumeLoginRef.current) releaseFirebaseAuthHold();
    // 在 LINE 授權頁取消（error＋liffClientId）：不載 LIFF，直接清參數（審查 P3-1）。
    else if (typeof location !== 'undefined' && hasLoginCancelParams(location.href)) cleanLoginParamsFromUrl();
    initFontSize();
    const stopOfflineGuard = installOfflineWriteGuard();
    const stopIdlePrefetch = scheduleIdleRoutePrefetch();
    // 只在 Mini App 閒置時預先 liff.init。一般瀏覽器這個函式立刻返回，不載入 LIFF（T-041）。
    const stopLiffPreinit = startMiniAppLiffPreinit();
    // 側邊選單改成延遲載入後，Android 的安裝提示事件仍要在開站時就接住（原本由選單掛載時綁定）。
    initPwaInstallListener();
    if (isIosApp()) void import('@/features/ios-login/app-start').then((m) => setIosGate(() => m.startIosApp()), () => undefined);
    let retryHandoff: (() => void) | undefined;
    if (LOGIN_HANDOFF_ENABLED) {
      let pending = false;
      try { pending = localStorage.getItem(LOGIN_HANDOFF_STORAGE_KEY) !== null; } catch { /* ignore */ }
      if (pending || (typeof location !== 'undefined' && hasHandoffParam(location.href))) {
        const load = (again: boolean): void => {
          void import('@/features/login-handoff/boot').then(
            (m) => {
              void m.bootLoginHandoff({
                isIosStandalone: isIosStandaloneNow,
                isStandalone: isStandalonePwa,
                cleanParams: cleanLoginParamsFromUrl,
                suppressAutoLogin: suppressAutoLoginThisPage,
              }).catch(() => undefined);
            },
            () => {
              if (!again) return;
              const onVisible = (): void => {
                if (document.visibilityState !== 'visible') return;
                document.removeEventListener('visibilitychange', onVisible);
                retryHandoff = undefined;
                load(false);
              };
              retryHandoff = onVisible;
              document.addEventListener('visibilitychange', onVisible);
            },
          );
        };
        load(true);
      }
    }

    mounted.current = true;
    let cancelled = false;
    let stopAuth: (() => void) | undefined;

    const stopEvents = on('auth:changed', ({ uid }) => {
      const revision = ++authRevision.current;
      currentUid.current = uid;
      authKnownRef.current = true;
      setAuthKnown(true);
      setLoginError(false);
      setUser((previous) => uid === null ? null :
        previous?.uid === uid ? previous :
          { uid, displayName: null, pictureUrl: null });

      if (uid === null) return;
      import('@/data/auth')
        .then((auth) => auth.getCurrentUser())
        .then((next) => {
          if (!cancelled && revision === authRevision.current && next?.uid === uid) {
            setUser((previous) => ({
              uid,
              displayName: next.displayName ?? previous?.displayName ?? null,
              pictureUrl: next.pictureUrl ?? previous?.pictureUrl ?? null,
            }));
          }
        })
        .catch(() => {
          if (!cancelled && revision === authRevision.current) {
            setLoginError(true);
          }
        });
    });

    const stopMobileHint = on('auth:mobile-login-hint', () => {
      if (cancelled) return;
      if (!isIosApp()) {
        setMobileHintOpen(true);
        return;
      }
      // iOS App：改開 App 專用登入框（延後載入）；載入失敗要有提示，不能按了沒反應。
      import('@/features/ios-login/IosLoginSheet').then((m) => {
        if (cancelled || currentUid.current !== null) return;
        setIosLoginSheet(() => m.IosLoginSheet);
        setLoginError(false);
        setMobileHintOpen(true);
      }).catch(() => {
        if (!cancelled) setLoginError(true);
      });
    });
    // 各頁按鈕直接呼叫 signIn() 時也顯示專屬文案（B1-02）。
    const stopLineExpired = on('auth:line-session-expired', () => {
      if (!cancelled && currentUid.current === null) setLoginError('expired');
    });

    // 開在首頁且沒有登入旗標（真訪客）時，等首頁的公開讀取（events／banners／announcements）處理完才還原登入狀態：
    // Auth 一註冊進 Firestore，Firestore 的非同步佇列就會停到 Auth 初始化完成（T-041，見 data/firebase.ts）。
    // 有登入旗標的人不暫緩，whenFirebaseAuthAllowed() 立即 resolve。
    Promise.all([import('@/data/auth'), whenFirebaseAuthAllowed()]).then(([auth]) => {
      if (cancelled) return;
      stopAuth = auth.onAuthChanged(() => {
        // onAuthChanged 內部發出 auth:changed。
      });
    }).catch(() => {
      if (!cancelled) {
        authKnownRef.current = true;
        setAuthKnown(true);
        setLoginError(true);
      }
    });

    return () => {
      cancelled = true;
      mounted.current = false;
      authRevision.current += 1;
      loginSequence.current += 1;
      stopEvents();
      stopMobileHint();
      stopLineExpired();
      stopAuth?.();
      stopOfflineGuard();
      stopIdlePrefetch();
      stopLiffPreinit();
      if (retryHandoff) document.removeEventListener('visibilitychange', retryHandoff);
    };
  }, []);

  // resume=true：開頁接手 LINE 授權回跳，不走外部 onLogin、LIFF 未登入時不再導向 LINE。
  const runLogin = useCallback((resume: boolean, auto = false): void => {
    // 首頁訪客路徑會暫緩 Auth 註冊（T-041）；按下登入代表使用者現在就要 Auth，
    // 登入流程的 callable 要等 getFirebase()，不立刻放行會多等 3～10 秒（冪等：沒有暫緩或已放行時是空操作）。
    releaseFirebaseAuthHold();
    // 登入進行中不能清回跳參數——進行中的 signIn 可能還沒跑到 liff.init，code 被清掉會讀不到
    // 而再導向 LINE；交給它在 init 之後自己清（Grok 交叉審查 P1、第二輪 P2）。
    if (pendingRef.current || externalPending) return;
    // 刪除帳號申請頁的重新登入（design §23）：已登入也要接手回跳 code、或照提示框繼續導向 LINE，不能只清參數就返回。
    if (currentUid.current !== null && !readReauthFlag()) {
      // 開頁接手但已登入、也沒有進行中的登入：清掉回跳參數（審查 P3-4）。
      if (resume) cleanLoginParamsFromUrl();
      return;
    }
    pendingRef.current = true;
    // 下載登入程式那段也擋住自動更新的重整；signIn 開始後由它自己接手。
    const release = holdForSignIn();
    const sequence = ++loginSequence.current;
    const revision = authRevision.current;
    setLoginPending(true);
    setLoginError(false);

    (async () => {
      try {
        if (onLogin && !resume) {
          await onLogin();
        } else {
          const auth = await import('@/data/auth');
          if (!mounted.current || sequence !== loginSequence.current) return;
          const next = resume ? await auth.signIn({ interactive: false }) : await (auto ? auth.signIn({ auto }) : auth.signIn());
          if (!mounted.current || sequence !== loginSequence.current) return;

          if (authRevision.current === revision || currentUid.current === next.uid) {
            currentUid.current = next.uid;
            setUser(next);
          }
        }
      } catch (err) {
        // 接手失敗（含 LIFF 未登入的靜默失敗）：這次開頁之後的自動登入要求一律略過（Grok 第二輪 P1）。
        if (resume) skipAutoLoginRef.current = true;
        // M-036：觸發 liff.login 重導向或手機外部瀏覽器說明框時不顯示「無法完成 LINE 登入」錯誤
        if (isLoginRedirectingError(err)) {
          return;
        }
        if (mounted.current && sequence === loginSequence.current &&
          currentUid.current === null) {
          // 不從 @/data/auth 靜態匯入判斷函式：既有測試的 auth mock 沒有這個匯出（同 isLineSessionExpiredError 的判斷）。
          const expired = Boolean(err && typeof err === 'object' &&
            (err as { isLineSessionExpired?: unknown }).isLineSessionExpired === true);
          // 3a：刪除執行中被擋已由 auth.ts 掛上整頁說明（account-deletion/blocked-mount），不再疊一般登入失敗文案。
          const deletionBlocked = Boolean(err && typeof err === 'object' &&
            (err as { message?: unknown }).message === 'ACCOUNT_DELETION_IN_PROGRESS');
          if (!deletionBlocked) setLoginError(expired ? 'expired' : true);
        }
      } finally {
        release();
        if (sequence === loginSequence.current) {
          pendingRef.current = false;
          if (mounted.current) setLoginPending(false);
        }
      }
    })().catch(() => {
      if (mounted.current) setLoginError(true);
    });
  }, [externalPending, onLogin]);

  const handleLogin = useCallback((): void => runLogin(false), [runLogin]);

  // 照 A 開頁 liff.init 的效果：從 LINE 授權回來時，Auth 還原結果確定後接手登入一次。
  // 已是登入狀態只清網址參數；之後使用者再按登入由 pendingRef 擋掉重複觸發。
  useEffect(() => {
    if (!authKnown || !resumeLoginRef.current) return;
    resumeLoginRef.current = false;
    // runLogin 自己處理：進行中不清、已登入且沒有進行中才清（Grok 第二輪 P2）。
    runLogin(true);
  }, [authKnown, runLogin]);

  // M-036：手機外部瀏覽器登入提示框（回呼要穩定，彈窗的返回鍵登記才不會每次重繪重來）。
  const closeMobileHint = useCallback(() => setMobileHintOpen(false), []);
  const confirmMobileHint = useCallback(() => {
    // 關框後到真正開始登入最多等 400ms，這段也不能被自動更新重整（關框前先擋）。
    const release = holdForSignIn();
    setMobileHintOpen(false);
    acknowledgeMobileLoginHint();
    // 關彈窗會在 setTimeout(0) 用 history.back() 退掉彈窗那筆紀錄；ensureLiffInit 快取後 liff.login 可能比它先開始導向，
    // 被這次返回中止。等返回處理完（popstate，保底 400ms）再導向 LINE（Opus 複審 P2-2）。
    let started = false;
    const go = (): void => {
      if (started) return;
      started = true;
      window.removeEventListener('popstate', go);
      handleLogin();
      // 登入有開始就已由它接手，這裡是空操作；沒開始才真的放開。
      release();
    };
    window.addEventListener('popstate', go);
    setTimeout(go, 400);
  }, [handleLogin]);

  // 網址還帶 LINE 授權回跳參數時（例如公開個人頁掛載就要求登入），一律走接手模式：
  // 這次開頁不可能呼叫 liff.login()，避免與接手互搶後無限重導（Grok 交叉審查 P1）。
  const startRequestedLogin = useCallback((auto = false): void => {
    if (typeof location !== 'undefined' && hasLoginRedirectParams(location.href)) {
      runLogin(true);
      return;
    }
    runLogin(false, auto);
  }, [runLogin]);

  /** 這次的自動要求要不要略過；略過時通知開團流程作廢，免得它一直等登入。 */
  const skipAutoLogin = useCallback((): boolean => {
    const skip = skipAutoLoginRef.current === true || isAutoLoginSuppressedThisPage();
    if (skip) window.dispatchEvent(new Event('fcb:create-void'));
    return skip;
  }, []);

  // M-034、M-035：監聽全域登入請求事件（如個人頁未登入 LINE 登入按鈕、底部分頁未登入守門）
  useEffect(() => {
    return on('auth:login-request', (payload) => {
      hurryTally();
      if (payload?.auto === true) {
        // 頁面自動要求（auto）：剛取消授權／剛登出／本次接手失敗過／這一頁正在或已經登出就略過，
        // 避免反覆送去 LINE（Grok 第二輪 P1、第三輪 P2）。
        if (skipAutoLogin()) return;
        // Auth 還原結果還沒出來：先記下，還原後仍是訪客才登入（Grok 第三輪 P1）。
        if (!authKnownRef.current) {
          pendingAutoLoginRef.current = true;
          return;
        }
      }
      startRequestedLogin(payload?.auto === true);
    });
  }, [startRequestedLogin, skipAutoLogin]);

  // 記下的自動要求：Auth 還原後仍是訪客（且沒被略過）才登入；已有登入者就丟掉（Grok 第三輪 P1）。
  useEffect(() => {
    if (!authKnown || !pendingAutoLoginRef.current) return;
    pendingAutoLoginRef.current = false;
    if (currentUid.current !== null) return;
    if (skipAutoLogin()) return;
    startRequestedLogin(true);
  }, [authKnown, startRequestedLogin, skipAutoLogin]);

  const [routeAccess, setRouteAccess] = useState<(RouteAccessContext & Partial<ViewerView>) | null>(null);
  const pending = loginPending || externalPending;
  const isRestricted = routeAccess?.isRestricted === true;

  // 照 A `renderLoginUI`：以 `getCurrentIdentity('chrome')` 解析右上角／抽屜顯示身份。
  const identitySettings = useIdentitySettings();
  const chromeUid = routeAccess?.uid ?? null;
  const chromeIdentity = chromeUid
    ? getEffectiveIdentity(
      {
        uid: chromeUid,
        displayName: routeAccess?.displayName ?? user?.displayName ?? null,
        pictureUrl: routeAccess?.pictureUrl ?? user?.pictureUrl ?? null,
      },
      {
        settings: identitySettings,
        surface: 'chrome',
        allowSecondaryIdentity:
          routeAccess?.hasPermission?.('profile.secondary_identity') === true,
      },
    )
    : null;
  // 照 A `renderLoginUI`：第二身份時 TopBar 只用第二身份的頭像候選，不退回 LINE 頭像。
  // 主身份與抽屜用同一份資料（Firestore 使用者資料優先、Auth 備援）：LINE 使用者的 Auth 帳號
  // 沒有名稱與頭像（functions ensureAuthUser 只給 uid），只看 Auth 會永遠顯示「?」。
  // 兩邊都沒名稱時不退回 uid／「用戶」，維持 TopBar 的「?」。
  const viewerForUser = user && routeAccess?.uid === user.uid ? routeAccess : null;
  const topBarUser = !user
    ? null
    : chromeIdentity?.identityId === 'secondary'
      ? {
        ...user,
        displayName: chromeIdentity.displayName,
        pictureUrl: chromeIdentity.avatarCandidates[0] ?? null,
      }
      : {
        ...user,
        displayName: firstNonBlank(viewerForUser?.displayName, user.displayName),
        pictureUrl: firstNonBlank(viewerForUser?.pictureUrl, user.pictureUrl),
      };

  return (
    <LocationProvider>
      <div ref={shellRef} class="app-shell ui-app-shell">
        <QaBannerGate uid={routeAccess?.uid ?? null} />
        <ReviewerBannerGate uid={routeAccess?.uid ?? null} />
        <TopBar
          menuRef={menuRef}
          drawerOpen={drawerOpen}
          onMenuClick={openDrawer}
          onLogin={handleLogin}
          loginPending={pending}
          user={topBarUser}
          crown={chromeIdentity?.identityId === 'secondary'}
          authPending={!authKnown && expectSignedIn}
          isSyncing={user !== null && viewerForUser === null}
        />
        <SyncStatusBar />
        <main class="app-main">
          {loginError && !drawerOpen && (
            <div class="app-login-alert" role="alert">
              <Text>{t(loginError === 'expired' ? 'ui.shell.loginExpired' : 'ui.shell.loginError')}</Text>
            </div>
          )}
          <RouteArea routes={routes} isRestricted={isRestricted} />
        </main>
        <BottomNav
          user={user}
          onLogin={handleLogin}
          loginPending={pending}
          isRestricted={isRestricted}
        />
        {internalTest && (
          <div class="internal-test-badge" aria-hidden="true">
            {t('internalTest.badge', { version: readAppVersion() })}
            {/* 站長 11-06 改名「ToosterX搶先試用版[版號]」，取代原「內測版 · sha · 連線目標」；
                連 emulator 時仍附目標，連錯資料庫能被看見（Fable 2026-10-19） */}
            {firebaseTargetLabel().endsWith('emulator') ? ` · ${firebaseTargetLabel()}` : ''}
          </div>
        )}
        <LazyDiagLoadsBadge />
        <LazySeasonalDeco />
      </div>
      <LazySideDrawer
        open={drawerOpen}
        onClose={closeDrawer}
        returnFocusRef={menuRef}
        user={user}
        onLogin={handleLogin}
        loginPending={pending}
        loginError={loginError}
        routeAccess={routeAccess}
        identity={chromeIdentity
          ? {
            identityId: chromeIdentity.identityId,
            displayName: chromeIdentity.displayName,
            avatarCandidates: chromeIdentity.avatarCandidates,
          }
          : null}
      />
      <ViewerAccessBridge onChange={setRouteAccess} />
      <DailyAppPromptLoader />
      <IdentitySettingsBridge uid={chromeUid} />
      <Suspense fallback={null}>
        {chromeUid !== null && <LazyPmBubbleHost uid={chromeUid} />}
      </Suspense>
      <Suspense fallback={null}>
        {chromeUid !== null && <LazyDmDock uid={chromeUid} />}
      </Suspense>
      <Suspense fallback={null}>
        {/* 照 A 登入後常駐收件匣監聽；登出時卸載即退訂、紅點歸零。 */}
        {chromeUid !== null && <LazyInboxStoreHost uid={chromeUid} />}
      </Suspense>
      <Suspense fallback={null}>
        {/* 私訊只在登入後可用；未登入不載入浮層外框。 */}
        {/* 站內信排程執行器借此掛載：角色由既有 routeAccess 傳入，不另讀 viewer。 */}
        {chromeUid !== null && <LazyPmDialogHost viewer={routeAccess} />}
      </Suspense>
      <LazyUidQrModal user={user} onLogin={handleLogin} loginPending={pending} />
      {IosLoginSheet && mobileHintOpen && <IosLoginSheet onClose={closeMobileHint} />}
      <MobileLineLoginHintModal
        open={mobileHintOpen && !IosLoginSheet}
        onCancel={closeMobileHint}
        onConfirm={confirmMobileHint}
      />
      {IosGate && <IosGate uid={user?.uid ?? null} />}
      <ToastHost />
      <AppConfirmHost />
    </LocationProvider>
  );
}

/**
 * 只在通過內測閘門後掛載：讀登入者權限交給側邊選單篩選入口。
 * 放成獨立元件，是為了讓閘門前完全不觸發 viewer 的 Firestore 讀取。
 * 這裡與各頁都呼叫 useViewer，但讀取走模組層同一份快取與 inflight，不會再各打一輪。
 */
function ViewerAccessBridge({ onChange }: { onChange: (access: ViewerView) => void }): null {
  const viewer = useViewer();
  useEffect(() => {
    onChange(viewer);
  }, [viewer, onChange]);
  return null;
}

/**
 * 照 A `_setupIdentityPrivateListener`／`_stopIdentityPrivateListener`：
 * routeAccess 提供 uid 後才啟動監聽（避免閘門前讀 Firestore）；
 * uid 變空或元件卸載時停止並清成 null。
 */
function IdentitySettingsBridge({ uid }: { uid: string | null }): null {
  useEffect(() => {
    if (!uid) {
      stopIdentitySettings();
      return undefined;
    }
    startIdentitySettings(uid);
    return () => {
      stopIdentitySettings();
    };
  }, [uid]);
  return null;
}

function RouteArea({
  routes,
  isRestricted = false,
}: {
  routes: FeatureRoute[];
  isRestricted?: boolean;
}): preact.JSX.Element {
  const location = useLocation();
  const redirect = resolveShareLink(location.url);
  const prevPathRef = useRef<string>(location.path || '/');
  const loadingSeqRef = useRef<number>(0);
  const [stallRetryKey, setStallRetryKey] = useState(0);

  useLayoutEffect(() => {
    // 帶 LINE 授權回跳參數時一併帶到目的網址，留給接手登入的 liff.init 讀（Grok 交叉審查 P2）。
    if (redirect !== null) location.route(carryLoginRedirectParams(location.url, redirect), true);
  }, [redirect, location.route]);

  // 暫緩 Auth 註冊只為了讓「首頁」的公開讀取先跑完；人不在首頁（含分享連結導向）就立刻放行（T-041）。
  useEffect(() => {
    if (redirect !== null || normalizeRoutePath(location.path || '/') !== '/') {
      releaseFirebaseAuthHold();
      // 從開團專用網址進站、還沒接手就離開首頁：之後回首頁不再自動開始。
      createLanding.waiting = false;
    }
  }, [redirect, location.path]);

  // I-01 S2：只在路徑變動時更新 canonical／hreflang／og:url／og:type。
  useEffect(() => {
    applyRouteMeta(location.path || '/');
  }, [location.path]);

  // 使用次數統計：路徑變動算一次瀏覽；分享連結等轉址完成再計。
  const redirecting = redirect !== null;
  useEffect(() => {
    if (redirecting) return;
    const path = location.path || '/';
    tallyPage(() => routes.find((r) => exec(path, r.path, { path, query: {}, params: {} }))?.path ?? 'other');
    // 只看路徑：功能開關變動時 routes 會換，不能因此多計一次。
  }, [location.path, redirecting]);

  // M-045、M-046：標記返回起點；LINE／PWA 裝首頁返回保護哨兵（只在開站時一次）。
  useEffect(() => initBackGuard(), []);

  // 賽事子頁房子鈕要知道離詳情頁幾筆：每次換頁替紀錄編位置（放在哨兵之後，開站雙寫完才編）。
  useEffect(() => trackHistoryEntry(location.path || '/'), [location.url]);

  // M-038：帳號受限時若不在首頁，提示「帳號限制中」並導回首頁（照 A `_handleRestrictedStateChange`）
  useEffect(() => {
    if (!isRestricted) return;
    const clean = normalizeRoutePath(location.path || '/');
    if (clean !== '/') {
      toast.show({ message: RESTRICTED_ACCOUNT_MSG });
      location.route('/', true);
      markHistoryRoot();
    }
  }, [isRestricted, location]);

  // U-010：在列表頁記錄位置（捲動時，以及點擊當下——點卡片換頁前一定先記到），並於換頁時處理「列表返回保留捲動位置、其他頁回頂」
  useEffect(() => {
    const clean = normalizeRoutePath(location.path || '/');
    if (!isScrollRestoreListPath(clean)) return undefined;
    const save = (): void => saveListScrollPosition(clean);
    window.addEventListener('scroll', save, { passive: true });
    document.addEventListener('click', save, true);
    return () => {
      window.removeEventListener('scroll', save);
      document.removeEventListener('click', save, true);
    };
  }, [location.path]);

  useEffect(() => {
    const prevPath = prevPathRef.current;
    const nextPath = location.path || '/';

    if (prevPath !== nextPath) {
      // 列表位置由上面的捲動監聽隨時記錄；這裡不再讀 scrollY，新頁畫出後的值已不是離開前的位置。
      const shouldRestore = markListScrollForRestore(prevPath, nextPath);
      prevPathRef.current = nextPath;
      if (shouldRestore) {
        return scheduleAutoListScrollRestore(nextPath);
      }
      resetPageScrollToTop();
    }
    return undefined;
  }, [location.path]);

  // M-051、U-019：換頁載入程式卡住檢查——只在路由程式下載期間計時，載完即解除；點重試只重載當前路由程式。
  const stopStallRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    setContentStallRetryHandler(() => {
      lazyCache.clear();
      setStallRetryKey((k) => k + 1);
    });
    return () => {
      setContentStallRetryHandler(null);
      stopStallRef.current?.();
    };
  }, []);

  // 先處理分享入口，避免短暫掛載首頁並觸發首頁資料請求。
  if (redirect !== null) return <Fragment />;

  return (
    <RouteErrorBoundary
      key={stallRetryKey}
      path={location.path}
      previousPath={prevPathRef.current}
      onReset={() => lazyCache.clear()}
      // 「重新嘗試」要讓 App 重繪、重新呼叫 getRouteComponent 拿新的 lazy：<Route component> 是上一次 render 算好的，
      // 只清 lazyCache 會沿用已存了「丟錯元件」的舊 lazy，按了沒有作用（Opus 審 P2-1）。同內容卡住重試的做法。
      // 只給重試按鈕用；自動退回上一頁與換頁重設仍只清快取，不遞增 key（Flash 差異審 P2：避免與導航競爭）。
      onRetry={() => {
        lazyCache.clear();
        setStallRetryKey((k) => k + 1);
      }}
      onNavigateBack={(fallback) => {
        endRouteLoading(loadingSeqRef.current);
        location.route(fallback, true);
      }}
    >
      <Router
        onLoadStart={(url: string) => {
          loadingSeqRef.current = beginRouteLoading({ path: url });
          stopStallRef.current?.();
          stopStallRef.current = startContentStallCheck({ path: url });
        }}
        onLoadEnd={() => {
          endRouteLoading(loadingSeqRef.current);
          markContentReady();
        }}
      >
        {routes.map((route) => (
          <Route
            key={route.path}
            path={route.path}
            component={getRouteComponent(route.load, route.path)}
          />
        ))}
        <Route default component={NotFound} />
      </Router>
    </RouteErrorBoundary>
  );
}

/** 全站共用每日提示，換頁只重設等待狀態，同日是否已顯示由提示元件判斷。 */
function DailyAppPromptLoader() {
  const { path } = useLocation();
  const [Prompt, setPrompt] = useState<ComponentType | null>(null);
  useEffect(() => {
    let active = true;
    const id = setTimeout(() => {
      void import('@/features/home/components/DailyAppPrompt').then(m => {
        if (active) setPrompt(() => m.DailyAppPrompt);
      }).catch(() => {});
    }, 1500);
    return () => { active = false; clearTimeout(id); };
  }, []);
  return Prompt ? <Prompt key={path} /> : null;
}

interface RouteErrorBoundaryProps {
  path: string;
  previousPath?: string;
  onReset: () => void;
  /** 錯誤畫面「重新嘗試」：清快取並讓 App 重繪。沒給時退回 onReset。 */
  onRetry?: () => void;
  onNavigateBack?: (targetPath: string) => void;
  children: ComponentChildren;
}

interface RouteErrorBoundaryState {
  error: unknown;
  resetKey: number;
}

class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  state: RouteErrorBoundaryState = { error: null, resetKey: 0 };

  static getDerivedStateFromError(error: unknown): Partial<RouteErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: unknown): void {
    console.error('[app] route error', error);
    reportClientError('render', error);
    // M-047 & M-048：換頁載入失敗時彈出 A 的 Toast（「頁面載入失敗，請稍後再試」或逾時訊息），
    // 若有上一個站內頁面則留在原頁並自動重設錯誤邊界。
    const msg = getRouteFailureToast(this.props.path, error);
    toast.show({ message: msg, tone: 'error' });
    const prev = this.props.previousPath;
    if (prev && prev !== this.props.path && this.props.onNavigateBack) {
      this.props.onReset();
      this.setState({ error: null, resetKey: this.state.resetKey + 1 });
      this.props.onNavigateBack(prev);
    }
  }

  componentDidUpdate(previous: RouteErrorBoundaryProps): void {
    if (this.state.error && previous.path !== this.props.path) this.reset();
  }

  private reset(): void {
    this.props.onReset();
    this.setState({ error: null, resetKey: this.state.resetKey + 1 });
  }

  private handleRetry = (): void => {
    // 顧問 §3.268：程式檔載入失敗時，同一頁再 import() 會沿用失敗結果（staging 演練 D12／D13，Chromium 與 WebKit 皆然），
    // 頁內重試沒有作用，改整頁重新整理；使用者自己按的，不受 60 秒窗限制。
    // 送出中不重整，改跳「操作尚未完成」吐司（顧問 §3.271；取代：原本退回頁內重試，但真實瀏覽器沒有作用）。
    // isSubmitting() 與 <html data-submitting> 由 submit-guard 同步維護，只查前者即可。
    if (isModuleLoadFailure(this.state.error)) {
      if (isSubmitting()) showReloadBusyToast();
      else routeReloadPage();
      return;
    }
    if (this.props.onRetry) {
      this.props.onRetry();
      this.setState({ error: null, resetKey: this.state.resetKey + 1 });
      return;
    }
    this.reset();
  };

  render(): preact.JSX.Element {
    if (this.state.error) return <ErrorFallback onRetry={this.handleRetry} showHome />;
    return <Fragment key={this.state.resetKey}>{this.props.children}</Fragment>;
  }
}

// 取代：直接 location.reload()；WebKit 會沿用失敗結果（§3.293）
// §3.295(a)：等待後重整前再查一次。手動只在送出中擋下；被擋時出吐司，錯誤畫面與按鈕留著。
const reloadPageDefault = (): void => {
  void refreshThenReload({
    onBlocked: () => {
      showReloadBusyToast();
    },
  });
};
let routeReloadPage = reloadPageDefault;

/** 測試用：換掉錯誤畫面「重新嘗試」的整頁重整（jsdom 不能真的重整）。 */
export function _setRouteReloadPageForTest(fn: () => void = reloadPageDefault): void {
  routeReloadPage = fn;
}

function NotFound(): preact.JSX.Element {
  const t = useT();
  return (
    <section class="not-found">
      <Text as="h1">{t('notFound.title')}</Text>
      <Text as="p">{t('notFound.body')}</Text>
      <a href="/" class="not-found__home">
        <Text>{t('nav.home')}</Text>
      </a>
    </section>
  );
}
