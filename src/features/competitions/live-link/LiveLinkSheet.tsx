// 主辦「直播連結」「精華連結」面板（站長 12-09 選「貼網址自動辨識」）：賽程管理 → 場次 ⋮。
// 最下面一欄貼網址就加入清單；每列＝平台圖示＋名稱＋網址＋✕。認不出、重複當場提示且不能儲存。
// 後端會再驗一次（live-platforms.ts），這裡的驗證只為了即時提示。關閉不另問（同頁其他面板相同）。
import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import type { CompetitionsT } from '../i18n';
import { PlatformLogo } from './LiveLinks';
import {
  HIGHLIGHTS_MAX,
  LINK_NAME_MAX,
  LIVE_LINKS_MAX,
  LIVE_URL_MAX,
  PLATFORMS,
  parseHighlightUrl,
  parseLiveUrl,
  platformOf,
  type LiveLink,
} from './platforms';
import './live-link.css';

export type LinkKind = 'live' | 'hl';

/** 一次換進 2 個字以上＝貼上（含全選後貼上）；手打逐字輸入不算，按 Enter 或直接儲存才加入。 */
function pasted(before: string, after: string): boolean {
  let head = 0;
  while (head < before.length && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  return after.length - head - tail > 1;
}

const urlText = (link: LiveLink): string => platformOf(link.p)!.openUrl(link.id).replace(/^https:\/\/(www\.)?/, '');

export function LiveLinkSheet({
  ct,
  kind = 'live',
  vsText,
  initial,
  busy = false,
  error = null,
  stale = false,
  onClose,
  onSave,
}: {
  ct: CompetitionsT;
  kind?: LinkKind;
  vsText: string;
  /** 精華也用同一形狀（p 一律 youtube）。 */
  initial: readonly LiveLink[];
  busy?: boolean;
  /** 送出失敗的訊息（後端拒絕、網路） */
  error?: string | null;
  /** 別人剛改過：再存一定失敗，只能關閉重開。 */
  stale?: boolean;
  onClose: () => void;
  /** n 已去頭尾空白，空的不帶。 */
  onSave: (links: LiveLink[]) => void;
}): JSX.Element {
  const hl = kind === 'hl';
  const max = hl ? HIGHLIGHTS_MAX : LIVE_LINKS_MAX;
  const [items, setItems] = useState<LiveLink[]>(() => [...initial]);
  const [draft, setDraft] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const full = items.length >= max;

  const parse = (value: string): LiveLink | null => (hl ? parseHighlightUrl(value) : parseLiveUrl(value));
  const isDup = (link: LiveLink): boolean => items.some((x) => x.p === link.p && x.id === link.id);
  const parsed = draft.trim() ? parse(draft) : null;
  const problem = !draft.trim() ? null
    : !parsed ? (hl ? ct('hlBad') : ct('liveBad', { list: PLATFORMS.map((p) => p.label).join('、') }))
      : isDup(parsed) ? ct('linkDup') : null;

  function add(link: LiveLink): void {
    setItems([...items, link]);
    setDraft('');
  }

  function typed(value: string): void {
    const link = pasted(draft, value) ? parse(value) : null;
    if (link && !isDup(link)) add(link);
    else setDraft(value);
  }

  function remove(index: number): void {
    setItems(items.filter((_, i) => i !== index));
    // 焦點移到下一列的 ✕（沒有就上一列），不掉到頁面外
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>('.lvl-x');
    (buttons?.[index + 1] ?? buttons?.[index - 1])?.focus();
  }

  function save(): void {
    const all = parsed && !problem && !full ? [...items, parsed] : items;
    onSave(all.map(({ p, id, n }) => (n?.trim() ? { p, id, n: n.trim() } : { p, id })));
  }

  return (
    <BottomSheet
      open
      class="d2-panel cph-flat"
      title={ct(hl ? 'hlEdit' : 'liveTitle')}
      onClose={onClose}
      busy={busy}
      footer={(
        <div class="cps-footer">
          <Button variant="secondary" disabled={busy} onClick={onClose}>{ct('cancel')}</Button>
          <Button variant="primary" disabled={busy || stale || problem != null} loading={busy} onClick={save}>{ct('save')}</Button>
        </div>
      )}
    >
      <div class="cps-sheet-body">
        <p class="cp3-ctx">{vsText}</p>
        <div>
          <div class="lvl-cnt"><span>{ct('linkAdded')}</span><span>{ct('linkCount', { n: items.length, max })}</span></div>
          <ul class="lvl-ed" ref={list}>
            {items.map((link, index) => (
              <li key={`${link.p}:${link.id}`}>
                <span class="lvl-row__ic"><PlatformLogo p={link.p} /></span>
                <span class="lvl-ed__f">
                  <Input
                    label={ct('linkName', { n: index + 1 })}
                    value={link.n ?? ''}
                    placeholder={hl ? ct('hlNamePh', { n: index + 1 }) : ct('linkNamePh')}
                    disabled={busy}
                    maxLength={LINK_NAME_MAX}
                    onValueChange={(value) => setItems(items.map((x, i) => (i === index ? { ...x, n: value } : x)))}
                  />
                  <span class="lvl-ed__u">{urlText(link)}</span>
                </span>
                <button type="button" class="lvl-x" disabled={busy} aria-label={ct('linkRemove', { name: link.n || urlText(link) })} onClick={() => remove(index)}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div onKeyDown={(e) => { if (e.key === 'Enter' && parsed && !problem) { e.preventDefault(); add(parsed); } }}>
          <Input
            id="cp-live-add"
            label={ct(hl ? 'hlNewUrl' : 'liveNewUrl')}
            value={draft}
            placeholder={ct(hl ? 'hlPh' : 'livePh')}
            disabled={busy || full}
            maxLength={LIVE_URL_MAX}
            onValueChange={typed}
          />
          {problem ? <p class="lvl-err" role="alert">{problem}</p> : null}
          {full ? <p class="lvl-err" role="status">{ct('liveLimit', { max })}</p> : null}
        </div>
        {error ? <p class="cpm-warn" role="alert">{error}</p> : null}
      </div>
    </BottomSheet>
  );
}
