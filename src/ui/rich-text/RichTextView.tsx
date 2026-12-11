// 富文字顯示器（全站共用）：受限 JSON → Preact 元素。
// 安全：不用 innerHTML／dangerouslySetInnerHTML、不寫 inline style；先過 viewRichDoc（不合格的節點略過）。
// 連結開新分頁並在後面小字顯示網域；外部圖片預設不載入，使用者點了才載入（避免外站記錄觀眾 IP，顧問 §3.278）。
import './rich-text.css';
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { spanKind, viewRichDoc, type RichBlock, type RichClubSpan, type RichImageSpan, type RichSpan, type RichTextSpan } from './model';

export interface RichTextViewLabels {
  /** 外部圖片尚未載入時的按鈕字，例「點一下顯示圖片」。 */
  showImage: string;
  /** 圖片的替代文字，例「規則圖片」。 */
  imageAlt: string;
}

export interface RichTextViewProps {
  doc: unknown;
  labels: RichTextViewLabels;
  /** 點 @俱樂部；沒給就只顯示名稱、不可點。 */
  onOpenClub?: (clubId: string) => void;
  class?: string;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function textClass(s: RichTextSpan): string {
  return [s.b ? 'rt-b' : '', s.i ? 'rt-i' : '', s.sz ? `rt-${s.sz}` : '', s.c ? `rt-c-${s.c}` : '', s.bg ? `rt-bg rt-bg-${s.bg}` : '']
    .filter(Boolean)
    .join(' ');
}

function ImageSpan({ span, labels }: { span: RichImageSpan; labels: RichTextViewLabels }): JSX.Element {
  const [state, setState] = useState<'idle' | 'shown' | 'failed'>('idle');
  const host = hostOf(span.img);
  if (state === 'failed') {
    return <a class="rt-a" href={span.img} target="_blank" rel="noopener noreferrer nofollow ugc">{host || span.img}</a>;
  }
  if (state === 'shown') {
    return <img class="rt-img-pic" src={span.img} alt={labels.imageAlt} referrerpolicy="no-referrer" loading="lazy" decoding="async" onError={() => setState('failed')} />;
  }
  return (
    <button type="button" class="rt-img" onClick={() => setState('shown')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></svg>
      <span class="rt-img__t">{labels.showImage}</span>
      <span class="rt-img__h">{host}</span>
    </button>
  );
}

function ClubSpan({ span, onOpenClub }: { span: RichClubSpan; onOpenClub?: (id: string) => void }): JSX.Element {
  const text = `@${span.name}`;
  if (!onOpenClub) return <span class="rt-club">{text}</span>;
  return <button type="button" class="rt-club" onClick={() => onOpenClub(span.club)}>{text}</button>;
}

function SpanView({ span, labels, onOpenClub }: { span: RichSpan; labels: RichTextViewLabels; onOpenClub?: (id: string) => void }): JSX.Element {
  const kind = spanKind(span);
  if (kind === 'club') return <ClubSpan span={span as RichClubSpan} onOpenClub={onOpenClub} />;
  if (kind === 'image') return <ImageSpan span={span as RichImageSpan} labels={labels} />;
  const s = span as RichTextSpan;
  const cls = textClass(s);
  if (s.href) {
    return (
      <a class={cls ? `rt-a ${cls}` : 'rt-a'} href={s.href} target="_blank" rel="noopener noreferrer nofollow ugc">
        {s.t}
        <span class="rt-a__h">{hostOf(s.href)}</span>
      </a>
    );
  }
  return cls ? <span class={cls}>{s.t}</span> : <>{s.t}</>;
}

/** 連續的 li 合成一個清單；其他區塊各自成段。 */
export function groupBlocks(blocks: readonly RichBlock[]): Array<{ list: RichBlock[] } | { block: RichBlock }> {
  const out: Array<{ list: RichBlock[] } | { block: RichBlock }> = [];
  for (const block of blocks) {
    const last = out[out.length - 1];
    if (block.k === 'li') {
      if (last && 'list' in last) last.list.push(block);
      else out.push({ list: [block] });
    } else {
      out.push({ block });
    }
  }
  return out;
}

export function RichTextView({ doc, labels, onOpenClub, class: className = '' }: RichTextViewProps): JSX.Element | null {
  const clean = viewRichDoc(doc);
  if (!clean) return null;
  const spans = (b: RichBlock) => b.s.map((s, i) => <SpanView key={i} span={s} labels={labels} onOpenClub={onOpenClub} />);
  return (
    <div class={className ? `rt-doc ${className}` : 'rt-doc'}>
      {groupBlocks(clean.blocks).map((g, gi) => {
        if ('list' in g) return <ul key={gi}>{g.list.map((b, bi) => <li key={bi}>{spans(b)}</li>)}</ul>;
        return g.block.k === 'h' ? <h3 key={gi}>{spans(g.block)}</h3> : <p key={gi}>{spans(g.block)}</p>;
      })}
    </div>
  );
}
