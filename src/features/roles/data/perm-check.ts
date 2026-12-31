/** 檢查頁的純邏輯：系統檢查、查權限、紀錄摘要與還原。 */
import { USER_MEMBER_SEARCH_CODE } from '@/features/profile/data/member-search-scope';
import { buildPermissionCheckerInput, createPermissionChecker } from '@/features/profile/data/permissions';
import type { Duties, LogEntry } from './perm-api';
import {
  CATALOG, CATEGORIES, canGrantTo, fillCodes, EDITABLE_ROLES, GRANT_ITEMS, diffSets, diffSize, diffText, expiryLabel, grantOn, isFixedFor, isNewItem,
  itemOf, itemsOf, nameOf, orphans, roleName, rolesOn, viewRoleDoc,
  type Diff, type GrantView, type PermItem, type RoleDocs, type RoleView,
} from './perm-model';

// ── 系統檢查 ──

export type Level = 'bad' | 'wa' | 'on';
export type CheckAction =
  | { kind: 'fill'; role: string } | { kind: 'role'; role: string } | { kind: 'grant'; uid: string } | { kind: 'perm'; code: string }
  | { kind: 'note'; title: string; codes?: string[]; text?: string };
export interface CheckRow { level: Level; title: string; detail: string | string[]; action?: CheckAction }
/** 新站沒入口但後端仍有效、還開著的項目：層級或會員各一筆。 */
export interface OldRow { target: 'role' | 'grant'; id: string; name: string; codes: string[] }
export interface CheckInput {
  docs: RoleDocs; strangers: string[]; customRoles: number; grants: GrantView[]; grantsMore: boolean;
  catalog: string[]; log: LogEntry[]; now: number; version: string;
}
export interface CheckReport { bad: CheckRow[]; warn: CheckRow[]; ok: CheckRow[]; old: OldRow[] }

/** 收回排程每小時一次；超過 2 小時還沒收就是排程沒在跑。 */
const OVERDUE_MS = 2 * 3_600_000;
const FIXED_NOTE = '這個層級固定可以使用。關掉只會藏起按鈕，並沒有收回權限。';

/**
 * 入口沒開時，這個功能在新站還能從哪裡用（2026-12-28 逐項核過各頁的判斷）：
 * 有字＝還能用的地方；null＝那一頁也看入口，沒開就進不去。
 */
export const WITHOUT_ENTRY: Readonly<Record<string, string | null>> = {
  'event.create': '活動頁', 'event.edit_self': '活動頁', 'event.delete_self': '活動頁', 'event.scan': '活動頁', 'event.manual_checkin': '活動頁',
  'event.edit_all': '活動頁', 'event.delete': '活動頁',
  'team.create_event': '自己當幹部的俱樂部頁', 'team.toggle_event_visibility': '活動頁', 'team.assign_coach': '自己俱樂部的設定',
  'team.create': '俱樂部頁', 'team.manage_all': '俱樂部頁',
  'admin.users.edit_profile': null, 'admin.users.change_role': null, 'admin.users.restrict': null,
  'admin.notif.toggle': null, 'admin.logs.error_read': null, 'admin.logs.audit_read': null,
  'admin.repair.event_blocklist': null, 'admin.repair.no_show_adjust': '用戶管理的解除臨取', 'admin.repair.team_join_repair': null,
};
/** 有這些權限時，沒開入口也看得到選單（core/drawer-access.ts）。 */
const ALSO_OPENS: Readonly<Record<string, readonly string[]>> = {
  'activity.manage.entry': ['event.edit_all', 'user.activity.own_manage_entry'], 'team.manage.entry': ['user.activity.team_create'],
};
/** 開了入口也用不到的原因；用得到就回 null。 */
function uselessWhy(code: string, on: ReadonlySet<string>, viaGrant: boolean): string | null {
  if (code === 'admin.repair.team_join_repair') return '新站沒有這個畫面';
  if (code === 'admin.repair.no_show_adjust' && !on.has('admin.users.entry')) return '要開用戶管理入口';
  // 選單與寫入都只看層級（features/data-repair）。
  if (code === 'admin.repair.event_blocklist' && viaGrant) return '要由層級開';
  return null;
}
/** 入口沒開、選單也真的看不到的，一個入口一列；granted 有給就只看個別授權的項目。 */
function entryRows(who: string, role: string | null, on: ReadonlySet<string>, action: CheckAction, granted?: ReadonlySet<string>): CheckRow[] {
  return orphans(on).flatMap(({ entry, codes }) => {
    const mine = granted ? codes.filter(code => granted.has(code)) : codes;
    if (!mine.length || (role && isFixedFor(entry, role)) || ALSO_OPENS[entry]?.some(code => on.has(code))) return [];
    const still: string[] = [], need: string[] = [], useless: string[] = [];
    for (const code of mine) {
      const why = uselessWhy(code, on, !!granted);
      const place = WITHOUT_ENTRY[code];
      if (why) useless.push(`${nameOf(code)}：${why}`);
      else if (place) still.push(`${nameOf(code)}：${place}`);
      else need.push(nameOf(code));
    }
    const part = (title: string, lines: string[]): string[] => (lines.length ? [title, ...lines] : []);
    return [{
      level: 'wa', title: `${who}的${nameOf(entry)}沒開`, action,
      detail: [...part('選單看不到，但還能用：', still), ...part('要先開入口才能用：', need), ...part('開了入口也用不到：', useless)],
    }];
  });
}
/** 審核入隊改看本隊幹部、管理員與「管理所有俱樂部」；新站的層級與個別授權都用不到這個開關。 */
export function oldDetail(codes: readonly string[]): string[] {
  const review = codes.includes('team.review_join');
  const rest = codes.length - (review ? 1 : 0);
  return [
    ...(review ? ['審核入隊已改看俱樂部職務', '這個開關不再需要'] : []),
    ...(rest ? [`${review ? '另外 ' : ''}${rest} 項舊功能，新站沒有畫面`, '但權限還開著'] : []),
  ];
}
const join = (codes: readonly string[]): string => codes.map(nameOf).join('、');

