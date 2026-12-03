// 賽事資訊（站長 12-03 重新設計）：主辦、報名期間、比賽期間、場地。詳情頁資訊卡與規則頁頂卡共用。
// A＝原本的左標籤列加前置圖示，場地名後接「開啟地圖」小膠囊；B＝圓底圖示＋上小標下內容，場地是一整塊可點的地圖卡。
// 場地點擊沿用 openHttpAnchor（LINE 內建瀏覽器加 openExternalBrowser=1、Mini App 用 liff.openWindow external）。

import type { ComponentChildren, JSX } from 'preact';
import { openHttpAnchor } from '@/core/open-external';
import type { CompetitionsT } from '../i18n';
import { formatInAppDates } from '../data/list-cards';
import type { CompetitionDoc, Venue } from '../data/types';
import { venueMapUrl } from '../format';
import type { RulesDesign } from './division-rules';
import { regPeriodOf } from './reg-period';
import { HostIcon, MapPinIcon, OutIcon, RegIcon, WhistleIcon } from './rule-icons';
import { CpRow } from './shell';

function venueKey(venue: Venue): string {
  return `${venue.name}-${venue.lat ?? ''}`;
}

function IconRow({ icon, k, children }: { icon: JSX.Element; k: string; children: ComponentChildren }): JSX.Element {
  return (
    <div class="cps-row cpr-ir">
      <dt class="cpr-f">{icon}{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Item({ icon, k, tag, children }: { icon: JSX.Element; k: string; tag?: JSX.Element | null; children: ComponentChildren }): JSX.Element {
  return (
    <div class="cpr-it">
      <span class="cpr-dot">{icon}</span>
      <div>
        <i class="cpr-f">{k}{tag}</i>
        <b>{children}</b>
      </div>
    </div>
  );
}

export function InfoList({
  ct,
  competition,
  now,
  design,
  host,
  venues,
  children,
}: {
  ct: CompetitionsT;
  competition: CompetitionDoc;
  now: number;
  design: RulesDesign;
  /** 要畫主辦列時給名稱與類型標籤。 */
  host?: { name: string; tag: JSX.Element } | null;
  venues?: boolean;
  /** 其他 CpRow（俱樂部主辦的繳費說明）。 */
  children?: ComponentChildren;
}): JSX.Element {
  const reg = regPeriodOf(ct, competition, now);
  const dates = formatInAppDates(competition);
  if (design === 'b') {
    return (
      <>
        <div class="d2-lines">
          {host ? <Item icon={<HostIcon />} k={ct('host')} tag={host.tag}>{host.name}</Item> : null}
          <Item icon={<RegIcon />} k={ct('regPeriod')} tag={reg.tag}>{reg.text}</Item>
          <Item icon={<WhistleIcon />} k={ct('matchPeriod')}>{dates}</Item>
        </div>
        {venues ? competition.venues.map((venue) => {
          const mapUrl = venueMapUrl(venue);
          return (
            <a key={venueKey(venue)} class="cpr-it cpr-map" href={mapUrl} rel="noopener" onClick={(event) => openHttpAnchor(event, mapUrl)}>
              <span class="cpr-dot"><MapPinIcon /></span>
              <div>
                <b>{venue.name}</b>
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
  return (
    <dl class="cps-rows">
      {host ? <IconRow icon={<HostIcon size={16} />} k={ct('host')}>{host.name}{host.tag}</IconRow> : null}
      <IconRow icon={<RegIcon size={16} />} k={ct('regPeriod')}>
        <span class="cps-line">{reg.text}</span>
        {reg.tag}
      </IconRow>
      <IconRow icon={<WhistleIcon size={16} />} k={ct('matchPeriod')}>
        <span class="cps-line">{dates}</span>
      </IconRow>
      {venues ? (
        <IconRow icon={<MapPinIcon size={16} />} k={ct('venue')}>
          {competition.venues.map((venue) => {
            const mapUrl = venueMapUrl(venue);
            return (
              <a key={venueKey(venue)} class="cps-line cps-link" href={mapUrl} rel="noopener" onClick={(event) => openHttpAnchor(event, mapUrl)}>
                {venue.name}
                <span class="ui-badge cpr-f cpr-pill"><OutIcon size={14} />{ct('openMap')}</span>
              </a>
            );
          })}
        </IconRow>
      ) : null}
      {children}
    </dl>
  );
}
