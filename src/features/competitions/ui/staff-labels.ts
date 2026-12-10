// 賽事名單職員身份（站長 12-09 選方案 B）：站上層級快照 role → 整列色系 key＋職稱標籤。
// 職稱用全域字典 ui.userTag.role（七語已齊，tr 由元件的 useT 傳入，切語系會重繪）；不從 UserTag.tsx 新增匯出，首頁入口不變。
// 第二階段加賽事職務（站長 12-09「賽事職務優先、全部顯示」；顧問 §3.1550）。
import type { t as translate } from '@/i18n/i18n';
import { CP_ROSTER_ROLES } from '../data/types';
import { rosterRoleOf } from '../data/names';

export interface StaffLabel {
  /** 色系 key，對應 competitions.css 的 .crs-<key>。 */
  key: string;
  text: string;
}

/** 一般用戶沒有標籤；其餘照快照身分給一個（站上層級一人只有一個）。隱身管理員由伺服器寫快照時就寫成 user（functions-cp main-profile.ts rosterRoleOf），公開名單沒有 stealth 欄。 */
export function staffLabels(
  row: { role?: string | null; cpRoles?: readonly string[] | null },
  tr: typeof translate,
  ct: (key: string) => string,
): StaffLabel[] {
  const out: StaffLabel[] = [];
  for (const r of CP_ROSTER_ROLES) {
    if (!row.cpRoles?.includes(r)) continue;
    const text = r === 'host' ? ct('host')
      : r === 'coHost' ? ct('roleCoHost')
        : r === 'referee' ? ct('roleReferee')
          : ct('roleScorer');
    out.push({ key: r, text });
  }
  const role = rosterRoleOf(row.role);
  if (role !== 'user') out.push({ key: role, text: tr(`ui.userTag.role.${role}`) });
  return out;
}
