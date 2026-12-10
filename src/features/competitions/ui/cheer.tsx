// 參賽隊伍「支持」（站長 12-10）：列右側一顆支持鈕＋支持%，背景依支持% 由右往左露出俱樂部徽章（100% 時列寬 2/3）。
// 每個登入帳號每隊可支持一次、不能取消或改；票數存在 competitions/{cid}/cheer/count（n.{enId}）。
// 支持% ＝ 該隊票數 ÷ 同組別已核准各隊票數加總（站長 12-10 按鈕作答「同組別的加總」）。徽章風格比照俱樂部列表卡片。

import type { JSX } from 'preact';
import { crestIndex } from '../data/present';
import type { EntryDoc } from '../data/types';
import { isInlinePngCrest, isProjectStorageDownloadUrl } from './TeamCrest';

export type CheerState = 'off' | 'on' | 'anon';

export type CheerCounts = Readonly<Record<string, number>>;

export function cheerPct(entry: EntryDoc, entries: readonly EntryDoc[], counts: CheerCounts): number {
  const total = entries
    .filter((row) => row.status === 'approved' && row.dvId === entry.dvId)
    .reduce((sum, row) => sum + (counts[row.id] ?? 0), 0);
  return total > 0 ? Math.round(((counts[entry.id] ?? 0) / total) * 100) : 0;
}

/** 背景徽章：露出寬度跟支持% 成正比（100% 時列寬 2/3、50% 時 1/3），由右往左漸層變淡；0% 不畫；沒有隊徽用隊徽底色。 */
export function CheerBg({ entry, pct }: { entry: EntryDoc; pct: number }): JSX.Element | null {
  if (pct <= 0) return null;
  const logo = entry.teamLogo && (isInlinePngCrest(entry.teamLogo) || isProjectStorageDownloadUrl(entry.teamLogo)) ? entry.teamLogo.trim() : null;
  // 背景元素是列寬 2/3 再往右多 14px（斜切後右上角才不會空一塊）；露出寬度＝2/3 列寬 × 支持%，從列的右緣量起。
  // 左緣漸層只佔一小段（最多 2/3 列寬的 8%），低支持度也看得到實的徽章。
  const p = Math.min(100, pct) / 100;
  const at = (k: number) => `calc((100% - 14px) * ${Math.round(k * 1000) / 1000})`;
  const mask = `linear-gradient(90deg,transparent ${at(1 - p)},#000 ${at(1 - p + Math.min(p * 0.4, 0.08))})`;
  const fill = logo ? `background-image:url("${logo.replace(/["\\]/g, encodeURIComponent)}")` : `background:var(--crest-${crestIndex(entry.teamId)})`;
  return <span class="cpc-bg" aria-hidden="true" style={`${BG_BASE};${fill};-webkit-mask-image:${mask};mask-image:${mask}`} />;
}

// 固定樣式寫行內，不佔賽事 CSS 預算（深淺色透明度與版面那幾條在 competitions.css）。
const BG_BASE = 'position:absolute;top:0;right:-14px;bottom:0;width:calc(66.667% + 14px);background-size:cover;background-position:center;transform:skewX(-12deg);transform-origin:bottom;pointer-events:none';
const BTN: Record<CheerState, string> = {
  off: 'border:1px solid var(--d2-line-strong);background:none;color:var(--d2-text-2)',
  on: 'border:1px solid transparent;background:#f43f5e;color:#fff',
  anon: 'border:1px solid transparent;background:none;color:var(--d2-text-2)',
};
// 按鈕本身是透明的 44px 高點擊區（顧問 §3.1588：點擊範圍 ≥44px），看得到的膠囊是裡面的 span。
const BTN_BASE = 'position:absolute;top:50%;right:18px;display:inline-flex;align-items:center;min-width:44px;height:44px;padding:0 4px;border:0;background:none;transform:translateY(-50%)';
const PILL_BASE = 'display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 9px;border-radius:14px;font-size:12px;font-weight:600';

const HEART = 'M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z';

/**
 * 支持鈕：必須放在列連結（a）旁邊當兄弟元素，不可包進連結裡（結構上與「點整列進入隊伍」分開）。
 * closed＝賽事已結束（站長 12-10 16:27「結束的賽事也不能按」）：外觀照舊（含已支持的紅底），改成不能按的純顯示。
 */
export function CheerButton({ pct, state, label, onPress, closed = false }: { pct: number; state: CheerState; label: string; onPress: () => void; closed?: boolean }): JSX.Element {
  const pill = (
    <span style={`${PILL_BASE};${BTN[state]}`}>
      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d={HEART} fill={state === 'on' ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>
      <span class="d2-num">{pct}%</span>
    </span>
  );
  if (closed) return <span class="cpc-closed" style={BTN_BASE} aria-label={label}>{pill}</span>;
  return (
    <button
      type="button"
      style={BTN_BASE}
      aria-pressed={state === 'on'}
      aria-label={label}
      onClick={() => { if (state !== 'on') onPress(); }}
    >
      {pill}
    </button>
  );
}
