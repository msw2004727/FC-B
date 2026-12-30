// 側邊抽屜選單設定、角色資訊與權限判斷（M-002～M-008、M-014～M-015）。
// 角色表與 canAccessDrawerItem 對齊 A。DRAWER_MENUS 的順序與分卡是 B 刻意不同
//（DRAWER-GLASS 2026-11-16，見 memory project_b_intentional_diffs_from_a）：
// 權限由低到高，管理員與總管各自一張卡，不再照 A 的分隔線穿插。

import type { RouteAccessContext } from '@/core/feature-types';
import { drawerByRolePermission, drawerCpManage, drawerOwnActivityManage, drawerSuperOrPermission, drawerTeamManage } from '@/core/drawer-access';

export interface RoleInfo {
  readonly level: number;
  readonly label: string;
  readonly color: string;
  readonly custom?: boolean;
}

export interface CustomRoleInput {
  readonly key: string;
  readonly label?: string;
  readonly color?: string;
  readonly afterRole?: string;
}

export const BUILTIN_ROLE_KEYS = [
  'user',
  'coach',
  'captain',
  'venue_owner',
  'admin',
  'super_admin',
] as const;

export const BASE_ROLES: Readonly<Record<string, RoleInfo>> = {
  user:        { level: 0, label: '一般用戶', color: '#6b7280' },
  coach:       { level: 1, label: '教練',     color: '#0d9488' },
  captain:     { level: 2, label: '主席',     color: '#7c3aed' },
  venue_owner: { level: 3, label: '場主',     color: '#d97706' },
  admin:       { level: 4, label: '管理員',   color: '#2563eb' },
  super_admin: { level: 5, label: '總管',     color: '#dc2626' },
};

export const BASE_ROLE_LEVEL_MAP: Readonly<Record<string, number>> = {
  user: 0,
  coach: 1,
  captain: 2,
  venue_owner: 3,
  admin: 4,
  super_admin: 5,
};

function normalizeCustomRoles(customRoles?: readonly CustomRoleInput[] | null): CustomRoleInput[] {
  if (!Array.isArray(customRoles)) return [];
  return customRoles
    .filter((r): r is CustomRoleInput => Boolean(r && typeof r.key === 'string' && r.key.trim()))
    .map((r) => ({
      key: r.key.trim(),
      label: r.label || r.key.trim(),
      color: r.color || '#6366f1',
      afterRole: r.afterRole || 'captain',
    }));
}

export function getRuntimeRoleSequence(customRoles?: readonly CustomRoleInput[] | null): string[] {
  const normalized = normalizeCustomRoles(customRoles);
  const children = new Map<string, CustomRoleInput[]>();

  for (const role of normalized) {
    const parent = role.afterRole || 'captain';
    const list = children.get(parent) ?? [];
    list.push(role);
    children.set(parent, list);
  }

  const result: string[] = [];
  const visited = new Set<string>();

  const appendRole = (roleKey: string): void => {
    result.push(roleKey);
    const childRoles = children.get(roleKey) ?? [];
    for (const child of childRoles) {
      if (visited.has(child.key)) continue;
      visited.add(child.key);
      appendRole(child.key);
    }
  };

  for (const key of BUILTIN_ROLE_KEYS) appendRole(key);

  for (const role of normalized) {
    if (visited.has(role.key)) continue;
    visited.add(role.key);
    result.push(role.key);
  }

  return result;
}

