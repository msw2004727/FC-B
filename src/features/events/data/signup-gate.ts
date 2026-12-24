const GATE_FIELDS = ['gender', 'birthday', 'region', 'termsAcceptedAt', 'privacyAcceptedAt'] as const;
export type SignupGateData = Partial<Record<(typeof GATE_FIELDS)[number], unknown>>;
/** base＝基本門檻；gender／birthday＝這場活動要用而本人沒填。 */
export type SignupProfileGap = 'base' | 'gender' | 'birthday';

/** 只留門檻會看的欄位。 */
export function pickSignupGate(data: Record<string, unknown>): SignupGateData {
  return Object.fromEntries(GATE_FIELDS.map((key) => [key, data[key]]));
}

const filledText = (value: unknown): boolean => typeof value === 'string' && value.length > 0;

/** 照伺服器的正規化：認得的才算有性別限制。 */
function limitsGender(value: unknown): boolean {
  return typeof value === 'string' && /^(?:男|女|male|female|m|f)$/i.test(value.trim());
}

/**
 * 報名資料門檻，規則與伺服器 registration-guards.js#evaluateSignupProfile 相同（共用矩陣測試）。
 * 回傳缺的項目，空陣列＝通過。填了但不合的性別、生日不在這裡，由原本的性別／年齡限制判斷。
 */
export function missingSignupProfile(
  data: Record<string, unknown> | null | undefined,
  event?: object | null,
  includesSelf = true,
): SignupProfileGap[] {
  if (!data) return [];
  const missing: SignupProfileGap[] = [];
  const consented = filledText(data.termsAcceptedAt) && filledText(data.privacyAcceptedAt);
  if (!consented && !(data.gender && data.birthday && data.region)) missing.push('base');
  if (!includesSelf || !event) return missing;
  const limits = event as { genderRestrictionEnabled?: unknown; allowedGender?: unknown; minAge?: unknown };
  if (limits.genderRestrictionEnabled && limitsGender(limits.allowedGender) && !data.gender) missing.push('gender');
  const minAge = Math.floor(Number(limits.minAge || 0));
  if (Number.isFinite(minAge) && minAge > 0 && !data.birthday) missing.push('birthday');
  return missing;
}
