// 卡 1D-2：個人頁「LINE 推播通知」卡（照 A `pages/profile.html#164-213` +
//   `profile-data.js#renderLineNotifyCard`／`bindLineNotify`／`unbindLineNotify`／`toggleLineNotify`）。
//
// - 綁定流程直接呼叫 `line-notify-bind.ts#bindLineNotify`（首次 window.open 在其同步階段），
//   本卡不重寫綁定或經驗值邏輯。
// - LINE 開關／解除透過 saveLineNotify；App 與每日新活動透過 saveSportPrefs。
// - legacy 畫面：inline style 與 A 一致；A 原文用 `lt()`，B 改寫或新增的文字走 `t('profile.lineNotifyCard.*')`
//   （A 翻譯包沒有简中、也不在 check:i18n 範圍，7 語系只能放功能字典）。
//
// fix-1：畫面狀態由最新 props.profile['lineNotify'] 推導；只有寫入進行中疊加樂觀值，
//   寫入完成或失敗即清掉。切換時以原始 lineNotify 為基準，不覆寫其他欄位。
//
// 2026-12-14 推播頁籤重設計（站長同意預覽 push-tab-redesign，四題裁定：3 級、按「開啟」才引導、賽事先隱藏、留言之後拆）：
//   取代原本「推播橫幅＋每日新活動＋LINE 帳號資料＋三個括號開關」與收折卡片外殼。
//   上方「通知方式」（這台裝置、LINE），下方依重要／一般／可選列出內容，每列標出走哪個管道。
//   App 與 LINE 分欄設定，裝置未開或 LINE 未綁定時，只停用對應欄位。
//   新文字放按需字典（locales-lazy 的 pushTab，與推播列同一份），不進首頁預載的 i18n 分塊（首頁 0 位元組）。

import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { openWindow } from '@/core/open-external';
import {
  bindLineNotify,
  buildLineNotifyPayload,
  LINE_BOT_BASIC_ID,
} from '@/features/events/data/line-notify-bind';
import { lt, useT } from '@/i18n/i18n';
import {
  hasAppChannel,
  IosLatestCellSlot,
  IosPushBannerSlot,
  IosPushDeviceSlot,
  IosPushEventRowSlot,
  IosPushInfoSlot,
  IosPushStopNoteSlot,
} from '@/features/ios-push/IosPushSlot';
import type {
  AppNotifyKey,
  AppNotifySettings,
} from '@/features/sport-prefs/callables';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import { useSportPrefsEnabled } from '@/features/sport-prefs/data';
import { saveSportPrefs } from '@/features/sport-prefs/callables';
import { useSportPrefsT } from '@/features/sport-prefs/i18n';

import type { UserProfile } from '../../data/profile-model';
import {
  buildToggledLineNotifyFromRaw,
  buildUnboundLineNotify,
  readLineNotify,
  saveLineNotify,
  type LineNotifyKey,
  type LineNotifyState,
} from '../../data/line-notify-settings';
import { checkLineFriendship } from '../../data/line-friendship';
import { ProfileInfoButton } from './ProfileInfoButton';
import { WebPushSlot } from './WebPushSlot';
import type { WebPushReport } from '../../web-push/WebPushRow';
import { useWebPushT } from '../../web-push/i18n';
import './push-tab.css';

// 11-09 站長預覽核可的三列開關，2026-12-14 重設計改成分級列：activity 歸「重要」、system 歸「一般」；
// tournament 目前沒有送出端，先不畫（欄位保留，站長 12-14 裁定）。
const IMPORTANT_KEY: LineNotifyKey = 'activity';
const GENERAL_KEY: LineNotifyKey = 'system';

/** 分級小標籤（2026-12-14 版面微調）：重要／一般／可選，列在每列左側。 */
type Tier = 'imp' | 'gen' | 'opt';
const TIER_TEXT_KEYS: Record<Tier, string> = { imp: 'tierImportant', gen: 'tierGeneral', opt: 'tierOptional' };

