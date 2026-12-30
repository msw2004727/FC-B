import { lt } from '@/i18n/i18n';
import type { UserRole } from '@/ui/Avatar';
import { userLevelFromExp } from '@/data/user-roles';
import { highestDisplayRole } from '@/data/display-role';
import { taipeiParts } from '@/core/taipei-time';
import type { UserProfile } from '../../data/profile-model';

// U-020：共用 core/unavailable 的提示文字。
export { UNAVAILABLE_FEATURE_MSG as UNAVAILABLE_MSG } from '@/core/unavailable';

/** A `js/config.js#TW_REGIONS`（22 縣市）。 */
export const TW_REGIONS: readonly string[] = [
  '台北市', '新北市', '桃園市', '台中市', '台南市', '高雄市',
  '基隆市', '新竹市', '嘉義市',
  '新竹縣', '苗栗縣', '彰化縣', '南投縣', '雲林縣', '嘉義縣',
  '屏東縣', '宜蘭縣', '花蓮縣', '台東縣',
  '澎湖縣', '金門縣', '連江縣',
];

/**
 * 地區清單顯示順序（2026-11-27 站長）：六都在前、台中第一，其餘照人口（內政部 2026 年 10 月底）。
 * 只影響個人頁地區下拉的排列；驗證仍用上面 TW_REGIONS（照 A 原順序）。打字篩選的 filterTwRegions 已隨地區改下拉移除（俱樂部表單用自己的 clubs/data/taiwan-regions）。
 */
export const TW_REGIONS_PICK_ORDER: readonly string[] = [
  '台中市', '新北市', '高雄市', '台北市', '桃園市', '台南市',
  '彰化縣', '屏東縣', '雲林縣', '新竹縣', '苗栗縣', '嘉義縣', '南投縣', '新竹市',
  '宜蘭縣', '基隆市', '花蓮縣', '嘉義市', '台東縣', '金門縣', '澎湖縣', '連江縣',
];

/**
 * 地區下拉選項（2026-11-27 站長：地區改成和性別一樣用選的）：照 TW_REGIONS_PICK_ORDER，不含「其他」（兩處驗證只收 TW_REGIONS）。
 * 目前值不在清單（舊資料，例如「臺中市」或自由文字）時原樣放最前面，畫面照實顯示、不會被當成「請選擇」；送出仍走原本的驗證。
 */
export function regionSelectOptions(current: string): string[] {
  const v = String(current || '').trim();
  if (!v || TW_REGIONS_PICK_ORDER.includes(v)) return TW_REGIONS_PICK_ORDER.slice();
  return [v, ...TW_REGIONS_PICK_ORDER];
}

/** A `profile-core.js#_calcLevelFromExp`。 */
export function calcLevelFromExp(totalExp: unknown): {
  level: number;
  progress: number;
  needed: number;
  percent: number;
} {
  const exp = Number(totalExp || 0);
  if (!(exp > 0)) {
    return { level: 0, progress: 0, needed: 100, percent: 0 };
  }
  const level = userLevelFromExp(exp);
  const baseExp = 50 * level * (level + 1);
  const progress = exp - baseExp;
  const needed = (level + 1) * 100;
  const percent = Math.min(100, Math.round((progress / needed) * 100));
  return { level, progress, needed, percent };
}

/**
 * 個人頁身分標籤 `.uc-role-tag` 的 label／color。
 * 12-13 起與全站 UserTag 統一（站長選乙）：名稱同 userRoleLabel、色相同膠囊（教練琥珀、經理靛、場主橘）；
 * 取代原本照 A `_BASE_ROLES` 的另一套（教練青綠、team_leader 退回「一般用戶」灰）。
 * darkColor：深色模式文字色（12-13 站長「深色一併調亮」，WCAG AA ≥4.5:1）；淺色不變。沒有就沿用 color。
 */
export function roleTagColorVars(info: { color: string; darkColor?: string }): string {
  return `--rt-c:${info.color};--rt-cd:${info.darkColor ?? info.color}`;
}
export const ROLE_DISPLAY_MAP: Record<UserRole, { label: string; color: string; darkColor?: string }> = {
  user: { label: '一般用戶', color: '#6b7280' },
  coach: { label: '教練', color: '#d97706' },
  captain: { label: '主席', color: '#7c3aed', darkColor: '#c4b5fd' },
  team_leader: { label: '經理', color: '#4f46e5', darkColor: '#a5b4fc' },
  venue_owner: { label: '場主', color: '#ea580c' },
  admin: { label: '管理員', color: '#2563eb', darkColor: '#93c5fd' },
  super_admin: { label: '總管', color: '#dc2626' },
};

