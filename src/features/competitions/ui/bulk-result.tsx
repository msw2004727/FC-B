// 一鍵報名結果：每種狀態一個區塊（色點＋標題＋人數），沒有人的狀態整塊不畫，順序固定。
// 站長 12-09：未成年或資料不齊的人照樣加入，逐人寫出要留意什麼；沒加入的每一組都寫「原因」與「改善方式」。
// 不顯示 uid、年齡數字或生日；帳號無法加入不區分「不存在」與「停權」。
import type { JSX } from 'preact';
import { Button } from '@/ui/Button';
import type { CompetitionsT } from '../i18n';
import { namesOf, type BulkGroupKey, type BulkGroups, type BulkMember } from '../data/bulk-roster';
import type { CpBulkAttn } from '../data/cp-callables';

export interface BulkResultViewProps {
  ct: CompetitionsT;
  groups: BulkGroups;
  members: readonly BulkMember[];
  /** 本隊組別的年齡限制與名單上限（寫「年齡不符」「名額已滿」的說明用）；不知道就省略。 */
  division?: { minAge?: number | null; maxAge?: number | null; rosterMax?: number | null };
  /** 前往本報隊的代為新增頁（舊後端的「需要代填」才會用到；呼叫端先關彈窗再導頁）。 */
  onGoProxy: () => void;
}

type SkipSection = { key: BulkGroupKey; title: string; tone: 'info' | 'mute' | 'bad'; why: string; fix: string };

const SKIP_SECTIONS: readonly SkipSection[] = [
  { key: 'inOther', title: 'bulkResultInOther', tone: 'info', why: 'bulkWhyInOther', fix: 'bulkFixInOther' },
  { key: 'selfLeft', title: 'bulkResultSelfLeft', tone: 'mute', why: 'bulkWhySelfLeft', fix: 'bulkFixSelfLeft' },
  { key: 'notClub', title: 'bulkResultNotClub', tone: 'mute', why: 'bulkWhyNotClub', fix: 'bulkFixNotClub' },
  { key: 'unavailable', title: 'bulkResultUnavailable', tone: 'mute', why: 'bulkWhyUnavailable', fix: 'bulkFixUnavailable' },
  { key: 'notMember', title: 'bulkResultNotMember', tone: 'mute', why: 'bulkWhyNotMember', fix: 'bulkFixNotMember' },
  { key: 'full', title: 'bulkResultFull', tone: 'bad', why: 'bulkWhyFull', fix: 'bulkFixFull' },
];

export const BULK_ATTN_TAG: Record<CpBulkAttn, string> = {
  minor: 'bulkAttnMinor',
  birthdayMissing: 'bulkAttnBirthday',
  ageMismatch: 'bulkAttnAge',
  realName: 'bulkAttnRealName',
  noName: 'bulkAttnNoName',
};
export const BULK_ATTN_FIX: Record<CpBulkAttn, string> = {
  minor: 'bulkAttnFixMinor',
  birthdayMissing: 'bulkAttnFixBirthday',
  ageMismatch: 'bulkAttnFixAge',
  realName: 'bulkAttnFixRealName',
  noName: 'bulkAttnFixNoName',
};

/** 組別年齡範圍文字（沒有限制回 null）。 */
export function bulkAgeRange(ct: CompetitionsT, minAge: number | null | undefined, maxAge: number | null | undefined): string | null {
  if (minAge != null && maxAge != null) return ct('rulesAgeRange', { min: minAge, max: maxAge });
  if (minAge != null) return ct('rulesAgeMin', { min: minAge });
  if (maxAge != null) return ct('rulesAgeMax', { max: maxAge });
  return null;
}

/** 提醒標籤文字：年齡不符帶上組別範圍。 */
export function bulkAttnTag(ct: CompetitionsT, code: CpBulkAttn, range: string | null): string {
  return code === 'ageMismatch' && range ? ct('bulkAttnAgeRange', { range }) : ct(BULK_ATTN_TAG[code]);
}

function Names({ names }: { names: string[] }): JSX.Element {
  return (
    <div class="cps-br__names">
      {names.map((name, i) => <span key={i} class="cps-br__n">{name}</span>)}
    </div>
  );
}

export function BulkResultView({ ct, groups, members, division, onGoProxy }: BulkResultViewProps): JSX.Element {
  const range = bulkAgeRange(ct, division?.minAge, division?.maxAge);
  const max = typeof division?.rosterMax === 'number' && division.rosterMax > 0 ? division.rosterMax : null;
  const attnNames = namesOf(groups.attention, members);
  return (
    <div class="cps-brs">
      {groups.added.length > 0 ? (
        <section class="cps-br cps-br--ok" data-bulk-group="added">
          <h3 class="cps-br__h">{ct('bulkResultAdded', { count: groups.added.length })}</h3>
          <Names names={namesOf(groups.added, members)} />
        </section>
      ) : null}
      {groups.attention.length > 0 ? (
        <section class="cps-br cps-br--warn" data-bulk-group="attention">
          <h3 class="cps-br__h">{ct('bulkResultAttention', { count: groups.attention.length })}</h3>
          <ul class="cps-attn">
            {groups.attention.map((uid, i) => {
              const codes = groups.attn[uid] ?? [];
              return (
                <li key={uid} class="cps-attn__i">
                  <span class="cps-attn__who">{attnNames[i]}</span>
                  {codes.map((code) => <span key={`t-${code}`} class="cps-attn__tag">{bulkAttnTag(ct, code, range)}</span>)}
                  {codes.map((code) => <p key={`f-${code}`} class="cps-attn__do">{ct(BULK_ATTN_FIX[code])}</p>)}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {groups.needsProxy.length > 0 ? (
        <section class="cps-br cps-br--warn" data-bulk-group="needsProxy">
          <h3 class="cps-br__h">{ct('bulkResultNeedsProxy', { count: groups.needsProxy.length })}</h3>
          <Names names={namesOf(groups.needsProxy, members)} />
          <p class="cps-cap">{ct('bulkNeedsProxyHint')}</p>
          <Button variant="secondary" size="sm" onClick={onGoProxy}>{ct('bulkGoProxy')}</Button>
        </section>
      ) : null}
      {SKIP_SECTIONS.map(({ key, title, tone, why, fix }) => {
        if (groups[key].length === 0) return null;
        return (
          <section key={key} class={`cps-br cps-br--${tone}`} data-bulk-group={key}>
            <h3 class="cps-br__h">{ct(title, { count: groups[key].length })}</h3>
            <Names names={namesOf(groups[key], members)} />
            <p class="cps-attn__do">{key === 'full' && max != null ? ct('bulkWhyFullMax', { max }) : ct(why)}</p>
            <p class="cps-attn__do">{ct(fix)}</p>
          </section>
        );
      })}
    </div>
  );
}
