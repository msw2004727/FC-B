/**
 * 權限管理頁的純計算。清單 permission-catalog.json 與後端 functions/permission-catalog.json 逐字相同（perm-model.test.ts 鎖雜湊）。
 * 草稿只記「想改成開或關」，不存整份內容：別人先改過時，重讀後草稿自然疊在最新版上。
 */
import { isDefaultOnCodeEnabled } from '@/features/profile/data/default-on-codes';
import { getDefaultRoleActivityCapabilities, getDefaultRolePermissions, normalizePermissionCode } from '@/features/profile/data/permissions';
import type { PermissionRoleChange } from '@/data/contract/callables';
import { BASE_ROLES } from '@/ui/drawer-menu';
import raw from './permission-catalog.json';

export interface PermItem {
  code: string; scope: 'role' | 'user'; name: string; desc: string; category: string;
  status: 'live' | 'noEntry' | 'unused' | 'reserved'; risk: string | null; grantable: boolean;
  storage: 'list' | 'disabledCodes'; entry: string | null; alwaysOnFor: string[]; checkedIn: string[]; since: string | null;
}
export const CATALOG = raw.codes as PermItem[];
export const CATEGORIES = raw.categories.filter(c => c.id !== 'noEntry' && c.id !== 'unused');
const BY_CODE = new Map(CATALOG.map(item => [item.code, item]));

export const EDITABLE_ROLES = raw.roles as readonly string[];
export const ROLES = [...EDITABLE_ROLES, 'super_admin'].map(key => ({
  key, label: BASE_ROLES[key]!.label, color: BASE_ROLES[key]!.color,
}));
export const roleName = (role: string | null): string =>
  ROLES.find(r => r.key === role)?.label ?? (role === 'reviewer' ? '審查帳號' : '未知層級');

const live = CATALOG.filter(item => item.status === 'live');
const LIVE_ROLE = live.filter(item => item.scope === 'role');
const LIVE_USER = live.filter(item => item.scope === 'user');
export const GRANT_ITEMS = LIVE_ROLE.filter(item => item.grantable);
export const itemsOf = (role: string): readonly PermItem[] => (role === 'user' ? LIVE_USER : LIVE_ROLE);
export const itemOf = (code: string): PermItem | undefined => BY_CODE.get(code) ?? BY_CODE.get(normalizePermissionCode(code));
export const nameOf = (code: string): string => itemOf(code)?.name ?? code;
export const riskOf = (code: string): string | null => itemOf(code)?.risk ?? null;
/** 後端以層級固定放行：關掉只會藏起按鈕。 */
export const isFixedFor = (code: string, role: string): boolean => itemOf(code)?.alwaysOnFor.includes(role) ?? false;

export const DAY_MS = 86_400_000;
const NEW_DAYS = 30;
export const isNewItem = (item: PermItem, now: number): boolean =>
  !!item.since && now - Date.parse(`${item.since}T00:00:00+08:00`) < NEW_DAYS * DAY_MS;

// ── 層級文件 ──

/** 與後端 viewRoleDoc 同形；整份送回去當「我看到的內容」。 */
export interface RoleView {
  codes: string[] | null;
  disabledCodes: string[] | 'invalid';
  baseline: string[] | null;
  baselineDisabledCodes: string[];
}
export type RoleDocs = Readonly<Record<string, RoleView>>;

const strings = (value: unknown): string[] =>
  [...new Set((Array.isArray(value) ? value : []).filter((x): x is string => typeof x === 'string'))];

export function viewRoleDoc(role: string, data: Record<string, unknown> | null | undefined): RoleView {
  const source = data ?? {};
  const [list, base] = role === 'user' ? ['capabilities', 'defaultCapabilities'] : ['permissions', 'defaultPermissions'];
  const disabled = source.disabledCodes;
  return {
    codes: Array.isArray(source[list!]) ? strings(source[list!]) : null,
    disabledCodes: disabled === undefined ? [] : Array.isArray(disabled) ? strings(disabled) : 'invalid',
    baseline: Array.isArray(source[base!]) ? strings(source[base!]) : null,
    baselineDisabledCodes: strings(source.defaultDisabledCodes),
  };
}

