import type { JSX } from 'preact';
import { lazy, Suspense } from 'preact/compat';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { emit, on } from '@/core/events';
import { useGoBack } from '@/core/back-guard';
import { FRIENDS_ENABLED, SHOW_FAVORITES } from '@/core/hidden-features';
import { lt, useT } from '@/i18n/i18n';
import { GuestAvatarIcon } from '@/ui/GuestAvatarIcon';
import { useViewer, type ViewerView } from '../data/viewer';
import {
  loadOwnUserProfile,
  loadOwnUserProfileFromCache,
  type UserProfile,
} from '../data/profile-model';
import {
  loadUserAttendanceSummary,
  type UserAttendanceSummary,
} from '../data/attendance-summary';
import { useSummarySequencer } from '../data/summary-sequencer';
import { claimOwn, OWN_SUMMARY_TTL_MS, peekOwn, rememberOwn } from '../data/own-profile-memory';
import {
  Failure,
  Loading,
  Missing,
  type Platform,
} from '../ui/shared';
import {
  FirstLoginEditor,
  needsBirthday,
  needsFirstLogin,
  SocialEditor,
} from '../ui/editors';
import { LegacyProfileTopSection } from '../components/legacy/LegacyProfileHeader';
import {
  LegacyRelatedActivities,
  LegacySocialGrid,
  useRelatedActivitiesData,
  type RelatedActivitiesData,
} from '../components/legacy/LegacyProfileSocialAndRelated';
import { LegacyIdentityCard } from '../components/legacy/LegacyIdentityCard';
import { NicknameCard } from '../components/legacy/NicknameCard';
import { LegacyLineNotifyCard } from '../components/legacy/LegacyLineNotifyCard';
import { LegacyProfileInfoCard } from '../components/legacy/LegacyProfileCards';
import { LegacyFavoritesCard } from '../components/legacy/LegacyFavoritesCard';
import {
  LegacyApplicationsCard,
  useMyTeamApplications,
} from '../components/legacy/LegacyApplicationsCard';
import { LegacyCompanionsCard } from '../components/legacy/LegacyCompanionsCard';
import { LegacyActivityRecordsCard } from '../components/legacy/LegacyActivityRecordsCard';
import { ProfileQuickBar, type QuickItem } from '../components/legacy/ProfileQuickBar';
import { useIosPushView } from '@/features/ios-push/IosPushSlot';
import { focusPushRow, hasPushFocus } from '../components/legacy/push-focus';
import { readLastQuickTab, writeLastQuickTab } from '../components/legacy/quick-tab-memory';
import { readLineNotify } from '../data/line-notify-settings';
import { useAppleMember } from '@/data/apple-member';
import { isReviewerMode } from '@/data/reviewer-mode';
import { canCreateShortcut, createHomeShortcut, knownCanCreateShortcut } from '@/features/pwa/shortcut';
import { toast } from '@/ui/Toast';
// A 的個人頁活動卡沿用活動列表的 tl-event-* 樣式（A 全站載入 activity.css）。
// 好友頁籤（2026-12-08）：第一次展開才載入（friends-cache、名單、樣式都不進個人頁首屏）。
const FriendsPanel = lazy(() => import('../friends/FriendsPanel'));

import '@/features/events/legacy/activity.css';
import '../legacy/profile.css';
// 2026-11-16 站長選定液態玻璃（PROFILE-GLASS），寫在 A 的 profile.css 之後。
import '../legacy/profile-glass.css';

const SportPrefsGate = lazy(() => import('@/features/sport-prefs/SportPrefsGate').then((m) => ({ default: m.SportPrefsGate })).catch(() => ({ default: () => null })));

// M-128：移除 eduChildren；M-127：companions 改成就地展開的 LegacyCompanionsCard，
// 不再走 B 既有 PeopleEditor。
/** 進「我的」預設展開的頁籤（站長 12-08：推播）；12-14 起只在這台裝置沒記過上次的頁籤時才用。 */
const DEFAULT_QUICK_KEY = 'line';

type Editor =
  | { kind: 'first' }
  | { kind: 'social'; platform: Platform }
  | null;

const LINE_ICON_PATH =
  'M12 2C6.48 2 2 5.83 2 10.5c0 4.18 3.66 7.68 8.58 8.38.33.07.78.22.9.5.1.26.07.66.03.92l-.15.86c-.04.26-.2 1.01.88.55s5.88-3.47 8.03-5.93C22.08 13.79 22 12.18 22 10.5 22 5.83 17.52 2 12 2z';

