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
  /** 俱樂部職位那顆：整列底色跟它（站長 12-10）。 */
  club?: true;
}

/**
 * 站長 12-10：賽事職務排第一（各有專屬色）→ 這一隊所屬俱樂部的職位（主席紫、經理藍、教練琥珀；整列底色以它為主）→ 場主。
 * 站上的主席／經理／教練可能是別隊的職位，不顯示；管理員以上不在球員名單顯示。
 */
export function staffLabels(
  row: { role?: string | null; cpRoles?: readonly string[] | null; clubRole?: string | null },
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
  const club = row.clubRole === 'captain' ? 'captain' : row.clubRole === 'leader' ? 'team_leader' : row.clubRole === 'coach' ? 'coach' : null;
  if (club) out.push({ key: club, text: tr(`ui.userTag.role.${club}`), club: true });
  if (rosterRoleOf(row.role) === 'venue_owner') out.push({ key: 'venue_owner', text: tr('ui.userTag.role.venue_owner') });
  return out;
}
