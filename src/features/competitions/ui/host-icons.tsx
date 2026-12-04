// 站長 11-30 第 2 項：主辦專用卡每列、公告、參賽隊伍、全部賽程的前置圖示（18px 線性，同 shell.tsx 的 .cps-ico 畫法）。
import type { JSX } from 'preact';

function Ico({ children }: { children: JSX.Element | JSX.Element[] }): JSX.Element {
  return <svg class="cps-ico d2-ico" viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
}

/** 報隊管理：板夾＋勾 */
export function EntriesIcon(): JSX.Element {
  return <Ico><path d="M9 4h6v3H9zM9 5.5H6.5A1.5 1.5 0 0 0 5 7v12.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V7a1.5 1.5 0 0 0-1.5-1.5H15" /><path d="M9 14l2 2 4-4" /></Ico>;
}

/** 排賽程：日曆＋加號 */
export function ScheduleAddIcon(): JSX.Element {
  return <Ico><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5" /></Ico>;
}

/** 賽程管理：清單 */
export function MatchListIcon(): JSX.Element {
  return <Ico><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></Ico>;
}

/** 指派記分員：人＋勾 */
export function StaffIcon(): JSX.Element {
  return <Ico><circle cx="9.5" cy="8" r="3.5" /><path d="M3 20c.8-3.4 3.4-5 6.5-5s5.7 1.6 6.5 5" /><path d="M16 11l2 2 4-4" /></Ico>;
}

/** 編輯賽事：鉛筆 */
export function EditIcon(): JSX.Element {
  return <Ico><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" /></Ico>;
}

/** 延期或取消賽事：時鐘 */
export function ClockIcon(): JSX.Element {
  return <Ico><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Ico>;
}

/** 公告：大聲公 */
export function MegaphoneIcon(): JSX.Element {
  return <Ico><path d="M3 10.5v3a1 1 0 0 0 1 1h2.5L15 19V5L6.5 9.5H4a1 1 0 0 0-1 1z" /><path d="M18.5 8.5a5 5 0 0 1 0 7" /><path d="M6.5 14.5l1.5 5h2.5" /></Ico>;
}

/** 參賽隊伍：兩人 */
export function TeamsIcon(): JSX.Element {
  return <Ico><circle cx="9" cy="8" r="3.3" /><path d="M2.5 20c0-3.4 2.9-5.8 6.5-5.8s6.5 2.4 6.5 5.8" /><circle cx="17" cy="8.5" r="2.7" /><path d="M21.5 19.5c0-2.8-1.8-4.8-4.5-5" /></Ico>;
}

/** 全部賽程：日曆 */
export function CalendarIcon(): JSX.Element {
  return <Ico><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></Ico>;
}
