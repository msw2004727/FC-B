import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { Input } from '@/ui/Input';
import { Modal } from '@/ui/Modal';
import type { CompetitionsT } from '../i18n';
import { COHOST_MAX, type CoHostItem } from '../data/cohost';
import { errorOf, reasonText } from './feedback';
import { TrashIcon } from './shell';
import { useCoHostPicker, type PickedUser } from './use-cohost-picker';
import { FRIENDS_ENABLED } from '@/core/hidden-features';
import { FriendMark } from '@/ui/FriendMark';
import {
  directoryHintText,
  directoryLoadFailedText,
  directoryNoMatchText,
  directoryTruncatedText,
} from '@/features/events/data/directory-scope-text';

/**
 * 面板的 key：賽事或登入者一換就整個重掛，已選清單、搜尋字與進行中的驗證一起作廢（Opus 審 P2-2）。
 * 人員頁與建立成功頁都要用這個 key，不要各自拼字串。
 */
export function coHostPanelKey(cid: string, uid: string | null | undefined): string {
  return `${cid}:${uid ?? ''}`;
}

export interface CoHostAddResult { added: number; already: number; coHostCount: number }

export interface CoHostPanelProps {
  mode: 'staff' | 'create';
  ct: CompetitionsT;
  coHosts: readonly CoHostItem[];
  /** 主辦：每列垃圾桶、搜尋、委託鈕。 */
  canManage: boolean;
  /** 本人是共同主辦：自己那列出現「退出」鈕。 */
  canLeave: boolean;
  excludeUids: readonly string[];
  onAdd(uids: string[]): Promise<CoHostAddResult>;
  /** 委託成功後通知父層（staff 模式重讀名單；create 模式把 picked 加進本地清單）。 */
  onAdded?(picked: readonly PickedUser[], result: CoHostAddResult): void;
  onRemove?(uid: string): Promise<void>;
  onLeave?(): Promise<void>;
}

type Dialog =
  | { kind: 'add' }
  | { kind: 'remove'; uid: string; name: string }
  | { kind: 'leave' }
  | null;

