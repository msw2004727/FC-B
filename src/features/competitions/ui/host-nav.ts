// 主辦入口的固定順序（cp-host 第 2 批，整合稿 §4.1／§4.3）：詳情頁主辦卡與報隊管理頁「主辦 ▾」共用同一份順序。
// 依賽事生命週期：編輯賽事（子列：賽事規則）→ 報隊管理 → 排賽程 → 指派工作人員 →〔比賽日〕賽程管理。
// 可見條件照各入口原本的判斷：編輯賽事看 canEditCompetition、報隊管理看 canManageCompetition，其餘看 canHostOrCo。

export type HostNavKey = 'edit' | 'rules' | 'manage' | 'schedule' | 'staff' | 'matches';

export interface HostNavItem {
  key: HostNavKey;
  /** 字典 key（標題） */
  label: string;
  path: string;
}

const ORDER: readonly [HostNavKey, string][] = [
  ['edit', 'editTitle'],
  ['rules', 'cpRulesTitle'],
  ['manage', 'manageLink'],
  ['schedule', 'hostSchedTitle'],
  ['staff', 'assignScorer'],
  ['matches', 'hostListTitle'],
];

export function hostNavItems(cid: string, access: { edit: boolean; manage: boolean; ops: boolean }): HostNavItem[] {
  return ORDER
    .filter(([key]) => (key === 'edit' ? access.edit : key === 'manage' ? access.manage : access.ops))
    .map(([key, label]) => ({
      key,
      label,
      path: key === 'edit' ? `/competitions/new?edit=${cid}` : `/competitions/${cid}/${key}`,
    }));
}