/** toast 與開關名稱一致（列文字走按需字典 pushTab）。tournament 不畫，沒有列名。 */
const TOGGLE_TEXT_KEYS: Partial<Record<LineNotifyKey, string>> = {
  activity: 'pushTab.rowActivity',
  system: 'pushTab.rowSystem',
};

/** O-1：回前景重查好友狀態的節流間隔。展開與按加好友按鈕後的第一次回前景不受限。 */
const FRIEND_RECHECK_MS = 30_000;

const LINE_SVG_PATH =
  'M12 2C6.48 2 2 5.83 2 10.5c0 4.18 3.66 7.68 8.58 8.38.33.07.78.22.9.5.1.26.07.66.03.92l-.15.86c-.04.26-.2 1.01.88.55s5.88-3.47 8.03-5.93C22.08 13.79 22 12.18 22 10.5 22 5.83 17.52 2 12 2z';

const APP_KEYS: readonly AppNotifyKey[] = ['signup', 'activity', 'system', 'pm'];

type AppPending = Partial<Record<AppNotifyKey, boolean | 'confirm'>>;
type AppSuccess = Partial<Record<AppNotifyKey, { value: boolean }>>;

function readAppValue(profile: UserProfile, key: AppNotifyKey): boolean {
  const raw = profile['appNotify'];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return true;
  return (raw as Record<string, unknown>)[key] !== false;
}

function readStoredPm(profile: UserProfile): boolean | undefined {
  const raw = profile['appNotify'];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const pm = (raw as Record<string, unknown>)['pm'];
  return typeof pm === 'boolean' ? pm : undefined;
}

function RowTitle({ label }: { label: string }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const outer = ref.current;
    const inner = outer?.firstElementChild as HTMLSpanElement | null;
    if (!outer || !inner) return undefined;

    const fit = (): void => {
      const width = outer.clientWidth;
      if (!width) return;

      inner.style.fontSize = '';
      const natural = inner.getBoundingClientRect().width;
      if (natural <= width || !natural) return;

      const size = Number.parseFloat(getComputedStyle(outer).fontSize);
      if (!Number.isFinite(size)) return;
      inner.style.fontSize = `${Math.floor(size * (width - 1) / natural * 100) / 100}px`;
    };

    fit();
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(fit);
    observer?.observe(outer);
    window.addEventListener('resize', fit);
    document.fonts?.addEventListener('loadingdone', fit);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', fit);
      document.fonts?.removeEventListener('loadingdone', fit);
    };
  }, [label]);

  return <span class="pn-t" ref={ref}><span>{label}</span></span>;
}

const defaultActions = { saveSportPrefs, saveLineNotify, appConfirm };

