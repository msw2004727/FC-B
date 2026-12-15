import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import { callFn } from '@/data/callables';
import type {
  AccountDeletionCancelResponse,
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
  cursorOf,
  deadlineParts,
  execStarted,
  lateStep,
  resumeEnabled,
  resumeErrorKind,
  type CancelDisabledReason,
  type Cursor,
} from './model';

export interface AccountDeletionApi {
  list(): Promise<AccountDeletionListResponse>;
  cancel(caseId: string, reasonCode: AccountDeletionReasonCode): Promise<AccountDeletionCancelResponse>;
  resume(caseId: string, reasonCode: AccountDeletionReasonCode): Promise<AccountDeletionResumeResponse>;
}

export const liveAccountDeletionApi: AccountDeletionApi = {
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
}

function CaseCard({ cardKey, row, enabled, nowMs, queued, onCancel, onResume }: CaseCardProps): JSX.Element {
  const t = useT();
  const started = execStarted(row);
  const late = lateStep(row);
  const showCancel = !late;
  const cancelReason = cancelDisabledReason(row);
  const cancelDisabled = cancelReason !== null || row.caseId === null;
  const showResume = canResume(row) || queued;
  const resumeOk = !queued && resumeEnabled(row, enabled) && row.caseId !== null;
  const cursor = cursorOf(row);
  const dl = deadlineParts(row.deadlineAt, nowMs);
  const name = row.displayName || t('admin-users.deletion.noName');

  const reasons: string[] = [];
  if (showCancel && cancelReason !== null) reasons.push(cancelDisabledLabel(t, cancelReason));
  if (showResume && !resumeOk && !queued && canResume(row) && !enabled) {
    reasons.push(t('admin-users.deletion.disabled.switchOff'));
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
          cursor ? (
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
      <div style="display:flex;gap:.5rem;flex-wrap:wrap;justify-content:center;width:100%">
        {showCancel ? (
          <button
            type="button"
            class="outline-btn"
            style={`${BTN};color:var(--danger);border-color:var(--danger)${cancelDisabled ? ';opacity:.4;cursor:not-allowed' : ''}`}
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
        } else if (k === 'tooLate') {
          setAlert({ tone: 'danger', text: t('admin-users.deletion.error.tooLate'), toResume: true });
          setLocked(true);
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
            <p style="margin:.35rem 0 0;white-space:nowrap">
              {execStarted(row)
                ? t('admin-users.deletion.dialog.cancelNoteExec')
                : t('admin-users.deletion.dialog.cancelNotePre')}
            </p>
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

export function AccountDeletionPanel({ onBack, api = liveAccountDeletionApi, now }: AccountDeletionPanelProps): JSX.Element {
  const t = useT();
  const nowFn = now ?? Date.now;
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [items, setItems] = useState<AccountDeletionListRow[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const [limit, setLimit] = useState(0);
  const [open, setOpen] = useState<{ kind: 'cancel' | 'resume'; caseId: string } | null>(null);
  const [queued, setQueued] = useState<Record<string, boolean>>({});
  const seq = useRef(0);
  const stale = useRef(false);

  const load = useCallback(async (): Promise<void> => {
    const mySeq = ++seq.current;
    setStatus('loading');
    try {
      const res = await api.list();
      if (mySeq !== seq.current) return;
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
      setStatus('ready');
    } catch {
      if (mySeq !== seq.current) return;
      setStatus('error');
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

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
    </div>
  );
}
