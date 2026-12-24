// 富文字編輯器（全站共用；只透過 loadRichTextEditor() 動態載入，觀眾不下載，顧問 §3.1567 A3）。
// contenteditable＋自寫工具列。編輯區 DOM 不可信：輸出一律經 domToDoc（白名單）→ checkRichDoc（嚴格）；不合格把 issue 交給呼叫端顯示。
// - 中文組字（注音、倉頡）期間不碰 DOM、不偵測 @、不回報變更；compositionend 後才處理。
// - 貼上只收純文字；拖放一律擋（避免帶入外部 HTML）。
// - 格式用 execCommand（各瀏覽器都支援，含 LINE 內建）；字色、底色、字級用哨兵值，跑完立刻換成 data-rt-* 標記。
import '../rich-text.css';
import './rich-text-editor.css';
import type { JSX } from 'preact';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { checkRichDoc, checkRichUrl, codePoints, RICH_COLORS, RICH_LIMITS, viewRichDoc, type RichColor, type RichDoc, type RichIssue } from '../model';
import { hostOf } from '../RichTextView';
import { atomFor, docToDom, domToDoc, FONT_SIZE_VALUE, normalizeMarks, SENTINEL } from './dom-to-doc';

export interface RichEditorLabels {
  area: string;
  toolbar: string;
  size: string;
  heading: string;
  sizeLarge: string;
  sizeNormal: string;
  sizeSmall: string;
  bold: string;
  italic: string;
  color: string;
  textColor: string;
  bgColor: string;
  colors: Record<RichColor | 'none', string>;
  noBg: string;
  link: string;
  linkUrl: string;
  linkText: string;
  image: string;
  /** 編輯區裡圖片方塊上的字（例如「圖片」）。 */
  imageWord: string;
  imageUrl: string;
  mention: string;
  mentionEmpty: string;
  list: string;
  insert: string;
  cancel: string;
  urlInvalid: string;
}

export interface MentionOption {
  id: string;
  name: string;
  sub?: string;
}

export interface RichTextEditorProps {
  /** 初始內容（例如從資料庫讀回）；不可信，先經 viewRichDoc 濾掉不合格節點再放進編輯區。 */
  initial: unknown;
  labels: RichEditorLabels;
  /** @俱樂部搜尋；沒給就不顯示 @ 鈕、打 @ 也不跳選單。 */
  mentionSource?: (query: string) => Promise<MentionOption[]>;
  /**
   * 內容變更（組字結束後）：doc 為 null 代表空白；chars 為碼位字數。
   * 已跑過 checkRichDoc：合格時 doc 是清理後的文件、issue 為 null；不合格時 issue 說明哪裡不行（doc 為原樣，不要送出）。
   */
  onChange?: (doc: RichDoc | null, chars: number, issue: RichIssue | null) => void;
  disabled?: boolean;
}

const NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'Tab', 'Shift', 'Control', 'Alt', 'Meta']);

type Pop = null | 'size' | 'color' | 'link' | 'image' | 'mention';

function exec(command: string, value?: string): void {
  try {
    document.execCommand(command, false, value);
  } catch {
    // 不支援的指令不擋使用者繼續打字
  }
}

function charsOf(doc: RichDoc | null): number {
  if (!doc) return 0;
  let n = 0;
  for (const b of doc.blocks) for (const s of b.s) if ('t' in s) n += codePoints(s.t);
  return n;
}

/** 游標前面的「@關鍵字」（0～20 個非空白字）。 */
export function mentionQueryAt(text: string): string | null {
  const m = /(?:^|\s)@([^\s@]{0,20})$/.exec(text);
  return m ? (m[1] ?? '') : null;
}

/** 工具鈕：on 給格式開關（aria-pressed），expanded 給開選單的鈕（aria-haspopup＋aria-expanded），兩者都不給就是一般按鈕。 */
function Tool({ label, on, expanded, disabled, onPress, children }: { label: string; on?: boolean; expanded?: boolean; disabled?: boolean; onPress: () => void; children: JSX.Element | string }): JSX.Element {
  return (
    <button
      type="button"
      class={on || expanded ? 'rte-tool is-on' : 'rte-tool'}
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on ? 'true' : 'false'}
      aria-haspopup={expanded === undefined ? undefined : 'true'}
      aria-expanded={expanded === undefined ? undefined : expanded ? 'true' : 'false'}
      disabled={disabled}
      // 按下就先擋預設：選取範圍留在編輯區，指令才套得到（桌機與 iOS 都要）
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
    >
      {children}
    </button>
  );
}

