// 主辦列下面的協辦方／指導單位／贊助商（站長 12-08 選 B 版：名錄列＋贊助記分板）。資料在 competitions/{cid}.orgs，三類都空時整塊不畫。
// 協辦、指導：「小字類別｜名稱」一類一列。贊助商：深色記分板，右上家數，冠名／主要／一般三級，一般超過 SPONSOR_PEEK 家先收起。

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { CompetitionsT } from '../i18n';
import type { CompetitionOrgs, Sponsor } from '../data/types';

/** 一般贊助先列幾家（冠名、主要一律全列）。 */
export const SPONSOR_PEEK = 8;

export function orgsShown(orgs: CompetitionOrgs | undefined): orgs is CompetitionOrgs {
  return !!orgs && orgs.co.length + orgs.guide.length + orgs.sponsors.length > 0;
}

function Names({ names }: { names: readonly string[] }): JSX.Element {
  return <>{names.map((name, index) => <span key={`${index}-${name}`}>{name}</span>)}</>;
}

function Tier({ label, names, mod }: { label: string; names: readonly string[]; mod: 'title' | 'major' }): JSX.Element {
  return (
    <div class={`d2-spons__tier d2-spons__tier--${mod}`}>
      <span class="d2-cell__k">{label}</span>
      <p><Names names={names} /></p>
    </div>
  );
}

function SponsorBoard({ ct, sponsors }: { ct: CompetitionsT; sponsors: readonly Sponsor[] }): JSX.Element {
  const [open, setOpen] = useState(false);
  const title = sponsors.filter((s) => s.tier === 'title').map((s) => s.name);
  const major = sponsors.filter((s) => s.tier === 'major').map((s) => s.name);
  const general = sponsors.filter((s) => !s.tier).map((s) => s.name);
  const folded = general.length > SPONSOR_PEEK;
  const shown = open || !folded ? general : general.slice(0, SPONSOR_PEEK);
  // 只有一般贊助時不寫「一般」兩字（沒有別級可比）
  const tiered = title.length + major.length > 0;
  return (
    <section class="d2-sb d2-spons" aria-label={ct('orgSponsorField')}>
      <p class="d2-spons__top">
        <span class="d2-cell__k">{ct('orgSponsor')}</span>
        <span class="d2-cell__v"><b class="d2-num">{sponsors.length}</b><small>{ct('sponsorUnit')}</small></span>
      </p>
      {title.length ? <Tier label={ct('sponsorTitle')} names={title} mod="title" /> : null}
      {major.length ? <Tier label={ct('sponsorMajor')} names={major} mod="major" /> : null}
      {general.length ? (
        <div class="d2-spons__tier">
          {tiered ? <span class="d2-cell__k">{ct('sponsorTierGeneral')}</span> : null}
          <p>
            <Names names={shown} />
            {folded ? (
              <button type="button" class="d2-spons__more" aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? ct('orgLess') : ct('sponsorAll', { n: general.length })}
              </button>
            ) : null}
          </p>
        </div>
      ) : null}
    </section>
  );
}

export function OrgRows({ ct, orgs }: { ct: CompetitionsT; orgs: CompetitionOrgs | undefined }): JSX.Element | null {
  if (!orgsShown(orgs)) return null;
  return (
    <>
      {orgs.co.length + orgs.guide.length > 0 ? (
        <dl class="d2-orgs">
          {orgs.co.length ? <div><dt>{ct('orgCo')}</dt><dd><Names names={orgs.co} /></dd></div> : null}
          {orgs.guide.length ? <div><dt>{ct('orgGuide')}</dt><dd><Names names={orgs.guide} /></dd></div> : null}
        </dl>
      ) : null}
      {orgs.sponsors.length ? <SponsorBoard ct={ct} sponsors={orgs.sponsors} /> : null}
    </>
  );
}
