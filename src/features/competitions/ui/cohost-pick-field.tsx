// 建立賽事表單的協辦人欄（站長 12-03 下午第 1 項）：賽事還沒建立、沒有 cid，這裡只選人；
// 建立成功拿到 cid 後由 NewCompetitionPage 立刻呼叫 addCoHosts。選人 UI 與人員頁面板同一套（use-cohost-picker、.cpco-*），不加 CSS。

import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { Chip } from '@/ui/Chip';
import { Input } from '@/ui/Input';
import type { CompetitionsT } from '../i18n';
import { COHOST_MAX } from '../data/cohost';
import { useCoHostPicker, type PickedUser } from './use-cohost-picker';
import { FRIENDS_ENABLED } from '@/core/hidden-features';
import { FriendMark } from '@/ui/FriendMark';
import {
  directoryHintText,
  directoryLoadFailedText,
  directoryNoMatchText,
  directoryTruncatedText,
} from '@/features/events/data/directory-scope-text';

export interface CoHostPickFieldProps {
  ct: CompetitionsT;
  /** 父層保存的已選名單（換步驟時本元件會卸載）。 */
  value: readonly PickedUser[];
  onChange(next: readonly PickedUser[]): void;
  /** 排除：建立者本人。 */
  excludeUids: readonly string[];
  /** 正在確認選的人（驗證中）時回報 true；父層據此先不換步驟，免得卸載後丟掉這次的選擇。卸載時回報 false。 */
  onBusyChange?(busy: boolean): void;
}

export function CoHostPickField({ ct, value, onChange, excludeUids, onBusyChange }: CoHostPickFieldProps): JSX.Element {
  const picker = useCoHostPicker({
    enabled: true,
    excludeUids,
    existingCount: 0,
    initialPicked: value,
    onPickedChange: onChange,
    onVerifyingChange: onBusyChange,
  });
  // 卸載（例如收合）時驗證結果已作廢，不再算忙碌
  useEffect(() => () => onBusyChange?.(false), []);
  const hasQuery = picker.query.trim().length > 0;
  return (
    <section class="cpco" aria-label={ct('cohostTitle')}>
      <h2 class="cpco-h">
        <span>{ct('cohostTitle')}</span>
        <span class="cpco-n">{picker.picked.length}/{COHOST_MAX}</span>
      </h2>
      <p class="cps-cap">{ct('cohostCreateHint')}</p>
      {picker.remaining > 0 ? (
        <>
          <div class="cpco-find" onFocusCapture={picker.onFocus}>
            <Input
              type="search"
              label={ct('cohostSearchLabel')}
              placeholder={picker.limited ? directoryHintText() : ct('cohostSearch')}
              value={picker.query}
              onValueChange={picker.setQuery}
            />
          </div>
          {picker.dirState === 'loading' ? <p class="cps-cap" role="status">{ct('cohostLoading')}</p> : null}
          {picker.dirState === 'failed' ? <p class="cps-warn" role="alert">{directoryLoadFailedText()}</p> : null}
          {hasQuery && picker.dirState === 'ready' && picker.suggestions.length === 0 ? (
            <p class="cps-cap">{picker.limited ? directoryNoMatchText() : ct('cohostNoMatch')}</p>
          ) : null}
          {picker.suggestions.length > 0 ? (
            <ul class="cps-list cpco-drop" role="listbox" aria-label={ct('cohostSearchLabel')}>
              {picker.suggestions.map((user) => (
                <li role="option" aria-selected="false" key={user.uid}>
                  <button type="button" class="cpco-opt" disabled={picker.verifying} onClick={() => { void picker.pick(user.uid); }}>
                    {FRIENDS_ENABLED && <FriendMark uid={user.uid} />}{user.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {hasQuery && picker.truncated ? <p class="cps-cap">{directoryTruncatedText()}</p> : null}
          {picker.verifyFailed ? <p class="cps-warn" role="alert">{ct('cohostVerifyFailed')}</p> : null}
        </>
      ) : (
        <p class="cps-cap">{ct('cohostFull', { max: COHOST_MAX })}</p>
      )}
      {picker.picked.length > 0 ? (
        <div class="cps-chips">
          {picker.picked.map((p) => (
            <Chip key={p.uid} label={p.name} variant="soft" size="sm" onRemove={() => picker.unpick(p.uid)} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