function onIn(role: string, codes: readonly string[], disabled: unknown): Set<string> {
  const has = new Set(codes.map(code => (BY_CODE.has(code) ? code : normalizePermissionCode(code))));
  return new Set(itemsOf(role)
    .filter(item => (item.storage === 'list' ? has.has(item.code) : isDefaultOnCodeEnabled(disabled, item.code)))
    .map(item => item.code));
}
/** 這個層級目前開著的（只算看得到、可調整的項目）。總管固定全部擁有。 */
export function rolesOn(role: string, view: RoleView | undefined): Set<string> {
  if (role === 'super_admin') return new Set(LIVE_ROLE.map(item => item.code));
  if (!view) return new Set();
  return onIn(role, view.codes ?? [], view.disabledCodes);
}
/** 基本款；從來沒存過就是 null。 */
export const baselineOn = (role: string, view: RoleView): Set<string> | null =>
  view.baseline === null ? null : onIn(role, view.baseline, view.baselineDisabledCodes);
/** 缺權限資料時要補上的內容：基本款優先，沒有就用程式內建預設。 */
export const fillCodes = (role: string, view: RoleView): string[] => {
  const base = baselineOn(role, view)
    ?? onIn(role, role === 'user' ? getDefaultRoleActivityCapabilities('user') : getDefaultRolePermissions(role) ?? [], view.disabledCodes);
  const now = rolesOn(role, view);
  return [...base].filter(code => !now.has(code));
};

// ── 草稿 ──

export type Draft = Readonly<Record<string, boolean>>;
export interface Diff { on: string[]; off: string[] }

export function applyDraft(on: ReadonlySet<string>, draft: Draft): Set<string> {
  const next = new Set(on);
  for (const [code, value] of Object.entries(draft)) if (value) next.add(code); else next.delete(code);
  return next;
}
export function diffSets(from: ReadonlySet<string>, to: ReadonlySet<string>): Diff {
  const order = CATALOG.map(item => item.code);
  return { on: order.filter(c => to.has(c) && !from.has(c)), off: order.filter(c => from.has(c) && !to.has(c)) };
}
export const diffDraft = (on: ReadonlySet<string>, draft: Draft): Diff => diffSets(on, applyDraft(on, draft));
export const diffSize = (diff: Diff): number => diff.on.length + diff.off.length;

/** 拿掉和已存內容相同的項目。留著的話，別人之後改了同一項，會被當成我想改回去。 */
export const tidyDraft = (on: ReadonlySet<string>, draft: Draft): Draft =>
  Object.fromEntries(Object.entries(draft).filter(([code, value]) => on.has(code) !== value));

/** 切換一項；打開時自動帶上所屬入口（已經有的不動，owned 是層級本來就有的）。 */
export function toggleCode(on: ReadonlySet<string>, draft: Draft, code: string, owned: ReadonlySet<string> = new Set()): Draft {
  const now = applyDraft(on, draft);
  if (now.has(code)) return tidyDraft(on, { ...draft, [code]: false });
  const entry = itemOf(code)?.entry;
  return tidyDraft(on, { ...draft, [code]: true, ...(entry && !now.has(entry) && !owned.has(entry) ? { [entry]: true } : {}) });
}
/** 一鍵開啟：高風險一律不開，回報略過幾項。 */
export function openAll(on: ReadonlySet<string>, draft: Draft, items: readonly PermItem[], owned: ReadonlySet<string> = new Set()):
{ draft: Draft; skipped: number } {
  const now = applyDraft(on, draft);
  const closed = items.filter(item => !now.has(item.code) && !owned.has(item.code));
  return {
    draft: tidyDraft(on, { ...draft, ...Object.fromEntries(closed.filter(item => !item.risk).map(item => [item.code, true])) }),
    skipped: closed.filter(item => item.risk).length,
  };
}
export const closeAll = (on: ReadonlySet<string>, draft: Draft, items: readonly PermItem[]): Draft =>
  tidyDraft(on, { ...draft, ...Object.fromEntries(items.map(item => [item.code, false])) });

/** 入口關了，但底下的功能還開著。 */
export function orphans(on: ReadonlySet<string>): { entry: string; codes: string[] }[] {
  const map = new Map<string, string[]>();
  for (const code of on) {
    const entry = itemOf(code)?.entry;
    if (entry && !on.has(entry)) map.set(entry, [...(map.get(entry) ?? []), code]);
  }
  return [...map].map(([entry, codes]) => ({ entry, codes }));
}

