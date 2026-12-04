// 手動勾選成員：五個篩選、三種排序、全選／取消全選、inRoster 已勾停用。
import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Chip } from '@/ui/Chip';
import type { CompetitionsT } from '../i18n';
import {
  BULK_FILTERS,
  BULK_SORTS,
  bulkCanSubmit,
  filterBulkMembers,
  sortBulkMembers,
  type BulkFilter,
  type BulkMember,
  type BulkSort,
} from '../data/bulk-roster';
import { CpError } from './feedback';

export interface BulkPickSheetProps {
  ct: CompetitionsT;
  /** 候選人（已依俱樂部／小組範圍篩好）。 */
  members: readonly BulkMember[];
  /** 已在名單的 uid：列出、勾起、停用，不可取消。 */
  inRoster: ReadonlySet<string>;
  initialPicked: readonly string[];
  busy?: boolean;
  error?: { reason: string; params?: Record<string, unknown> } | null;
  onSubmit: (uids: string[]) => void | Promise<void>;
  onClose: () => void;
}

export function BulkPickSheet(props: BulkPickSheetProps): JSX.Element {
  const { ct, members, inRoster, initialPicked, busy, error, onSubmit, onClose } = props;
  const [filter, setFilter] = useState<BulkFilter>('all');
  const [sort, setSort] = useState<BulkSort>('nickname');
  const [pickedSet, setPickedSet] = useState<Set<string>>(() => new Set(initialPicked));

  const rows = useMemo(
    () => sortBulkMembers(filterBulkMembers(members, filter, inRoster), sort),
    [members, filter, inRoster, sort],
  );

  const canSubmitList = useMemo(() => bulkCanSubmit(pickedSet, inRoster), [pickedSet, inRoster]);
  const canSubmitCount = canSubmitList.length;

  function filterLabel(value: BulkFilter): string {
    if (value === 'all') return ct('bulkFilterAll');
    if (value === 'staff') return ct('bulkFilterStaff');
    if (value === 'coach') return ct('bulkFilterCoach');
    if (value === 'member') return ct('bulkFilterMember');
    return ct('bulkFilterInRoster');
  }

  function sortLabel(value: BulkSort): string {
    if (value === 'nickname') return ct('bulkSortNickname');
    if (value === 'joinedAt') return ct('bulkSortJoinedAt');
    return ct('bulkSortRole');
  }

  function toggle(uid: string, next: boolean): void {
    if (inRoster.has(uid)) return;
    setPickedSet((prev) => {
      const copy = new Set(prev);
      if (next) copy.add(uid);
      else copy.delete(uid);
      return copy;
    });
  }

  function selectAll(): void {
    setPickedSet((prev) => {
      const copy = new Set(prev);
      for (const row of rows) if (!inRoster.has(row.uid)) copy.add(row.uid);
      return copy;
    });
  }

  function deselectAll(): void {
    setPickedSet((prev) => {
      const copy = new Set(prev);
      for (const row of rows) if (!inRoster.has(row.uid)) copy.delete(row.uid);
      return copy;
    });
  }

  function submit(): void {
    if (canSubmitCount === 0) return;
    void onSubmit(canSubmitList);
  }

  return (
    <BottomSheet
      open
      class="d2-panel"
      title={ct('bulkManualTitle')}
      busy={busy}
      onClose={onClose}
      footer={(
        <div class="cps-footer">
          <span class="cps-cap">{ct('bulkPickedCount', { count: canSubmitCount })}</span>
          <Button variant="secondary" onClick={onClose}>{ct('cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={canSubmitCount === 0} onClick={submit}>{ct('submit')}</Button>
        </div>
      )}
    >
      <div class="cps-sheet-body">
        {error ? <CpError reason={error.reason} params={error.params} /> : null}
        <div class="cps-chips">
          {BULK_FILTERS.map((value) => (
            <Chip
              key={value}
              label={filterLabel(value)}
              selected={filter === value}
              onSelect={() => setFilter(value)}
            />
          ))}
        </div>
        <div class="cps-chips">
          {BULK_SORTS.map((value) => (
            <Chip
              key={value}
              label={sortLabel(value)}
              selected={sort === value}
              onSelect={() => setSort(value)}
            />
          ))}
        </div>
        <div>
          <Button variant="secondary" onClick={selectAll}>{ct('bulkSelectAll')}</Button>
          {' '}
          <Button variant="secondary" onClick={deselectAll}>{ct('bulkDeselectAll')}</Button>
        </div>
        {rows.length === 0 ? (
          <p class="cps-cap">{ct('bulkPickEmpty')}</p>
        ) : (
          <ul class="cps-list">
            {rows.map((row) => {
              const inR = inRoster.has(row.uid);
              const checked = inR || pickedSet.has(row.uid);
              return (
                <li key={row.uid} class="cpco-opt">
                  <Checkbox
                    label={row.name}
                    checked={checked}
                    disabled={inR}
                    onCheckedChange={(next) => toggle(row.uid, next)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </BottomSheet>
  );
}