export function buildRuntimeRoleLevelMap(customRoles?: readonly CustomRoleInput[] | null): Record<string, number> {
  const levels: Record<string, number> = { ...BASE_ROLE_LEVEL_MAP };
  const sequence = getRuntimeRoleSequence(customRoles);

  for (let i = 0; i < BUILTIN_ROLE_KEYS.length - 1; i += 1) {
    const startKey = BUILTIN_ROLE_KEYS[i]!;
    const endKey = BUILTIN_ROLE_KEYS[i + 1]!;
    const startIndex = sequence.indexOf(startKey);
    const endIndex = sequence.indexOf(endKey);
    if (startIndex < 0 || endIndex < 0 || endIndex <= startIndex + 1) continue;

    const between = sequence.slice(startIndex + 1, endIndex);
    const startLv = BASE_ROLE_LEVEL_MAP[startKey] ?? 0;
    const endLv = BASE_ROLE_LEVEL_MAP[endKey] ?? 0;
    const step = (endLv - startLv) / (between.length + 1);
    between.forEach((roleKey, index) => {
      levels[roleKey] = startLv + step * (index + 1);
    });
  }

  const superAdminIndex = sequence.indexOf('super_admin');
  if (superAdminIndex >= 0 && superAdminIndex < sequence.length - 1) {
    const deferredRoles = sequence.slice(superAdminIndex + 1);
    const adminLv = BASE_ROLE_LEVEL_MAP.admin ?? 4;
    const superLv = BASE_ROLE_LEVEL_MAP.super_admin ?? 5;
    const step = (superLv - adminLv) / (deferredRoles.length + 1);
    deferredRoles.forEach((roleKey, index) => {
      levels[roleKey] = adminLv + step * (index + 1);
    });
  }

  return levels;
}

export function getRuntimeRoleLevel(
  roleKey: string | null | undefined,
  customRoles?: readonly CustomRoleInput[] | null,
): number {
  if (!roleKey || roleKey === 'guest') return 0;
  const levels = buildRuntimeRoleLevelMap(customRoles);
  return levels[roleKey] ?? 0;
}

/** 照 A `getRuntimeRoleInfo` 與 `_getEffectiveRoleInfo` 解析角色標籤與顏色。 */
export function resolveDrawerRoleInfo(
  roleKey: string | null | undefined,
  signedIn: boolean,
  customRoles?: readonly CustomRoleInput[] | null,
  loginPending = false,
): RoleInfo {
  if (!signedIn) {
    return {
      level: 0,
      label: loginPending ? '確認中' : '未登入',
      color: '#6b7280',
    };
  }
  const key = roleKey && roleKey !== 'guest' ? roleKey : 'user';
  if (Object.prototype.hasOwnProperty.call(BASE_ROLES, key)) {
    return BASE_ROLES[key]!;
  }
  const custom = normalizeCustomRoles(customRoles).find((r) => r.key === key);
  if (custom) {
    return {
      level: getRuntimeRoleLevel(key, customRoles),
      label: custom.label || custom.key,
      color: custom.color || '#6366f1',
      custom: true,
    };
  }
  return BASE_ROLES.user!;
}

export type DrawerActionType = 'coming-soon' | 'manual' | 'share' | 'apply-role';

export interface DrawerMenuEntry {
  readonly divider?: boolean;
  readonly sectionLabel?: string;
  readonly icon?: string;
  readonly label?: string;
  readonly i18nKey?: string;
  readonly page?: string;
  /** B 已開放並可導向的路由；null 表示 B 尚未開放該頁（點擊提示「此功能尚未開放，請先使用舊版」）。 */
  readonly routePath?: string | null;
  readonly action?: DrawerActionType;
  readonly minRole?: string;
  readonly permissionCode?: string;
  readonly locked?: boolean;
  readonly highlight?: 'red' | 'yellow';
}

/**
 * B 的抽屜順序（DRAWER-GLASS，站長 2026-11-16）：權限由低到高，不再照 A 把黑名單插在總管項目中間。
 * ①所有人 ②教練／主席 ③管理員（含黑名單）④總管。誰看得到仍只看 canAccessDrawerItem。
 * routePath 對照 `b_routes-summary.txt`（B 已註冊的後台／管理路由）：
 * - page-my-activities → /my-activities
 * - page-admin-dashboard → /admin/ops
 * - page-admin-usage → /admin/usage
 * - page-admin-ads → /admin/ads
 * - page-admin-roles → /admin/roles
 * - page-admin-logs → /admin/logs
 * - page-admin-repair → /admin/repair
 * - page-team-manage → /team-manage
 * - page-admin-notif → /admin/notif（2026-11-09 站長核可簡化版）
 * 公告 B 尚未有對應管理路由，設為 null。站內信管理（/admin/messages）、無效資料查詢（/admin/inactive）由 Wave 1 各卡實作（2026-11-02）。
 */
