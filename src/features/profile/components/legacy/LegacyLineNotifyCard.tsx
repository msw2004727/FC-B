// 卡 1D-2：個人頁「LINE 推播通知」卡（照 A `pages/profile.html#164-213` +
//   `profile-data.js#renderLineNotifyCard`／`bindLineNotify`／`unbindLineNotify`／`toggleLineNotify`）。
//
// - 綁定流程直接呼叫 `line-notify-bind.ts#bindLineNotify`（首次 window.open 在其同步階段），
//   本卡不重寫綁定或經驗值邏輯。
// - 開關／解除只寫 `users/{uid}.lineNotify` + `updatedAt`，透過 `saveLineNotify`。
// - legacy 畫面：inline style 與 A 一致；A 原文用 `lt()`，B 改寫或新增的文字走 `t('profile.lineNotifyCard.*')`
//   （A 翻譯包沒有简中、也不在 check:i18n 範圍，7 語系只能放功能字典）。
//
// fix-1：畫面狀態由最新 props.profile['lineNotify'] 推導；只有寫入進行中疊加樂觀值，
//   寫入完成或失敗即清掉。切換時以原始 lineNotify 為基準，不覆寫其他欄位。
//
// 2026-12-14 推播頁籤重設計（站長同意預覽 push-tab-redesign，四題裁定：3 級、按「開啟」才引導、賽事先隱藏、留言之後拆）：
//   取代原本「推播橫幅＋每日新活動＋LINE 帳號資料＋三個括號開關」與收折卡片外殼。
//   上方「通知方式」（這台裝置、LINE），下方依重要／一般／可選列出內容，每列標出走哪個管道。
//   資料欄位全部沿用：settings.activity／system（tournament 保留不畫）、users.newEventNotify。
//   關掉 activity 先確認（伺服器先看個人設定，關掉連活動取消都收不到）；依賴這台裝置的列在裝置沒開時變灰。
//   新文字放按需字典（locales-lazy 的 pushTab，與推播列同一份），不進首頁預載的 i18n 分塊（首頁 0 位元組）。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import {
  bindLineNotify,
  buildLineNotifyPayload,
  LINE_BOT_BASIC_ID,
} from '@/features/events/data/line-notify-bind';
import { lt, useT } from '@/i18n/i18n';
import { hasAppChannel, IosPushBannerSlot, IosPushDeviceSlot, IosPushEventRowSlot, IosPushInfoSlot, IosPushStopNoteSlot } from '@/features/ios-push/IosPushSlot';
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