const unknownIn = (codes: readonly string[] | null): string[] => (codes ?? []).filter(code => !itemOf(code));
const noEntryIn = (role: string, codes: readonly string[] | null): string[] => {
  const has = new Set((codes ?? []).map(code => itemOf(code)?.code));
  return CATALOG.filter(item => item.status === 'noEntry' && item.scope === (role === 'user' ? 'user' : 'role') && has.has(item.code))
    .map(item => item.code);
};

export function runChecks(input: CheckInput): CheckReport {
  const { docs, grants, now } = input;
  const bad: CheckRow[] = [];
  const warn: CheckRow[] = [];
  const ok: CheckRow[] = [];
  const old: OldRow[] = [];
  let formatOk = true;

  const mine = CATALOG.map(item => `${item.code}|${item.status}|${item.risk ? 1 : 0}`);
  if (diffSize(symmetric(mine, input.catalog)) === 0) {
    ok.push({ level: 'on', title: '畫面和後端的權限清單一致', detail: `程式版本 ${input.version}` });
  } else {
    bad.push({ level: 'bad', title: '畫面和後端的權限清單不同', detail: '重新整理後還是這樣，請找工程人員' });
  }

  for (const role of EDITABLE_ROLES) {
    const view = docs[role]!;
    const name = roleName(role);
    if (view.codes === null) {
      formatOk = false;
      bad.push({
        level: 'bad', title: `${name}缺少權限資料`,
        detail: role === 'user' ? '目前用程式內建的預設' : '資料庫規則會全部擋下', action: { kind: 'fill', role },
      });
    }
    if (view.disabledCodes === 'invalid') {
      formatOk = false;
      bad.push({ level: 'bad', title: `${name}的主辦賽事或搜尋會員設定壞了`, detail: '目前當成關閉，把要用的重開就會修好', action: { kind: 'role', role } });
    }
    const on = rolesOn(role, view);
    const items = itemsOf(role);
    if (view.codes !== null) warn.push(...entryRows(name, role, on, { kind: 'role', role }));
    const fixed = view.codes === null ? [] : [
      ...items.filter(item => isFixedFor(item.code, role) && !on.has(item.code)),
      ...CATALOG.filter(item => item.status === 'noEntry' && isFixedFor(item.code, role) && !noEntryIn(role, view.codes).includes(item.code)),
    ].map(item => item.code);
    if (fixed.length) {
      warn.push({ level: 'wa', title: `${name}關了仍可用`, detail: join(fixed), action: { kind: 'note', title: '關了仍可用', codes: fixed, text: FIXED_NOTE } });
    }
    const risky = role === 'admin' || role === 'user' ? [] : items.filter(item => item.risk && on.has(item.code)).map(item => item.code);
    if (risky.length) warn.push({ level: 'wa', title: `${name}開著高風險`, detail: join(risky), action: { kind: 'role', role } });
    const unknown = unknownIn(view.codes);
    if (unknown.length) {
      warn.push({
        level: 'wa', title: `${name}有 ${unknown.length} 個看不懂的項目`, detail: '不影響使用，會原樣保留',
        action: { kind: 'note', title: '看不懂的項目', text: unknown.join('、') },
      });
    }
    const last = input.log.find(entry => entry.kind === 'role' && entry.target === role);
    if (last && diffSize(diffSets(rolesOn(role, last.data.after as RoleView), on))) {
      warn.push({ level: 'wa', title: `${name}被其他地方改過`, detail: '和最後一筆紀錄不同，可能從舊站改的', action: { kind: 'role', role } });
    }
    const hidden = noEntryIn(role, view.codes);
    if (hidden.length) old.push({ target: 'role', id: role, name, codes: hidden });
  }

  for (const grant of grants) {
    const name = grant.name || '找不到的會員';
    const codes = grantOn(grant);
    if (Object.values(grant.expiry).some(ms => ms < now - OVERDUE_MS)) {
      bad.push({ level: 'bad', title: `${name}的授權到期沒收回`, detail: '自動收回可能沒在執行', action: { kind: 'grant', uid: grant.uid } });
    }
    const roleHas = grant.role ? rolesOn(grant.role, docs[grant.role]) : new Set<string>();
    const same = [...codes].filter(code => roleHas.has(code));
    if (same.length) warn.push({ level: 'wa', title: '個別授權重複了', detail: `${name}：${join(same)}`, action: { kind: 'grant', uid: grant.uid } });
    if (grant.enabled) warn.push(...entryRows(name, grant.role, new Set([...codes, ...roleHas]), { kind: 'grant', uid: grant.uid }, codes));
    if (grant.role === null && codes.size) warn.push({ level: 'wa', title: '有授權給找不到的會員', detail: `${codes.size} 項` });
    const hidden = noEntryIn('coach', grant.codes);
    if (hidden.length && canGrantTo(grant.role) && (!grant.deleting || grant.canClose)) old.push({ target: 'grant', id: grant.uid, name: `${name}（個別授權）`, codes: hidden });
  }
  if (input.grantsMore) warn.push({ level: 'wa', title: '個別授權太多，沒有全部檢查', detail: `只檢查了 ${grants.length} 位` });
  if (input.strangers.length || input.customRoles) {
    warn.push({ level: 'wa', title: '有不認得的層級', detail: '這一頁不會顯示，也不會更動' });
  }

  const fresh = CATALOG.filter(item => item.status === 'live' && isNewItem(item, now)
    && !EDITABLE_ROLES.some(role => rolesOn(role, docs[role]).has(item.code)));
  for (const item of fresh) warn.push({ level: 'wa', title: `新權限還沒設定：${item.name}`, detail: '目前只有總管能用', action: { kind: 'perm', code: item.code } });
  const unused = CATALOG.filter(item => item.status === 'unused').map(item => item.code);
  warn.push({ level: 'wa', title: `${unused.length} 項權限沒有作用`, detail: '哪裡都不會判斷', action: { kind: 'note', title: '沒有作用的權限', codes: unused } });
  if (formatOk) ok.push({ level: 'on', title: '權限資料格式正確', detail: `${EDITABLE_ROLES.length} 個層級、${grants.length} 位個別授權` });
  return { bad, warn, ok, old };
}
function symmetric(a: readonly string[], b: readonly string[]): Diff {
  const [x, y] = [new Set(a), new Set(b)];
  return { on: b.filter(i => !x.has(i)), off: a.filter(i => !y.has(i)) };
}