// SEO 儀表板、佈景主題、手動／自動 EXP 管理、成就/徽章管理、二手商品區／管理、小遊戲管理：站長 2026-11-02 決定新站不做或移除，不放入抽屜（A 原有入口不照搬）。
// 賽事管理：原本同列「新站不做」，站長 2026-11-30 第 6 項改為要做（照活動管理），放在活動管理下面。
export const DRAWER_MENUS: readonly DrawerMenuEntry[] = [
  { icon: '', label: '個人數據', i18nKey: 'drawer.personalData', page: 'page-personal-dashboard', routePath: '/me/dashboard', minRole: 'user', locked: true },
  { icon: '', label: '排行榜', i18nKey: 'drawer.leaderboard', action: 'coming-soon', minRole: 'user', locked: true },
  { icon: '', label: '使用手冊', i18nKey: 'drawer.manual', action: 'manual', minRole: 'user' },
  { icon: '', label: '分享網頁', i18nKey: 'drawer.share', action: 'share', minRole: 'user' },
  { icon: '', label: '申請（俱樂部/場主/教練）', i18nKey: 'drawer.applyRole', action: 'apply-role', minRole: 'user' },
  { icon: '', label: '活動管理', i18nKey: 'drawer.activityManage', page: 'page-my-activities', routePath: '/my-activities', minRole: 'coach', permissionCode: 'activity.manage.entry' },
  { icon: '', label: '賽事管理', i18nKey: 'drawer.cpManage', page: 'page-cp-manage', routePath: '/competitions/manage', minRole: 'coach' },
  { icon: '', label: '俱樂部管理', i18nKey: 'drawer.teamManage', page: 'page-team-manage', routePath: '/team-manage', minRole: 'captain', permissionCode: 'team.manage.entry' },
  { sectionLabel: '後台管理', i18nKey: 'drawer.backendManage', minRole: 'admin' },
  { icon: '', label: '用戶管理', i18nKey: 'admin.userManage', page: 'page-admin-users', routePath: '/admin/users', minRole: 'admin', permissionCode: 'admin.users.entry' },
  { icon: '', label: '首頁管理', i18nKey: 'admin.adManage', page: 'page-admin-banners', routePath: '/admin/banners', minRole: 'admin', permissionCode: 'admin.banners.entry' },
  { icon: '', label: '站內信管理', i18nKey: 'admin.messageManage', page: 'page-admin-messages', routePath: '/admin/messages', minRole: 'admin', permissionCode: 'admin.messages.entry' },
  { icon: '', label: '檢舉處理', page: 'page-admin-reports', routePath: '/admin/reports', minRole: 'admin', permissionCode: 'admin.reports.entry' },
  { icon: '', label: '黑名單管理', i18nKey: 'admin.repair', page: 'page-admin-repair', routePath: '/admin/repair', minRole: 'admin', permissionCode: 'admin.repair.entry', highlight: 'red' },
  { icon: '', label: '數據儀表板', i18nKey: 'admin.dashboard', page: 'page-admin-dashboard', routePath: '/admin/ops', minRole: 'super_admin', permissionCode: 'admin.dashboard.entry' },
  { icon: '', label: '使用分析', i18nKey: 'admin.usage', page: 'page-admin-usage', routePath: '/admin/usage', minRole: 'super_admin', permissionCode: 'admin.usage.entry' },
  { icon: '', label: '廣告成效', page: 'page-admin-ads', routePath: '/admin/ads', minRole: 'super_admin', permissionCode: 'admin.ads.entry' },
  { icon: '', label: '推播通知設定', i18nKey: 'admin.notifSettings', page: 'page-admin-notif', routePath: '/admin/notif', minRole: 'super_admin', permissionCode: 'admin.notif.entry' },
  { icon: '', label: '站台顯示設定', i18nKey: 'admin.announcements', page: 'page-admin-announcements', routePath: '/admin/announcements', minRole: 'super_admin', permissionCode: 'admin.announcements.entry' },
  { icon: '', label: '權限管理', i18nKey: 'admin.roles', page: 'page-admin-roles', routePath: '/admin/roles', minRole: 'super_admin' },
  { icon: '', label: '日誌中心', i18nKey: 'admin.logs', page: 'page-admin-logs', routePath: '/admin/logs', minRole: 'super_admin', permissionCode: 'admin.logs.entry' },
  { icon: '', label: '無效資料查詢', i18nKey: 'admin.inactive', page: 'page-admin-inactive', routePath: '/admin/inactive', minRole: 'super_admin', permissionCode: 'admin.inactive.entry' },
];

