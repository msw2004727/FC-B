// 共用確認框（定稿 8.2、8.3）：刪組、收緊預覽、退回籌備日共用。
// 有 ackLabel 才顯示勾選；未勾時主按鈕停用（無 0.6 秒防連點，重複點擊用 busy 擋）。
// 主按鈕 danger=true 走紅框、否則 primary；取消在左、主按鈕在右，打開時焦點在取消。

import type { JSX } from 'preact';
import { useEffect, useId, useState } from 'preact/hooks';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Modal } from '@/ui/Modal';
import type { CompetitionsT } from '../i18n';
import { reasonText } from './feedback';

export interface AckSheetProps {
  ct: CompetitionsT;
  title: string;
  /** 條列後果（每項一行，用 <ul class="cps-ack-list">） */
  lines?: readonly string[];
  /** 一段說明文字（<p class="cps-note">） */
  body?: string;
  /** 清單列（<ul class="cps-ack-rows">，每列單行不換行、超過省略） */
  rows?: readonly string[];
  /** 有值才顯示勾選；沒勾時主按鈕停用 */
  ackLabel?: string;
  okText: string;
  /** true＝主按鈕 variant="danger"（紅框）；false＝primary */
  danger?: boolean;
  busy: boolean;
  error?: { reason: string; params?: Record<string, unknown> } | null;
  onOk: () => void;
  onClose: () => void;
  /** harness 截圖用：一打開就是已勾。正式頁不帶。 */
  initialAcked?: boolean;
}

export function AckSheet(props: AckSheetProps): JSX.Element {
  const { ct, title, lines, body, rows, ackLabel, okText, danger, busy, error, onOk, onClose } = props;
  const cancelId = useId();
  const [acked, setAcked] = useState(ackLabel == null || props.initialAcked === true);

  useEffect(() => {
    document.getElementById(cancelId)?.focus({ preventScroll: true });
  }, [cancelId]);

  const okDisabled = busy || (ackLabel != null && !acked);

  return (
    <Modal
      open
      size="sm"
      class="d2-panel"
      title={title}
      busy={busy}
      onClose={onClose}
      footer={(
        <div class="cps-footer">
          <Button id={cancelId} variant="secondary" disabled={busy} onClick={onClose}>{ct('cancel')}</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={busy}
            disabled={okDisabled}
            onClick={() => { if (!okDisabled) onOk(); }}
          >
            {okText}
          </Button>
        </div>
      )}
    >
      <div class="cps-sheet-body">
        {lines && lines.length > 0 ? (
          <ul class="cps-ack-list">
            {lines.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        ) : null}
        {body ? <p class="cps-note">{body}</p> : null}
        {rows && rows.length > 0 ? (
          <ul class="cps-ack-rows">
            {rows.map((row, i) => <li key={i}>{row}</li>)}
          </ul>
        ) : null}
        {ackLabel != null ? (
          <Checkbox
            label={ackLabel}
            checked={acked}
            disabled={busy}
            onCheckedChange={setAcked}
          />
        ) : null}
        {error ? (
          <p class="cps-note cps-warn" role="alert">{reasonText(ct, error.reason, error.params)}</p>
        ) : null}
      </div>
    </Modal>
  );
}