// ── 依權限 ──

/** 一列一個功能：一般用戶和其他層級同名的併成一列；only＝一般用戶專用。 */
export interface PermRow { item: PermItem; userCode: string | null; only: boolean }
export const PERM_ROWS: readonly PermRow[] = [
  ...LIVE_ROLE.map(item => ({
    item, only: false, userCode: LIVE_USER.find(u => u.category === item.category && u.name === item.name)?.code ?? null,
  })),
  ...LIVE_USER.filter(u => !LIVE_ROLE.some(i => i.category === u.category && i.name === u.name))
    .map(item => ({ item, userCode: item.code, only: true })),
];
export const codeFor = (row: PermRow, role: string): string | null =>
  role === 'user' ? row.userCode : row.only ? null : row.item.code;

export const matches = (item: PermItem, query: string): boolean => {
  const q = query.trim();
  return !q || (item.name + item.desc + (CATEGORIES.find(c => c.id === item.category)?.name ?? '')).includes(q);
};

// ── 個別授權 ──

export interface GrantView {
  uid: string; name: string; role: string | null; deleting: boolean; canClose?: boolean;
  codes: string[] | null; enabled: boolean; expiry: Record<string, number>;
}
export const grantOn = (grant: GrantView): Set<string> =>
  new Set([...onIn('coach', grant.codes ?? [], undefined)].filter(code => itemOf(code)?.grantable));
/** 清單認得的全部授權（含沒入口、沒作用的）；「全部收回」要一起關。 */
export const grantAll = (grant: GrantView): string[] => {
  const has = new Set((grant.codes ?? []).map(code => itemOf(code)?.code));
  return CATALOG.filter(item => item.scope === 'role' && has.has(item.code)).map(item => item.code);
};
export const canGrantTo = (role: string | null): boolean => role !== null && role !== 'super_admin' && role !== 'reviewer';

/** 期限標籤。後端每小時收回一次，剛到期還沒收走的要標出來。 */
export function expiryLabel(until: number | undefined, now: number): string | null {
  if (until === undefined) return null;
  const left = until - now;
  if (left <= 0) return '已到期，收回中';
  return left < DAY_MS ? `剩 ${Math.ceil(left / 3_600_000)} 小時` : `剩 ${Math.ceil(left / DAY_MS)} 天`;
}
export const nearestExpiry = (grant: GrantView): number | undefined => {
  const all = Object.values(grant.expiry);
  return all.length ? Math.min(...all) : undefined;
};

/** 個別授權的常用組合：套用當下複製成一般授權，之後改組合不影響已授權的人。 */
export const PACKS: readonly { name: string; codes: readonly string[] }[] = [
  { name: '數據檢視', codes: ['admin.dashboard.entry', 'admin.usage.entry'] },
  { name: '問題排查', codes: ['admin.logs.entry', 'admin.logs.error_read', 'admin.inactive.entry'] },
  { name: '首頁小編', codes: ['admin.banners.entry', 'admin.announcements.entry'] },
  { name: '客服', codes: ['admin.users.entry', 'activity.view_noshow', 'admin.messages.entry', 'admin.messages.compose'] },
];

/** 清單摘要：短的直接寫名稱，多的寫幾項。 */
export function diffText({ on, off }: Diff): string {
  const part = (verb: string, codes: string[]): string =>
    codes.length === 1 ? `${verb} ${nameOf(codes[0]!)}` : `${verb} ${codes.length} 項`;
  return [on.length ? part('開啟', on) : '', off.length ? part('關閉', off) : ''].filter(Boolean).join('、');
}

