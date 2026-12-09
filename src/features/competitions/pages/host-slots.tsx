// 賽程管理籤位區（站長 12-09）：每組一張籤位表＋「隨機抽籤」，點籤位從底部清單換成另一支已核准隊伍。
// 樣式沿用排賽程籤位表的 .cph-slot；只多兩欄／四欄格線。

import type { JSX } from 'preact';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import type { CompetitionsT } from '../i18n';
import type { EntryDoc } from '../data/types';
import { slotOfEntry, type SlotBoard } from '../data/slot-board';

export function SlotSection({ ct, board, busy, onOpen, onShuffle }: {
  ct: CompetitionsT;
  board: SlotBoard;
  busy: boolean;
  onOpen: (n: number) => void;
  onShuffle: () => void;
}): JSX.Element {
  return (
    <section class="cph-sgs" data-slot-board>
      <div class="cph-sgh">
        <h4 class="cp3-day">{ct('slotTableTitle')}</h4>
        {board.canShuffle ? (
          <Button variant="secondary" size="sm" disabled={busy} onClick={onShuffle}>{ct('slotShuffle')}</Button>
        ) : null}
      </div>
      <div class="cph-sg">
        {board.cells.map((cell) => {
          const name = cell.entry?.name ?? ct('slotEmpty');
          return (
            <button
              key={cell.n}
              type="button"
              class={`cph-slot${cell.entry ? '' : ' is-empty'}`}
              aria-label={`${ct('sideSlot', { n: cell.n })} ${name}`}
              disabled={busy || cell.locked}
              onClick={() => onOpen(cell.n)}
            >
              <span class="cps-sub cph-slot__n" aria-hidden="true">{cell.n}</span>
              <span class="cph-slot__t" aria-hidden="true">{name}</span>
            </button>
          );
        })}
      </div>
    </section>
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
