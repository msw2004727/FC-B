import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import { callFn } from '@/data/callables';
import type {
  AccountDeletionCancelResponse,
  AccountDeletionConfirmResponse,
  AccountDeletionDryRunResponse,
  AccountDeletionListResponse,
  AccountDeletionListRow,
  AccountDeletionReasonCode,
  AccountDeletionResumeResponse,
} from '@/data/contract/callables';
import { useT } from '@/i18n/i18n';
import { lockBody } from '@/ui/Modal';
import { toast } from '@/ui/Toast';

import {
  CANCEL_REASONS,
  RESUME_REASONS,
  callErrorCode,
  canResume,
  cancelDisabledReason,
  cancelErrorKind,
  cancelHint,
  cursorOf,
  deadlineParts,
  execStarted,
  lateStep,
  manualNote,
  resumeEnabled,
  resumeErrorKind,
  stuckStep,
  type CancelDisabledReason,
  type Cursor,
} from './model';
import { ConfirmDialog, TrialSection, blockLabel } from './ConfirmParts';
import { confirmBlock, dryRunErrorKind, type Trial } from './confirm-model';

export interface AccountDeletionApi {
  dryRun(caseId: string): Promise<AccountDeletionDryRunResponse>;
  confirm(caseId: string, summaryHash: string): Promise<AccountDeletionConfirmResponse>;
  list(): Promise<AccountDeletionListResponse>;
  cancel(caseId: string, reasonCode: AccountDeletionReasonCode): Promise<AccountDeletionCancelResponse>;
  resume(caseId: string, reasonCode: AccountDeletionReasonCode): Promise<AccountDeletionResumeResponse>;
}

export const liveAccountDeletionApi: AccountDeletionApi = {
  async dryRun(caseId: string): Promise<AccountDeletionDryRunResponse> {
    const res = await callFn('accountDeletionAdmin', { action: 'dryRun', caseId });
    return res as AccountDeletionDryRunResponse;
  },
  async confirm(caseId: string, summaryHash: string): Promise<AccountDeletionConfirmResponse> {
    const res = await callFn('accountDeletionAdmin', { action: 'confirm', caseId, summaryHash });
    return res as AccountDeletionConfirmResponse;
  },
  async list(): Promise<AccountDeletionListResponse> {
    const res = await callFn('accountDeletionAdmin', { action: 'list' });
    return res as AccountDeletionListResponse;
  },
  async cancel(caseId: string, reasonCode: AccountDeletionReasonCode): Promise<AccountDeletionCancelResponse> {
    const res = await callFn('accountDeletionAdmin', { action: 'cancel', caseId, reasonCode });
    return res as AccountDeletionCancelResponse;
  },
  async resume(caseId: string, reasonCode: AccountDeletionReasonCode): Promise<AccountDeletionResumeResponse> {
    const res = await callFn('accountDeletionAdmin', { action: 'resume', caseId, reasonCode });
    return res as AccountDeletionResumeResponse;
  },
};

export interface AccountDeletionPanelProps {
  onBack: () => void;
  api?: AccountDeletionApi;
  now?: () => number;
  /** 試算過期要自動停用「確認刪除」：定時重畫的間隔（測試可調短） */
  tickMs?: number;
}

type TFunc = ReturnType<typeof useT>;

const BTN = 'min-height:44px;min-width:7.5rem;white-space:nowrap';
const MUTED = 'color:var(--text-muted);font-size:.8rem';
const NOWRAP = 'white-space:nowrap';

function stateLabel(t: TFunc, state: string | null): string {
  switch (state) {
    case 'cooling_off':
      return t('admin-users.deletion.state.cooling_off');
    case 'pending_duties':
      return t('admin-users.deletion.state.pending_duties');
    case 'awaiting_confirmation':
      return t('admin-users.deletion.state.awaiting_confirmation');
    case 'executing':
      return t('admin-users.deletion.state.executing');
    case 'manual_review':
      return t('admin-users.deletion.state.manual_review');
    default:
      return t('admin-users.deletion.state.unknown');
  }
}

function stepNoLabel(t: TFunc, cursor: Cursor): string {
  switch (cursor) {
    case 'step1_lockout':
      return t('admin-users.deletion.stepNo.step1_lockout');
    case 'step2_wait':
      return t('admin-users.deletion.stepNo.step2_wait');
    default:
      return t('admin-users.deletion.stepNo.step3_ready');
  }
}