function LineLoginButton(): JSX.Element {
  // M-035：接上 App 的 LINE 登入流程（發送 auth:login-request，由 App 統一處理）
  const handleLoginClick = (): void => {
    emit('auth:login-request', {});
  };
  return (
    <button type="button" class="line-login-btn large" onClick={handleLoginClick}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true" focusable="false">
        <path d={LINE_ICON_PATH} />
      </svg>
      {lt('LINE 登入')}
    </button>
  );
}

/**
 * 未登入畫面（站長 11-12 選定版本 A、不放說明句）：人形 SVG（取代 👤 emoji）、標題、LINE 登入按鈕整塊置中。
 * 取代了開發環境限定的卡片式 B 版預覽，以及 A 在標題下的登入說明句（舊版翻譯包同步刪除該鍵）。
 */
function GuestLoginPrompt(): JSX.Element {
  return (
    <div id="profile-login-prompt" class="profile-login-prompt">
      <div class="login-prompt-content">
        <div class="login-prompt-icon">
          <GuestAvatarIcon size={56} />
        </div>
        <h3 data-i18n="profilePage.notLoggedIn">
          {lt('profilePage.notLoggedIn', '尚未登入')}
        </h3>
        <LineLoginButton />
      </div>
    </div>
  );
}

type OwnProfileState =
  | { status: 'loading' }
  | { status: 'cached'; data: UserProfile }
  | { status: 'cached-error'; data: UserProfile }
  | { status: 'ready'; data: UserProfile | null }
  | { status: 'error' };

/** 伺服器讀取超過這個時間還沒結果就再發一次（12-19）。 */
const OWN_PROFILE_SLOW_MS = 8000;

/**
 * PROFILE-SPEED F2：「我的」頁的個人資料快取先畫、伺服器後到換新。
 * - 掛載（及每次 retry）都會發伺服器；只有 attempt 0 同時讀快取。
 * - 快取只在「這個 effect 仍有效、伺服器還沒有結果、快取回非 null」時套用。
 * - 伺服器成功 → ready（data 可能為 null）；失敗 → 目前有資料就 cached-error 保留同一份，否則 error。
 */
