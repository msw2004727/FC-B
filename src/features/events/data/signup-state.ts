import type { ViewerContext } from './types';
import type { EventFormT } from '../components/event-form/form-i18n';
import { eventStartMs } from './terminal';
import { canDetailTeamSignup } from './signup-context';
import { getEventParticipantStats } from './participant-stats';
import {
  getEventGenderSignupState,
  getEventGenderRestrictionMessage,
  getEventGenderRibbonText,
  getEventAgeSignupState,
  getEventAgeRestrictionButtonText,
  getEventAgeRestrictionMessage,
  isEventEarlyBirdWindow,
  getEventEarlyBirdCost,
  hasAvailableTeamReservationSignup,
} from './signup-restrictions';
import { missingSignupProfile } from './signup-gate';
import type { SignupProfile } from './signup-profile';
import { isActiveRegistration, isCompanion, registrationOwner } from './detail-model';
import type { DetailEvent, DetailRegistration } from './detail-model';

export type SignupButtonKind =
  | 'guestTeamOnly'
  | 'guestNotOpen'
  | 'guestEarlyBird'
  | 'guestEnded'
  | 'guestWaitlist'
  | 'guestSignup'
  | 'syncing'
  | 'authPending'
  | 'profileIncomplete'
  | 'syncIssue'
  | 'ended'
  | 'cancelWaitlist'
  | 'cancel'
  | 'earlyBirdFull'
  | 'earlyBirdNoPoints'
  | 'earlyBird'
  | 'notOpen'
  | 'teamOnly'
  | 'genderRestricted'
  | 'ageRestricted'
  | 'teamReservedSignup'
  | 'waitlist'
  | 'signup';

export interface SignupButtonState {
  kind: SignupButtonKind;
  /** A 的中文原文，元件直接顯示。 */
  label: string;
  /** 保留舊介面：`events.detailPage.button.${kind}`。 */
  labelKey: string;
  disabled: boolean;
  action: 'none' | 'cancel' | 'signup' | 'earlyBird' | 'explain' | 'login' | 'completeProfile';
  tone: 'muted' | 'danger' | 'warning' | 'waitlist' | 'primary';
  variant: 'primary' | 'styled' | 'earlyBird' | 'syncing';
  bg?: string;
  color?: string;
  glow?: string;
  glowLight?: string;
  hint?: string;
  /** A 部分 disabled 按鈕有 opacity，交由元件照抄。 */
  opacity?: number;
  /** 是否包 signup-glow-wrap（A 用 _glowWrap 包的才 true）。 */
  glowWrap: boolean;
  /** 早鳥下方說明。 */
  subtext?: string;
  earlyBirdCost?: number;
  /** action 'explain' 時的 toast 文字。 */
  messageText?: string;
}

export interface SignupButtonInput {
  event: DetailEvent;
  viewer: ViewerContext;
  /** 僅此活動的紀錄；包含同行者，但本人狀態優先。 */
  registrations: readonly DetailRegistration[];
  now: Date;
  profile: SignupProfile | null;
  profileLoading: boolean;
  historyFailed: boolean;
  viewerTeamIds: ReadonlySet<string>;
  /**
   * 登入狀態還在還原（useViewer 的 authPending）：uid 為 null 不代表訪客。
   * 頁面在逾時後要改傳 false（顧問 §3.268 條件 2：不得永久鎖住）。省略＝已判定。
   */
  authPending?: boolean;
}

// ASSUMPTION: DetailEvent 未列性別／年齡／早鳥／預留名額欄位，
// 本檔局部擴充唯讀型別，不改 Firestore 格式。
type SignupEvent = DetailEvent & {
  genderRestrictionEnabled?: unknown;
  allowedGender?: unknown;
  minAge?: unknown;
  earlyBirdEnabled?: unknown;
  earlyBirdCost?: unknown;
  teamReservationSummaries?: unknown;
};

