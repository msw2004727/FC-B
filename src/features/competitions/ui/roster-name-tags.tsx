// 賽事名單名字標籤（站長 11-27 選 B：一顆斜方標籤，改過暱稱時第二段接原始暱稱）。底色依身分快照，不可點。
import type { JSX } from 'preact';
import { userCapsuleRoleClass } from '@/ui/UserTag';
import type { UserRole } from '@/ui/Avatar';
import { rosterNameParts, rosterRoleOf } from '../data/names';

export function RosterNameTags({ row, class: extra = '' }: {
  row: { displayName: string; nickname?: string | null; originalName?: string | null; role?: string | null; clubRole?: string | null };
  class?: string;
}): JSX.Element {
  const n = rosterNameParts(row);
  // 名字卡底色跟職位標籤同一套規則（站長 12-10）：有俱樂部職位用它的專屬色（主席紫、經理藍、教練橘）；
  // 沒有時只有場主上色。站上的主席／經理／教練（可能是別隊的）與管理員以上照標籤規則不上色。
  const club = row.clubRole === 'captain' ? 'captain' : row.clubRole === 'leader' ? 'team_leader' : row.clubRole === 'coach' ? 'coach' : null;
  const role = (club ?? (rosterRoleOf(row.role) === 'venue_owner' ? 'venue_owner' : 'user')) as UserRole;
  return (
    <span class={`user-capsule ${userCapsuleRoleClass(role)} cpn-tag ${extra}`.trim()} data-roster-name>
      <span class="cpn-straight">{n.main}{n.orig ? <span class="cpn-seg">{n.orig}</span> : null}</span>
    </span>
  );
}