function stepTextLabel(t: TFunc, cursor: Cursor): string {
  switch (cursor) {
    case 'step1_lockout':
      return t('admin-users.deletion.stepText.step1_lockout');
    case 'step2_wait':
      return t('admin-users.deletion.stepText.step2_wait');
    default:
      return t('admin-users.deletion.stepText.step3_ready');
  }
}

function reasonLabel(t: TFunc, code: AccountDeletionReasonCode): string {
  switch (code) {
    case 'user_request_via_support':
      return t('admin-users.deletion.reason.user_request_via_support');
    case 'duplicate_case':
      return t('admin-users.deletion.reason.duplicate_case');
    case 'identity_unverified':
      return t('admin-users.deletion.reason.identity_unverified');
    case 'legal_obligation':
      return t('admin-users.deletion.reason.legal_obligation');
    case 'system_error':
      return t('admin-users.deletion.reason.system_error');
    default:
      return t('admin-users.deletion.reason.other');
  }
}

function cancelDisabledLabel(t: TFunc, reason: CancelDisabledReason): string {
  switch (reason) {
    case 'snapshotInvalid':
      return t('admin-users.deletion.disabled.snapshotInvalid');
    case 'recordInvalid':
      return t('admin-users.deletion.disabled.recordInvalid');
    default:
      return t('admin-users.deletion.disabled.noSnapshot');
  }
}

function Badge({ state }: { state: string | null }): JSX.Element {
  const t = useT();
  const tone =
    state === 'manual_review' ? 'var(--danger)' : state === 'executing' ? 'var(--warning)' : 'var(--text-muted)';
  return (
    <span
      style={`${NOWRAP};font-size:.75rem;font-weight:700;color:${tone};border:1px solid ${tone};border-radius:999px;padding:.05rem .55rem`}
    >
      {stateLabel(t, state)}
    </span>
  );
}

interface CaseCardProps {
  cardKey: string;
  row: AccountDeletionListRow;
  enabled: boolean;
  nowMs: number;
  queued: boolean;
  onCancel: () => void;
  onResume: () => void;
  trial: Trial | undefined;
  dryBusy: boolean;
  onDryRun: () => void;
  onConfirm: () => void;
}