export default function RichTextEditor({ initial, labels, mentionSource, onChange, disabled }: RichTextEditorProps): JSX.Element {
  const area = useRef<HTMLDivElement>(null);
  const saved = useRef<Range | null>(null);
  const composing = useRef(false);
  const mentionAt = useRef<{ node: Text; start: number; end: number } | null>(null);
  // 上一次查詢的 @ 位置與字串（同樣的不重查）、按 Esc 關掉的 @ 位置（不再自動打開）、查詢序號（舊結果晚到不覆蓋）
  const lastQuery = useRef<{ node: Text; start: number; q: string } | null>(null);
  const dismissed = useRef<{ node: Text; start: number } | null>(null);
  const querySeq = useRef(0);
  const uid = useId();
  const [startDoc] = useState(() => viewRichDoc(initial));
  const [pop, setPop] = useState<Pop>(null);
  const [active, setActive] = useState({ bold: false, italic: false });
  const [chars, setChars] = useState(() => charsOf(startDoc));
  const [url, setUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [urlError, setUrlError] = useState(false);
  const [options, setOptions] = useState<MentionOption[]>([]);
  const [pick, setPick] = useState(0);

  // 網址浮窗開著時，返回鍵只收浮窗，不離開頁面（草稿還沒存）。字級、顏色、@ 選單是點了就收的小選單，不推紀錄。
  const urlPop = pop === 'link' || pop === 'image';
  useLayoutEffect(() => {
    if (!urlPop) return undefined;
    return pushOverlay(() => {
      setPop(null);
      return true;
    });
  }, [urlPop]);

  useEffect(() => {
    const el = area.current;
    if (!el) return undefined;
    exec('defaultParagraphSeparator', 'p');
    docToDom(el, startDoc, (u) => ({ word: labels.imageWord, host: hostOf(u) }));
    const onSel = () => {
      const sel = document.getSelection();
      if (!sel || !sel.anchorNode || !el.contains(sel.anchorNode)) return;
      const bold = document.queryCommandState?.('bold') ?? false;
      const italic = document.queryCommandState?.('italic') ?? false;
      // 狀態沒變就回原物件，游標移動不重畫
      setActive((cur) => (cur.bold === bold && cur.italic === italic ? cur : { bold, italic }));
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
    // 只在掛上時依 initial 建一次；之後內容由使用者編輯，不受 props 影響
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function emit(): void {
    const el = area.current;
    if (!el || composing.current) return;
    // 瀏覽器自己產生的 <font>／style（切換清單、跳出清單時）先換回標記，游標放回原位，畫面才和存下的一致。
    if (el.querySelector('font, [style]')) {
      const sel = document.getSelection();
      const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      const at = r ? { sc: r.startContainer, so: r.startOffset, ec: r.endContainer, eo: r.endOffset } : null;
      normalizeMarks(el);
      if (sel && at && el.contains(at.sc) && el.contains(at.ec)) {
        try {
          const next = document.createRange();
          next.setStart(at.sc, at.so);
          next.setEnd(at.ec, at.eo);
          sel.removeAllRanges();
          sel.addRange(next);
        } catch { /* 節點已不存在就不放回 */ }
      }
    }
    const raw = domToDoc(el);
    const checked = raw ? checkRichDoc(raw) : null;
    const n = checked?.ok ? checked.chars : charsOf(raw);
    setChars(n);
    if (checked && !checked.ok) onChange?.(raw, n, checked.issue);
    else onChange?.(checked ? checked.doc : null, n, null);
  }

  function saveRange(): void {
    const sel = document.getSelection();
    const el = area.current;
    if (sel && sel.rangeCount && el && el.contains(sel.anchorNode)) saved.current = sel.getRangeAt(0).cloneRange();
  }

  function restoreRange(): Range | null {
    const el = area.current;
    const r = saved.current;
    if (!el || !r) return null;
    el.focus();
    const sel = document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    return r;
  }

  /** 跑完會產生 <font>／style 的指令後，換成標記並把選取範圍框回新元素。 */
  function afterMark(): void {
    const el = area.current;
    if (!el) return;
    const touched = normalizeMarks(el);
    const first = touched[0];
    const last = touched[touched.length - 1];
    if (first && last) {
      const r = document.createRange();
      r.setStartBefore(first);
      r.setEndAfter(last);
      const sel = document.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
    emit();
  }

  function setSize(kind: 'h' | 'l' | 'normal' | 's'): void {
    restoreRange();
    if (kind === 'h') {
      exec('formatBlock', '<h3>');
    } else {
      if (document.queryCommandValue?.('formatBlock')?.toLowerCase() === 'h3') exec('formatBlock', '<p>');
      exec('fontSize', FONT_SIZE_VALUE[kind]);
    }
    setPop(null);
    if (kind === 'h') emit();
    else afterMark(); // afterMark 會 emit
  }

  function setColor(which: 'c' | 'bg', color: RichColor | 'none'): void {
    restoreRange();
    if (which === 'c') {
      exec('styleWithCSS', 'false');
      exec('foreColor', SENTINEL[color]);
    } else {
      // Firefox 的 hiliteColor 要 styleWithCSS 才有效；跑完改回來
      exec('styleWithCSS', 'true');
      exec('hiliteColor', SENTINEL[color]);
      exec('styleWithCSS', 'false');
    }
    afterMark();
    setPop(null);
  }

  function openPop(next: Pop): void {
    saveRange();
    setUrlError(false);
    if (next === 'link') {
      setUrl('');
      setLinkText(saved.current?.toString() ?? '');
    }
    if (next === 'image') setUrl('');
    setPop((cur) => (cur === next ? null : next));
  }

  function insertLink(): void {
    const href = checkRichUrl(url.trim());
    if (!href) { setUrlError(true); return; }
    const r = restoreRange();
    const el = area.current;
    if (!r || !el) return;
    const a = document.createElement('a');
    a.setAttribute('href', href);
    a.className = 'rt-a';
    a.textContent = linkText.trim() || r.toString() || href;
    r.deleteContents();
    r.insertNode(a);
    r.setStartAfter(a);
    r.collapse(true);
    setPop(null);
    emit();
  }

  function insertImage(): void {
    const src = checkRichUrl(url.trim());
    if (!src) { setUrlError(true); return; }
    const r = restoreRange();
    const el = area.current;
    if (!el) return;
    // 圖片自成一段：放在游標所在段落後面，再補一個空段落接著打字
    let block: Node | null = r?.startContainer ?? null;
    while (block && block.parentNode !== el) block = block.parentNode;
    const p = document.createElement('p');
    p.appendChild(atomFor(document, { img: src }, { word: labels.imageWord, host: hostOf(src) }));
    const after = document.createElement('p');
    after.appendChild(document.createElement('br'));
    if (block?.nextSibling) { el.insertBefore(p, block.nextSibling); el.insertBefore(after, p.nextSibling); }
    else { el.appendChild(p); el.appendChild(after); }
    const sel = document.getSelection();
    const range = document.createRange();
    range.setStart(after, 0);
    range.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(range);
    setPop(null);
    emit();
  }

  async function checkMention(): Promise<void> {
    if (!mentionSource || composing.current) return;
    const sel = document.getSelection();
    const node = sel?.anchorNode;
    if (!sel || !sel.isCollapsed || !node || node.nodeType !== 3 || !area.current?.contains(node)) {
      if (pop === 'mention') setPop(null);
      mentionAt.current = null;
      return;
    }
    const text = (node.nodeValue ?? '').slice(0, sel.anchorOffset);
    const q = mentionQueryAt(text);
    if (q == null) {
      if (pop === 'mention') setPop(null);
      mentionAt.current = null;
      lastQuery.current = null;
      dismissed.current = null;
      return;
    }
    const at = { node: node as Text, start: sel.anchorOffset - q.length - 1, end: sel.anchorOffset };
    mentionAt.current = at;
    const gone = dismissed.current;
    if (gone && gone.node === at.node && gone.start === at.start) return;
    setPop('mention');
    const prev = lastQuery.current;
    if (prev && prev.node === at.node && prev.start === at.start && prev.q === q) return;
    lastQuery.current = { node: at.node, start: at.start, q };
    setOptions([]);
    setPick(0);
    const seq = ++querySeq.current;
    try {
      const found = await mentionSource(q);
      if (seq === querySeq.current && mentionAt.current) { setOptions(found.slice(0, 8)); setPick(0); }
    } catch {
      if (seq === querySeq.current) setOptions([]);
    }
  }

  function closeMention(): void {
    const at = mentionAt.current;
    if (at) dismissed.current = { node: at.node, start: at.start };
    lastQuery.current = null;
    setPop(null);
  }

  function chooseMention(opt: MentionOption): void {
    const at = mentionAt.current;
    const el = area.current;
    if (!at || !el || !el.contains(at.node)) { setPop(null); return; }
    const r = document.createRange();
    try {
      r.setStart(at.node, at.start);
      r.setEnd(at.node, Math.min(at.end, at.node.length));
    } catch {
      // 查詢期間文字被改短：位置失效就放棄這次選取
      mentionAt.current = null;
      setPop(null);
      return;
    }
    r.deleteContents();
    const atom = atomFor(document, { club: opt.id, name: opt.name });
    const space = document.createTextNode(' ');
    r.insertNode(space);
    r.insertNode(atom);
    const sel = document.getSelection();
    const after = document.createRange();
    after.setStart(space, 1);
    after.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(after);
    mentionAt.current = null;
    lastQuery.current = null;
    setPop(null);
    emit();
  }

  function onKeyDown(e: KeyboardEvent): void {
    // 輸入法選字中的按鍵（Safari 會先送 compositionend 才送選字那下 Enter，keyCode 229）一律不攔
    if (composing.current || e.isComposing || e.keyCode === 229) return;
    if (pop === 'mention' && options.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setPick((i) => (i + 1) % options.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i - 1 + options.length) % options.length); return; }
      if (e.key === 'Enter') { e.preventDefault(); const o = options[pick]; if (o) chooseMention(o); return; }
    }
    if (e.key === 'Escape' && pop) {
      e.preventDefault();
      if (pop === 'mention') closeMention();
      else setPop(null);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) breakAfterImage(e);
  }

  function onKeyUp(e: KeyboardEvent): void {
    // 選單操作與修飾鍵不重新查詢（否則方向鍵選的項目會被重設、Esc 關掉又打開）
    if (NAV_KEYS.has(e.key)) return;
    void checkMention();
  }

  /** 游標在圖片段落時按 Enter：瀏覽器會把游標丟到下一段開頭，改成在圖片後面開新段落。 */
  function breakAfterImage(e: KeyboardEvent): void {
    const el = area.current;
    const sel = document.getSelection();
    if (!el || !sel?.rangeCount) return;
    let block: Node | null = sel.getRangeAt(0).startContainer;
    while (block && block.parentNode !== el) block = block.parentNode;
    if (!(block instanceof HTMLParagraphElement) || !block.querySelector('[data-rt-img]')) return;
    e.preventDefault();
    const next = document.createElement('p');
    next.appendChild(document.createElement('br'));
    block.after(next);
    const range = document.createRange();
    range.setStart(next, 0);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function onPaste(e: ClipboardEvent): void {
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (text) exec('insertText', text);
  }

  const over = chars > RICH_LIMITS.totalChars;
  const swatch = (which: 'c' | 'bg', color: RichColor | 'none') => (
    <button
      key={`${which}-${color}`}
      type="button"
      class={`rte-sw__b ${which === 'c' ? `rt-c-${color}` : `rte-sw__b--bg rt-bg-${color}`}`}
      aria-label={which === 'c' ? `${labels.textColor}：${labels.colors[color]}` : `${labels.bgColor}：${color === 'none' ? labels.noBg : labels.colors[color]}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setColor(which, color)}
    >
      {which === 'bg' && color === 'none' ? labels.noBg : 'A'}
    </button>
  );
  const palette: Array<RichColor | 'none'> = ['none', ...RICH_COLORS];

  return (
    <div class="rte" data-disabled={disabled ? 'true' : undefined}>
      <div class="rte-bar" role="toolbar" aria-label={labels.toolbar}>
        <Tool label={labels.size} expanded={pop === 'size'} disabled={disabled} onPress={() => openPop('size')}><span class="rte-g">Aa<i class="rte-caret" /></span></Tool>
        <Tool label={labels.bold} on={active.bold} disabled={disabled} onPress={() => { exec('bold'); emit(); }}><b class="rte-g">B</b></Tool>
        <Tool label={labels.italic} on={active.italic} disabled={disabled} onPress={() => { exec('italic'); emit(); }}><i class="rte-g rte-g--i">I</i></Tool>
        <Tool label={labels.color} expanded={pop === 'color'} disabled={disabled} onPress={() => openPop('color')}><span class="rte-g rte-g--c">A</span></Tool>
        <span class="rte-sep" aria-hidden="true" />
        <Tool label={labels.link} expanded={pop === 'link'} disabled={disabled} onPress={() => openPop('link')}>
          <svg class="rte-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
        </Tool>
        <Tool label={labels.image} expanded={pop === 'image'} disabled={disabled} onPress={() => openPop('image')}>
          <svg class="rte-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></svg>
        </Tool>
        {mentionSource ? (
          <Tool label={labels.mention} expanded={pop === 'mention'} disabled={disabled} onPress={() => { restoreRange() ?? area.current?.focus(); exec('insertText', '@'); void checkMention(); }}><span class="rte-g">@</span></Tool>
        ) : null}
        <Tool label={labels.list} disabled={disabled} onPress={() => { exec('insertUnorderedList'); emit(); }}>
          <svg class="rte-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></svg>
        </Tool>
      </div>

      {pop === 'size' ? (
        <div class="rte-pop rte-pop--size" role="group" aria-label={labels.size}>
          {([['h', labels.heading, 'rt-b'], ['l', labels.sizeLarge, 'rt-l'], ['normal', labels.sizeNormal, ''], ['s', labels.sizeSmall, 'rt-s']] as const).map(([k, text, cls]) => (
            <button key={k} type="button" class={`rte-opt ${cls}`} onMouseDown={(e) => e.preventDefault()} onClick={() => setSize(k)}>{text}</button>
          ))}
        </div>
      ) : null}
      {pop === 'color' ? (
        <div class="rte-pop" role="dialog" aria-label={labels.color}>
          <div class="rte-pop__k">{labels.textColor}</div>
          <div class="rte-sw">{palette.map((c) => swatch('c', c))}</div>
          <div class="rte-pop__k">{labels.bgColor}</div>
          <div class="rte-sw">{palette.map((c) => swatch('bg', c))}</div>
        </div>
      ) : null}
      {pop === 'link' || pop === 'image' ? (
        <div class="rte-pop rte-pop--form" role="dialog" aria-label={pop === 'link' ? labels.link : labels.image}>
          <Input label={pop === 'link' ? labels.linkUrl : labels.imageUrl} value={url} placeholder="https://" maxLength={RICH_LIMITS.urlChars} onValueChange={(v) => { setUrl(v); setUrlError(false); }} error={urlError ? labels.urlInvalid : undefined} />
          {pop === 'link' ? <Input label={labels.linkText} value={linkText} maxLength={200} onValueChange={setLinkText} /> : null}
          <div class="rte-pop__foot">
            <Button variant="ghost" size="sm" onClick={() => setPop(null)}>{labels.cancel}</Button>
            <Button variant="primary" size="sm" disabled={!url.trim()} onClick={pop === 'link' ? insertLink : insertImage}>{labels.insert}</Button>
          </div>
        </div>
      ) : null}
      {pop === 'mention' ? (
        <div class="rte-pop rte-pop--list" role="listbox" id={`${uid}-list`} aria-label={labels.mention}>
          {options.length === 0 ? <div class="rte-pop__k">{labels.mentionEmpty}</div> : options.map((o, i) => (
            <button key={o.id} type="button" role="option" id={`${uid}-opt-${i}`} tabIndex={-1} aria-selected={i === pick ? 'true' : 'false'} class={i === pick ? 'rte-opt is-on' : 'rte-opt'} onMouseDown={(e) => e.preventDefault()} onClick={() => chooseMention(o)}>
              <span class="rte-opt__av" aria-hidden="true">{[...o.name][0] ?? ''}</span>
              <span class="rte-opt__n">{o.name}</span>
              {o.sub ? <span class="rte-opt__s">{o.sub}</span> : null}
            </button>
          ))}
        </div>
      ) : null}

      <div
        ref={area}
        class="rte-area rt-doc"
        contentEditable={!disabled}
        role="textbox"
        aria-controls={pop === 'mention' ? `${uid}-list` : undefined}
        aria-activedescendant={pop === 'mention' && options[pick] ? `${uid}-opt-${pick}` : undefined}
        aria-multiline="true"
        aria-label={labels.area}
        onInput={() => { if (!composing.current) { emit(); void checkMention(); } }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; emit(); void checkMention(); }}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onPaste={onPaste}
        onDrop={(e) => e.preventDefault()}
        onBlur={() => {
          saveRange();
          // 組字中被切走、瀏覽器沒送 compositionend：重設，免得之後永遠不回報變更
          if (composing.current) { composing.current = false; emit(); }
        }}
      />
      <div class={over ? 'rte-count is-over' : 'rte-count'} aria-live={over ? 'polite' : 'off'}>{chars} / {RICH_LIMITS.totalChars}</div>
    </div>
  );
}