// 照 A showEventDetail 的按鈕物件組裝，集中預設值。
function buttonState(
  kind: SignupButtonKind,
  label: string,
  overrides: Partial<SignupButtonState> = {},
): SignupButtonState {
  return {
    kind,
    label,
    labelKey: `events.detailPage.button.${kind}`,
    disabled: false,
    action: 'none',
    tone: 'muted',
    variant: 'styled',
    glowWrap: false,
    ...overrides,
  };
}

/** 「報名狀態同步中」（不可按）。詳情頁以列表快取先畫、伺服器資料未到齊時，訪客與登入者都用這一顆。 */
export function syncIssueButtonState(ft: EventFormT): SignupButtonState {
  return buttonState('syncIssue', ft('detail.signupBtn.syncIssue'), {
    disabled: true,
    bg: '#64748b',
    color: '#fff',
  });
}

/**
 * 報名鈕就緒鎖與資料未完善引導（2026-11-18 站長指示、顧問 §3.268）：
 * - 登入還原中先鎖「LINE 登入中…」，不把未判定當成訪客。
 * - 已登入且缺基本門檻，或這場活動要用的性別／生日沒填（missingSignupProfile，與伺服器同一規則）時，
 *   可報名的狀態改成「請先完善資料」，按下開完善資料彈窗；取消、已結束、尚未開放等不受影響。
 * 其餘照 baseSignupButtonState（A 原分支）。
 */
export function getSignupButtonState(input: SignupButtonInput, ft: EventFormT): SignupButtonState {
  if (!input.viewer.uid && input.authPending) {
    return buttonState('authPending', ft('detail.signupBtn.authPending'), {
      disabled: true,
      variant: 'syncing',
    });
  }
  const base = baseSignupButtonState(input, ft);
  if (!input.viewer.uid || !missingSignupProfile(input.profile?.gate, input.event).length) return base;
  const canBlockForProfile = base.action === 'signup' || base.action === 'earlyBird'
    || base.kind === 'genderRestricted' || base.kind === 'ageRestricted';
  if (!canBlockForProfile) return base;
  return buttonState('profileIncomplete', ft('detail.signupBtn.profileIncomplete'), {
    action: 'completeProfile',
    tone: 'primary',
    variant: 'primary',
  });
}

/**
 * 照 A `showEventDetail` 第 1324～1386 行分支順序，逐字回傳按鈕狀態。
 * 訪客分支照 A `_buildGuestEventSignupButton`；早鳥照 A `_buildEventEarlyBirdSignupHtml`。
 */