// ── 查權限 ──

export interface WhoRow { name: string; why: string }
export interface WhoGroup { title: string; rows: WhoRow[] }
export interface WhoReport { can: WhoGroup[]; cannot: WhoGroup[] }

/** 用畫面實際的判斷函式算出每一項，並寫出原因。grant 給 null 表示只看層級。 */
export function explain(role: string, docs: RoleDocs, grant: GrantView | null, duties: Duties | null, now: number): WhoReport {
  const view = docs[role];
  const label = roleName(role);
  const can = new Map<string, WhoRow[]>();
  const cannot = new Map<string, WhoRow[]>();
  const put = (map: Map<string, WhoRow[]>, category: string, row: WhoRow): void => { map.set(category, [...(map.get(category) ?? []), row]); };
  const check = createPermissionChecker(buildPermissionCheckerInput({
    role, uid: grant?.uid ?? 'x',
    // 缺權限資料時規則會擋下，不能套用畫面的內建預設。
    rolePermissionDocs: { [role]: { permissions: view?.codes ?? [] } },
    grantDoc: grant ? { uid: grant.uid, enabled: grant.enabled, permissions: grant.codes ?? [] } : null,
  }));
  const missing = role !== 'super_admin' && !!view && view.codes === null;
  const roleHas = new Set([...rolesOn(role, view), ...(missing && role === 'user' ? fillDefaults(view) : [])]);
  const granted = grant ? grantOn(grant) : new Set<string>();
  const known = new Set<string>();

  if (role === 'user') {
    for (const item of itemsOf('user')) {
      if (roleHas.has(item.code)) {
        put(can, item.category, { name: item.name, why: missing ? '缺少權限資料，用程式內建的預設' : item.code === USER_MEMBER_SEARCH_CODE ? '一般用戶' : '一般用戶，只限自己的' });
        known.add(item.category + item.name);
      } else put(cannot, item.category, { name: item.name, why: '一般用戶沒開' });
    }
  }
  for (const item of itemsOf('coach')) {
    const viaRole = role !== 'user' && roleHas.has(item.code);
    if (viaRole || (item.storage === 'list' && check(item.code))) {
      const until = expiryLabel(grant?.expiry[item.code], now);
      const why = role === 'super_admin' ? '總管固定擁有' : viaRole ? `層級：${label}` : `個別授權${until ? `，${until}` : ''}`;
      put(can, item.category, { name: item.name, why });
    } else if (isFixedFor(item.code, role)) {
      put(can, item.category, { name: item.name, why: '層級固定可用，按鈕已藏起' });
    } else if (!(role === 'user' && (known.has(item.category + item.name) || item.storage !== 'list'))) {
      put(cannot, item.category, { name: item.name, why: missing && !granted.has(item.code) ? `${label}缺少權限資料` : missingWhy(item, label, granted, grant) });
    }
  }
  for (const club of duties?.clubs ?? []) {
    put(can, 'club', {
      name: `「${club.name}」`, why: club.duty === '教練' ? '俱樂部教練，可替成員貼小組' : `俱樂部${club.duty}，可管理與審核入隊`,
    });
  }
  for (const title of duties?.events ?? []) put(can, 'activity', { name: `「${title}」現場簽到`, why: '活動委託人' });
  const groups = (map: Map<string, WhoRow[]>): WhoGroup[] =>
    CATEGORIES.flatMap(c => (map.has(c.id) ? [{ title: c.name, rows: map.get(c.id)! }] : []));
  return { can: groups(can), cannot: groups(cannot) };
}
/** 一般用戶缺資料時後端用的是內建預設，不是基本款。 */
const fillDefaults = (view: RoleView): string[] => fillCodes('user', { ...view, baseline: null });
function missingWhy(item: PermItem, label: string, granted: ReadonlySet<string>, grant: GrantView | null): string {
  if (granted.has(item.code)) return '個別授權已暫停';
  return grant && item.grantable ? `${label}沒開，也沒有個別授權` : `${label}沒開`;
}