export type DrawerItemStatus = 'done' | 'closed' | 'wip';

/**
 * 已註冊路由、但頁面仍是 PlaceholderPage（點開只看到「此功能即將推出」）的抽屜入口。
 * 與 src/features 下實際使用 PlaceholderPage 的路由由 drawer-menu.test.ts 對帳：頁面做好或新增佔位時測試會提醒同步。
 */
export const DRAWER_PLACEHOLDER_ROUTES: readonly string[] = [];

/**
 * 內測站抽屜的功能進度標記（站長 2026-11-02 指定；同日修正：有路由不等於做完）：
 * - closed：鎖定或 coming-soon，點了只會提示「功能尚未開放」
 * - wip：B 尚未有對應路由，或路由仍是佔位頁
 *   （使用手冊原本因 B 沒有 /manual.html 標 wip；W1C-M 2026-11-02 補上 public/manual.html 後改回 done，測試仍檢查檔案存在）
 * - done：其餘都點得進去且有實際內容
 */
export function drawerItemStatus(entry: DrawerMenuEntry): DrawerItemStatus {
  if (entry.locked || entry.action === 'coming-soon') return 'closed';
  if (entry.action) return 'done';
  if (!entry.routePath || DRAWER_PLACEHOLDER_ROUTES.includes(entry.routePath)) return 'wip';
  return 'done';
}

function effectiveAccess(access?: RouteAccessContext | null): RouteAccessContext {
  if (access) return access;
  return {
    uid: null,
    role: 'user',
    roleLevel: 0,
    capabilities: [],
    hasPermission: () => false,
  };
}

/**
 * 照 A `js/modules/role.js#_canAccessDrawerItem`：
 * - divider / sectionLabel 回傳 true（實際是否畫出由 buildDrawerRenderNodes 依前後有無可見項目決定）
 * - page === 'page-my-activities' 走 `_canAccessOwnActivityManageEntry`（drawerOwnActivityManage）
 * - 有 permissionCode 時只看 `hasPermission(item.permissionCode)`
 * - 否則比對 `roleLevel >= ROLE_LEVEL_MAP[item.minRole || 'user']`
 */
export function canAccessDrawerItem(
  item: DrawerMenuEntry | null | undefined,
  access?: RouteAccessContext | null,
  customRoles?: readonly CustomRoleInput[] | null,
): boolean {
  if (!item || item.divider || item.sectionLabel) return true;
  const ctx = effectiveAccess(access);

  if (item.page === 'page-my-activities') {
    return drawerOwnActivityManage(ctx);
  }

  if (item.page === 'page-cp-manage') {
    return drawerCpManage(ctx);
  }

  if (item.page === 'page-team-manage') {
    // C1：自建俱樂部的一般用戶擁有者也要看得到（條件與建俱樂部的 user capability 一致）。
    return drawerTeamManage(ctx);
  }

  if (item.page === 'page-admin-repair') {
    // 入口條件與頁面門檻一致（角色層級持碼＋入口碼）；permissionCode 欄位不決定此項是否顯示。
    return drawerByRolePermission('admin.repair.event_blocklist')(ctx) && ctx.hasPermission('admin.repair.entry');
  }

  if (item.page === 'page-admin-reports') {
    // 檢舉處理：與 Functions listReports 同一判斷（super_admin 一律可進；該碼不在前端 super_admin 的全碼清單）。
    return drawerSuperOrPermission('admin.reports.entry')(ctx);
  }

  if (item.permissionCode) {
    return ctx.hasPermission(item.permissionCode);
  }

  const levelMap = buildRuntimeRoleLevelMap(customRoles);
  const roleKey = ctx.role && ctx.role !== 'guest' ? ctx.role : 'user';
  const roleLevel = Number.isFinite(ctx.roleLevel) && ctx.roleLevel >= 0
    ? ctx.roleLevel
    : (levelMap[roleKey] ?? 0);
  const minLevel = levelMap[item.minRole || 'user'] ?? 0;
  return roleLevel >= minLevel;
}

