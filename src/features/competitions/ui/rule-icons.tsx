// 賽事規則與資訊卡的前置圖示（站長 12-03 重新設計）：24 格線性、currentColor，筆畫寬沿用 .cps-ico（2）。
// 尺寸用屬性給（預設 18），不另寫樣式。
import type { JSX } from 'preact';

function Ico({ size = 18, children }: { size?: number; children: JSX.Element | JSX.Element[] }): JSX.Element {
  return <svg class="cps-ico" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
}

/** 隊數：盾牌 */
export function ShieldIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M12 3l7 3v5c0 4.6-3 8.3-7 10-4-1.7-7-5.4-7-10V6z" /></Ico>;
}

/** 名單人數：人＋清單 */
export function RosterIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><circle cx="8" cy="8" r="3" /><path d="M2.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6" /><path d="M15 7h6M15 11h6M17 15h4" /></Ico>;
}

/** 年齡限制：蛋糕 */
export function CakeIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M4 20V13a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7M3 20h18" /><path d="M4 15.5c1.3 1 2.7 1 4 0s2.7-1 4 0 2.7 1 4 0 2.7-1 4 0" /><path d="M12 11V8M12 5.5v-.01" /></Ico>;
}

/** 球員真名：證件 */
export function IdCardIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 15.5c.5-1.3 1.6-2 3-2s2.5.7 3 2M15 10h3M15 13.5h3" /></Ico>;
}

/** 中午休息：杯子 */
export function CupIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M4 10h12v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" /><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5v3M12 3.5v3" /></Ico>;
}

/** 積分：獎盃 */
export function TrophyIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M8 4h8v5a4 4 0 0 1-8 0z" /><path d="M8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8.5 20h7M10 17h4v3h-4z" /></Ico>;
}

/** 同分排序：由高到低的長條 */
export function RankIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M4 6h16M4 12h11M4 18h6" /></Ico>;
}

/** 棄權：白旗 */
export function FlagIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M5 21V4M5 4h12l-2.5 4.5L17 13H5" /></Ico>;
}

/** 主辦：人 */
export function HostIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></Ico>;
}

/** 報名期間：日曆＋勾 */
export function RegIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4M9 15l2 2 4-4" /></Ico>;
}

/** 比賽期間：哨子 */
export function WhistleIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><circle cx="9" cy="14" r="5" /><path d="M12 10l3-3h6v4h-5l-2 2" /><path d="M4 6l2 2M8 4v2" /></Ico>;
}

/** 場地：地圖點 */
export function MapPinIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></Ico>;
}

/** 開到外部（地圖）：右上箭頭 */
export function OutIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M8 16L17 7M9 7h8v8" /></Ico>;
}

/** 是：勾 */
export function YesIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><path d="M5 12.5l4.5 4.5L19 7.5" /></Ico>;
}

/** 否：圓圈斜線 */
export function NoIcon({ size }: { size?: number }): JSX.Element {
  return <Ico size={size}><circle cx="12" cy="12" r="8" /><path d="M6.5 17.5l11-11" /></Ico>;
}
