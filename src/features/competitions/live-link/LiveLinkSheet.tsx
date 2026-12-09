// 主辦「直播連結」面板（站長 12-09 選「貼網址自動辨識」）：賽程管理 → 場次 ⋮ → 直播連結。
// 一欄起、最多每個平台一欄；貼上就認出平台並換圖示。認不出、同平台重複都當場提示且不能儲存。
// 後端 setMatchLive 會再驗一次（live-platforms.ts），這裡的驗證只為了即時提示。
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import type { CompetitionsT } from '../i18n';
import { PlatformLogo } from './LiveLinks';
import { LIVE_LINKS_MAX, LIVE_URL_MAX, PLATFORMS, liveLinkUrl, parseLiveUrl, platformOf, type LiveLink } from './platforms';
import './live-link.css';

function LinkGlyph(): JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </svg>
  );
}

interface Row { link: LiveLink | null; err: string | null }

/** 每一欄的辨識結果。純函式，測試直接呼叫。 */
export function liveRows(ct: CompetitionsT, vals: readonly string[]): Row[] {
  const seen = new Set<string>();
  const list = PLATFORMS.map((p) => p.label).join('、');
  return vals.map((v) => {
    if (!v.trim()) return { link: null, err: null };
    const link = parseLiveUrl(v);
    if (!link) return { link: null, err: ct('liveBad', { list }) };
    if (seen.has(link.p)) return { link: null, err: ct('liveDup', { name: platformOf(link.p)?.label ?? '' }) };
    seen.add(link.p);
    return { link, err: null };
  });
}

export function LiveLinkSheet({
  ct,
  vsText,
  initial,
  busy = false,
  error = null,
  onClose,
  onSave,
}: {
  ct: CompetitionsT;
  vsText: string;
  initial: readonly LiveLink[];
  busy?: boolean;
  /** 送出失敗的訊息（後端拒絕、網路） */
  error?: string | null;
  onClose: () => void;
  onSave: (urls: string[]) => void;
}): JSX.Element {
  const [vals, setVals] = useState<string[]>(initial.length ? initial.map(liveLinkUrl) : ['']);
  const rows = liveRows(ct, vals);
  const hasErr = rows.some((r) => r.err);
  const canAdd = vals.length < LIVE_LINKS_MAX && vals[vals.length - 1]!.trim() !== '';
  const set = (i: number, v: string) => setVals(vals.map((x, j) => (j === i ? v : x)));
  return (
    <BottomSheet
      open
      class="d2-panel cph-flat"
      title={ct('liveTitle')}
      onClose={onClose}
      busy={busy}
      footer={(
        <div class="cps-footer">
          <Button variant="secondary" disabled={busy} onClick={onClose}>{ct('cancel')}</Button>
          <Button variant="primary" disabled={busy || hasErr} loading={busy} onClick={() => onSave(vals.map((v) => v.trim()).filter(Boolean))}>{ct('save')}</Button>
        </div>
      )}
    >
      <div class="cps-sheet-body">
        <p class="cp3-ctx">{vsText}</p>
        <div class="lvl-rows">
          {vals.map((v, i) => (
            <div key={i}>
              <div class="lvl-row">
                <span class="lvl-row__ic">{rows[i]!.link ? <PlatformLogo p={rows[i]!.link!.p} size={22} /> : <LinkGlyph />}</span>
                <Input
                  id={`cp-live-${i}`}
                  label={i === 0 ? ct('liveUrl') : ''}
                  value={v}
                  placeholder={ct('livePh')}
                  disabled={busy}
                  maxLength={LIVE_URL_MAX}
                  onValueChange={(value) => set(i, value)}
                />
              </div>
              {rows[i]!.err ? <p class="lvl-err" role="alert">{rows[i]!.err}</p> : null}
            </div>
          ))}
        </div>
        {canAdd ? (
          <Button variant="secondary" size="sm" class="lvl-add" disabled={busy} onClick={() => setVals([...vals, ''])}>{ct('liveAdd')}</Button>
        ) : null}
        {error ? <p class="cpm-warn" role="alert">{error}</p> : null}
      </div>
    </BottomSheet>
  );
}