/** 照 A `renderDrawerMenu` 計算權限底色 class。 */
export function getDrawerItemBgClass(
  item: DrawerMenuEntry,
  customRoles?: readonly CustomRoleInput[] | null,
): '' | 'drawer-role-admin' | 'drawer-role-super' | 'drawer-role-yellow' {
  if (item.highlight === 'yellow') return 'drawer-role-yellow';
  if (item.highlight === 'red') return 'drawer-role-super';
  const levelMap = buildRuntimeRoleLevelMap(customRoles);
  const minLevel = levelMap[item.minRole || 'user'] ?? 0;
  if (minLevel >= 5) return 'drawer-role-super';
  if (minLevel >= 4) return 'drawer-role-admin';
  return '';
}

export type DrawerGroupTone = 'user' | 'staff' | 'admin' | 'super';

export interface DrawerRenderItem {
  readonly key: string;
  readonly entry: DrawerMenuEntry;
  readonly label: string;
  readonly i18nKey?: string;
  readonly bgClass: '' | 'drawer-role-admin' | 'drawer-role-super' | 'drawer-role-yellow';
  readonly locked: boolean;
}

export type DrawerRenderNode =
  | {
      readonly kind: 'group';
      readonly key: string;
      readonly tone: DrawerGroupTone;
      readonly items: readonly DrawerRenderItem[];
    }
  | { readonly kind: 'section'; readonly key: string; readonly label: string; readonly i18nKey?: string };

/** 分卡只看 minRole 等級（黑名單 minRole 是 admin，所以在管理員卡；highlight 不決定分卡）。 */
function drawerGroupTone(
  item: DrawerMenuEntry,
  levelMap: Readonly<Record<string, number>>,
): DrawerGroupTone {
  const minLevel = levelMap[item.minRole || 'user'] ?? 0;
  if (minLevel >= 5) return 'super';
  if (minLevel >= 4) return 'admin';
  if (minLevel >= 1) return 'staff';
  return 'user';
}

/**
 * 可見項目收成四張卡（一般 → 教練／主席 → 管理員 → 總管）。
 * 空卡不畫。分隔線與舊的 auto-divider 不再產出。
 * 「後台管理」只在管理員卡或總管卡至少一張有項目時畫一次，放在這兩張卡前面。
 */
export function buildDrawerRenderNodes(
  access?: RouteAccessContext | null,
  menus: readonly DrawerMenuEntry[] = DRAWER_MENUS,
  customRoles?: readonly CustomRoleInput[] | null,
): DrawerRenderNode[] {
  const levelMap = buildRuntimeRoleLevelMap(customRoles);
  const buckets: Record<DrawerGroupTone, DrawerRenderItem[]> = {
    user: [],
    staff: [],
    admin: [],
    super: [],
  };
  let section: { label: string; i18nKey?: string } | null = null;

  for (let index = 0; index < menus.length; index += 1) {
    const item = menus[index]!;
    if (item.divider) continue;
    if (item.sectionLabel) {
      section = { label: item.sectionLabel, i18nKey: item.i18nKey };
      continue;
    }
    if (!canAccessDrawerItem(item, access, customRoles)) continue;
    const tone = drawerGroupTone(item, levelMap);
    buckets[tone].push({
      key: item.page || item.action || `item-${index}`,
      entry: item,
      label: item.label || '',
      i18nKey: item.i18nKey,
      bgClass: getDrawerItemBgClass(item, customRoles),
      locked: Boolean(item.locked),
    });
  }

  const nodes: DrawerRenderNode[] = [];
  const order: readonly DrawerGroupTone[] = ['user', 'staff', 'admin', 'super'];
  let sectionEmitted = false;
  for (const tone of order) {
    const items = buckets[tone];
    if (items.length === 0) continue;
    if ((tone === 'admin' || tone === 'super') && !sectionEmitted && section) {
      nodes.push({
        kind: 'section',
        key: 'sec-backend',
        label: section.label,
        i18nKey: section.i18nKey,
      });
      sectionEmitted = true;
    }
    nodes.push({ kind: 'group', key: `group-${tone}`, tone, items });
  }
  return nodes;
}

// 實作搬到 mini-app-share-url.ts（登入提示框單獨引用，不帶整份選單設定進首頁主程式）。
export { getMiniAppShareUrl } from './mini-app-share-url';
