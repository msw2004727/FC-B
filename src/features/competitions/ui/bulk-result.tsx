// 一鍵報名結果：每種狀態一個區塊（色點＋標題＋人數＋名字標籤），沒有人的狀態整塊不畫，順序固定。
// 不顯示原因細節、不顯示 uid。「需要代填」區塊下接通用說明與前往代為新增的按鈕。
import type { JSX } from 'preact';
import { Button } from '@/ui/Button';
import type { CompetitionsT } from '../i18n';
import { namesOf, type BulkGroups, type BulkMember } from '../data/bulk-roster';

export interface BulkResultViewProps {
  ct: CompetitionsT;
  groups: BulkGroups;
  members: readonly BulkMember[];
  /** 前往本報隊的代為新增頁（呼叫端先關彈窗再導頁）。 */
  onGoProxy: () => void;
}

type Section = { key: keyof BulkGroups; title: string; tone: string };

const SECTIONS: readonly Section[] = [
  { key: 'added', title: 'bulkResultAdded', tone: 'ok' },
  { key: 'needsProxy', title: 'bulkResultNeedsProxy', tone: 'warn' },
  { key: 'inOther', title: 'bulkResultInOther', tone: 'info' },
  { key: 'notMember', title: 'bulkResultNotMember', tone: 'mute' },
  { key: 'full', title: 'bulkResultFull', tone: 'bad' },
];

export function BulkResultView({ ct, groups, members, onGoProxy }: BulkResultViewProps): JSX.Element {
  return (
    <div class="cps-brs">
      {SECTIONS.map(({ key, title, tone }) => {
        const names = namesOf(groups[key], members);
        if (groups[key].length === 0) return null;
        return (
          <section key={key} class={`cps-br cps-br--${tone}`} data-bulk-group={key}>
            <h3 class="cps-br__h">{ct(title as 'bulkResultAdded', { count: groups[key].length })}</h3>
            <div class="cps-br__names">
              {names.map((name, i) => <span key={i} class="cps-br__n">{name}</span>)}
            </div>
            {key === 'needsProxy' ? (
              <>
                <p class="cps-cap">{ct('bulkNeedsProxyHint')}</p>
                <Button variant="secondary" size="sm" onClick={onGoProxy}>{ct('bulkGoProxy')}</Button>
              </>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