// ── 紀錄 ──

const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : []);
const roleView = (role: string, value: unknown): RoleView => {
  const v = (value ?? {}) as Partial<RoleView>;
  return Array.isArray(v.codes) || v.codes === null
    ? { codes: v.codes, disabledCodes: v.disabledCodes ?? [], baseline: v.baseline ?? null, baselineDisabledCodes: v.baselineDisabledCodes ?? [] }
    : viewRoleDoc(role, null);
};
const canonical = (codes: readonly string[]): Set<string> => new Set(codes.map(code => itemOf(code)?.code ?? code));

/** 這筆紀錄開了什麼、關了什麼；舊頁面留下的個別授權紀錄也讀得懂。 */
export function entryDiff(entry: LogEntry): Diff {
  const { data } = entry;
  if (entry.kind === 'role') return { on: list(data.enabled), off: list(data.disabled) };
  return symmetric([...canonical(list(data.previousPermissions))], [...canonical(list(data.permissions))]);
}
export function entryText(entry: LogEntry): string {
  const { data } = entry;
  const diff = entryDiff(entry);
  const parts = [diffText(diff)];
  if (entry.kind === 'role') {
    if (data.baselineChanged) parts.push('更新基本款');
    if (roleView(entry.target, data.before).codes === null) parts.unshift('補上權限資料');
  } else {
    if (data.enabled !== data.previousEnabled && typeof data.previousEnabled === 'boolean') parts.push(data.enabled ? '恢復授權' : '暫停授權');
    if (data.action === 'expire') return `到期收回 ${diff.off.length === 1 ? nameOf(diff.off[0]!) : `${diff.off.length} 項`}`;
  }
  const body = parts.filter(Boolean).join('、') || (entry.kind === 'grant' ? '調整期限' : '沒有變更');
  return data.restoredFrom ? `還原：${body}` : body;
}