export function LegacyLineNotifyCard({
  uid,
  profile,
  onSaved,
  embedded = false,
  appOnly = false,
  actions: { saveSportPrefs, saveLineNotify, appConfirm } = defaultActions,
}: {
  uid: string;
  profile: UserProfile;
  onSaved: (patch: Record<string, unknown>) => void;
  /** 11-06 改版：放進個人頁圖示列的展開區時只渲染內容（外殼由 ProfileQuickBar 負責）。 */
  embedded?: boolean;
  /** 沒有 LINE 的會員（Apple）：只畫手機通知、這台裝置與對他有作用的列，不出現任何 LINE 內容。 */
  appOnly?: boolean;
  /** 截圖台注入假寫入與確認視窗。 */
  actions?: typeof defaultActions;
}): JSX.Element {
  const t = useT();
  const wt = useWebPushT();
  const pt = (key: string): string => (wt ? wt(`pushTab.${key}`) : '');
  const [lineMore, setLineMore] = useState(false);
  const [devMore, setDevMore] = useState(false);
  const [dev, setDev] = useState<WebPushReport | null>(null);
  const [iosOn, setIosOn] = useState(false);
  const devOn = !!dev?.on || iosOn;
  const devOnRef = useRef(devOn);
  devOnRef.current = devOn;
  const uidRef = useRef(uid);
  uidRef.current = uid;
  const iosOnRef = useRef(iosOn);
  iosOnRef.current = iosOn;
  // 手機通知開著時，這個開關只停 LINE，要講清楚手機仍會收到。字典跟著手機通知一起下載，其他平台不會載入。
  /** 關掉 LINE 後手機還會不會通知：手機通知開著，而且 App 的「活動」沒關。 */
  const phoneStaysOn = (): boolean => iosOnRef.current && readAppValue(profileRef.current, 'activity');

  async function phoneText(key: 'confirmLineOff' | 'toastLineOff', other: string): Promise<string> {
    try {
      return await (await import('@/features/ios-push/i18n')).iosPushText(key);
    } catch {
      return other;
    }
  }
  const devRef = useRef(dev);
  devRef.current = dev;
  const [binding, setBinding] = useState(false);
  const [pendingKey, setPendingKey] = useState<LineNotifyKey | null>(null);
  const [unbinding, setUnbinding] = useState(false);
  const [optimistic, setOptimistic] = useState<LineNotifyState | null>(null);

  const mountedRef = useRef(true);
  // 確認框是 await，期間 profile 可能被別處改動（另一分頁、回前景重讀）；確認後以最新的為準。
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const abortRef = useRef<AbortController | null>(null);
  // O-1：true＝已加好友（只有按鈕）、false＝未加（警示列）、null＝查不到（提示文字＋按鈕）、undefined＝還沒查完（只有按鈕，免得文字閃一下）。
  const [friend, setFriend] = useState<boolean | null | undefined>(undefined);
  // gen：請求世代，只採用最新一次查詢的結果；forceNext：按過加好友按鈕，下一次回前景強制重查（不受 inFlight 與節流擋）。
  const friendCheckRef = useRef({ gen: 0, inFlight: false, lastAt: 0, forceNext: false });

  const favOn = useSportPrefsEnabled() === true;
  const st = useSportPrefsT();

  const [appPending, setAppPending] = useState<AppPending>({});
  const pendingRef = useRef<AppPending>({});
  const successRef = useRef<AppSuccess>({});

  function updatePending(
    key: AppNotifyKey,
    value: boolean | 'confirm' | undefined,
  ): void {
    const next = { ...pendingRef.current };
    if (value === undefined) delete next[key];
    else next[key] = value;
    pendingRef.current = next;
    setAppPending(next);
  }

  async function toggleApp(
    key: AppNotifyKey,
    label: string,
    input: HTMLInputElement,
  ): Promise<void> {
    const owner = uid;
    const active = (): boolean => mountedRef.current && uidRef.current === owner;
    const restoreInput = (): void => {
      if (!active()) return;
      const pending = pendingRef.current[key];
      input.checked = typeof pending === 'boolean'
        ? pending
        : readAppValue(profileRef.current, key);
    };

    if (!devOnRef.current || pendingRef.current[key] !== undefined) {
      restoreInput();
      return;
    }

    const next = input.checked;
    if (next === readAppValue(profileRef.current, key)) {
      restoreInput();
      return;
    }

    const confirmOff = !next && (key === 'signup' || key === 'activity');

    try {
      if (confirmOff) {
        restoreInput();
        updatePending(key, 'confirm');
        const ok = await appConfirm(pt(
          key === 'signup' ? 'confirmAppSignupOff' : 'confirmAppActivityOff',
        ));

        if (!active()) return;
        if (
          !ok
          || !devOnRef.current
          || !readAppValue(profileRef.current, key)
        ) {
          restoreInput();
          return;
        }
      }

      input.checked = next;
      updatePending(key, next);

      const before = successRef.current;
      const startProfile = profileRef.current;
      const result = await saveSportPrefs({ appNotify: { [key]: next } });

      if (!active()) return;

      const returned = result.appNotify;
      if (!returned || typeof returned[key] !== 'boolean') {
        throw new Error('appNotify');
      }

      const appNotify: AppNotifySettings = { ...returned };

      // 舊版回應沒有私訊設定時，保留會員原本的值。
      if (appNotify.pm === undefined) {
        const pm = readStoredPm(profileRef.current);
        if (pm !== undefined) appNotify.pm = pm;
      }

      // 較晚回來的整包設定不可蓋掉其他鍵剛完成的寫入。
      for (const other of APP_KEYS) {
        if (other === key) continue;
        const saved = successRef.current[other];
        if (saved && saved !== before[other]) {
          appNotify[other] = saved.value;
        } else if (
          readAppValue(startProfile, other) !== readAppValue(profileRef.current, other)
        ) {
          appNotify[other] = readAppValue(profileRef.current, other);
        }
      }

      const savedValue = returned[key];
      successRef.current = {
        ...successRef.current,
        [key]: { value: savedValue },
      };

      onSaved({ appNotify });
      if (!active()) return;

      const channelLabel = `App ${label}`;
      toast.show({
        message: savedValue
          ? lt('已開啟{label}', '已開啟{label}', { label: channelLabel })
          : lt('已關閉{label}', '已關閉{label}', { label: channelLabel }),
      });
    } catch {
      if (!active()) return;
      input.checked = readAppValue(profileRef.current, key);
      toast.show({ message: st('saveFailed'), tone: 'error' });
    } finally {
      if (active()) updatePending(key, undefined);
    }
  }
  const [neBusy, setNeBusy] = useState(false);
  const [neOptimistic, setNeOptimistic] = useState<boolean | null>(null);
  const neChecked = neOptimistic ?? profile['newEventNotify'] !== false;

  async function toggleNewEvent(input: HTMLInputElement): Promise<void> {
    if (neBusy || !devOnRef.current) {
      input.checked = neOptimistic ?? profileRef.current['newEventNotify'] !== false;
      return;
    }

    const next = input.checked;
    setNeBusy(true);
    setNeOptimistic(next);
    try {
      const r = await saveSportPrefs({ newEventNotify: next });
      if (!mountedRef.current) return;
      onSaved({ newEventNotify: r.newEventNotify });
    } catch {
      if (!mountedRef.current) return;
      input.checked = profileRef.current['newEventNotify'] !== false;
      toast.show({ message: st('saveFailed'), tone: 'error' });
    } finally {
      if (mountedRef.current) { setNeBusy(false); setNeOptimistic(null); }
    }
  }

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useLayoutEffect(() => {
    pendingRef.current = {};
    successRef.current = {};
    setAppPending({});
  }, [uid]);

  const displayName = (() => {
    const v = profile['displayName'];
    return typeof v === 'string' && v.trim() ? v.trim() : '';
  })();

  // 畫面以最新 props 推導；寫入進行中才用樂觀值覆蓋。
  const view = optimistic ?? readLineNotify(profile);
  const bound = view.bound;
  const displayNameText = displayName || '-';
  const boundAtText = view.boundAt || '-';

  // O-1：已綁定區展開時查一次 liff.getFriendship()，回前景時再查（30 秒節流）。只讀，不寫資料。
  async function runFriendCheck(force: boolean): Promise<void> {
    const state = friendCheckRef.current;
    const now = Date.now();
    if (!force && (state.inFlight || now - state.lastAt < FRIEND_RECHECK_MS)) return;
    // force 時不理會進行中的舊查詢；舊查詢晚到時世代已過期，結果丟棄（審查 P2-2）。
    state.gen += 1;
    const gen = state.gen;
    state.inFlight = true;
    state.lastAt = now;
    try {
      const flag = await checkLineFriendship();
      if (mountedRef.current && gen === state.gen) setFriend(flag);
    } finally {
      if (gen === state.gen) state.inFlight = false;
    }
  }

  useEffect(() => {
    if (!bound) return undefined;
    runFriendCheck(true).catch(() => {});
    const onVisibility = (): void => {
      if (document.visibilityState !== 'visible') return;
      const state = friendCheckRef.current;
      const force = state.forceNext;
      state.forceNext = false;
      runFriendCheck(force).catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [bound]);

  // 已綁定但沒加好友（或封鎖）時收不到推播：重開加好友頁，開法同 bindLineNotify；不寫任何資料。
  function handleOpenOfficialAccount(): void {
    // 從加好友頁回來的第一次回前景一定重查，不受節流與進行中的舊查詢擋（審查 P2-2）。
    friendCheckRef.current.forceNext = true;
    openWindow(`https://line.me/R/ti/p/${LINE_BOT_BASIC_ID}`, 'sporthub_line');
  }

  function handleBind(): void {
    if (binding) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBinding(true);

    // 同步呼叫：bindLineNotify 第一步即 window.open；handler 前不得 await。
    bindLineNotify(uid, displayName || undefined, {
      signal: controller.signal,
      notify: (message) => {
        toast.show({ message });
      },
    })
      .then(() => {
        if (!mountedRef.current) return;
        const payload = buildLineNotifyPayload().lineNotify;
        onSaved({ lineNotify: payload });
      })
      .catch(() => {
        if (!mountedRef.current) return;
        toast.show({
          message: lt('綁定失敗，請稍後再試', '綁定失敗，請稍後再試'),
          tone: 'error',
        });
      })
      .finally(() => {
        if (!mountedRef.current) return;
        setBinding(false);
        abortRef.current = null;
      });
  }

  async function handleToggle(key: LineNotifyKey, input?: HTMLInputElement): Promise<void> {
    // 受控 checkbox 被擋下或寫入失敗時，Preact 不會把 DOM 勾選狀態改回來，要手動設回（review-lessons／T-013）。
    const restoreInput = (): void => {
      // 讀最新的 profile：確認框（await）期間資料可能已在別處改成關或解除綁定，用閉包裡的舊值會把開關設回「開」。
      if (input) input.checked = !!readLineNotify(profileRef.current).settings[key];
    };
    if (pendingKey !== null) { restoreInput(); return; }
    // 照 A `toggleLineNotify`：未綁定直接 return；以最新 profile 為基準。
    const current = readLineNotify(profile);
    if (!current.bound) { restoreInput(); return; }

    let nextRaw = buildToggledLineNotifyFromRaw(profile['lineNotify'], key);
    if (!nextRaw) { restoreInput(); return; }

    // 重要類關掉前先確認（伺服器先看個人設定，關掉後活動取消也不會送）。確認框開著時先把開關停在原位。
    if (key === IMPORTANT_KEY && current.settings[key]) {
      restoreInput();
      setPendingKey(key);
      const ask = pt('confirmActivityOff');
      const question = phoneStaysOn() ? await phoneText('confirmLineOff', ask) : ask;
      if (!mountedRef.current) return;
      const ok = await appConfirm(question);
      if (!mountedRef.current) return;
      setPendingKey(null);
      if (!ok) return;
      // 確認框開著期間 profile 可能變了：以最新的重算；已解除綁定或已經是關的就不再寫。
      const latest = profileRef.current;
      const latestState = readLineNotify(latest);
      if (!latestState.bound || !latestState.settings[key]) { restoreInput(); return; }
      nextRaw = buildToggledLineNotifyFromRaw(latest['lineNotify'], key);
      if (!nextRaw) { restoreInput(); return; }
      if (input) input.checked = false;
    }

    const optimisticState = readLineNotify({ lineNotify: nextRaw });
    setOptimistic(optimisticState);
    setPendingKey(key);

    try {
      await saveLineNotify(uid, nextRaw);
      if (!mountedRef.current) return;
      onSaved({ lineNotify: nextRaw });
      const label = `LINE ${pt((TOGGLE_TEXT_KEYS[key] ?? '').replace('pushTab.', ''))}`;
      const message = optimisticState.settings[key]
        ? lt('已開啟{label}', '已開啟{label}', { label })
        : lt('已關閉{label}', '已關閉{label}', { label });
      const phoneStays = key === IMPORTANT_KEY && !optimisticState.settings[key] && phoneStaysOn();
      const successText = phoneStays ? await phoneText('toastLineOff', message) : message;
      if (mountedRef.current) toast.show({ message: successText });
    } catch (err) {
      if (!mountedRef.current) return;
      // 照 A：寫入失敗無提示；B 僅 console.warn 並由清掉樂觀值還原開關。
      // eslint-disable-next-line no-console
      console.warn('[line-notify] toggle failed', err);
      restoreInput();
    } finally {
      if (mountedRef.current) {
        setOptimistic(null);
        setPendingKey(null);
      }
    }
  }

  // 關掉這台裝置前先確認（比照 LINE 活動開關）；確認框開著時推播列狀態若已改變，由 disable 自己判斷。
  async function handleDeviceOff(): Promise<void> {
    setDevMore(false);
    const ok = await appConfirm(pt('confirmDeviceOff'));
    if (!ok || !mountedRef.current) return;
    devRef.current?.disable();
  }

  async function handleUnbind(): Promise<void> {
    if (unbinding) return;
    const ok = await appConfirm(
      lt(
        '確定要解除 LINE 綁定嗎？解除後將無法收到推播通知。',
        '確定要解除 LINE 綁定嗎？解除後將無法收到推播通知。',
      ),
    );
    if (!ok) return;
    if (!mountedRef.current) return;

    setUnbinding(true);
    const payload = buildUnboundLineNotify();
    setOptimistic(readLineNotify({ lineNotify: payload }));
    try {
      await saveLineNotify(uid, payload);
      if (!mountedRef.current) return;
      onSaved({ lineNotify: payload });
      toast.show({ message: lt('已解除 LINE 綁定', '已解除 LINE 綁定') });
    } catch {
      if (!mountedRef.current) return;
      toast.show({
        message: lt('解除綁定失敗，請稍後再試', '解除綁定失敗，請稍後再試'),
        tone: 'error',
      });
    } finally {
      if (mountedRef.current) {
        setUnbinding(false);
        setOptimistic(null);
      }
    }
  }

  const lineOff = !bound;
  const friendWarn = bound && friend === false;

  // 2026-12-14 版面微調（站長）：重要／一般／可選不再用分組標題列，改成每列左側的小標籤，三級併成一張卡。
  function tierTag(tier: Tier): JSX.Element {
    return <span class={`pn-tag is-${tier}`}>{pt(TIER_TEXT_KEYS[tier])}</span>;
  }

  function missingCell(channel: 'app' | 'line'): JSX.Element {
    return (
      <span class="pn-none">
        <span aria-hidden="true">—</span>
        <span class="pn-sr">{pt(channel === 'line' ? 'noLine' : 'noApp')}</span>
      </span>
    );
  }

  function lineCell(key: LineNotifyKey, label: string): JSX.Element {
    let checked = !!view.settings[key];

    // 未綁定時仍保留會員最後儲存的開關位置。
    if (lineOff && !optimistic) {
      const raw = profile['lineNotify'] as {
        settings?: Partial<Record<LineNotifyKey, unknown>>;
      } | null | undefined;
      const stored = raw?.settings?.[key];
      if (typeof stored === 'boolean') checked = stored;
    }

    return (
      <label class="toggle-switch pn-line-switch">
        <input
          type="checkbox"
          id={`line-toggle-${key}`}
          aria-label={`LINE ${label}`}
          checked={checked}
          disabled={lineOff || pendingKey === key}
          onChange={(e) => {
            handleToggle(key, e.currentTarget).catch(() => {});
          }}
        />
        <span class="toggle-slider"></span>
      </label>
    );
  }

  function appCell(key: AppNotifyKey, label: string): JSX.Element {
    const pending = appPending[key];
    const checked = typeof pending === 'boolean'
      ? pending
      : readAppValue(profile, key);

    const toggle = (
      <label class="toggle-switch pn-app-switch">
        <input
          type="checkbox"
          id={`app-toggle-${key}`}
          aria-label={`App ${label}`}
          checked={checked}
          disabled={!devOn || pending !== undefined}
          onChange={(e) => { void toggleApp(key, label, e.currentTarget); }}
        />
        <span class="toggle-slider"></span>
      </label>
    );

    if (iosOn && (key === 'system' || key === 'pm')) {
      return (
        <IosLatestCellSlot
          key={`${uid}-${key}`}
          uid={uid}
          label={label}
          openText={pt('openApp')}
          toggle={toggle}
          missing={missingCell('app')}
        />
      );
    }

    return toggle;
  }

  function preferenceRow(
    key: AppNotifyKey,
    label: string,
    tier: Tier,
    lineKey?: LineNotifyKey,
  ): JSX.Element {
    return (
      <div class="pn-row" data-notify-row={key}>
        {tierTag(tier)}
        <RowTitle label={label} />
        {appCell(key, label)}
        {!appOnly && (lineKey ? lineCell(lineKey, label) : missingCell('line'))}
      </div>
    );
  }

  // 外語按需字典第一次載入時（繁中同步可用）先放空白，到了再整塊畫出。
  if (!wt) return <div class={embedded ? 'profile-quick-body' : 'info-card'} id="profile-line-notify" aria-busy="true" />;

  return (
    <div class={embedded ? 'profile-quick-body' : 'info-card'} id="profile-line-notify">
      {/* 說明視窗整篇在講 LINE 綁定，沒有 LINE 的會員不放 */}
      {!appOnly && <div class="profile-quick-help"><ProfileInfoButton infoKey="lineNotify" body={hasAppChannel() ? <IosPushInfoSlot uid={uid} /> : undefined} /></div>}

      {!appOnly && <WebPushSlot uid={uid} onReport={setDev} onBindLine={bound ? undefined : handleBind} />}
      <IosPushBannerSlot uid={uid} onChange={setIosOn} />

      {(!appOnly || iosOn) && <div class="pn-sec">
        <div class="pn-head">{pt('way')}</div>
        <div class="pn-card">
          <IosPushDeviceSlot uid={uid} />
          {dev?.on && (
            <>
              <div class="pn-row pn-way wp-block" data-wp-state="on">
                <span class="pn-ico" aria-hidden="true"><Bell size={18} /></span>
                <span class="pn-t">{pt('device')}</span>
                {dev.busy ? (
                  <span class="pn-st is-busy" role="status">{t('common.loading')}</span>
                ) : (
                  <span class="pn-st">{pt('deviceOn')}</span>
                )}
                <button
                  type="button"
                  class="pn-more"
                  aria-expanded={devMore ? 'true' : 'false'}
                  aria-label={pt('more')}
                  onClick={() => setDevMore((v) => !v)}
                >
                  ⋯
                </button>
              </div>
              {devMore && (
                <div class="pn-detail is-center">
                  <button
                    type="button"
                    class="outline-btn small profile-action-btn is-danger"
                    disabled={dev.busy}
                    onClick={() => { void handleDeviceOff(); }}
                  >
                    {pt('deviceOff')}
                  </button>
                </div>
              )}
            </>
          )}

          {!appOnly && <div class="pn-row pn-way">
            <span class="pn-ico is-line" aria-hidden="true"><LineMark size={18} /></span>
            <span class="pn-t">LINE</span>
            {bound ? (
              <>
                <span
                  class={`pn-st ${friendWarn ? 'is-warn' : 'is-line'}`}
                  id="line-notify-badge"
                >
                  {friendWarn ? pt('notFriend') : lt('已綁定', '已綁定')}
                </span>
                <button
                  type="button"
                  id="line-notify-more"
                  class="pn-more"
                  aria-expanded={lineMore ? 'true' : 'false'}
                  aria-label={pt('more')}
                  onClick={() => setLineMore((v) => !v)}
                >
                  ⋯
                </button>
              </>
            ) : (
              <button
                type="button"
                id="line-notify-bind"
                class="pn-btn is-line"
                disabled={binding}
                onClick={handleBind}
              >
                {pt('bind')}
              </button>
            )}
          </div>}

          {/* 站長 2026-12-28：官方帳號按鈕固定在 ⋯ 外面，收在裡面會看不到 */}
          {!appOnly && bound && (
            <div class="pn-detail pn-official">
              <div
                class={`line-notify-hint${friend === false ? ' warn' : friend === null ? '' : ' is-solo'}`}
                id="line-notify-friend-hint"
              >
                {friend === false && <span>{t('profile.lineNotifyCard.notFriendHint')}</span>}
                {friend === null && <span>{t('profile.lineNotifyCard.friendHint')}</span>}
                <button
                  type="button"
                  class={`line-notify-friend-btn${friend === false ? ' solid' : ''}`}
                  onClick={handleOpenOfficialAccount}
                >
                  {friend === false
                    ? <span>{t('profile.lineNotifyCard.addFriend')}</span>
                    : t('profile.lineNotifyCard.openOfficial')}
                </button>
              </div>
            </div>
          )}

          {!appOnly && bound && lineMore && (
            <div class="pn-detail" id="line-notify-bound">
              <div class="line-notify-row">
                <span>{lt('LINE 帳號', 'LINE 帳號')}</span>
                <span id="line-notify-name">{displayNameText}</span>
              </div>
              <div class="line-notify-row">
                <span>{lt('綁定時間', '綁定時間')}</span>
                <span id="line-notify-time">{boundAtText}</span>
              </div>
              <div class="pn-unbind">
                <button
                  type="button"
                  class="outline-btn small profile-action-btn is-danger"
                  disabled={unbinding}
                  onClick={() => {
                    handleUnbind().catch(() => {});
                  }}
                >
                  {lt('解除綁定', '解除綁定')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>}

      <div class={iosOn ? 'pn-sec is-phone' : 'pn-sec'}>
        <div class={`pn-card is-tiers pn-matrix${appOnly ? ' is-app-only' : ''}`}>
          <div class="pn-columns">
            <span aria-hidden="true" />
            <span aria-hidden="true" />
            <span class={`pn-col pn-col-app${devOn ? '' : ' is-muted'}`}>
              <Bell size={20} weight={2.2} />
              App
            </span>
            {!appOnly && (
              <span class={`pn-col pn-col-line${lineOff ? ' is-muted' : ''}`}>
                <LineMark size={20} />
                LINE
              </span>
            )}
          </div>

          {preferenceRow('signup', pt('rowSignup'), 'imp')}

          {appOnly ? (
            <IosPushEventRowSlot
              uid={uid}
              renderRow={(label) => preferenceRow('activity', label, 'imp')}
            />
          ) : (
            preferenceRow('activity', pt('rowActivity'), 'imp', IMPORTANT_KEY)
          )}

          {preferenceRow('system', pt('rowSystem'), 'gen', GENERAL_KEY)}
          {preferenceRow('pm', pt('rowPm'), 'gen')}

          {favOn && (
            <div class="pn-row" data-notify-row="daily">
              {tierTag('opt')}
              <RowTitle label={st('toggle')} />
              <label class="toggle-switch pn-app-switch">
                <input
                  type="checkbox"
                  id="ne-toggle"
                  aria-label={`App ${st('toggle')}`}
                  checked={neChecked}
                  disabled={!devOn || neBusy}
                  onChange={(e) => { void toggleNewEvent(e.currentTarget); }}
                />
                <span class="toggle-slider"></span>
              </label>
              {!appOnly && missingCell('line')}
            </div>
          )}
        </div>
        {appOnly && iosOn && <IosPushStopNoteSlot uid={uid} />}
      </div>
    </div>
  );
}

function Bell({ size, weight = 1.8 }: { size: number; weight?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={weight} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 004 0" />
    </svg>
  );
}

function LineMark({ size }: { size: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d={LINE_SVG_PATH} />
    </svg>
  );
}
