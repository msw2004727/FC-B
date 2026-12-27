import type { EventDoc, ViewerContext } from './types';
import { missingSignupProfile } from './signup-gate';
import type { SignupProfile } from './signup-profile';
import { getTeamSplit } from './team-split';
import {
  SignupError,
  type CancelOperationContext,
  type SignupOperationContext,
  type SignupParticipant,
  type SignupPrecheckResult,
} from './signup';
import { loadEventDetail } from './event-detail';
import { effectiveEventStatus } from './my-activities-model';
import {
  getEventAgeRestrictionMessage,
  getEventAgeSignupState,
  getEventGenderRestrictionMessage,
  getEventGenderSignupState,
  isEventEarlyBirdWindow,
} from './signup-restrictions';

type SignupEvent = EventDoc & {
  genderRestrictionEnabled?: unknown;
  allowedGender?: unknown;
  minAge?: unknown;
  earlyBirdEnabled?: unknown;
  earlyBirdCost?: unknown;
  regOpenTime?: unknown;
};

export interface DetailSignupContextDeps {
  /** 目前 viewer；卸載後回 null。 */
  getViewer: () => ViewerContext | null;
  /** EventDetailSession 的認證世代。 */
  generation: number;
  /** 最新個人資料。 */
  getProfile: () => SignupProfile | null;
  getCompanionGender?: (companionId: string) => string | undefined;
  /** 呼叫端已知的活動文件 ID；有值時報名前只讀本人本場。 */
  getEventDocId?: (eventId: string) => string | undefined;
  now?: () => Date;
}

/** 照 A _canSignupTeamOnlyEvent；不提供管理者或主辦人豁免。 */
export function canDetailTeamSignup(
  event: EventDoc,
  teamIds: ReadonlySet<string>,
): boolean {
  if (!event.teamOnly) return true;
  const eventIds: unknown[] = Array.isArray(event.creatorTeamIds)
    ? [...event.creatorTeamIds, event.creatorTeamId]
    : [event.creatorTeamId];
  return eventIds.some(value => {
    const id = String(value || '').trim();
    return id !== '' && teamIds.has(id);
  });
}

/** 照 A _canEventGenderParticipantSignup。 */
export function canDetailCompanionSignup(
  event: SignupEvent,
  gender: unknown,
): boolean {
  const allowed = event.genderRestrictionEnabled
    && (event.allowedGender === '男' || event.allowedGender === '女')
    ? event.allowedGender : '';
  return !allowed || gender === allowed;
}

/** 照 A _getCompanionGenderRestrictionMessage。 */
export function detailCompanionGenderMessage(
  event: SignupEvent,
  name: string,
): string {
  // 照 A event-list-helpers.js#_getCompanionGenderRestrictionMessage。
  const raw = event.genderRestrictionEnabled ? event.allowedGender : '';
  const allowedGender = raw === '男' || raw === '女' ? raw : '';
  if (!allowedGender) return '';
  const label = allowedGender === '男' ? '男性限制' : '女性限制';
  return name
    ? `${name} 不符合此活動的${label}`
    : `所選夥伴不符合此活動的${label}`;
}

/** 照 A handleSignup／_confirmCompanionRegisterUnlocked。 */
function checkParticipants(
  event: SignupEvent,
  participants: readonly SignupParticipant[],
  deps: DetailSignupContextDeps,
  now: Date,
): SignupPrecheckResult {
  for (const participant of participants) {
    if (participant.type === 'companion') {
      if (!canDetailCompanionSignup(
        event, deps.getCompanionGender?.(participant.companionId),
      )) {
        return {
          ok: false,
          reason: 'gender_restricted',
          messageKey: 'event.signup.error.genderRestricted',
          message: detailCompanionGenderMessage(event, participant.companionName),
        };
      }
      continue;
    }

    // ASSUMPTION: 已登入但讀取失敗時視為缺欄位，不將 null 當訪客而放行限制。
    const profile = deps.getProfile() ?? {
      gender: '',
      birthday: '',
      exp: 0,
      lineNotifyBound: false,
    };
    const gender = getEventGenderSignupState(event, profile);
    if (!gender.canSignup) {
      return {
        ok: false,
        reason: 'gender_restricted',
        messageKey: 'event.signup.error.genderRestricted',
        message: getEventGenderRestrictionMessage(event, gender.reason),
      };
    }
    const age = getEventAgeSignupState(event, profile, now);
    if (!age.canSignup) {
      return {
        ok: false,
        reason: 'age_restricted',
        messageKey: 'events.detailPage.actionError',
        message: getEventAgeRestrictionMessage(event, age),
      };
    }
  }
  return { ok: true };
}

