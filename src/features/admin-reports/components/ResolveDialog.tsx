import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import type { ReportOutcome, ReportTargetRow } from '@/data/contract/callables';
import { lockBody } from '@/ui/Modal';
import { RadioGroup } from '@/ui/RadioGroup';
import { Textarea } from '@/ui/Textarea';

import { ReportCallError, resolveReport } from '../data/reports-data';
import { NO_NAME, OUTCOMES, OUTCOME_LABEL, typeLabel } from '../model';

export const NOTE_MAX = 200;

/** 伺服器錯誤碼 → 提示（伺服器 moderation-admin.js 的伺服器核對與錯誤碼）。 */
export function resolveErrorText(code: string, outcome: ReportOutcome, row: ReportTargetRow): string {
  switch (code) {
    case 'REPORT_ALREADY_RESOLVED':
      return '其他管理員已處理這筆檢舉';
    case 'REPORT_OUTCOME_MISMATCH':
      if (outcome === 'restricted') return '對方還沒停權，請先停權';
      if (row.targetType === 'event') return '活動還在，請先取消活動';
      if (row.targetType === 'team') return '俱樂部還在，請先刪除';
      return '內容還在，請先刪除';
    case 'REPORT_TARGET_NOT_FOUND':
      return '找不到這筆檢舉';
    case 'REPORT_FORBIDDEN':
      return '沒有權限';
    default:
      return '送出失敗，請重試';
  }
}

export interface ResolveDialogProps {
  row: ReportTargetRow;
  onClose: () => void;
  /** 標記成功（outcome、送出的備註）；伺服器回「已被處理」後關閉時 outcome 為 null。 */
  onDone: (outcome: ReportOutcome | null, note: string) => void;
  /** 測試替身用。 */
  submit?: typeof resolveReport;
}

/** 「標記結果」：四選一＋備註（選填 0／200）。處分要先在「處理」裡用既有功能做，伺服器只核對結果。 */
export function ResolveDialog({ row, onClose, onDone, submit = resolveReport }: ResolveDialogProps): JSX.Element {
  const [outcome, setOutcome] = useState<ReportOutcome | undefined>(undefined);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; text: string } | null>(null);
  const lock = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const alreadyResolved = error?.code === 'REPORT_ALREADY_RESOLVED';
  const latest = useRef({ busy, alreadyResolved, onClose, onDone });
  latest.current = { busy, alreadyResolved, onClose, onDone };

  const requestClose = (): void => {
    const cur = latest.current;
    if (cur.busy) return;
    // 已被別人處理：關閉時讓頁面重讀，顯示對方標的結果。
    if (cur.alreadyResolved) cur.onDone(null, '');
    else cur.onClose();
  };

  useEffect(() => {
    const unlock = lockBody(document.body);
    const releaseBack = pushOverlay(() => {
      requestClose();
      return true;
    });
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

  const isUser = row.targetType === 'user';
  const options = OUTCOMES.map((value) => ({
    value,
    label: OUTCOME_LABEL[value],
    // 使用者沒有「內容」可移除，伺服器對使用者一律回不符，先停用。
    disabled: isUser && value === 'content_removed',
  }));
  // 伺服器：原字串 ≤400、去控制字元與空白後 ≤200 字（以碼位計）。
  const noteTooLong = note.length > NOTE_MAX * 2 || Array.from(note.trim()).length > NOTE_MAX;
  const confirmDisabled = !outcome || busy || alreadyResolved || noteTooLong;

  const confirm = async (): Promise<void> => {
    if (!outcome || lock.current || alreadyResolved) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      await submit(row.reportTargetId, outcome, note);
      latest.current.onDone(outcome, note);
    } catch (err) {
      const code = err instanceof ReportCallError ? err.code : 'REPORT_FAILED';
      setError({ code, text: resolveErrorText(code, outcome, row) });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return createPortal(
    <div class="legacy-ui ar-dialog">
      <div class="modal-overlay open" aria-hidden="true" onClick={requestClose} />
      <div class="modal open ar-dlg" role="dialog" aria-modal="true" aria-labelledby="ar-dlg-title">
        <div class="modal-header">
          <h3 id="ar-dlg-title">標記結果</h3>
          <button ref={closeButton} type="button" class="modal-close ar-close" aria-label="關閉" onClick={requestClose}>
            ✕
          </button>
        </div>
        <div class="modal-body ar-dlg-body">
          <div class="ar-dlg-target">
            <span class="ar-chip">{typeLabel(row)}</span>
            <span class="ar-name" data-no-translate>{row.display.reportedName || NO_NAME}</span>
            <span class="ar-count">{row.count ?? 0} 人</span>
          </div>
          <RadioGroup
            label="結果"
            value={outcome}
            onValueChange={(v) => {
              setOutcome(v as ReportOutcome);
              if (!alreadyResolved) setError(null);
            }}
            options={options}
            disabled={busy || alreadyResolved}
            hint="移除內容、停權要先用「處理」裡的按鈕做"
          />
          {error ? <div class="ar-alert" role="alert">{error.text}</div> : null}
          <Textarea
            label="備註（選填）"
            value={note}
            maxLength={NOTE_MAX}
            rows={2}
            placeholder="只有管理員看得到"
            onValueChange={setNote}
          />
        </div>
        <div class="modal-actions ar-dlg-actions">
          <button type="button" class="outline-btn ar-btn" disabled={busy} onClick={requestClose}>取消</button>
          <button
            type="button"
            class="primary-btn ar-btn"
            data-act="confirm"
            disabled={confirmDisabled}
            aria-busy={busy || undefined}
            onClick={() => {
              confirm().catch(() => undefined);
            }}
          >
            {busy ? '送出中…' : '確定'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