const VALID_ROLES: ReadonlySet<string> = new Set<UserRole>([
  'user',
  'coach',
  'captain',
  'team_leader',
  'venue_owner',
  'admin',
  'super_admin',
]);

export function resolveEffectiveRole(
  profile: UserProfile,
  cachedRole?: UserRole,
): UserRole {
  if (cachedRole && VALID_ROLES.has(cachedRole)) {
    if ((cachedRole === 'admin' || cachedRole === 'super_admin') && profile['stealth'] === true) {
      return 'user';
    }
    return cachedRole;
  }
  const raw = typeof profile['role'] === 'string' && VALID_ROLES.has(profile['role'])
    ? (profile['role'] as UserRole)
    : 'user';
  if ((raw === 'admin' || raw === 'super_admin') && profile['stealth'] === true) {
    return 'user';
  }
  return raw;
}

/** 身分標籤顯示用：有效身分（已處理隱身）與俱樂部最高職位 clubRoleTop 取高者。球員卡圖案、權限仍用 resolveEffectiveRole。 */
export function resolveDisplayRole(profile: UserProfile): UserRole {
  return highestDisplayRole(resolveEffectiveRole(profile), profile['clubRoleTop']);
}

/** A `app.js#_isAdminPlusRole`：只有 admin / super_admin（非隱身或原始管理角色）可看原始 UID。 */
export function isAdminPlusRole(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'super_admin';
}

/** 僅接受 http/https 頭像網址。 */
export function sanitizeHttpAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

export function getAvatarInitial(name: unknown): string {
  const text = String(name || '?').trim();
  return text ? text.charAt(0) : '?';
}

/**
 * 「我的資料」顯示用年齡（P2 兩張卡，2026-11-08）：生日是純日曆日期（`YYYY/MM/DD` 或 `YYYY-MM-DD`），
 * 基準日取台北今天，未過生日減一歲。格式不對、日期不存在或超出 0～129 歲回 null（畫面就不顯示年齡）。
 */
export function calcAgeFromBirthday(birthday: unknown, nowMs: number = Date.now()): number | null {
  const match = String(birthday || '').trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  const ref = taipeiParts(Number.isFinite(nowMs) ? nowMs : Date.now());
  let age = ref.year - year;
  if (ref.month < month || (ref.month === month && ref.day < day)) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

/** A `profile-data-render.js#_fmtCreatedAt`。 */
export function formatCreatedAt(ca: unknown): string {
  if (!ca) return '-';
  let d: Date | null = null;
  if (typeof ca === 'object' && ca !== null) {
    const obj = ca as { toDate?: () => Date; seconds?: unknown };
    if (typeof obj.toDate === 'function') {
      try {
        d = obj.toDate();
      } catch {
        d = null;
      }
    } else if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      d = new Date(obj.seconds * 1000);
    }
  } else if (typeof ca === 'string' || typeof ca === 'number') {
    d = new Date(ca);
  }
  if (!d || Number.isNaN(d.getTime())) return '-';
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

export interface UserTeamEntry {
  id: string;
  name: string;
}

/**
 * 對應 A `_getUserTeamHtml`：從使用者文件的 `teamIds`/`teamId` 與 `teamNames`/`teamName` 組出所屬俱樂部清單。
 */
export function getUserTeamEntries(profile: UserProfile): UserTeamEntry[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const pushId = (val: unknown): void => {
    const v = String(val || '').trim();
    if (!v || seen.has(v)) return;
    seen.add(v);
    ids.push(v);
  };
  if (Array.isArray(profile['teamIds'])) {
    profile['teamIds'].forEach(pushId);
  }
  pushId(profile['teamId']);

  const rawNames = Array.isArray(profile['teamNames'])
    ? profile['teamNames'].map((n) => (typeof n === 'string' ? n.trim() : ''))
    : [];
  const singleName = typeof profile['teamName'] === 'string' ? profile['teamName'].trim() : '';

  if (ids.length > 0) {
    return ids.map((tid, idx) => ({
      id: tid,
      name: rawNames[idx] || singleName || lt('俱樂部'),
    }));
  }

  // 若無 teamId 但有 teamNames / teamName（例如測試替身只給 teamName），仍保留顯示。
  const fallbackNames = [...new Set([...rawNames.filter(Boolean), ...(singleName ? [singleName] : [])])];
  return fallbackNames.map((name) => ({ id: '', name }));
}