export function LegacyLineNotifyCard({
  uid,
  profile,
  onSaved,
  embedded = false,
  appOnly = false,
}: {
  uid: string;
  profile: UserProfile;
  onSaved: (patch: Record<string, unknown>) => void;
  /** 11-06 改版：放進個人頁圖示列的展開區時只渲染內容（外殼由 ProfileQuickBar 負責）。 */
  embedded?: boolean;
  /** 沒有 LINE 的會員（Apple）：只畫手機通知、這台裝置與對他有作用的列，不出現任何 LINE 內容。 */
  appOnly?: boolean;
}): JSX.Element {
  const t = useT();
  const wt = useWebPushT();
  const pt = (key: string): string => (wt ? wt(`pushTab.${key}`) : '');
  const [lineMore, setLineMore] = useState(false);
  const [devMore, setDevMore] = useState(false);
  const [dev, setDev] = useState<WebPushReport | null>(null);
  const [iosOn, setIosOn] = useState(false);
  const devOn = !!dev?.on || iosOn;
  const iosOnRef = useRef(iosOn);
  iosOnRef.current = iosOn;
  // 手機通知開著時，這個開關只停 LINE，要講清楚手機仍會收到。字典跟著手機通知一起下載，其他平台不會載入。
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
  // O-1：true＝已加好友（不顯示提示列）、false＝未加（警示列）、null＝查不到（維持一般提示列）。
  const [friend, setFriend] = useState<boolean | null>(null);
  // gen：請求世代，只採用最新一次查詢的結果；forceNext：按過加好友按鈕，下一次回前景強制重查（不受 inFlight 與節流擋）。
  const friendCheckRef = useRef({ gen: 0, inFlight: false, lastAt: 0, forceNext: false });

  const favOn = useSportPrefsEnabled() === true;
  const st = useSportPrefsT();
  const [neBusy, setNeBusy] = useState(false);
  const [neOptimistic, setNeOptimistic] = useState<boolean | null>(null);
  const neChecked = neOptimistic ?? profile['newEventNotify'] !== false;
  async function toggleNewEvent(next: boolean): Promise<void> {
    if (neBusy) return;
    setNeBusy(true);
    setNeOptimistic(next);
    try {
      const r = await saveSportPrefs({ newEventNotify: next });
      if (!mountedRef.current) return;
      onSaved({ newEventNotify: r.newEventNotify });
    } catch {
      if (!mountedRef.current) return;
      toast.show({ message: st('saveFailed'), tone: 'error' });
    } finally {
      if (mountedRef.current) { setNeBusy(false); setNeOptimistic(null); }
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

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
    window.open(`https://line.me/R/ti/p/${LINE_BOT_BASIC_ID}`, 'sporthub_line');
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
      const ok = await appConfirm(iosOnRef.current ? await phoneText('confirmLineOff', ask) : ask);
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
      const label = pt((TOGGLE_TEXT_KEYS[key] ?? '').replace('pushTab.', ''));
      const message = optimisticState.settings[key]
        ? lt('已開啟{label}', '已開啟{label}', { label })
        : lt('已關閉{label}', '已關閉{label}', { label });
      const phoneStays = key === IMPORTANT_KEY && !optimisticState.settings[key] && iosOnRef.current;
      toast.show({ message: phoneStays ? await phoneText('toastLineOff', message) : message });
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

  function toggleRow(key: LineNotifyKey, textKey: string, tier: Tier): JSX.Element {
    const label = wt ? wt(textKey) : '';
    const lineDim = iosOn && key === IMPORTANT_KEY && (lineOff || !view.settings[key]);
    return (
      <div class={`pn-row${lineOff ? ' is-off' : ''}`}>
        {tierTag(tier)}
        <span class="pn-t">{label}</span>
        <span class="pn-ch" aria-hidden="true">{iosOn && key === IMPORTANT_KEY && <Bell size={15} />}<span class={lineDim ? 'is-line is-dim' : 'is-line'}><LineMark size={15} /></span></span>
        <label class="toggle-switch">
          <input
            type="checkbox"
            id={`line-toggle-${key}`}
            aria-label={iosOn ? `LINE ${label}` : label}
            checked={!!view.settings[key]}
            disabled={lineOff || pendingKey === key}
            onChange={(e) => {
              handleToggle(key, e.currentTarget).catch(() => {});
            }}
          />
          <span class="toggle-slider"></span>
        </label>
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

          {!appOnly && bound && (friend === false || lineMore) && (
            <div class="pn-detail" id="line-notify-bound">
              {lineMore && (
                <>
                  <div class="line-notify-row">
                    <span>{lt('LINE 帳號', 'LINE 帳號')}</span>
                    <span id="line-notify-name">{displayNameText}</span>
                  </div>
                  <div class="line-notify-row">
                    <span>{lt('綁定時間', '綁定時間')}</span>
                    <span id="line-notify-time">{boundAtText}</span>
                  </div>
                </>
              )}
              {friend !== true && (
                <div
                  class={`line-notify-hint${friend === false ? ' warn' : ''}`}
                  id="line-notify-friend-hint"
                >
                  <span>
                    {friend === false
                      ? t('profile.lineNotifyCard.notFriendHint')
                      : t('profile.lineNotifyCard.friendHint')}
                  </span>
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
              )}
              {lineMore && (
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
              )}
            </div>
          )}
        </div>
      </div>}

      <div class={iosOn ? 'pn-sec is-phone' : 'pn-sec'}>
        <div class="pn-card is-tiers">
          <div class="pn-row">
            {tierTag('imp')}
            <span class="pn-t">{pt('rowSignup')}</span>
            <span class="pn-ch" aria-hidden="true"><Bell size={15} /></span>
            <span class="pn-fixed">{pt('fixed')}</span>
          </div>
          {appOnly ? <IosPushEventRowSlot uid={uid} tag={tierTag('imp')} fixed={pt('fixed')} /> : (
            <>
              {toggleRow(IMPORTANT_KEY, 'pushTab.rowActivity', 'imp')}
              {toggleRow(GENERAL_KEY, 'pushTab.rowSystem', 'gen')}
            </>
          )}
          {favOn && (
            <div class={`pn-row${devOn ? '' : ' is-off'}`}>
              {tierTag('opt')}
              <span class="pn-t">{st('toggle')}</span>
              <span class={iosOn && !neChecked ? 'pn-ch is-mute' : 'pn-ch'} aria-hidden="true"><Bell size={15} /></span>
              <label class="toggle-switch">
                <input
                  type="checkbox"
                  id="ne-toggle"
                  aria-label={st('toggle')}
                  checked={devOn && neChecked}
                  disabled={!devOn || neBusy}
                  onChange={(e) => { toggleNewEvent((e.currentTarget as HTMLInputElement).checked).catch(() => {}); }}
                />
                <span class="toggle-slider"></span>
              </label>
            </div>
          )}
        </div>
        {appOnly && iosOn && <IosPushStopNoteSlot uid={uid} />}
      </div>
    </div>
  );
}

function Bell({ size }: { size: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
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