function baseSignupButtonState(input: SignupButtonInput, ft: EventFormT): SignupButtonState {
  const {
    event,
    viewer,
    registrations,
    now,
    profile,
    profileLoading,
    historyFailed,
    viewerTeamIds,
  } = input;
  const signupEvent = event as SignupEvent;
  const isMainFull = getEventParticipantStats(event, registrations).isCapacityFull;
  const startMs = eventStartMs(event);
  const isEnded = event.status === 'ended'
    || event.status === 'cancelled'
    || (startMs > 0 && startMs <= now.getTime());

  // 1. 訪客：照 A `_buildGuestEventSignupButton`（第 926～944 行）。
  const currentUid = viewer.uid;
  if (!currentUid) {
    if (event.teamOnly) {
      return buttonState('guestTeamOnly', ft('detail.signupBtn.guestTeamOnly'), {
        disabled: true,
        bg: '#64748b',
        color: '#fff',
        opacity: 0.7,
      });
    }
    if (event.status === 'upcoming') {
      if (isEventEarlyBirdWindow(signupEvent, now)) {
        const cost = getEventEarlyBirdCost(signupEvent);
        if (isMainFull) {
          return buttonState('guestEarlyBird', ft('detail.signupBtn.earlyBirdFull'), {
            disabled: true,
            variant: 'earlyBird',
            subtext: ft('detail.signupSub.earlyBirdFull'),
          });
        }
        return buttonState('guestEarlyBird', ft('detail.signupBtn.earlyBird', { cost }), {
          action: 'login',
          tone: 'warning',
          variant: 'earlyBird',
          subtext: ft('detail.signupSub.earlyBirdGuest'),
          earlyBirdCost: cost,
        });
      }
      return buttonState('guestNotOpen', ft('detail.signupBtn.guestNotOpen'), {
        disabled: true,
        bg: '#64748b',
        color: '#fff',
      });
    }
    if (isEnded) {
      return buttonState('guestEnded', ft('detail.signupBtn.guestEnded'), {
        disabled: true,
        bg: '#333',
        color: '#999',
      });
    }
    if (isMainFull) {
      // 站長 11-19：額滿時訪客鈕寫「登入後候補」（原「報名候補」），一眼看出是候補；按了照舊走登入。
      return buttonState('guestWaitlist', ft('detail.signupBtn.guestWaitlist'), {
        action: 'login',
        tone: 'waitlist',
        bg: '#7c3aed',
        color: '#fff',
      });
    }
    // 站長 11-18：原「立即報名」。
    return buttonState('guestSignup', ft('detail.signupBtn.guestSignup'), {
      action: 'login',
      tone: 'primary',
      variant: 'primary',
    });
  }

  // 2. 用戶資料同步中：照 A `_buildEventSignupLoadingButton`。
  if (profileLoading) {
    // 站長 11-18：原「用戶資料同步中」。頁面逾時後改傳 profileLoading=false 放行（顧問 §3.268 條件 2）。
    return buttonState('syncing', ft('detail.signupBtn.syncing'), {
      disabled: true,
      variant: 'syncing',
    });
  }

  // 3. 報名狀態同步中：照派工單 M-084／A `_buildEventSignupSyncIssueButton` 的 disabled 版。
  if (historyFailed) return syncIssueButtonState(ft);

  // 4. 已結束／已取消／開始時間已過。
  if (isEnded) {
    return buttonState('ended', ft('detail.signupBtn.ended'), {
      disabled: true,
      bg: '#333',
      color: '#999',
    });
  }

  // 5～6. 本人報名優先；同行者仍有報名時沿用 B 既有規則。
  const owned = registrations.filter((reg) =>
    isActiveRegistration(reg) && registrationOwner(reg) === currentUid);
  const self = owned.find((reg) => !isCompanion(reg));
  if (self?.status === 'waitlisted') {
    return buttonState('cancelWaitlist', ft('detail.signupBtn.cancelWaitlist'), {
      action: 'cancel',
      tone: 'warning',
      bg: '#7c3aed',
      color: '#fff',
      glow: '#7c3aed',
      glowLight: '#a78bfa',
      hint: ft('detail.signupHint.cancelWaitlist'),
      glowWrap: true,
    });
  }
  if (self?.status === 'confirmed') {
    return buttonState('cancel', ft('detail.signupBtn.cancel'), {
      action: 'cancel',
      tone: 'danger',
      bg: '#dc2626',
      color: '#fff',
      glow: '#dc2626',
      glowLight: '#f87171',
      hint: ft('detail.signupHint.cancel'),
      glowWrap: true,
    });
  }
  // 照 A：主按鈕只看本人報名（排除同行者）；只剩同行者時照常顯示報名鈕，取消同行者走「幫夥伴報名」。

  // 7. upcoming：照 A `_buildEventEarlyBirdSignupHtml`。
  if (event.status === 'upcoming') {
    if (isEventEarlyBirdWindow(signupEvent, now)) {
      const cost = getEventEarlyBirdCost(signupEvent);
      if (isMainFull) {
        return buttonState('earlyBirdFull', ft('detail.signupBtn.earlyBirdFull'), {
          disabled: true,
          variant: 'earlyBird',
          subtext: ft('detail.signupSub.earlyBirdFull'),
        });
      }
      // 個人資料讀不到（null）時不當成 0 分，放行交給伺服器裁定積分（顧問 §3.268 條件 2；Grok 初審 P1）。
      if (profile !== null && profile.exp < cost) {
        return buttonState('earlyBirdNoPoints', ft('detail.signupBtn.earlyBirdNoPoints', { cost }), {
          disabled: true,
          variant: 'earlyBird',
          subtext: ft('detail.signupSub.earlyBirdNoPoints'),
          earlyBirdCost: cost,
        });
      }
      return buttonState('earlyBird', ft('detail.signupBtn.earlyBird', { cost }), {
        action: 'earlyBird',
        tone: 'warning',
        variant: 'earlyBird',
        glow: '#d97706',
        glowLight: '#fbbf24',
        hint: ft('detail.signupHint.earlyBird'),
        glowWrap: true,
        earlyBirdCost: cost,
      });
    }
    return buttonState('notOpen', ft('detail.signupBtn.notOpen'), {
      disabled: true,
      bg: '#64748b',
      color: '#fff',
    });
  }

  // 照 A _canSignupTeamOnlyEvent；顯示與寫入使用同一 helper。
  if (!canDetailTeamSignup(event, viewerTeamIds)) {
    return buttonState('teamOnly', ft('detail.signupBtn.teamOnly'), {
      disabled: true,
      bg: '#64748b',
      color: '#fff',
      opacity: 0.7,
    });
  }

  // 9. 性別限制。
  const genderState = getEventGenderSignupState(signupEvent, profile);
  if (genderState.restricted && !genderState.requiresLogin && !genderState.canSignup) {
    return buttonState('genderRestricted', getEventGenderRibbonText(signupEvent, ft) || ft('detail.signupBtn.genderRestricted'), {
      action: 'explain',
      tone: 'danger',
      bg: '#dc2626',
      color: '#fff',
      opacity: 0.95,
      messageText: getEventGenderRestrictionMessage(signupEvent, genderState.reason, ft),
    });
  }

  // 10. 年齡限制。
  const ageState = getEventAgeSignupState(signupEvent, profile, now);
  if (ageState.restricted && !ageState.requiresLogin && !ageState.canSignup) {
    return buttonState('ageRestricted', getEventAgeRestrictionButtonText(signupEvent, ageState, ft) || ft('detail.signupBtn.ageRestricted'), {
      action: 'explain',
      tone: 'danger',
      bg: '#dc2626',
      color: '#fff',
      opacity: 0.95,
      messageText: getEventAgeRestrictionMessage(signupEvent, ageState, ft),
    });
  }

  // 11. 主名額滿但檢視者有可用俱樂部預留名額。
  if (isMainFull && hasAvailableTeamReservationSignup(signupEvent, viewerTeamIds)) {
    return buttonState('teamReservedSignup', ft('detail.signupBtn.teamReservedSignup'), {
      action: 'signup',
      tone: 'primary',
      variant: 'primary',
      glow: 'var(--accent)',
      glowLight: 'var(--accent-hover)',
      hint: ft('detail.signupHint.signup'),
      glowWrap: true,
    });
  }

  // 12. 主名額滿／一般報名。
  if (isMainFull) {
    return buttonState('waitlist', ft('detail.signupBtn.waitlist'), {
      action: 'signup',
      tone: 'waitlist',
      bg: '#7c3aed',
      color: '#fff',
      glow: '#7c3aed',
      glowLight: '#a78bfa',
      hint: ft('detail.signupHint.waitlist'),
      glowWrap: true,
    });
  }
  return buttonState('signup', ft('detail.signupBtn.signup'), {
    action: 'signup',
    tone: 'primary',
    variant: 'primary',
    glow: 'var(--accent)',
    glowLight: 'var(--accent-hover)',
    hint: ft('detail.signupHint.signup'),
    glowWrap: true,
  });
}
