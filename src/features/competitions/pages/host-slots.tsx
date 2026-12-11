// 賽程管理籤位區（站長 12-09）：每組一列籤位摘要（可展開明細）＋「隨機抽籤」；換籤位改在場次列直接點隊名（HostVs）。
// 站長 12-09 第二輪：籤位表不再當換籤入口，改成檢查用（已排／未排、每籤位場數與首末場時間），全部只用頁面已讀資料。

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import type { CompetitionsT } from '../i18n';
import type { EntryDoc, MatchDoc } from '../data/types';
import { formatKickoffClock } from '../data/schedule-present';
import { sideLabel } from '../data/side-label';
import { SideName } from '../ui/match-row';
import { slotOfEntry, type SlotBoard } from '../data/slot-board';

/** 場次可改籤位的狀態（同 slot-board 的 EDITABLE、後端 EDITABLE_SCHEDULE）。 */
const SIDE_EDITABLE = new Set(['scheduled', 'postponed']);

/** 某籤位的場數與首末場時間（已取消不算；時間待定的只算場數）。 */
function slotStat(ct: CompetitionsT, matches: readonly MatchDoc[], dvId: string, n: number): string {
  const mine = matches.filter((m) => m.divisionId === dvId && m.status !== 'cancelled' && (m.home.slot === n || m.away.slot === n));
  const times = mine.flatMap((m) => (m.kickoffAt == null ? [] : [m.kickoffAt])).sort((a, b) => a - b);
  return times.length > 0
    ? ct('slotStat', { n: mine.length, from: formatKickoffClock(times[0]!), to: formatKickoffClock(times[times.length - 1]!) })
    : ct('slotStatN', { n: mine.length });
}

export function SlotSection({ ct, board, busy, shuffleUp, teams, matches, dvId, onShuffle }: {
  ct: CompetitionsT;
  board: SlotBoard;
  busy: boolean;
  /** 「隨機抽籤」已放在頁首「調整賽程」同一列（只有一組時），這裡不再畫。 */
  shuffleUp: boolean;
  teams: readonly EntryDoc[];
  matches: readonly MatchDoc[];
  dvId: string;
  onShuffle: () => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const placed = board.cells.filter((cell) => cell.entry).length;
  const left = teams.filter((row) => slotOfEntry(board, row.id) == null);
  const count = { a: placed, b: board.cells.length };
  const summary = board.phase === 'drawn'
    ? ct('slotSumDrawn', count)
    : `${ct('slotSum', count)}${left.length > 0 ? ct('slotSumLeft', { n: left.length }) : ''}`;
  return (
    <section class="cph-sgs" data-slot-board>
      <div class="cph-sgh">
        <h4 class="cp3-day">{summary}</h4>
        <button type="button" class="cp3-textlink" aria-expanded={open} onClick={() => setOpen(!open)}>{ct(open ? 'slotLess' : 'slotMore')}</button>
        {board.canShuffle && !shuffleUp ? (
          <Button variant="secondary" size="sm" disabled={busy} onClick={onShuffle}>{ct('slotShuffle')}</Button>
        ) : null}
      </div>
      {open ? (
        <ul class="cph-slst" data-slot-list>
          {board.cells.map((cell) => (
            <li key={cell.n} class={cell.entry ? undefined : 'is-empty'}>
              <b>{cell.n}</b>
              <span>{cell.entry?.name ?? ct('slotVacant')}</span>
              <i>{slotStat(ct, matches, dvId, cell.n)}</i>
            </li>
          ))}
          {left.length > 0 ? (
            <li class="is-empty"><b>–</b><span>{ct('slotLeftList', { names: left.map((row) => row.name).join(ct('slotJoin')) })}</span></li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * 主辦場次列中欄（站長 12-09 第二輪）：兩隊各一行，已賽時比分在每隊右側。
 * 籤位還能換的一邊（鎖定前已預排、鎖定後未賽且籤位沒有結果）畫淡色虛線、可點，開同一張換籤位清單；
 * 還沒排隊的籤位寫淡灰「籤位 N」、也可點；已賽或籤位已鎖住的一邊照正式隊名＋隊徽，不能點。
 */
export function HostVs({ match, board, crests, ct, score, onSlot }: {
  match: MatchDoc;
  board: SlotBoard | null;
  crests: readonly EntryDoc[];
  ct: CompetitionsT;
  score: readonly [number, number] | null;
  onSlot: (n: number) => void;
}): JSX.Element {
  const side = (s: MatchDoc['home']): JSX.Element => {
    const n = s.slot;
    const cell = n != null && board ? board.cells[n - 1] : undefined;
    if (n != null && cell && !cell.locked && SIDE_EDITABLE.has(match.status)) {
      const name = cell.entry?.name;
      return name != null ? (
        <button type="button" class="cph-side" aria-label={`${ct('sideSlot', { n })} ${name}`} onClick={() => onSlot(n)}><span class="cp3-tn"><em>{name}</em></span></button>
      ) : (
        <button type="button" class="cph-side" data-none onClick={() => onSlot(n)}>{ct('sideSlot', { n })}</button>
      );
    }
    return <SideName entryId={s.teamId ?? null} name={sideLabel(s, ct, true)} crests={crests} align="away" />;
  };
  return (
    <div class="cp3-m__vs cph-vs">
      {score ? <span class="cps-vh">{score[0]}：{score[1]}</span> : null}
      <div class="cph-vl">{side(match.home)}{score ? <b class="d2-num" aria-hidden="true">{score[0]}</b> : null}</div>
      <div class="cph-vl">{side(match.away)}{score ? <b class="d2-num" aria-hidden="true">{score[1]}</b> : null}</div>
    </div>
  );
}

/** 點籤位後的底部清單：本組已核准隊伍，右側是它目前的籤位；鎖定前且這格有人時多一列「清空這個籤位」。 */
export function SlotSheet({ ct, board, n, teams, busy, onPick, onClear, onClose }: {
  ct: CompetitionsT;
  board: SlotBoard;
  n: number;
  teams: readonly EntryDoc[];
  busy: boolean;
  onPick: (entry: EntryDoc) => void;
  onClear: () => void;
  onClose: () => void;
}): JSX.Element {
  const cell = board.cells[n - 1];
  const rows = [...teams].sort((a, b) => (slotOfEntry(board, a.id) ?? 99) - (slotOfEntry(board, b.id) ?? 99));
  return (
    <BottomSheet open class="d2-panel cph-flat" title={ct('sideSlot', { n })} onClose={onClose} busy={busy}>
      <div class="cps-stack" style="gap:6px" data-slot-sheet>
        {rows.map((row) => {
          const at = slotOfEntry(board, row.id);
          const here = at === n;
          const locked = at != null && board.cells[at - 1]?.locked === true;
          return (
            <button key={row.id} type="button" class={`cph-slot${here ? ' is-picked' : ''}`} aria-pressed={here} disabled={busy || locked} onClick={() => onPick(row)}>
              <span class="cph-slot__t">{row.name}</span>
              <span class="cps-sub">{at == null ? ct('slotEmpty') : ct('sideSlot', { n: at })}</span>
            </button>
          );
        })}
        {board.phase === 'pre' && cell?.entry ? (
          <button type="button" class="cph-slot" disabled={busy} onClick={onClear}>
            <span class="cph-slot__t">{ct('slotClearThis')}</span>
          </button>
        ) : null}
      </div>
    </BottomSheet>
  );
}