/** 恢復授權時會帶回與不帶回的原始碼；規則和後端相同。 */
export function reviveSplit(grant: GrantView, now: number): { back: string[]; lost: string[] } {
  const back: string[] = [];
  const lost: string[] = [];
  for (const code of grant.codes ?? []) {
    const status = itemOf(code)?.status;
    const expired = code in grant.expiry && grant.expiry[code]! <= now;
    (expired || (status && status !== 'live') ? lost : back).push(code);
  }
  return { back, lost };
}
/** 確認框用：只列認得的項目、同一項的新舊名稱併一列、這次要關的不重複列。risky 是要勾選的原始碼。 */
export function reviveView(grant: GrantView, now: number, off: readonly string[]): { back: string[]; lost: string[]; risky: string[] } {
  const named = (codes: readonly string[]): string[] =>
    [...new Set(codes.flatMap(code => itemOf(code)?.code ?? []))].filter(code => !off.includes(code));
  const split = reviveSplit(grant, now);
  const back = named(split.back);
  return { back, lost: named(split.lost).filter(code => !back.includes(code)), risky: split.back.filter(code => riskOf(code) && back.includes(itemOf(code)!.code)) };
}

// ── 結果不明時的比對 ──

/** saved：要改的都在了；none：和送出前完全相同；other：變成別的內容。 */
export type Outcome = 'saved' | 'none' | 'other';
const sameList = (a: readonly string[] | string | null, b: readonly string[] | string | null): boolean =>
  JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b);
const hasRaw = (list: readonly string[] | null, code: string): boolean =>
  (list ?? []).some(raw => raw === code || normalizePermissionCode(raw) === code);
const sameBaseline = (a: RoleView, b: RoleView): boolean =>
  sameList(a.baseline, b.baseline) && sameList(a.baselineDisabledCodes, b.baselineDisabledCodes);

export function roleOutcome(changes: readonly PermissionRoleChange[], docs: RoleDocs): Outcome {
  const untouched = changes.every(({ role, before }) => {
    const view = docs[role]!;
    return sameList(view.codes, before.codes) && sameList(view.disabledCodes, before.disabledCodes) && sameBaseline(view, before);
  });
  if (untouched) return 'none';
  const done = changes.every(change => {
    const view = docs[change.role]!;
    const isOn = (code: string): boolean => (BY_CODE.get(code)?.storage === 'disabledCodes'
      ? isDefaultOnCodeEnabled(view.disabledCodes, code) : hasRaw(view.codes, code));
    const base = baselineOn(change.role, view);
    return view.codes !== null && (change.enable ?? []).every(isOn) && !(change.disable ?? []).some(isOn)
      && (!change.saveBaseline || (!!base && !diffSize(diffSets(base, rolesOn(change.role, view)))))
      && (!change.restoreBaseline || !sameBaseline(view, change.before));
  });
  return done ? 'saved' : 'other';
}

export function grantOutcome(
  input: { before: Pick<GrantView, 'codes' | 'enabled' | 'expiry'>; enable?: string[]; disable?: string[]; renew?: string[]; setEnabled?: boolean },
  fresh: GrantView,
): Outcome {
  const { before } = input;
  const keys = [...new Set([...Object.keys(before.expiry), ...Object.keys(fresh.expiry)])];
  if (sameList(fresh.codes, before.codes) && fresh.enabled === before.enabled
    && keys.every(code => fresh.expiry[code] === before.expiry[code])) return 'none';
  const done = (input.enable ?? []).every(code => hasRaw(fresh.codes, code))
    && !(input.disable ?? []).some(code => hasRaw(fresh.codes, code))
    && (input.setEnabled === undefined || fresh.enabled === input.setEnabled)
    && (input.renew ?? []).every(code => fresh.expiry[code] !== before.expiry[code]);
  return done ? 'saved' : 'other';
}

/** 「搜尋所有會員」：一般用戶與教練以上各一個碼。 */
export const isMemberSearchCode = (code: string): boolean => code === 'user.member.search_all' || code === 'member.search_all';

/** 有任一項的層級在後台會用到找人。 */
const BACKSTAGE_CODES = [
  'admin.users.entry', 'admin.messages.compose', 'admin.messages.entry', 'team.manage_all',
  'admin.repair.event_blocklist', 'admin.inactive.entry',
];

/** 這次關掉「搜尋所有會員」、且關掉後仍有後台權限的層級，各列一句。 */
export const backstageNotes = (changes: readonly { role: string; off: readonly string[]; after: ReadonlySet<string> }[]): string[] =>
  changes.filter(change => change.off.some(isMemberSearchCode) && BACKSTAGE_CODES.some(code => change.after.has(code)))
    .map(change => `${roleName(change.role)}在後台也會找不到非好友的會員，包括用戶管理、站內信和黑名單。`);