export function createDetailSignupContexts(
  deps: DetailSignupContextDeps,
): {
  signup: SignupOperationContext;
  cancel: CancelOperationContext;
} {
  const getAuth = () => ({
    uid: deps.getViewer()?.uid ?? null,
    generation: deps.generation,
  });

  async function loadEvent(eventId: string): Promise<SignupEvent> {
    const detail = await loadEventDetail(eventId);
    if (!detail) {
      throw new SignupError({
        code: 'not-found',
        originalCode: 'EVENT_NOT_FOUND',
        messageKey: 'events.detailPage.notFound',
        message: '找不到此活動',
      });
    }
    const now = deps.now?.() ?? new Date();
    return {
      ...detail.event,
      id: eventId,
      status: effectiveEventStatus(detail.event, now.getTime()),
    };
  }

  return {
    signup: {
      getAuth,
      async load(eventId, participants) {
        const viewer = deps.getViewer();
        if (!viewer?.uid) {
          throw new SignupError({
            code: 'unauthenticated',
            originalCode: 'LOGIN_REQUIRED',
            messageKey: 'event.signup.loginRequired',
            message: '請先登入',
          });
        }
        // 按鈕加速①：活動與我的報名並行。這仍是 T-086a 送出前的那一次讀取。
        // 活動失敗維持拋活動錯誤；報名歷史失敗維持拋歷史錯誤。
        // 照 B 既有讀取層；避免新增 Firestore 的靜態依賴鏈。
        // 活動失敗立刻拋（不等報名讀完，取代 allSettled 版：副機測試證實會被卡住的報名讀取拖住）。
        const uid = viewer.uid;
        const eventDocId = deps.getEventDocId?.(eventId);
        const loadRegistrations = async () => {
          // O5：報名判斷不走全歷史快取，維持即時讀。判斷只用本場資料，有文件 ID 就只讀本場。
          const repo = await import('./viewer-registrations');
          return eventDocId
            ? repo.loadViewerRegistrations(uid, eventDocId)
            : repo.loadViewerRegistrationsFresh(uid);
        };
        const registrationsPromise = loadRegistrations();
        // 只為避免活動先失敗時出現未處理的 rejection；報名失敗仍由下方 await 拋出。
        void registrationsPromise.catch(() => {});
        const event: SignupEvent = await loadEvent(eventId);
        const registrations = await registrationsPromise;
        const now = deps.now?.() ?? new Date();
        return {
          event,
          viewer,
          registrations,
          // 與伺服器同一規則：缺基本門檻，或這場活動要用的性別／生日沒填就擋（只幫夥伴時只看基本門檻）。
          // 個人資料讀不到（null）時放行，交給伺服器裁定（顧問 §3.268 條件 2）。
          // 取代原本寫死 true（「A 首次登入補資料由 B 殼層處理」，但 B 殼層只在個人頁才補，11-18 正式站因此 34 次被拒）。
          profileComplete: missingSignupProfile(
            deps.getProfile()?.gate, event, participants.some(({ type }) => type === 'self'),
          ).length === 0,
          participantCheck: checkParticipants(event, participants, deps, now),
          earlyBirdWindow: isEventEarlyBirdWindow(event, now),
          teamSignupAllowed: canDetailTeamSignup(event, viewer.teamIds),
          // 照 A handleSignup；由報名 payload 的 teamKey 滿足選隊要求。
          requiresTeamSelection: getTeamSplit(event)?.enabled === true
            && getTeamSplit(event)?.mode === 'self-select',
        };
      },
    },
    cancel: {
      getAuth,
      async load(eventId) {
        return { event: await loadEvent(eventId) };
      },
    },
  };
}
