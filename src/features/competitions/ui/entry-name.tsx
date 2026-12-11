// 隊名顯示（顧問 §3.1197）：小組隊的隊名拆成「俱樂部段」與「小組段」，空間不夠時只省略俱樂部段，小組段一定看得到。
// 放在 .cp3-tn（inline-flex、間距 6px）裡用：俱樂部段沿用 .cp3-tn em 的單行省略號並優先縮，小組段最後才省略。行內樣式，賽事 CSS 0 B。
// 俱樂部報名與舊報隊（沒有 subgroupName）照原本整串顯示。

import type { JSX } from 'preact';
import type { EntryDoc } from '../data/types';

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

/** 純文字的地方（詳情頂部「下一場」、冠軍）：小組隊改成「小組名 俱樂部名」，末端省略時先省略俱樂部名。對不到報隊就原樣。 */
export function subgroupFirst(name: string, entries: readonly { name: string; subgroupName?: string }[]): string {
  const parts = splitEntryName(name, entries.find((row) => row.name === name)?.subgroupName);
  return parts ? `${parts.tail} ${parts.head}` : name;
}

/** 隊徽小點的顏色（站長 12-10 第二版：鮮豔好辨識）。行內樣式，不佔賽事 CSS。 */
export const SUBGROUP_DOT_COLORS = ['#ef4444', '#3b82f6', '#facc15', '#22c55e', '#a855f7', '#f97316', '#ec4899', '#06b6d4'] as const;

/**
 * 同一俱樂部有兩個以上已核准小組隊時，回這一隊的小點顏色；其他（俱樂部報名、舊報隊、只有一個小組、未核准）回 null。
 * 同俱樂部的小組依小組名（碼位順序，同名再比 id）排序後依序取色，同一份報隊名單在各頁顏色一致。
 */
export function subgroupDot(entryId: string, entries: readonly Pick<EntryDoc, 'id' | 'teamId' | 'status' | 'subgroupName'>[]): string | null {
  const me = entries.find((row) => row.id === entryId);
  if (!me?.subgroupName || me.status !== 'approved') return null;
  const key = (row: Pick<EntryDoc, 'id' | 'subgroupName'>): string => `${row.subgroupName ?? ''}\u0000${row.id}`;
  const sibs = entries
    .filter((row) => row.teamId === me.teamId && row.status === 'approved' && row.subgroupName)
    .sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
  if (sibs.length < 2) return null;
  return SUBGROUP_DOT_COLORS[sibs.findIndex((row) => row.id === me.id) % SUBGROUP_DOT_COLORS.length] ?? null;
}

// 站長 12-10：同俱樂部多個小組報名時，窄版只看得到俱樂部名、分不出哪一隊 → 小組名放前面、俱樂部名放後面且先省略，
// 俱樂部名改次要文字色，讓小組名先被看到。
const CLUB: JSX.CSSProperties = { flexShrink: 1000, minWidth: '2em', color: 'var(--d2-text-2)' };

// 站長 12-10 第二版：賽程、積分、隊伍清單改兩行——小組名在上，俱樂部名用小灰字放下方；兩行合計 28px，不撐高原本的列。
const STACK: JSX.CSSProperties = { display: 'inline-grid', minWidth: 0, maxWidth: '100%' };
const ONE_LINE: JSX.CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const SG_LINE: JSX.CSSProperties = { ...ONE_LINE, lineHeight: '16px' };
const CLUB_LINE: JSX.CSSProperties = { ...ONE_LINE, display: 'block', fontSize: '10px', lineHeight: '12px', fontWeight: 400, color: 'var(--d2-text-3)' };

export function EntryNameParts({ name, subgroupName, stack = false }: { name: string; subgroupName?: string | null; stack?: boolean }): JSX.Element {
  const parts = splitEntryName(name, subgroupName);
  if (!parts) return <em>{name}</em>;
  if (stack) {
    return (
      <span style={STACK}>
        <em style={SG_LINE} data-entry-tail>{parts.tail}</em>
        <small style={CLUB_LINE} data-entry-head>{parts.head}</small>
      </span>
    );
  }
  return (
    <span style={WRAP}>
      <em style={{ ...TAIL, ...(approxEm(parts.tail) > 4 ? { minWidth: '4em' } : { flexShrink: 0 }) }} data-entry-tail>{parts.tail}</em>
      <em style={CLUB} data-entry-head>{parts.head}</em>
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
