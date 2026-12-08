// 手動勾選成員（背號第三階段方案 A，站長 12-04）：身分、排序兩個等寬下拉；清單第一列「全選（N 人）」勾選框（可半勾），
// 「已勾 N 人」放在這一列右側；已在名單的人勾起、停用並標「已在名單」。
// 另匯出報隊彈窗與名單頁共用的「勾選成員 → 已勾 N 人」整列入口。
import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Select } from '@/ui/Select';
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
import { NextIcon } from './shell';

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

/** 手動勾選的整列入口：左「勾選成員」，右「已勾 N 人 ›」（沒勾時「未勾選 ›」）。 */
export function PickMembersRow({ ct, count, onOpen }: { ct: CompetitionsT; count: number; onOpen: () => void }): JSX.Element {
  return (
    <button type="button" class="cps-pickrow" onClick={onOpen}>
      <span class="cps-pickrow__t">{ct('bulkPickRow')}</span>
      <span class={count > 0 ? 'cps-pickrow__n' : 'cps-pickrow__n cps-pickrow__n--off'}>
        {count > 0 ? ct('bulkPickedCount', { count }) : ct('bulkPickNone')}
      </span>
      <NextIcon />
    </button>
  );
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

  // 全選列：N＝目前篩選結果中可勾選的人（已在名單的不算）；只影響這些人。
  const pickable = rows.filter((row) => !inRoster.has(row.uid));
  const pickedHere = pickable.filter((row) => pickedSet.has(row.uid)).length;
  const allOn = pickable.length > 0 && pickedHere === pickable.length;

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

  function toggleAll(): void {
    setPickedSet((prev) => {
      const copy = new Set(prev);
      for (const row of pickable) {
        if (allOn) copy.delete(row.uid);
        else copy.add(row.uid);
      }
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
          <Button variant="secondary" onClick={onClose}>{ct('cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={canSubmitCount === 0} onClick={submit}>{ct('submit')}</Button>
        </div>
      )}
    >
      <div class="cps-sheet-body">
        {error ? <CpError reason={error.reason} params={error.params} /> : null}
        <div class="cps-grid2">
          <Select
            label={ct('bulkFilterLabel')}
            value={filter}
            onValueChange={(next) => setFilter(next as BulkFilter)}
            options={BULK_FILTERS.map((value) => ({ value, label: filterLabel(value) }))}
          />
          <Select
            label={ct('bulkSortLabel')}
            value={sort}
            onValueChange={(next) => setSort(next as BulkSort)}
            options={BULK_SORTS.map((value) => ({ value, label: sortLabel(value) }))}
          />
        </div>
        {rows.length === 0 ? (
          <p class="cps-cap">{ct('bulkPickEmpty')}</p>
        ) : (
          <ul class="cps-list cps-picklist">
            <li class="cpco-opt cps-picklist__all">
              <Checkbox
                label={ct('bulkSelectAllN', { count: pickable.length })}
                checked={allOn}
                indeterminate={pickedHere > 0 && !allOn}
                disabled={pickable.length === 0}
                onCheckedChange={toggleAll}
              />
              <span class="cps-pickrow__n">{ct('bulkPickedCount', { count: canSubmitCount })}</span>
            </li>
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
                  {inR ? <span class="cps-cap">{ct('bulkFilterInRoster')}</span> : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </BottomSheet>
  );
}
