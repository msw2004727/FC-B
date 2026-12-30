import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import type { ReportTargetRow } from '@/data/contract/callables';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { lockBody } from '@/ui/Modal';

import { ReportCallError, resetReportedProfile } from '../data/reports-data';

/** 一句一段，只在標點後換行（R-UI-027）。 */
const BODY = ['暱稱會改成「新會員」，', '頭像會清除並刪除圖片，', '無法復原。', '需要留存請先截圖。'];

export interface ResetProfileDialogProps {
  row: ReportTargetRow;
  onClose: () => void;
  /** 重設成功；filesDeleted 為 false 表示圖片還沒刪完，可再按一次。 */
  onDone: (filesDeleted: boolean) => void;
  /** 這筆已被別人處理：由頁面關閉並重讀。 */
  onAlreadyResolved: () => void;
  /** 測試替身用。 */
  submit?: typeof resetReportedProfile;
}

/** 「重設暱稱與頭像」確認視窗：樣式照 ResolveDialog。只重設，不結案。 */
export function ResetProfileDialog({
  row,
  onClose,
  onDone,
  onAlreadyResolved,
  submit = resetReportedProfile,
}: ResetProfileDialogProps): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const ring = useActionRingControl();
  const latest = useRef({ onClose, onDone, onAlreadyResolved });
  latest.current = { onClose, onDone, onAlreadyResolved };

  /** 送出中不關（回 false，返回鍵繼續攔）。 */
  const requestClose = (): boolean => {
    if (lock.current) return false;
    latest.current.onClose();
    return true;
  };

  useEffect(() => {
    const unlock = lockBody(document.body);
    const releaseBack = pushOverlay(requestClose);
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      requestClose();
    };
    document.addEventListener('keydown', handleKey, true);
    closeButton.current?.focus();
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      releaseBack();
      unlock();
    };
  }, []);

  const confirm = async (): Promise<void> => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    ring.start();
    try {
      const { filesDeleted } = await submit(row.reportTargetId);
      if (await ring.succeed()) latest.current.onDone(filesDeleted);
    } catch (err) {
      const code = err instanceof ReportCallError ? err.code : 'REPORT_FAILED';
      if (code === 'REPORT_ALREADY_RESOLVED') latest.current.onAlreadyResolved();
      else setError(code === 'RESET_NOT_ALLOWED' ? '不能重設這位會員' : '重設失敗，請稍後再試');
    } finally {
      ring.fail();
      lock.current = false;
      setBusy(false);
    }
  };

  return createPortal(
    <div class="legacy-ui ar-dialog action-ring-spin">
      <div class="modal-overlay open" aria-hidden="true" onClick={requestClose} />
      <div class="modal open ar-dlg" role="dialog" aria-modal="true" aria-labelledby="ar-reset-title" aria-describedby="ar-reset-body">
        <div class="modal-header">
          <h3 id="ar-reset-title">重設暱稱與頭像</h3>
          <button ref={closeButton} type="button" class="modal-close ar-close" aria-label="關閉" onClick={requestClose}>
            ✕
          </button>
        </div>
        <div class="modal-body ar-dlg-body">
          <p id="ar-reset-body" class="ar-reset-text">{BODY.map((part) => <span key={part}>{part}</span>)}</p>
          {error ? <div class="ar-alert" role="alert">{error}</div> : null}
        </div>
        <div class="modal-actions ar-dlg-actions">
          <button type="button" class="outline-btn ar-btn" disabled={busy} onClick={requestClose}>取消</button>
          <ActionRingButton
            control={ring}
            busyLabel="重設中…"
            class="danger-btn ar-btn"
            data-act="reset-confirm"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => {
              confirm().catch(() => undefined);
            }}
          >
            重設
          </ActionRingButton>
        </div>
      </div>
    </div>,
    document.body,
  );
}