function useOwnProfileCacheFirst(uid: string): { state: OwnProfileState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  // 同一次使用再進來：先畫記憶體裡上次的伺服器值（走既有 cached 狀態，editable／首次登入提示仍等伺服器），不轉圈。
  const [state, setState] = useState<OwnProfileState>(() => {
    const mem = peekOwn(uid, 'profile');
    return mem ? { status: 'cached', data: mem.value } : { status: 'loading' };
  });

  useEffect(() => {
    if (!uid) return undefined;
    let active = true;
    // 伺服器是否已有結果（成功或失敗）：晚到的快取一律丟棄。
    let serverDone = false;
    // 12-19 站長回報「頁籤點了沒反應、要重新整理幾次」：伺服器讀取卡住時頁籤一直是 deferred。
    // 取代：原本只發一次、卡住就一直等。現在超過 OWN_PROFILE_SLOW_MS 還沒結果就再發一次，先回來的算數；全部失敗才算失敗。
    let outstanding = 0;
    const fire = (): void => {
      outstanding += 1;
      Promise.resolve()
        .then(() => loadOwnUserProfile(uid))
        .then((data) => {
          if (!active || serverDone) return;
          serverDone = true;
          if (data) rememberOwn(uid, 'profile', data);
          setState({ status: 'ready', data });
        })
        .catch(() => {
          outstanding -= 1;
          if (!active || serverDone || outstanding > 0) return;
          serverDone = true;
          setState((current) => {
            if (current.status === 'cached' || current.status === 'cached-error') {
              return { status: 'cached-error', data: current.data };
            }
            if (current.status === 'ready' && current.data) {
              return { status: 'cached-error', data: current.data };
            }
            return { status: 'error' };
          });
        });
    };
    fire();
    const slowTimer = window.setTimeout(() => {
      if (active && !serverDone) fire();
    }, OWN_PROFILE_SLOW_MS);

    // 記憶體有值就不讀本機持久化快取（記憶體較新）。
    if (attempt === 0 && !peekOwn(uid, 'profile')) {
      // PROFILE-SPEED：既有測試以 vi.mock 工廠 mock 這個模組而未提供快取函式；存取不存在的 export 會丟錯，包成「丟錯＝快取沒有」。
      Promise.resolve()
        .then(() => loadOwnUserProfileFromCache(uid))
        .catch(() => null)
        .then((cached) => {
          if (!active || serverDone || cached === null) return;
          setState((current) => (current.status === 'loading' ? { status: 'cached', data: cached } : current));
        });
    }

    return () => {
      active = false;
      window.clearTimeout(slowTimer);
    };
  }, [uid, attempt]);

  const retry = useCallback(() => {
    // PROFILE-SPEED：cached-error 先設回 cached（畫面不閃），再重讀伺服器；error／ready(null) 設回 loading 維持轉圈重試。
    setState((current) => {
      if (current.status === 'cached-error') return { status: 'cached', data: current.data };
      if (current.status === 'error') return { status: 'loading' };
      if (current.status === 'ready' && !current.data) return { status: 'loading' };
      return current;
    });
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}

function ProfileContent({
  uid,
  initial,
  viewer,
  related,
  summaryTask,
  serverProfile,
  apple,
}: {
  uid: string;
  initial: UserProfile;
  viewer: ViewerView;
  related: RelatedActivitiesData;
  summaryTask: Promise<UserAttendanceSummary | null>;
  /** PROFILE-SPEED：伺服器值（ready 才有）；null＝畫面目前是本機快取。 */
  serverProfile: UserProfile | null;
  /** Apple 會員：可改暱稱、推播頁籤沒有 LINE 內容。 */
  apple: boolean;
}): JSX.Element {
  const [profile, setProfile] = useState(initial);
  const [dismissed, setDismissed] = useState(false);
  const [afterFirst, setAfterFirst] = useState(false);
  const [editor, setEditor] = useState<Editor>(null);
  const [pendingEditor, setPendingEditor] = useState<Editor>(null);
  // 先畫記憶體裡上次的統計，頁首不閃 --。
  const [summary, setSummary] = useState<UserAttendanceSummary | null>(() => peekOwn(uid, 'summary')?.value ?? null);
  // PROFILE-SPEED：editable＝profile 狀態已是伺服器值。不能直接用「伺服器值已到」：它變 true 的那一次 render，profile 還是快取物件，
  // 用它開閘會讓編輯卡拿快取值當初值、俱樂部申請先用快取 profile 讀一次再因換物件重讀（MiMo A5）。沒有快取時一掛載就是伺服器值。
  const [editable, setEditable] = useState(() => serverProfile !== null && serverProfile === initial);

  const t = useT();
  // PROFILE-SPEED：首次登入提示要用伺服器值決定，不得用快取資料決定要不要跳。
  const firstOpen = editable && !dismissed && needsFirstLogin(profile, apple);
  // 賽事名單缺生日時帶 ?need=birthday 過來：打開只有生日必填的同一個視窗。
  // 參數一進頁就從網址拿掉（要趕在視窗推返回紀錄之前，所以不放 effect；不新增紀錄），所以關掉後按一次返回就回到賽事，也不會再跳。
  const [birthdayAsked] = useState(() => {
    const url = new URL(location.href);
    if (url.searchParams.get('need') !== 'birthday') return false;
    url.searchParams.delete('need');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
    return true;
  });
  const birthdayOpen = birthdayAsked && editable && !dismissed && needsBirthday(profile);
  const canEditIdentity = viewer.hasPermission('profile.secondary_identity');
  // 站長 12-01 選 5A：LINE MINI App 內且可加到桌面時，快捷列最後多一格「桌面」。
  const [shortcutOk, setShortcutOk] = useState(knownCanCreateShortcut);
  useEffect(() => {
    let alive = true;
    canCreateShortcut()
      .then((ok) => {
        if (alive) setShortcutOk(ok);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // 伺服器值到了才換新；閘門讓伺服器值到之前不可能有本地編輯，不會覆蓋使用者改的內容。setProfile 與 setEditable 同一批更新。
  useEffect(() => {
    if (!serverProfile) return;
    setProfile(serverProfile);
    setEditable(true);
  }, [serverProfile]);

  // 伺服器值（含之後成功寫入的 patch）寫回記憶體：編輯後再進來先畫新值。
  useEffect(() => {
    if (editable) rememberOwn(uid, 'profile', profile);
  }, [uid, editable, profile]);

  // PROFILE-SPEED：伺服器值到之前按下的編輯先記著，editable 後才真的打開（伺服器一直失敗就一直不開）。
  useEffect(() => {
    if (editable && pendingEditor) {
      setEditor(pendingEditor);
      setPendingEditor(null);
    }
  }, [editable, pendingEditor]);

  // 11-06 改版：徽章與「申請」是否顯示要在收合時就知道，資料由頁面讀一次、展開區共用（讀取次數同改版前）。
  // related 由外層與個人資料同時開始讀（顧問 §3.233 ③甲）。
  // PROFILE-SPEED：伺服器值到才讀申請，避免 profile 換新造成重讀一次收件匣。
  const applications = useMyTeamApplications(uid, profile, editable);
  const relatedLoading = related.state.status === 'loading';
  const relatedCounts = related.state.status === 'ready' ? related.state.data : null;
  const lineBound = readLineNotify(profile).bound;
  // Apple 會員沒有 LINE：iPhone App 能開手機通知時才有推播頁籤。
  const phonePush = useIosPushView(apple ? uid : null);
  // 九宮格「開啟通知」帶 focus=push：捲到「手機／電腦通知」列（2026-11-27）。
  const pushFocus = hasPushFocus(location.search);
  // PROFILE-SPEED：伺服器值到才捲動；快取階段先不動作。
  useEffect(() => (pushFocus && editable ? focusPushRow() : undefined), [pushFocus, editable]);

  // 頁首 summary 有兩個來源：掛載時的讀取、卡片刷新後交來的較新值。兩者共用卡片同一套發出序號保護，
  // 掛載讀取比刷新慢完成時，舊值不得蓋掉較新的頁首數字。
  const summarySeq = useSummarySequencer();

  useEffect(() => {
    let active = true;
    // 取代原本的 setSummary(null)：ProfileContent 以 uid 為 key 掛載，掛載時的值就是起始值（記憶體值或 null），不再清空。
    const token = summarySeq.issue();
    // 外層與個人資料同時發出的那一次讀取（不再等個人資料回來才讀；讀取次數不變）。
    // 那一次失敗（回 null，例如開頁時離線）才在這裡補讀一次，免得重試成功後頁首永遠停在 --（MiMo P1）。
    summaryTask
      .then((early) => (early !== null ? early : loadUserAttendanceSummary(uid)))
      .then((res) => {
        // 與卡片同一規則：讀取失敗（null）不推進已套用序號，也不覆蓋既有 summary（起始的清空由上面的 setSummary(null) 負責）。
        if (active && res !== null && summarySeq.accept(token)) setSummary(res);
      })
      .catch(() => { /* 讀取失敗維持 -- */ });
    return () => {
      active = false;
    };
  }, [uid, summarySeq, summaryTask]);

  // 卡片刷新成功後交來的 summary 一定比掛載時發出的讀取新：發新序號套用，之後晚到的舊讀取會被丟棄。
  function summaryRefreshed(next: UserAttendanceSummary): void {
    rememberOwn(uid, 'summary', next);
    if (summarySeq.accept(summarySeq.issue())) setSummary(next);
  }

  function saved(patch: Record<string, unknown>): void {
    setProfile((previous) => ({ ...previous, ...patch }));
    setEditor(null);
    setDismissed(true);
  }

  function close(): void {
    setEditor(null);
  }

  // 讀取中接在名稱後面。快捷列沒有現成句子，句式比照 profile.quick.count，文案在 7 語系的 profile.quick.loading。
  const withCount = (name: string, n: number | null, loading = false): string => {
    if (loading) return t('profile.quick.loading', { name });
    return n === null ? name : t('profile.quick.count', { name, n });
  };

  const quickItems: QuickItem[] = [
    {
      key: 'reg',
      icon: 'reg',
      label: t('profile.quick.reg'),
      ariaLabel: withCount(
        t('profile.quick.regName'),
        relatedCounts ? relatedCounts.registered.length : null,
        relatedLoading,
      ),
      badge: relatedLoading ? null : (relatedCounts?.registered.length ?? null),
      loading: relatedLoading,
      // 站長 12-08：報名紀錄只在「報名」頁籤內顯示（原本固定在頁底、每個頁籤都看得到）。
      // 第一次打開報名頁籤才掛載，沒打開過不讀紀錄；清單本身仍是卡片展開才讀（loadUserStats）。
      render: (active) => (
        <>
          <LegacyRelatedActivities section="registered" data={related} active={active} />
          <LegacyActivityRecordsCard uid={uid} summaryTask={summaryTask} onSummaryRefreshed={summaryRefreshed} />
        </>
      ),
    },
    {
      key: 'info',
      icon: 'info',
      label: t('profile.quick.info'),
      ariaLabel: t('profile.quick.infoName'),
      // PROFILE-SPEED：伺服器值到之前按了先記住，不展開；editable 後自動展開。
      deferred: !editable,
      render: () => <LegacyProfileInfoCard embedded uid={uid} profile={profile} onSaved={saved} />,
    },
    ...(canEditIdentity
      ? [{
          key: 'id2',
          icon: 'id2',
          label: t('profile.quick.id2'),
          ariaLabel: t('profile.quick.id2Name'),
          deferred: !editable,
          render: () => <LegacyIdentityCard embedded uid={uid} profile={profile} viewer={viewer} />,
        } satisfies QuickItem]
      : []),
    // 審查帳號不顯示 LINE 推播綁定（Rules 不給寫 users.lineNotify，§3.2003）；Apple 會員沒有 LINE，只在能開手機通知時顯示。
    ...(!isReviewerMode() && (!apple || phonePush !== 'hidden') ? [{
      key: 'line',
      icon: 'bell',
      label: t('profile.quick.line'),
      ariaLabel: apple ? t('profile.quick.line') : t(lineBound ? 'profile.quick.bound' : 'profile.quick.unbound', {
        name: t('profile.quick.lineName'),
      }),
      dot: apple ? phonePush === 'on' : lineBound,
      deferred: !editable,
      render: () => (
        <LegacyLineNotifyCard
          embedded
          appOnly={apple}
          uid={uid}
          profile={profile}
          onSaved={(patch) => setProfile((p) => ({ ...p, ...patch }))}
        />
      ),
    } satisfies QuickItem] : []),
    {
      key: 'host',
      icon: 'host',
      label: t('profile.quick.host'),
      ariaLabel: withCount(
        t('profile.quick.hostName'),
        relatedCounts ? relatedCounts.hosted.length : null,
        relatedLoading,
      ),
      badge: relatedLoading ? null : (relatedCounts?.hosted.length ?? null),
      loading: relatedLoading,
      render: (active) => <LegacyRelatedActivities section="hosted" data={related} active={active} />,
    },
    {
      key: 'mate',
      icon: 'mate',
      label: t('profile.quick.mate'),
      ariaLabel: t('profile.quick.mateName'),
      deferred: !editable,
      render: () => <LegacyCompanionsCard embedded uid={uid} profile={profile} onSaved={saved} />,
    },
    // 好友（站長 12-08 Q1-A「夥伴｜好友｜申請」、Q2「好友」）。名單只有本人看得到。
    ...(FRIENDS_ENABLED && uid
      ? [{
          key: 'friends',
          icon: 'friends',
          label: lt('好友', '好友'),
          ariaLabel: lt('好友與關注', '好友與關注'),
          render: (active: boolean) => (
            <Suspense fallback={<div class="profile-quick-body ff-panel-wait" aria-busy="true" />}>
              <FriendsPanel owner={uid} active={active} />
            </Suspense>
          ),
        } satisfies QuickItem]
      : []),
    // 照 A `_showApplicationsCard`：有申請才留。讀取中（null）不畫鈕：多數使用者沒有申請，
    // 讀取中先畫、讀完才拿掉會讓置中的快捷列整排左右位移一次（Opus 交叉審 P2-1，站長「不造成版面位移」原則）。
    ...((applications?.length ?? 0) > 0
      ? [{
          key: 'apply',
          icon: 'apply',
          label: t('profile.quick.apply'),
          ariaLabel: t('profile.quick.applyName'),
          render: () => (
            <LegacyApplicationsCard embedded uid={uid} profile={profile} items={applications} />
          ),
        } satisfies QuickItem]
      : []),
    ...(shortcutOk
      ? [{
          key: 'shortcut',
          icon: 'shortcut',
          label: t('ui.shortcut.tile'),
          ariaLabel: t('ui.shortcut.name'),
          render: () => null,
          action: () => {
            createHomeShortcut()
              .then((ok) => {
                if (!ok) toast.show({ message: t('ui.shortcut.failed') });
              })
              .catch(() => undefined);
          },
        } satisfies QuickItem]
      : []),
  ];

  // 網址 ?open=<key>（首頁浮球、九宮格「開啟通知」）照舊優先；沒帶或帶了不存在的 key 才用預設「推播」（站長 12-08）。
  const openParam = new URLSearchParams(location.search).get('open');
  const openParamValid = !!openParam && quickItems.some((item) => item.key === openParam && !item.action);
  // 「我的」頁籤記憶（站長 2026-12-14）：上次打開的頁籤還在就打開它，否則回到預設「推播」。
  const lastQuickKey = useMemo(() => readLastQuickTab(), []);
  const rememberedQuickKey = lastQuickKey && quickItems.some((item) => item.key === lastQuickKey && !item.action)
    ? lastQuickKey
    : DEFAULT_QUICK_KEY;

  return (
    <div id="profile-content">
      <LegacyProfileTopSection
        uid={uid}
        profile={profile}
        viewer={viewer}
        summary={summary}
      />

      {apple && (
        <NicknameCard
          uid={uid}
          current={profile.name}
          disabled={!editable}
          onSaved={(patch) => setProfile((previous) => ({ ...previous, ...patch }))}
        />
      )}

      <LegacySocialGrid
        profile={profile}
        onEdit={(platform) => {
          // PROFILE-SPEED：伺服器值到之前先記住，editable 後才真的打開。
          if (editable) {
            setEditor({ kind: 'social', platform });
          } else {
            setPendingEditor({ kind: 'social', platform });
          }
        }}
      />

      <ProfileQuickBar
        items={quickItems}
        groupLabel={t('profile.quick.group')}
        initialOpenKey={editable && openParamValid ? openParam : null}
        defaultOpenKey={openParamValid ? null : rememberedQuickKey}
        onOpenKey={writeLastQuickTab}
      />

      {SHOW_FAVORITES && (
        <LegacyFavoritesCard uid={uid} profile={profile} />
      )}

      {(firstOpen || birthdayOpen || editor?.kind === 'first') && (
        <FirstLoginEditor
          uid={uid}
          profile={profile}
          // 沒有同意紀錄的（含三欄齊全的舊會員）要一起問同意，否則存不進去。
          needs={birthdayOpen ? (!firstOpen && profile['termsAcceptedAt'] && profile['privacyAcceptedAt'] ? ['birthday'] : ['base', 'birthday']) : undefined}
          onSaved={(patch) => { saved(patch); if (firstOpen) setAfterFirst(true); }}
          onClose={() => {
            setDismissed(true);
            close();
          }}
        />
      )}
      {afterFirst && !profile['favSportsPromptAt'] && (
        <Suspense fallback={null}>
          <SportPrefsGate
            uid={uid}
            owned={Array.isArray(profile['favSports']) ? (profile['favSports'] as string[]) : []}
            onSaved={(r) => setProfile((previous) => ({ ...previous, favSports: r.favSports, newEventNotify: r.newEventNotify }))}
          />
        </Suspense>
      )}
      {!firstOpen && !birthdayOpen && editor?.kind === 'social' && (
        <SocialEditor
          key={editor.platform}
          uid={uid}
          profile={profile}
          platform={editor.platform}
          onClose={close}
          onSaved={saved}
        />
      )}
    </div>
  );
}

function AuthenticatedProfile({
  uid,
  viewer,
}: {
  uid: string;
  viewer: ViewerView;
}): JSX.Element {
  // 掛載時（讀記憶體之前）確認擁有者＝目前登入者 uid（本元件以 viewer.uid 為 key）。
  useState(() => claimOwn(uid));
  // 卸載後晚到的出席統計不寫記憶體（Flash 外審 P2）。
  const mountedRef = useRef(true);
  useEffect(() => () => {
    mountedRef.current = false;
  }, []);
  const { state, retry } = useOwnProfileCacheFirst(uid);
  // iOS App 內第一次進來要先讀一次登入憑證（不連網）；知道是哪一種會員才畫，免得卡片閃一下。其他環境一開始就是否。
  const apple = useAppleMember(uid);
  // PROFILE-SPEED：個人資料曾進入 cached 才允許相關活動讀快取（私密文件開過本頁才會有快取，第一次開避免先顯示錯的 0）。
  const cacheHitRef = useRef(false);
  if (state.status === 'cached') cacheHitRef.current = true;
  // 顧問 §3.233 ③甲：出席統計與相關活動只需要 uid，和個人資料同時開始讀。
  // 顧問 §3.930（站長選「先顯示上次資料」）取代 §3.233「不顯示舊資料」：個人資料與相關活動先畫本機快取再換伺服器值。
  // 統計失敗只影響數字（回 null 顯示 --）；個人資料沒有快取時失敗仍是整頁失敗＋重試，有快取時保留畫面＋既有重試提示、不可編輯。
  const related = useRelatedActivitiesData(uid, cacheHitRef.current);
  // 出席統計 60 秒內沿用記憶體（同活動紀錄卡 SUMMARY_REUSE_MS），超過才讀伺服器。
  const [summaryTask] = useState((): Promise<UserAttendanceSummary | null> => {
    const mem = peekOwn(uid, 'summary');
    if (mem && Date.now() - mem.at < OWN_SUMMARY_TTL_MS) return Promise.resolve(mem.value);
    return loadUserAttendanceSummary(uid)
      .then((res) => {
        if (res && mountedRef.current) rememberOwn(uid, 'summary', res);
        return res;
      })
      .catch(() => null);
  });
  // 剛登入時會員文件可能還在建立（data/user-doc-sync.ts 完成後發 viewer:refresh）：查無資料時收到就重讀一次。
  // 12-19：讀取失敗（cached-error／error）時收到也重讀（登入狀態剛更新常是失敗原因）；取代原本只有查無資料才重讀。
  // 還在等第一次結果（loading／cached）不重讀：登入時 viewer:refresh 是常態，重發會白多一次讀取。
  const stale = (state.status === 'ready' && !state.data)
    || state.status === 'cached-error'
    || state.status === 'error';
  useEffect(() => (stale ? on('viewer:refresh', () => retry()) : undefined), [stale]);

  if (state.status === 'loading') return <Loading />;
  if (state.status === 'error') return <Failure retry={retry} />;
  // 查無個人資料：單一區塊＝「找不到資料」＋重試。loadUserProfile 會吞掉 I/O 錯誤回 null，
  // null 也可能是網路暫時失敗，所以必須有重試；不同時顯示「目前無法載入」那塊（退修 1 #6、退修 2 P2-1）。
  if (state.status === 'ready' && !state.data) return <Missing retry={retry} />;

  if (apple === null) return <Loading />;

  const fresh = state.status === 'ready';
  // PROFILE-SPEED：cached／cached-error／ready 共用同一棵樹（ProfileContent 固定在第二個位置），狀態切換時不重掛、不重讀。
  // cached-error 沿用既有 Failure 重試提示（不加新樣式／文字）。
  return (
    <>
      {state.status === 'cached-error' && <Failure retry={retry} />}
      <ProfileContent
        uid={uid}
        initial={state.data as UserProfile}
        viewer={viewer}
        related={related}
        summaryTask={summaryTask}
        serverProfile={fresh ? state.data : null}
        apple={apple}
      />
    </>
  );
}

export default function ProfilePage(): JSX.Element {
  const viewer = useViewer();
  const goBack = useGoBack('/');

  return (
    <div class="legacy-ui">
      <section class="page active" id="page-profile">
        <div class="page-header profile-page-nav-header">
          <button
            class="back-btn"
            type="button"
            aria-label={lt('返回', '返回')}
            data-i18n-aria-label="返回"
            onClick={goBack}
          >
            <svg
              class="back-btn-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            >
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
          <h2 class="page-header-title" data-i18n="profile.myProfile">
            {lt('profile.myProfile', '我的資料')}
          </h2>
        </div>

        {/* L-43：登入狀態還沒判定（authPending）先顯示載入中，確定未登入才顯示登入畫面，重新整理不再閃「尚未登入」。 */}
        {viewer.uid ? (
          <AuthenticatedProfile key={viewer.uid} uid={viewer.uid} viewer={viewer} />
        ) : viewer.authPending ? (
          <Loading />
        ) : (
          <GuestLoginPrompt />
        )}
      </section>
    </div>
  );
}
