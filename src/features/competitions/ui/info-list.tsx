// 賽事資訊（站長 12-03 重新設計，選 B）：主辦、報名期間、比賽期間、場地。詳情頁資訊卡與規則頁頂卡共用。
// 圓底圖示＋上小標下內容；場地是一整塊可點的地圖卡。
// 場地點擊沿用 openHttpAnchor（LINE 內建瀏覽器加 openExternalBrowser=1、Mini App 用 liff.openWindow external）。

import type { ComponentChildren, JSX } from 'preact';
import { openHttpAnchor } from '@/core/open-external';
import type { CompetitionsT } from '../i18n';
import { formatInAppDates } from '../data/list-cards';
import type { CompetitionDoc, Venue } from '../data/types';
import { venueMapUrl } from '../format';
import { regPeriodOf } from './reg-period';
import { HostIcon, MapPinIcon, OutIcon, RegIcon, WhistleIcon } from './rule-icons';

function venueKey(venue: Venue): string {
  return `${venue.name}-${venue.address ?? ''}-${venue.lat ?? ''}`;
}

function Item({ icon, k, tag, children }: { icon: JSX.Element; k: string; tag?: JSX.Element | null; children: ComponentChildren }): JSX.Element {
  return (
    <div class="cpr-it" data-cp-rule>
      <span class="cpr-dot">{icon}</span>
      <div>
        <i class="cpr-f"><span data-k>{k}</span>{tag}</i>
        <b data-v>{children}</b>
      </div>
    </div>
  );
}

export function InfoList({
  ct,
  competition,
  now,
  host,
  venues,
  children,
}: {
  ct: CompetitionsT;
  competition: CompetitionDoc;
  now: number;
  /** 要畫主辦列時給名稱與類型標籤。 */
  host?: { name: string; tag: JSX.Element } | null;
  venues?: boolean;
  /** 其他 CpRow（俱樂部主辦的繳費說明）。 */
  children?: ComponentChildren;
}): JSX.Element {
  const reg = regPeriodOf(ct, competition, now);
  const dates = formatInAppDates(competition);
  return (
    <>
      <div class="d2-lines">
        {host ? <Item icon={<HostIcon />} k={ct('host')} tag={host.tag}>{host.name}</Item> : null}
        <Item icon={<RegIcon />} k={ct('regPeriod')} tag={reg.tag}>{reg.text}</Item>
        <Item icon={<WhistleIcon />} k={ct('matchPeriod')}>{dates}</Item>
      </div>
      {venues ? competition.venues.map((venue) => {
        const mapUrl = venueMapUrl(venue);
        // 規則頁 B P3③：場地名稱空白時標題改顯示地址（都空白才只剩「開啟地圖」）
        const title = venue.name.trim() || (venue.address ?? '').trim();
        return (
          <a key={venueKey(venue)} class="cpr-it cpr-map" data-cp-venue href={mapUrl} rel="noopener" onClick={(event) => openHttpAnchor(event, mapUrl)}>
            <span class="cpr-dot"><MapPinIcon /></span>
            <div>
              {title ? <b>{title}</b> : null}
              <i>{ct('openMap')}</i>
            </div>
            <OutIcon size={20} />
          </a>
        );
      }) : null}
      {children ? <dl class="cps-rows" style="margin-top:12px">{children}</dl> : null}
    </>
  );
}
