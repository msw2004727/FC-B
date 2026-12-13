// 預覽共用骨架。新外觀起主辦後台與球員、公開頁同一種玻璃卡（cps-card）。

import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { Badge } from '@/ui/Badge';
import { Button } from '@/ui/Button';
import { Textarea } from '@/ui/Textarea';
import type { S4bMatch } from '../testing/step4b-fixtures';
import { clockLabel } from '../testing/step4b-fixtures';
import { subPageCid, useGoCpHome } from '../ui/shell';
import { copy } from './copy';
import './step4b.css';

function BackIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

function HomeIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10.5L12 4l8 6.5M6 9v11h12V9M10 20v-5h4v5" />
    </svg>
  );
}

export function Chevron(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function S4bFrame({
  title,
  admin = false,
  screen,
  context,
  onBack,
  flat,
  children,
}: {
  title: string;
  admin?: boolean;
  screen: string;
  /** 頁名右邊的賽事名小字（與 CpFrame 的 context 同一個標記與 class）；沒有就不畫。 */
  context?: string;
  onBack?: () => void;
  /** 主辦設置頁的平面外觀（.cph-flat，站長 12-08）。記分員頁（ScorerMatchesScreen）不給。 */
  flat?: boolean;
  children: ComponentChildren;
}): JSX.Element {
  const root = `${admin ? 'cps-root s4b s4b-admin' : 'cps-root s4b'}${flat ? ' cph-flat' : ''}`;
  // 回賽事首頁（站長 12-03）：與 CpFrame 同一顆，只在 /competitions/:cid/… 子頁出現
  const { path } = useLocation();
  const homeCid = subPageCid(path);
  const goHome = useGoCpHome(homeCid);
  return (
    <div class={root} data-screen={screen}>
      <header class="cps-top s4b-noprint">
        <button type="button" class="cps-iconbtn" aria-label={copy.back} onClick={onBack}>
          <BackIcon />
        </button>
        {homeCid ? (
          <button type="button" class="cps-iconbtn cps-home" aria-label={copy.home} onClick={goHome}>
            <HomeIcon />
          </button>
        ) : null}
        <h1>{title}</h1>
        {context ? <span class="cps-top__ctx">{context}</span> : null}
      </header>
      <div class="cps-stack">{children}</div>
    </div>
  );
}

export function S4bCard({
  class: className,
  children,
}: {
  /** 舊參數：主辦後台原本是平面卡；新外觀（第 4 批卡 4-D）一律玻璃卡，參數留著讓示範畫面不必改。 */
  plain?: boolean;
  class?: string;
  children: ComponentChildren;
}): JSX.Element {
  return <section class={className ? `cps-card ${className}` : 'cps-card'}>{children}</section>;
}

export function Line({
  text,
  strong = false,
  fit = false,
  warn = false,
}: {
  text: string;
  strong?: boolean;
  /** 較長的一行用較小字級，360 寬不斷行。 */
  fit?: boolean;
  /** 警示色。文字本身仍要寫出是或否，不能只靠顏色。 */
  warn?: boolean;
}): JSX.Element {
  const i = text.indexOf('：');
  const cls = [
    's4b-line',
    strong ? 's4b-strong' : '',
    fit ? 's4b-line--fit' : '',
    warn ? 's4b-age-no' : '',
  ].filter(Boolean).join(' ');
  if (i < 0) return <p class={cls}><span class="s4b-k">{text}</span></p>;
  return (
    <p class={cls}>
      <span class="s4b-k">{text.slice(0, i + 1)}</span>
      <span class="s4b-v">{text.slice(i + 1)}</span>
    </p>
  );
}

export function MatchBits({ match }: { match: S4bMatch }): JSX.Element {
  const clock = clockLabel(match.kickoffAt);
  return (
    <>
      <span class="s4b-k">{clock.time}</span>
      {clock.nextDay ? <Badge tone="info" size="sm" label={copy.nextDay} /> : null}
      <span class="s4b-k">{match.venue}</span>
    </>
  );
}

export function vsLabel(match: S4bMatch): string {
  return copy.vs(match.home, match.away);
}

/** 有內容時展開；沒內容只放「＋補充說明」。打開後可輸入。 */
export function NoteSlot({ text }: { text: string | null }): JSX.Element {
  const filled = text != null && text.trim().length > 0;
  const [open, setOpen] = useState(filled);
  const [value, setValue] = useState(text ?? '');
  if (!open) {
    return (
      <div class="s4b-mini">
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>{copy.addNote}</Button>
      </div>
    );
  }
  return <Textarea label={copy.noteLabel} value={value} maxLength={200} rows={2} onValueChange={setValue} />;
}
