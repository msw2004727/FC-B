// 建立／編輯賽事的「協辦與贊助」欄（站長 12-08 選 B 版）：協辦方、指導單位、贊助商各一段，輸入名稱按「加入」（或 Enter，選字中不算）加進清單。
// 協辦、指導是可移除的標籤（沿用協辦人欄 .cpco-h／.cpco-n／.cps-chips；外層用 div.cpco，不與協辦人欄的 section.cpco 混淆）；贊助商一家一列，每列一個級別下拉（一般／主要／冠名，冠名最多 3 家）。

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { Input } from '@/ui/Input';
import type { CompetitionsT } from '../i18n';
import { clipCodePoints } from '../format';
import { TrashIcon } from './shell';
import { ORG_LIMITS, type CompetitionOrgs, type Sponsor, type SponsorTier } from '../data/types';

/** 與後端 cleanLine 同方向：NFKC（全形英數轉半形）、空白壓成一格、去頭尾。 */
function cleanName(raw: string): string {
  return clipCodePoints(raw.normalize('NFKC').replace(/\s+/g, ' ').trim(), ORG_LIMITS.nameMax);
}

function AddRow({ ct, id, label, full, onAdd }: {
  ct: CompetitionsT; id: string; label: string; full: boolean; onAdd: (name: string) => void;
}): JSX.Element | null {
  const [text, setText] = useState('');
  if (full) return null;
  const add = (): void => {
    const name = cleanName(text);
    if (!name) return;
    onAdd(name);
    setText('');
  };
  return (
    // 不用 <form>：編輯賽事頁刻意沒有表單元素（瀏覽器內建驗證泡泡，create-required.test）；Enter 由外層接住
    // 打了名稱沒按「加入」就離開這一列（點別欄、按送出）也自動加入，不默默丟掉（Opus 審 P2-2）；點同一列的「加入」不算離開
    // 用捕獲階段的 blur（onBlurCapture），不用 onFocusOut：Preact 依 'onfocusout' in 元素 決定事件名，部分環境沒有這個屬性會綁錯名稱
    // 選字確認的 Enter 不算（isComposing；Safari／LINE 內建瀏覽器只給 keyCode 229）
    <div
      class="cpog-add"
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); add(); } }}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) add(); }}
    >
      <Input
        id={id}
        label={label}
        placeholder={ct('orgNamePh')}
        value={text}
        maxLength={ORG_LIMITS.nameMax}
        onValueChange={(value) => setText(clipCodePoints(value.replace(/[\r\n]/g, ''), ORG_LIMITS.nameMax))}
      />
      <Button variant="secondary" size="sm" disabled={!cleanName(text)} onClick={add}>{ct('orgAdd')}</Button>
    </div>
  );
}

function NameList({ ct, id, title, max, names, onChange }: {
  ct: CompetitionsT; id: string; title: string; max: number; names: string[]; onChange: (next: string[]) => void;
}): JSX.Element {
  return (
    <div class="cpco" role="group" aria-label={title}>
      <h2 class="cpco-h"><span>{title}</span><span class="cpco-n">{ct('orgCount', { n: names.length, max })}</span></h2>
      <AddRow ct={ct} id={id} label={title} full={names.length >= max} onAdd={(name) => { if (!names.includes(name)) onChange([...names, name]); }} />
      {names.length ? (
        <div class="cps-chips">
          {names.map((name) => <Chip key={name} label={name} variant="soft" size="sm" onRemove={() => onChange(names.filter((n) => n !== name))} />)}
        </div>
      ) : null}
    </div>
  );
}

const TIERS: Array<{ tier: SponsorTier | ''; key: string }> = [
  { tier: '', key: 'sponsorTierGeneral' },
  { tier: 'major', key: 'sponsorMajor' },
  { tier: 'title', key: 'sponsorTitle' },
];

/** 贊助商一家一列（名稱｜級別｜移除），列樣式沿用人員頁協辦人清單（.cpco-li）。新加入的一律是一般。 */
function SponsorList({ ct, sponsors, onChange }: {
  ct: CompetitionsT; sponsors: Sponsor[]; onChange: (next: Sponsor[]) => void;
}): JSX.Element {
  const titles = sponsors.filter((s) => s.tier === 'title').length;
  const setTier = (name: string, tier: SponsorTier | ''): void => onChange(sponsors.map((s) => (s.name !== name ? s : tier ? { name, tier } : { name })));
  return (
    <div class="cpco" role="group" aria-label={ct('orgSponsorField')}>
      <h2 class="cpco-h"><span>{ct('orgSponsorField')}</span><span class="cpco-n">{ct('orgCount', { n: sponsors.length, max: ORG_LIMITS.sponsors })}</span></h2>
      <AddRow ct={ct} id="cpf-org-sponsor" label={ct('orgSponsorField')} full={sponsors.length >= ORG_LIMITS.sponsors} onAdd={(name) => { if (!sponsors.some((s) => s.name === name)) onChange([...sponsors, { name }]); }} />
      {sponsors.length ? (
        <ul class="cps-list cpco-list">
          {sponsors.map((s) => (
            <li class="cpco-li" key={s.name}>
              <span class="cpco-name">{s.name}</span>
              <select class="cpog-tier" aria-label={ct('orgTierAria', { name: s.name })} value={s.tier ?? ''} onChange={(event) => setTier(s.name, event.currentTarget.value as SponsorTier | '')}>
                {TIERS.map((t) => (
                  <option key={t.key} value={t.tier} disabled={t.tier === 'title' && s.tier !== 'title' && titles >= ORG_LIMITS.titleMax}>{ct(t.key)}</option>
                ))}
              </select>
              <button type="button" class="cps-iconbtn cps-iconbtn--flat" aria-label={ct('orgRemoveAria', { name: s.name })} onClick={() => onChange(sponsors.filter((x) => x.name !== s.name))}>
                <TrashIcon />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function OrgsField({ ct, value, onChange }: { ct: CompetitionsT; value: CompetitionOrgs; onChange: (next: CompetitionOrgs) => void }): JSX.Element {
  return (
    <div class="cps-fields cpog">
      <NameList ct={ct} id="cpf-org-co" title={ct('orgCoField')} max={ORG_LIMITS.co} names={value.co} onChange={(co) => onChange({ ...value, co })} />
      <NameList ct={ct} id="cpf-org-guide" title={ct('orgGuideField')} max={ORG_LIMITS.guide} names={value.guide} onChange={(guide) => onChange({ ...value, guide })} />
      <SponsorList ct={ct} sponsors={value.sponsors} onChange={(sponsors) => onChange({ ...value, sponsors })} />
    </div>
  );
}
