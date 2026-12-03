// 一鍵報名結果：五類各一行，只畫非空的，順序固定。不顯示原因細節、不顯示 uid。
import type { JSX } from 'preact';
import type { CompetitionsT } from '../i18n';
import { namesOf, type BulkGroups, type BulkMember } from '../data/bulk-roster';

export interface BulkResultViewProps {
  ct: CompetitionsT;
  groups: BulkGroups;
  members: readonly BulkMember[];
}

export function BulkResultView({ ct, groups, members }: BulkResultViewProps): JSX.Element {
  const join = (uids: string[]): string => namesOf(uids, members).join('、');
  return (
    <div>
      {groups.added.length > 0 ? (
        <p class="cps-note">{ct('bulkResultAdded', { names: join(groups.added) })}</p>
      ) : null}
      {groups.needsProxy.length > 0 ? (
        <>
          <p class="cps-note">{ct('bulkResultNeedsProxy', { names: join(groups.needsProxy) })}</p>
          <p class="cps-cap">{ct('bulkNeedsProxyHint')}</p>
        </>
      ) : null}
      {groups.inOther.length > 0 ? (
        <p class="cps-note">{ct('bulkResultInOther', { names: join(groups.inOther) })}</p>
      ) : null}
      {groups.notMember.length > 0 ? (
        <p class="cps-note">{ct('bulkResultNotMember', { names: join(groups.notMember) })}</p>
      ) : null}
      {groups.full.length > 0 ? (
        <p class="cps-note">{ct('bulkResultFull', { names: join(groups.full) })}</p>
      ) : null}
    </div>
  );
}