export function CoHostPanel(props: CoHostPanelProps): JSX.Element {
  const { ct, coHosts, canManage, canLeave, excludeUids } = props;
  const picker = useCoHostPicker({
    enabled: canManage,
    excludeUids,
    existingCount: coHosts.length,
  });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | undefined>(undefined);
  const [done, setDone] = useState<number | null>(null);

  const openAdd = (): void => {
    if (picker.picked.length === 0 || busy) return;
    setErrorText(undefined);
    setDone(null);
    setDialog({ kind: 'add' });
  };
  const openRemove = (uid: string, name: string): void => {
    setErrorText(undefined);
    setDone(null);
    setDialog({ kind: 'remove', uid, name });
  };
  const openLeave = (): void => {
    setErrorText(undefined);
    setDone(null);
    setDialog({ kind: 'leave' });
  };
  const close = (): void => {
    if (busy) return;
    setDialog(null);
    setErrorText(undefined);
  };

  const confirmAdd = async (): Promise<void> => {
    const snapshot = [...picker.picked];
    if (snapshot.length === 0) return;
    setBusy(true);
    setErrorText(undefined);
    try {
      const result = await props.onAdd(snapshot.map(p => p.uid));
      setDone(result.added);
      props.onAdded?.(snapshot, result);
      picker.reset();
      setDialog(null);
    } catch (err) {
      const e = errorOf(err);
      setErrorText(reasonText(ct, e.reason, e.params));
    } finally {
      setBusy(false);
    }
  };

  const confirmRemove = async (uid: string): Promise<void> => {
    if (!props.onRemove) return;
    setBusy(true);
    setErrorText(undefined);
    try {
      await props.onRemove(uid);
      setDialog(null);
    } catch (err) {
      const e = errorOf(err);
      setErrorText(reasonText(ct, e.reason, e.params));
    } finally {
      setBusy(false);
    }
  };

  const confirmLeave = async (): Promise<void> => {
    if (!props.onLeave) return;
    setBusy(true);
    setErrorText(undefined);
    try {
      await props.onLeave();
      setDialog(null);
    } catch (err) {
      const e = errorOf(err);
      setErrorText(reasonText(ct, e.reason, e.params));
    } finally {
      setBusy(false);
    }
  };

  const suggestReady = picker.dirState === 'ready';
  const hasQuery = picker.query.trim().length > 0;
  const showFull = canManage && picker.remaining === 0 && picker.picked.length === 0;

  return (
    <section class={props.mode === 'staff' ? 'cps-card cpco' : 'cpco'} aria-label={ct('cohostTitle')}>
      <h2 class="cpco-h">
        <span>{ct('cohostTitle')}</span>
        <span class="cpco-n">{coHosts.length}/{COHOST_MAX}</span>
      </h2>

      {coHosts.length > 0 ? (
        <ul class="cps-list cpco-list">
          {coHosts.map(item => (
            <li class="cpco-li" key={item.uid}>
              <span class="cpco-name">{item.name}</span>
              {canManage && !item.self && props.onRemove ? (
                // s4b-mini：外觀 36、點擊區 44（同人員清單垃圾桶，step4b.css 既有規則，0 B；M3 審查 Q3-8）
                <span class="s4b-mini">
                  <button
                    type="button"
                    class="cps-iconbtn cps-iconbtn--flat"
                    aria-label={ct('cohostRemoveAria', { name: item.name })}
                    onClick={() => openRemove(item.uid, item.name)}
                  >
                    <TrashIcon />
                  </button>
                </span>
              ) : null}
              {canLeave && item.self ? (
                // s4b-mini：沿用人員頁垃圾桶那格的「內容寬度」按鈕樣式，不另寫 CSS
                <span class="s4b-mini"><Button variant="secondary" size="sm" onClick={openLeave}>{ct('cohostLeave')}</Button></span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : props.mode === 'staff' ? (
        <p class="cps-cap">{ct('cohostEmpty')}</p>
      ) : null}

      {canManage ? (
        <>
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
              {picker.dirState === 'loading' ? (
                <p class="cps-cap" role="status">{ct('cohostLoading')}</p>
              ) : null}
              {picker.dirState === 'failed' ? (
                <p class="cps-warn" role="alert">{directoryLoadFailedText()}</p>
              ) : null}
              {hasQuery && picker.suggestions.length === 0 && suggestReady ? (
                <p class="cps-cap">{picker.limited ? directoryNoMatchText() : ct('cohostNoMatch')}</p>
              ) : null}
              {picker.suggestions.length > 0 ? (
                <ul class="cps-list cpco-drop" role="listbox" aria-label={ct('cohostSearchLabel')}>
                  {picker.suggestions.map(user => (
                    <li role="option" aria-selected="false" key={user.uid}>
                      <button
                        type="button"
                        class="cpco-opt"
                        disabled={picker.verifying}
                        onClick={() => { void picker.pick(user.uid); }}
                      >
                        {FRIENDS_ENABLED && <FriendMark uid={user.uid} />}{user.name}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {hasQuery && picker.truncated ? <p class="cps-cap">{directoryTruncatedText()}</p> : null}
              {picker.verifyFailed ? (
                <p class="cps-warn" role="alert">{ct('cohostVerifyFailed')}</p>
              ) : null}
            </>
          ) : showFull ? (
            <p class="cps-cap">{ct('cohostFull', { max: COHOST_MAX })}</p>
          ) : null}

          {picker.picked.length > 0 ? (
            <div class="cps-chips">
              {picker.picked.map(p => (
                <Chip
                  key={p.uid}
                  label={p.name}
                  variant="soft"
                  size="sm"
                  onRemove={() => picker.unpick(p.uid)}
                />
              ))}
            </div>
          ) : null}

          {/* 建立成功頁沒選人時不畫委託鈕：避免三顆全寬鈕把「發布」稀釋（最終截圖觀察） */}
          {showFull || (props.mode === 'create' && picker.picked.length === 0) ? null : (
            // cps-actions：與上方搜尋框同樣 --space-4 間距、整列寬（沿用既有 class，不加 CSS）
            <div class="cps-actions">
              <Button
                variant="primary"
                disabled={picker.picked.length === 0 || busy}
                onClick={openAdd}
              >
                {picker.picked.length > 0 ? ct('cohostSubmit', { n: picker.picked.length }) : ct('cohostSubmitNone')}
              </Button>
            </div>
          )}

          {done !== null ? (
            <p class="cps-cap" role="status">{ct('cohostDone', { n: done })}</p>
          ) : null}
        </>
      ) : null}

      {dialog?.kind === 'add' ? (
        <Modal
          open
          class="d2-panel"
          title={ct('cohostConfirmTitle')}
          busy={busy}
          error={errorText}
          onClose={close}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={close}>{ct('cancel')}</Button>
              <Button variant="primary" loading={busy} disabled={busy} onClick={confirmAdd}>{ct('cohostConfirm')}</Button>
            </div>
          )}
        >
          {errorText ? null : <p class="cp3-modal-p cpco-p">{ct('cohostConfirmBody', { names: picker.picked.map(p => p.name).join('、') })}</p>}
        </Modal>
      ) : null}

      {dialog?.kind === 'remove' ? (
        <Modal
          open
          class="d2-panel"
          title={ct('cohostRemoveTitle')}
          busy={busy}
          error={errorText}
          onClose={close}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={close}>{ct('cancel')}</Button>
              <Button variant="danger" loading={busy} disabled={busy} onClick={() => confirmRemove(dialog.uid)}>{ct('remove')}</Button>
            </div>
          )}
        >
          {errorText ? null : <p class="cp3-modal-p cpco-p">{ct('cohostRemoveBody')}</p>}
        </Modal>
      ) : null}

      {dialog?.kind === 'leave' ? (
        <Modal
          open
          class="d2-panel"
          title={ct('cohostLeaveTitle')}
          busy={busy}
          error={errorText}
          onClose={close}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={close}>{ct('cancel')}</Button>
              <Button variant="danger" loading={busy} disabled={busy} onClick={confirmLeave}>{ct('cohostLeaveConfirm')}</Button>
            </div>
          )}
        >
          {errorText ? null : <p class="cp3-modal-p cpco-p">{ct('cohostLeaveBody')}</p>}
        </Modal>
      ) : null}
    </section>
  );
}
