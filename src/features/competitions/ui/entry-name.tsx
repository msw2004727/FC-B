// 隊名顯示（顧問 §3.1197）：小組隊的隊名拆成「俱樂部段」與「小組段」，空間不夠時只省略俱樂部段，小組段一定看得到。
// 放在 .cp3-tn（inline-flex、間距 6px）裡用：俱樂部段沿用 .cp3-tn em 的單行省略號並優先縮，小組段最後才省略。行內樣式，賽事 CSS 0 B。
// 俱樂部報名與舊報隊（沒有 subgroupName）照原本整串顯示。

import type { JSX } from 'preact';

/** 小組隊（有 subgroupName 快照、隊名以它結尾、前面還有字）才拆；其他回 null。 */
export function splitEntryName(name: string, subgroupName: string | null | undefined): { head: string; tail: string } | null {
  const sg = typeof subgroupName === 'string' ? subgroupName.trim() : '';
  if (!sg || name.length <= sg.length || !name.endsWith(sg)) return null;
  const head = name.slice(0, name.length - sg.length).trimEnd();
  return head ? { head, tail: sg } : null;
}

// 兩段之間只留 0.25em；空間不夠時俱樂部段先縮（超過 4 個字才省略、至少留約 4 個字寬），還不夠小組段才跟著省略（顧問 §3.1198）。
const WRAP: JSX.CSSProperties = { display: 'inline-flex', alignItems: 'baseline', gap: '0.25em', flex: '0 1 auto', minWidth: 0, maxWidth: '100%' };
const TAIL: JSX.CSSProperties = { flex: '0 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

/** 粗估寬度（em）：全形字算 1、半形算 0.55。 */
function approxEm(text: string): number {
  let w = 0;
  for (const ch of text) w += (ch.codePointAt(0) ?? 0) > 0x2e7f ? 1 : 0.55;
  return w;
}

function headStyle(head: string): JSX.CSSProperties {
  // 約 4 個全形字寬以內不縮（nowrap 的內容寬就是下限，不會多留空白）；更長才給 4em 下限、優先縮。
  return approxEm(head) > 4 ? { flexShrink: 1000, minWidth: '4em' } : { flexShrink: 0 };
}

export function EntryNameParts({ name, subgroupName }: { name: string; subgroupName?: string | null }): JSX.Element {
  const parts = splitEntryName(name, subgroupName);
  if (!parts) return <em>{name}</em>;
  return (
    <span style={WRAP}>
      <em style={headStyle(parts.head)} data-entry-head>{parts.head}</em>
      {/* 小組段也用 em：字重與俱樂部段一致（組別卡的 em 是粗體）。 */}
      <em style={TAIL} data-entry-tail>{parts.tail}</em>
    </span>
  );
}

/**
 * 名單頁、登錄頁標題用：小組隊才包 .cp3-tn 拆兩段；俱樂部報名與舊報隊直接輸出純文字，跟原本的標題完全一樣（Opus 審 P3-4）。
 */
export function EntryTitle({ name, subgroupName }: { name: string; subgroupName?: string | null }): JSX.Element {
  if (!splitEntryName(name, subgroupName)) return <>{name}</>;
  return <span class="cp3-tn"><EntryNameParts name={name} subgroupName={subgroupName} /></span>;
}