function CaseCard({
  cardKey,
  row,
  enabled,
  nowMs,
  queued,
  onCancel,
  onResume,
  trial,
  dryBusy,
  onDryRun,
  onConfirm,
}: CaseCardProps): JSX.Element {
  const t = useT();
  const awaiting = row.state === 'awaiting_confirmation' && row.caseId !== null;
  const block = trial ? confirmBlock(trial, enabled, nowMs) : null;
  const dryDisabled = dryBusy || !enabled;
  const started = execStarted(row);
  const late = lateStep(row);
  const showCancel = !late;
  const cancelReason = cancelDisabledReason(row);
  const cancelDisabled = cancelReason !== null || row.caseId === null;
  const hint = cancelHint(row);
  const showResume = canResume(row) || queued;
  const resumeOk = !queued && resumeEnabled(row, enabled) && row.caseId !== null;
  const cursor = cursorOf(row);
  const stuck = queued ? null : stuckStep(row);
  const note = queued ? null : manualNote(row);
  const dl = deadlineParts(row.deadlineAt, nowMs);
  const name = row.displayName || t('admin-users.deletion.noName');

  const reasons: string[] = [];
  if (showCancel && hint !== null) reasons.push(cancelDisabledLabel(t, hint));
  if (showResume && !resumeOk && !queued && canResume(row) && !enabled) {
    reasons.push(t('admin-users.deletion.disabled.switchOff'));
  }
  if (awaiting && !trial && !enabled) reasons.push(t('admin-users.deletion.confirm.disabled.switchOff'));
  if (awaiting && trial) {
    const label = blockLabel(t, block, trial);
    if (label) reasons.push(label);
  }

  return (
    <div class="admin-user-card" style="flex-direction:column;gap:.45rem" data-case={cardKey}>
      <div style="display:flex;align-items:center;gap:.5rem;width:100%;min-width:0">
        <span style="color:var(--text-primary);font-weight:700;white-space:nowrap">{name}</span>
        <Badge state={row.state} />
        <span style={`${MUTED};margin-left:auto;font-family:ui-monospace,Consolas,monospace;${NOWRAP}`}>
          {row.caseId ?? '—'}
        </span>
      </div>
      <p style="display:flex;flex-wrap:wrap;column-gap:.9rem;row-gap:.1rem;margin:0;font-size:.82rem;color:var(--text-secondary)">
        {started ? (
          stuck ? (
            <span style={NOWRAP} data-stuck-step="">
              {stuck.kind === 'stuck'
                ? t('admin-users.deletion.stuckAt', { text: t(stuck.textKey) })
                : t('admin-users.deletion.stepUnknown')}
            </span>
          ) : cursor ? (
            <span style={NOWRAP}>
              {t('admin-users.deletion.step', { no: stepNoLabel(t, cursor), text: stepTextLabel(t, cursor) })}
            </span>
          ) : (
            <span style={NOWRAP}>{t('admin-users.deletion.stepUnknown')}</span>
          )
        ) : null}
        <span style={NOWRAP}>
          {dl === null
            ? t('admin-users.deletion.deadlineUnknown')
            : dl.overdue
              ? t('admin-users.deletion.deadlineOverdue', { date: dl.date })
              : t('admin-users.deletion.deadline', { date: dl.date, days: dl.days })}
        </span>
        {started ? (
          <span style={NOWRAP}>
            {row.hasValidSnapshot ? t('admin-users.deletion.snapshotYes') : t('admin-users.deletion.snapshotNo')}
          </span>
        ) : null}
      </p>
      {note ? (
        <p
          style={`margin:0;font-size:.8rem;font-weight:${note.tone === 'danger' ? 700 : 600};color:var(--${note.tone});white-space:nowrap`}
          data-manual-note={note.tone}
        >
          {t(note.key, note.params)}
        </p>
      ) : null}
      {late && canResume(row) && !queued ? (
        <p style="margin:0;font-size:.8rem;color:var(--danger);white-space:nowrap" data-late-note="">
          {t('admin-users.deletion.lateNote')}
        </p>
      ) : null}
      {!enabled && showResume && resumeOk ? (
        <p
          style="margin:0;font-size:.8rem;color:var(--warning);font-weight:600;white-space:nowrap"
          data-off-exception=""
        >
          {t('admin-users.deletion.offException')}
        </p>
      ) : null}
      {queued ? (
        <p style="margin:0;font-size:.82rem;color:var(--success);font-weight:700;white-space:nowrap" data-queued="">
          {t('admin-users.deletion.queued')}
        </p>
      ) : null}
      {awaiting && trial ? <TrialSection trial={trial} block={block} /> : null}
      <div style="display:flex;gap:.5rem;flex-wrap:wrap;justify-content:center;width:100%">
        {showCancel ? (
          <button
            type="button"
            class="outline-btn"
            style={`${BTN}${cancelDisabled ? ';opacity:.4;cursor:not-allowed' : ''}`}
            disabled={cancelDisabled}
            data-act="cancel"
            onClick={() => {
              if (!cancelDisabled) onCancel();
            }}
          >
            {t('admin-users.deletion.cancelBtn')}
          </button>
        ) : null}
        {showResume ? (
          <button
            type="button"
            class="primary-btn"
            style={`${BTN}${resumeOk ? '' : ';opacity:.4;cursor:not-allowed'}`}
            disabled={!resumeOk}
            aria-disabled={!resumeOk || undefined}
            data-act="resume"
            onClick={() => {
              if (resumeOk) onResume();
            }}
          >
            {queued ? t('admin-users.deletion.queuedBtn') : t('admin-users.deletion.resumeBtn')}
          </button>
        ) : null}
        {awaiting ? (
          <button
            type="button"
            class={trial ? 'outline-btn' : 'primary-btn'}
            style={`${BTN}${dryDisabled && !dryBusy ? ';opacity:.4;cursor:not-allowed' : ''}`}
            disabled={dryDisabled}
            aria-busy={dryBusy || undefined}
            data-act="dry-run"
            onClick={() => {
              if (!dryDisabled) onDryRun();
            }}
          >
            {dryBusy
              ? t('admin-users.deletion.confirm.dryRunning')
              : trial
                ? t('admin-users.deletion.confirm.rerunBtn')
                : t('admin-users.deletion.confirm.dryRunBtn')}
          </button>
        ) : null}
        {awaiting && trial ? (
          <button
            type="button"
            class="danger-btn"
            style={`${BTN}${block !== null ? ';opacity:.4;cursor:not-allowed' : ''}`}
            disabled={block !== null || dryBusy}
            data-act="confirm-delete"
            onClick={() => {
              if (block === null && !dryBusy) onConfirm();
            }}
          >
            {t('admin-users.deletion.confirm.confirmBtn')}
          </button>
        ) : null}
      </div>
      {reasons.length > 0 ? (
        <p
          style={`${MUTED};margin:0;width:100%;text-align:center;display:flex;flex-wrap:wrap;justify-content:center;column-gap:.8rem`}
          data-disabled-reason=""
        >
          {reasons.map((text) => (
            <span key={text} style={NOWRAP}>
              {text}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

function Alert({
  tone,
  text,
  action,
}: {
  tone: 'danger' | 'warning';
  text: string;
  action?: JSX.Element;
}): JSX.Element {
  const color = tone === 'danger' ? 'var(--danger)' : 'var(--warning)';
  return (
    <div
      role="alert"
      data-alert={tone}
      style={`margin-top:.7rem;border:1px solid ${color};border-left-width:4px;border-radius:var(--radius-sm);padding:.5rem .7rem;display:flex;align-items:center;gap:.6rem;flex-wrap:wrap`}
    >
      <span style={`color:${color};font-weight:700;white-space:nowrap`}>{text}</span>
      {action ?? null}
    </div>
  );
}

type DialogDone = { kind: 'cancelled' } | { kind: 'reload' } | { kind: 'queued' };

interface AlertState {
  tone: 'danger' | 'warning';
  text: string;
  toResume?: boolean;
}

interface DialogProps {
  kind: 'cancel' | 'resume';
  row: AccountDeletionListRow;
  enabled: boolean;
  nowMs: number;
  api: AccountDeletionApi;
  onClose: () => void;
  onSwitch: () => void;
  onDone: (result: DialogDone) => void;
  onStale: () => void;
}

function Dialog({
  kind,
  row,
  enabled,
  nowMs,
  api,
  onClose,
  onSwitch,
  onDone,
  onStale,
}: DialogProps): JSX.Element {
  const t = useT();
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [alert, setAlert] = useState<AlertState | null>(null);
  const lock = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const latest = useRef({ busy, onClose, t });
  latest.current = { busy, onClose, t };

  useEffect(() => {
    const unlock = lockBody(document.body);
    const requestCloseFromOverlay = (): boolean => {
      if (latest.current.busy) {
        toast.show({ message: latest.current.t('admin-users.deletion.dialog.sending'), tone: 'info' });
        return true;
      }
      latest.current.onClose();
      return true;
    };
    const releaseBack = pushOverlay(requestCloseFromOverlay);
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      requestCloseFromOverlay();
    };
    document.addEventListener('keydown', handleKey, true);
    closeButton.current?.focus();
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      releaseBack();
      unlock();
    };
  }, []);

  const isCancel = kind === 'cancel';
  const late = lateStep(row);
  const cursor = cursorOf(row);
  const dl = deadlineParts(row.deadlineAt, nowMs);
  const caseId = row.caseId;
  const name = row.displayName || t('admin-users.deletion.noName');

  const requestClose = (): void => {
    if (busy) {
      toast.show({ message: t('admin-users.deletion.dialog.sending'), tone: 'info' });
      return;
    }
    onClose();
  };

  const submit = async (): Promise<void> => {
    if (lock.current || busy || locked) return;
    if (!reason) {
      setMissing(true);
      return;
    }
    if (caseId === null) return;
    const reasonCode = reason as AccountDeletionReasonCode;
    lock.current = true;
    setBusy(true);
    setAlert(null);
    try {
      if (isCancel) {
        const res = await api.cancel(caseId, reasonCode);
        if (res.cancelled) {
          toast.show({ message: t('admin-users.deletion.toast.cancelled'), tone: 'success' });
          onDone({ kind: 'cancelled' });
        } else {
          const why = res.reason ?? '';
          let text: string;
          if (why === 'request_changed') {
            text = t('admin-users.deletion.error.changed');
          } else if (why === 'restore_snapshot_invalid') {
            text = t('admin-users.deletion.error.snapshotInvalid');
          } else if (why === 'restore_failed' || why === 'cancel_commit_failed') {
            text = t('admin-users.deletion.error.restoreFailed');
          } else {
            text = t('admin-users.deletion.error.cancelFailed');
          }
          setAlert({ tone: 'danger', text });
          setLocked(true);
          onStale();
        }
      } else {
        const res = await api.resume(caseId, reasonCode);
        if (!res.resumed) {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.changed') });
          setLocked(true);
          onStale();
          return;
        }
        if (res.resumeCursor === 'step1_lockout') {
          const ok = res.state === 'executing';
          toast.show({
            message: ok
              ? t('admin-users.deletion.toast.step1Done')
              : t('admin-users.deletion.toast.step1Failed'),
            tone: ok ? 'success' : 'error',
          });
          onDone({ kind: 'reload' });
        } else {
          toast.show({ message: t('admin-users.deletion.toast.queued'), tone: 'success' });
          onDone({ kind: 'queued' });
        }
      }
    } catch (err) {
      const code = callErrorCode(err);
      if (isCancel) {
        const k = cancelErrorKind(code);
        if (k === 'leased') {
          setAlert({ tone: 'warning', text: t('admin-users.deletion.error.leased') });
        } else if (k === 'noSnapshot') {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.noSnapshot'), toResume: true });
          setLocked(true);
          onStale();
        } else if (k === 'tooLate') {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.tooLate'), toResume: true });
          setLocked(true);
          onStale();
        } else if (k === 'cancelNotAllowed') {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.cancelNotAllowed') });
          setLocked(true);
          onStale();
        } else if (k === 'ownerOnly') {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.ownerOnly') });
          setLocked(true);
        } else {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.cancelFailed') });
        }
      } else {
        const k = resumeErrorKind(code);
        if (k === 'leased') {
          setAlert({ tone: 'warning', text: t('admin-users.deletion.error.leased') });
        } else if (k === 'resumeNotAllowed') {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.resumeNotAllowed') });
          setLocked(true);
          onStale();
        } else if (k === 'resumeDisabled') {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.resumeDisabled') });
          setLocked(true);
        } else if (k === 'ownerOnly') {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.ownerOnly') });
          setLocked(true);
        } else {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.resumeFailed') });
        }
      }
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };

  const resumeFromText = cursor
    ? t('admin-users.deletion.dialog.resumeFrom', { no: stepNoLabel(t, cursor), text: stepTextLabel(t, cursor) })
    : t('admin-users.deletion.stepUnknown');
  const resumeDeadlineText =
    dl !== null && !dl.overdue
      ? t('admin-users.deletion.dialog.resumeDeadline', { date: dl.date, days: dl.days })
      : t('admin-users.deletion.dialog.resumeDeadlinePlain');
  const options = isCancel ? CANCEL_REASONS : RESUME_REASONS;
  const confirmClass = isCancel || late ? 'danger-btn' : 'primary-btn';
  const confirmDisabled = busy || locked;

  return createPortal(
    <div class="legacy-ui">
      <div class="modal-overlay open" aria-hidden="true" onClick={requestClose} />
      <div
        class="modal open"
        id="account-deletion-admin-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ada-title"
      >
        <div class="modal-header">
          <h3 id="ada-title">
            {isCancel
              ? t('admin-users.deletion.dialog.cancelTitle')
              : t('admin-users.deletion.dialog.resumeTitle')}
          </h3>
          <button
            ref={closeButton}
            type="button"
            class="modal-close"
            style="width:44px;height:44px"
            aria-label={t('admin-users.deletion.dialog.close')}
            onClick={requestClose}
          >
            ✕
          </button>
        </div>
        <div class="modal-body">
          <p style="margin:0;display:flex;gap:.6rem;align-items:center;flex-wrap:wrap">
            <span style="color:var(--text-primary);font-weight:700;white-space:nowrap">{name}</span>
            <span style={`${MUTED};font-family:ui-monospace,Consolas,monospace`}>{caseId ?? '—'}</span>
          </p>
          {isCancel ? (
            <>
              <p style="margin:.35rem 0 0;white-space:nowrap">
                {execStarted(row)
                  ? t('admin-users.deletion.dialog.cancelNoteExec')
                  : t('admin-users.deletion.dialog.cancelNotePre')}
              </p>
              <p style="margin:.35rem 0 0;white-space:nowrap">{t('admin-users.deletion.dialog.cancelKeep')}</p>
            </>
          ) : (
            <>
              <p
                style="margin:.35rem 0 0;color:var(--text-primary);font-weight:700;white-space:nowrap"
                data-resume-step=""
              >
                {resumeFromText}
              </p>
              <p style="margin:.1rem 0 0;white-space:nowrap">{resumeDeadlineText}</p>
              {!enabled ? (
                <p style="margin:.1rem 0 0;color:var(--warning);font-weight:600;white-space:nowrap">
                  {t('admin-users.deletion.dialog.resumeOff')}
                </p>
              ) : null}
              {late ? (
                <p style="margin:.1rem 0 0;color:var(--danger);font-weight:600;white-space:nowrap">
                  {t('admin-users.deletion.dialog.resumeLate')}
                </p>
              ) : null}
            </>
          )}
          <div class="ce-form" style="margin-top:.7rem">
            <div class="ce-row">
              <label for="ada-reason">{t('admin-users.deletion.dialog.reason')}</label>
              <select
                id="ada-reason"
                value={reason}
                disabled={busy || locked}
                aria-invalid={missing || undefined}
                style={`min-height:44px${missing ? ';border-color:var(--danger);box-shadow:0 0 0 1px var(--danger)' : ''}`}
                onChange={(event) => {
                  setReason(event.currentTarget.value);
                  setMissing(false);
                }}
              >
                <option value="" disabled>
                  {t('admin-users.deletion.dialog.reasonPlaceholder')}
                </option>
                {options.map((code) => (
                  <option key={code} value={code}>
                    {reasonLabel(t, code)}
                  </option>
                ))}
              </select>
              {missing ? (
                <p
                  style="margin:.25rem 0 0;color:var(--danger);font-size:.8rem;font-weight:600"
                  data-missing=""
                >
                  {t('admin-users.deletion.dialog.reasonMissing')}
                </p>
              ) : null}
            </div>
          </div>
          {alert ? (
            <Alert
              tone={alert.tone}
              text={alert.text}
              action={
                alert.toResume && canResume(row) ? (
                  <button type="button" class="primary-btn" style={BTN} data-act="to-resume" onClick={onSwitch}>
                    {t('admin-users.deletion.dialog.toResume')}
                  </button>
                ) : undefined
              }
            />
          ) : null}
        </div>
        <div class="modal-actions" style="justify-content:center">
          <button type="button" class="outline-btn" style={BTN} disabled={busy} onClick={requestClose}>
            {t('admin-users.deletion.dialog.back')}
          </button>
          <button
            type="button"
            class={confirmClass}
            data-act="confirm"
            style={`${BTN}${locked ? ';opacity:.4;cursor:not-allowed' : ''}`}
            disabled={confirmDisabled}
            aria-busy={busy || undefined}
            onClick={() => {
              void submit();
            }}
          >
            {busy
              ? t('admin-users.deletion.dialog.sending')
              : isCancel
                ? t('admin-users.deletion.dialog.confirmCancel')
                : t('admin-users.deletion.dialog.confirmResume')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function AccountDeletionPanel({
  onBack,
  api = liveAccountDeletionApi,
  now,
  tickMs = 60_000,
}: AccountDeletionPanelProps): JSX.Element {
  const t = useT();
  const nowFn = now ?? Date.now;
  const [trials, setTrials] = useState<Record<string, Trial>>({});
  const [dryBusy, setDryBusy] = useState<Record<string, boolean>>({});
  const dryLock = useRef<Set<string>>(new Set());
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [items, setItems] = useState<AccountDeletionListRow[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const [limit, setLimit] = useState(0);
  const [open, setOpen] = useState<{ kind: 'cancel' | 'resume'; caseId: string } | null>(null);
  const [queued, setQueued] = useState<Record<string, boolean>>({});
  const seq = useRef(0);
  const stale = useRef(false);

  const applyList = useCallback((res: AccountDeletionListResponse): void => {
    setItems(res.items);
    setEnabled(res.enabled);
    setTruncated(res.truncated);
    setLimit(res.limit);
    setQueued((prev) => {
      const next: Record<string, boolean> = {};
      for (const row of res.items) {
        const cid = row.caseId;
        if (cid === null || prev[cid] !== true) continue;
        if (row.state === 'manual_review') continue;
        next[cid] = true;
      }
      return next;
    });
  }, []);

  const load = useCallback(async (): Promise<void> => {
    const mySeq = ++seq.current;
    setStatus('loading');
    try {
      const res = await api.list();
      if (mySeq !== seq.current) return;
      applyList(res);
      setStatus('ready');
    } catch {
      if (mySeq !== seq.current) return;
      setStatus('error');
    }
  }, [api, applyList]);

  // 確認刪除成功後重讀清單；不切到載入中，失敗時保留本機「執行中」並給不阻擋的提示
  const refreshAfterConfirm = async (): Promise<void> => {
    const mySeq = ++seq.current;
    try {
      const res = await api.list();
      if (mySeq !== seq.current) return;
      applyList(res);
    } catch {
      if (mySeq !== seq.current) return;
      toast.show({ message: t('admin-users.deletion.confirm.toast.reloadFailed'), tone: 'warning' });
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  // 試算有效期限到了要自動停用「確認刪除」：定時重畫
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), tickMs);
    return () => clearInterval(id);
  }, [tickMs]);

  const runDry = async (caseId: string): Promise<void> => {
    if (dryLock.current.has(caseId)) return;
    dryLock.current.add(caseId);
    setDryBusy((m) => ({ ...m, [caseId]: true }));
    try {
      const res = await api.dryRun(caseId);
      setTrials((m) => ({ ...m, [caseId]: { res, receivedAt: nowFn(), stale: null } }));
    } catch (err) {
      const kind = dryRunErrorKind(callErrorCode(err));
      if (kind === 'switchOff') setEnabled(false);
      toast.show({ message: t(`admin-users.deletion.confirm.error.dryRun.${kind}`), tone: 'error' });
      // 申請已變動（撤回、已開始執行、不存在）：重讀清單，不讓卡片停在舊狀態
      if (kind === 'changed') void load();
    } finally {
      dryLock.current.delete(caseId);
      setDryBusy((m) => ({ ...m, [caseId]: false }));
    }
  };

  const handleClose = (): void => {
    setOpen(null);
    if (stale.current) {
      stale.current = false;
      void load();
    }
  };

  const handleDone = (result: DialogDone): void => {
    if (!open) return;
    const cid = open.caseId;
    stale.current = false;
    setOpen(null);
    if (result.kind === 'cancelled') {
      setItems((list) => list.filter((row) => row.caseId !== cid));
      return;
    }
    if (result.kind === 'reload') {
      void load();
      return;
    }
    setQueued((prev) => ({ ...prev, [cid]: true }));
    setItems((list) => list.map((row) => (row.caseId === cid ? { ...row, state: 'executing' } : row)));
  };

  const nowMs = nowFn();
  const target = open ? items.find((row) => row.caseId === open.caseId) : undefined;
  const confirmTrial = confirmFor === null ? undefined : trials[confirmFor];
  const confirmRow = confirmFor === null ? undefined : items.find((row) => row.caseId === confirmFor);

  return (
    <div class="legacy-ui">
      <section
        class="page active"
        id="page-admin-deletion"
        style="padding:0 .75rem 1rem;max-width:760px;margin:0 auto"
      >
        <div class="page-header admin-user-page-header">
          <button type="button" class="back-btn" aria-label={t('admin-users.deletion.back')} onClick={onBack}>
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                d="M15 6l-6 6 6 6"
                fill="none"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <div class="page-search-title-wrap admin-user-page-heading">
            <h2 class="page-header-title">{t('admin-users.deletion.title')}</h2>
          </div>
        </div>
        {status === 'loading' ? (
          <div class="reg-loading" role="status">
            {t('admin-users.deletion.loading')}
          </div>
        ) : null}
        {status === 'error' ? (
          <div
            role="alert"
            style="display:flex;flex-direction:column;align-items:center;gap:.6rem;padding:1rem 0"
          >
            <p style="margin:0;color:var(--text-muted)">{t('admin-users.deletion.loadFailed')}</p>
            <button
              type="button"
              class="outline-btn"
              style="min-height:44px"
              onClick={() => {
                void load();
              }}
            >
              {t('admin-users.deletion.retry')}
            </button>
          </div>
        ) : null}
        {status === 'ready' ? (
          <>
            {!enabled ? (
              <div
                role="status"
                data-switch-off=""
                style="margin:0 0 .6rem;border:1px solid var(--warning);border-left-width:4px;border-radius:var(--radius-sm);padding:.5rem .75rem;color:var(--warning);font-weight:700;white-space:nowrap"
              >
                {t('admin-users.deletion.switchOff')}
              </div>
            ) : null}
            {truncated ? (
              <div
                role="status"
                data-truncated=""
                style="margin:0 0 .6rem;border:1px solid var(--warning);border-left-width:4px;border-radius:var(--radius-sm);padding:.5rem .75rem;color:var(--warning);font-weight:700;white-space:nowrap"
              >
                {t('admin-users.deletion.truncated', { limit })}
              </div>
            ) : null}
            {items.length === 0 ? (
              <p style="text-align:center;color:var(--text-muted);padding:1rem 0">
                {t('admin-users.deletion.empty')}
              </p>
            ) : (
              <div class="admin-card-list">
                {items.map((row, index) => {
                  const cardKey = row.caseId ?? String(index);
                  return (
                    <CaseCard
                      key={cardKey}
                      cardKey={cardKey}
                      row={row}
                      enabled={enabled}
                      nowMs={nowMs}
                      queued={row.caseId !== null && queued[row.caseId] === true}
                      onCancel={() => {
                        if (row.caseId === null) return;
                        stale.current = false;
                        setOpen({ kind: 'cancel', caseId: row.caseId });
                      }}
                      onResume={() => {
                        if (row.caseId === null) return;
                        stale.current = false;
                        setOpen({ kind: 'resume', caseId: row.caseId });
                      }}
                      trial={row.caseId === null ? undefined : trials[row.caseId]}
                      dryBusy={row.caseId !== null && dryBusy[row.caseId] === true}
                      onDryRun={() => {
                        if (row.caseId !== null) void runDry(row.caseId);
                      }}
                      onConfirm={() => {
                        if (row.caseId === null) return;
                        stale.current = false;
                        setConfirmFor(row.caseId);
                      }}
                    />
                  );
                })}
              </div>
            )}
          </>
        ) : null}
      </section>
      {open && target ? (
        <Dialog
          key={`${open.kind}-${open.caseId}`}
          kind={open.kind}
          row={target}
          enabled={enabled}
          nowMs={nowMs}
          api={api}
          onClose={handleClose}
          onSwitch={() => {
            stale.current = false;
            setOpen({ kind: 'resume', caseId: open.caseId });
          }}
          onDone={handleDone}
          onStale={() => {
            stale.current = true;
          }}
        />
      ) : null}
      {confirmTrial && confirmFor !== null ? (
        <ConfirmDialog
          key={`confirm-${confirmFor}`}
          name={confirmRow?.displayName || t('admin-users.deletion.noName')}
          caseId={confirmFor}
          trial={confirmTrial}
          block={confirmBlock(confirmTrial, enabled, nowMs)}
          confirm={(caseId, hash) => api.confirm(caseId, hash)}
          onClose={() => {
            setConfirmFor(null);
            if (stale.current) {
              stale.current = false;
              void load();
            }
          }}
          onConfirmed={() => {
            const cid = confirmFor;
            stale.current = false;
            setConfirmFor(null);
            setTrials((m) => {
              const next = { ...m };
              delete next[cid];
              return next;
            });
            setItems((list) =>
              list.map((row) =>
                row.caseId === cid ? { ...row, state: 'executing', execCursor: 'step1_lockout' } : row,
              ),
            );
            void refreshAfterConfirm();
          }}
          onVoided={(kind) => {
            const cid = confirmFor;
            setTrials((m) => (m[cid] ? { ...m, [cid]: { ...m[cid], stale: kind } } : m));
          }}
          onStale={() => {
            stale.current = true;
          }}
          onSwitchOff={() => setEnabled(false)}
        />
      ) : null}
    </div>
  );
}