export interface Restore { diff: Diff; baseline: boolean; notes: string[]; setEnabled?: boolean }
/** 回到這筆紀錄之前的內容；不能還原時回 null。 */
export function planRestoreRole(entry: LogEntry, current: RoleView): Restore | null {
  const before = roleView(entry.target, entry.data.before);
  if (before.codes === null) return null;
  const notes: string[] = [];
  const had = new Set(noEntryIn(entry.target, before.codes));
  noEntryIn(entry.target, current.codes).forEach(code => had.delete(code));
  if (had.size) notes.push(`${had.size} 項舊功能不能重開`);
  const baseline = entry.data.baselineChanged === true
    && (symmetricSize(before.baseline, current.baseline) > 0 || symmetricSize(before.baselineDisabledCodes, current.baselineDisabledCodes) > 0);
  if (baseline) notes.push('基本款也會一起還原');
  return { diff: diffSets(rolesOn(entry.target, current), rolesOn(entry.target, before)), baseline, notes };
}
const symmetricSize = (a: string[] | null, b: string[] | null): number =>
  (a === null || b === null ? Number(a !== b) : diffSize(symmetric(a, b)));

export function planRestoreGrant(entry: LogEntry, current: GrantView, now: number): Restore | null {
  const { data } = entry;
  const changed = entryDiff(entry);
  const enabledChanged = typeof data.previousEnabled === 'boolean' && data.enabled !== data.previousEnabled;
  if (data.action === 'expire' || !Array.isArray(data.previousPermissions) || (!diffSize(changed) && !enabledChanged)) return null;
  const before = canonical(list(data.previousPermissions));
  const had = canonical(current.codes ?? []);
  const expiry = data.previousExpiry as Record<string, number> | undefined;
  const wanted = GRANT_ITEMS.map(item => item.code).filter(code => before.has(code) && !had.has(code));
  const gone = expiry ? wanted.filter(code => code in expiry && expiry[code]! <= now) : [];
  const notes: string[] = [];
  if (!expiry && wanted.length) notes.push('舊頁面的紀錄沒有期限，只能收回');
  if (gone.length) notes.push(`${gone.length} 項已經到期，不會帶回`);
  const old = [...before].filter(code => !had.has(code) && itemOf(code)?.status !== 'live');
  if (old.length) notes.push(`${old.length} 項舊功能不能重開`);
  const kept = expiry ? [...before].filter(code => had.has(code) && expiry[code] !== current.expiry[code]) : [];
  if (kept.length) notes.push(`${kept.length} 項的期限不會還原，維持現在的`);
  const on = expiry ? wanted.filter(code => !gone.includes(code)) : [];
  if (on.some(code => code in (expiry ?? {}))) notes.push('沒到期的照原本期限');
  return {
    diff: { on, off: CATALOG.filter(item => item.scope === 'role' && had.has(item.code) && !before.has(item.code)).map(item => item.code) },
    baseline: false, notes,
    ...(typeof data.previousEnabled === 'boolean' && data.previousEnabled !== current.enabled ? { setEnabled: data.previousEnabled } : {}),
  };
}
