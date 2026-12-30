// 站長確認刪除：卡片內的試算結果與第二步對話框（顧問 §3.1825 設計、§3.1827 修改；站長 12-15 同意，文案選乙）。
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import type { AccountDeletionConfirmResponse, AccountDeletionReviewCounts } from '@/data/contract/callables';
import { useT } from '@/i18n/i18n';
import { lockBody } from '@/ui/Modal';
import { toast } from '@/ui/Toast';

import {
  CATEGORIES,
  blockers,
  categoryTotal,
  commentInfo,
  confirmErrorKind,
  confirmOutcome,
  manualTotal,
  serverTimes,
  taipeiTime,
  validHours,
  type Blocker,
  type ConfirmBlock,
  type Trial,
} from './confirm-model';
import { callErrorCode } from './model';

type TFunc = ReturnType<typeof useT>;

const P = 'admin-users.deletion.confirm.';
const MUTED = 'color:var(--text-muted);font-size:.8rem';
const NOWRAP = 'white-space:nowrap';
const BTN = 'min-height:44px;min-width:7.5rem;white-space:nowrap';
const GRID = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(9.5rem,1fr));gap:.35rem';
// 四類筆數：最窄 7.5rem，桌機寬度一列放得下（主辦活動那格佔兩格）
const CATS_GRID = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(7.5rem,1fr));gap:.35rem';

function Cell({
  label,
  value,
  warn,
  wide,
}: {
  label: string;
  value: string;
  warn?: boolean;
  /** 標籤較長（主辦活動（移交或取消））時佔兩格，避免手機寬度擠到隔壁格 */
  wide?: boolean;
}): JSX.Element {
  const tone = warn ? 'var(--warning)' : 'var(--border)';
  return (
    <div
      data-warn={warn ? '' : undefined}
      style={`${wide ? 'grid-column:span 2;' : ''}border:1px solid ${tone};${warn ? 'border-left-width:4px;' : ''}border-radius:var(--radius-sm);padding:.3rem .5rem;display:flex;align-items:baseline;justify-content:space-between;gap:.4rem;min-width:0`}
    >
      <span
        style={`${NOWRAP};font-size:.78rem;color:${warn ? 'var(--warning)' : 'var(--text-secondary)'}${warn ? ';font-weight:700' : ''}`}
      >
        {label}
      </span>
      <span style={`${NOWRAP};font-weight:700;color:${warn ? 'var(--warning)' : 'var(--text-primary)'}`}>{value}</span>
    </div>
  );
}

export function ReviewGrid({ counts }: { counts: AccountDeletionReviewCounts | null }): JSX.Element {
  const t = useT();
  const c = counts ?? { restricted: null, blockedByCount: null, openReportCount: null, eventBlacklistCount: null };
  const num = (n: number | null, key: string): string => (n === null ? '—' : t(`${P}${key}`, { n }));
  return (
    <div style={GRID} data-review="">
      <Cell
        label={t(`${P}review.restricted`)}
        value={c.restricted === null ? '—' : c.restricted ? t(`${P}yes`) : t(`${P}no`)}
        warn={c.restricted === true}
      />
      <Cell
        label={t(`${P}review.blockedBy`)}
        value={num(c.blockedByCount, 'people')}
        warn={(c.blockedByCount ?? 0) > 0}
      />
      <Cell
        label={t(`${P}review.openReport`)}
        value={num(c.openReportCount, 'cases')}
        warn={(c.openReportCount ?? 0) > 0}
      />
      <Cell
        label={t(`${P}review.eventBlacklist`)}
        value={num(c.eventBlacklistCount, 'rows')}
        warn={(c.eventBlacklistCount ?? 0) > 0}
      />
    </div>
  );
}

function blockerText(t: TFunc, b: Blocker): string {
  switch (b.kind) {
    case 'pendingDecision':
      return t(`${P}blocker.pendingDecision`, { n: b.n });
    case 'dutyUnresolved':
      return t(`${P}blocker.dutyUnresolved`, { n: b.n });
    case 'writeLimit':
      return t(`${P}blocker.writeLimit`, { n: b.n });
    case 'iosBeforeClear':
      return t(`${P}blocker.iosBeforeClear`);
    default:
      return t(`${P}blocker.countCapped`, { n: b.n });
  }
}

/** 留言清空或保留、申請來源。後端沒回的欄位就不顯示，不推測。 */
function CommentFacts({ res }: { res: Trial['res'] }): JSX.Element | null {
  const t = useT();
  const info = commentInfo(res);
  const comments = info === 'invalid' ? null : info;
  const fromIos = typeof res.fromIosApp === 'boolean' ? res.fromIosApp : null;
  if (comments === null && fromIos === null) return null;
  const line = `margin:0;font-size:.82rem;${NOWRAP}`;
  return (
    <div style="display:flex;flex-direction:column;gap:.1rem">
      {comments ? (
        <p
          style={`${line};color:${comments.mode === 'clear' ? 'var(--danger);font-weight:700' : 'var(--text-secondary)'}`}
          data-comment-clear=""
        >
          {comments.mode === 'clear' ? t(`${P}commentClear.clear`, { n: comments.count }) : t(`${P}commentClear.keep`)}
        </p>
      ) : null}
      {comments?.unset ? (
        <p style={`${line};color:var(--warning);font-weight:700`} data-comment-unset="">
          {t(`${P}commentClear.unset`)}
        </p>
      ) : null}
      {fromIos !== null ? (
        <p style={`${line};color:var(--text-secondary)`} data-source="">
          {t(`${P}source.${fromIos ? 'ios' : 'web'}`)}
        </p>
      ) : null}
    </div>
  );
}

export function TrialSection({ trial, block }: { trial: Trial; block: ConfirmBlock }): JSX.Element {
  const t = useT();
  const res = trial.res;
  const list = blockers(res);
  const manual = manualTotal(res);
  const times = serverTimes(res);
  const dim = block === 'expired' || block === 'changed' || block === 'incomplete';
  return (
    <div
      data-trial=""
      style={`width:100%;border-top:1px dashed var(--border);padding-top:.55rem;display:flex;flex-direction:column;gap:.45rem${dim ? ';opacity:.55' : ''}`}
    >
      <div style="display:flex;align-items:baseline;column-gap:.8rem;row-gap:.1rem;flex-wrap:wrap">
        <span style={`${NOWRAP};font-weight:700;color:var(--text-primary)`}>{t(`${P}resultTitle`)}</span>
        {times ? (
          <>
            <span style={`${MUTED};${NOWRAP}`} data-issued-at="">
              {t(`${P}issuedAt`, { time: taipeiTime(times.issuedAtMs) })}
            </span>
            <span style={`${MUTED};${NOWRAP}`} data-expires-at="">
              {t(`${P}validUntil`, { time: taipeiTime(times.expiresAtMs) })}
            </span>
          </>
        ) : null}
      </div>
      <div style={CATS_GRID} data-cats="">
        {CATEGORIES.map(([key, actions]) => (
          <Cell
            key={key}
            label={t(`${P}cat.${key}`)}
            value={t(`${P}rows`, { n: categoryTotal(res, actions) })}
            wide={key === 'hostEvents'}
          />
        ))}
      </div>
      {list.length > 0 ? (
        <div
          data-blockers=""
          style="border:1px solid var(--danger);border-left-width:4px;border-radius:var(--radius-sm);padding:.35rem .6rem;display:flex;flex-direction:column;gap:.1rem"
        >
          <span style={`${NOWRAP};font-size:.8rem;font-weight:700;color:var(--danger)`}>{t(`${P}blockers`)}</span>
          {list.map((b) => {
            const line = blockerText(t, b);
            return (
              <span key={line} style={`${NOWRAP};font-size:.82rem;color:var(--danger)`}>
                {line}
              </span>
            );
          })}
        </div>
      ) : (
        <p style={`margin:0;font-size:.82rem;color:var(--text-secondary);${NOWRAP}`} data-no-blockers="">
          {t(`${P}noBlockers`)}
        </p>
      )}
      <CommentFacts res={res} />
      {res.delegatedLocationIds.length > 0 ? (
        <p style={`margin:0;font-size:.82rem;color:var(--text-secondary);${NOWRAP}`} data-cp-deferred="">
          {t(`${P}cpDeferred`)}
        </p>
      ) : null}
      {manual > 0 ? (
        <p style={`margin:0;font-size:.82rem;color:var(--text-secondary);${NOWRAP}`} data-manual="">
          {t(`${P}manualOutOfScope`, { n: manual })}
        </p>
      ) : null}
      <ReviewGrid counts={res.reviewCounts} />
    </div>
  );
}

export function blockLabel(t: TFunc, block: ConfirmBlock, trial: Trial | undefined): string | null {
  switch (block) {
    case null:
      return null;
    case 'expired': {
      const times = trial ? serverTimes(trial.res) : null;
      return times ? t(`${P}disabled.expiredHours`, { hours: validHours(times) }) : t(`${P}disabled.expired`);
    }
    case 'switchOff':
      return t(`${P}disabled.switchOff`);
    case 'changed':
      return t(`${P}disabled.changed`);
    case 'blocked':
      return t(`${P}disabled.blocked`);
    case 'notIssued':
      return t(`${P}disabled.notIssued`);
    default:
      return t(`${P}disabled.incomplete`);
  }
}

export interface ConfirmDialogProps {
  name: string;
  caseId: string;
  trial: Trial;
  /** 開著對話框期間若過期、總開關關閉等，確認鈕跟著停用 */
  block: ConfirmBlock;
  confirm: (caseId: string, summaryHash: string) => Promise<AccountDeletionConfirmResponse>;
  onClose: () => void;
  onConfirmed: () => void;
  onVoided: (kind: 'changed' | 'expired') => void;
  onStale: () => void;
  onSwitchOff: () => void;
}

export function ConfirmDialog({
  name,
  caseId,
  trial,
  block,
  confirm,
  onClose,
  onConfirmed,
  onVoided,
  onStale,
  onSwitchOff,
}: ConfirmDialogProps): JSX.Element {
  const t = useT();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [alert, setAlert] = useState<string | null>(null);
  const lock = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const latest = useRef({ busy, onClose, t });
  latest.current = { busy, onClose, t };

  useEffect(() => {
    const unlock = lockBody(document.body);
    const requestCloseFromOverlay = (): boolean => {
      if (latest.current.busy) {
        toast.show({ message: latest.current.t(`${P}dialog.sending`), tone: 'info' });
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

  const requestClose = (): void => {
    if (busy) {
      toast.show({ message: t(`${P}dialog.sending`), tone: 'info' });
      return;
    }
    onClose();
  };

  const times = serverTimes(trial.res);
  const hash = trial.res.summaryHash;
  const disabled = busy || locked || !checked || block !== null || hash === null;

  const submit = async (): Promise<void> => {
    if (lock.current || disabled || hash === null) return;
    lock.current = true;
    setBusy(true);
    setAlert(null);
    try {
      const res = await confirm(caseId, hash);
      const outcome = confirmOutcome(res);
      if (outcome.kind === 'confirmed') {
        toast.show({ message: t(`${P}toast.confirmed`), tone: 'success' });
        onConfirmed();
        return;
      }
      // 不自動重送：試算作廢或資料已變，請站長重新試算
      if (outcome.kind === 'voided') {
        setAlert(t(`${P}error.${outcome.text}`));
        onVoided(outcome.stale);
      } else {
        // 其他 confirmed:false 一律作廢這次試算，關掉後不能拿同一顆確認碼再送
        setAlert(t(`${P}error.changed`));
        onVoided('changed');
        onStale();
      }
      setLocked(true);
    } catch (err) {
      const code = callErrorCode(err);
      const kind = confirmErrorKind(code);
      setAlert(t(`${P}error.${kind}`));
      if (kind === 'switchOff') onSwitchOff();
      if (kind === 'changed') onStale();
      // iPhone App 申請被擋：清空生效日和試算時不同了，要重新試算才看得到現況
      if (kind === 'hashInvalid' || kind === 'iosBeforeClear') onVoided('changed');
      // 生效日讀取失敗可直接重試，同 confirmFailed
      if (kind !== 'confirmFailed' && kind !== 'commentConfig') setLocked(true);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };

  return createPortal(
    <div class="legacy-ui">
      <div class="modal-overlay open" aria-hidden="true" onClick={requestClose} />
      <div
        class="modal open"
        id="account-deletion-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="adc-title"
      >
        <div class="modal-header">
          <h3 id="adc-title">{t(`${P}dialog.title`)}</h3>
          <button
            ref={closeButton}
            type="button"
            class="modal-close"
            style="width:44px;height:44px"
            aria-label={t(`${P}dialog.back`)}
            onClick={requestClose}
          >
            ✕
          </button>
        </div>
        <div class="modal-body" style="display:flex;flex-direction:column;gap:.5rem">
          <p style="margin:0;display:flex;column-gap:.6rem;row-gap:.1rem;align-items:baseline;flex-wrap:wrap">
            <span style="color:var(--text-primary);font-weight:700;white-space:nowrap">{name}</span>
            <span style={`${MUTED};font-family:ui-monospace,Consolas,monospace;${NOWRAP}`}>
              {t(`${P}dialog.case`, { caseId })}
            </span>
          </p>
          <p style={`margin:0;color:var(--danger);font-weight:700;${NOWRAP}`} data-irreversible="">
            {t(`${P}dialog.irreversible`)}
          </p>
          {/* 保護句（顧問 §3.1914、§3.1918；站長 12-16 選放這裡）：正式實測通過後移除這一行與字典 key */}
          <p style={`margin:0;color:var(--danger);font-weight:600;font-size:.82rem;${NOWRAP}`} data-prod-guard="">
            {t(`${P}dialog.prodGuard`)}
          </p>
          <p style="margin:0;display:flex;column-gap:.8rem;flex-wrap:wrap;font-size:.82rem;color:var(--text-secondary)">
            <span style={NOWRAP}>{t(`${P}dialog.cooling`)}</span>
            {times ? (
              <span style={NOWRAP}>{t(`${P}dialog.issued`, { time: taipeiTime(times.issuedAtMs) })}</span>
            ) : null}
          </p>
          <CommentFacts res={trial.res} />
          <ReviewGrid counts={trial.res.reviewCounts} />
          <div
            data-what=""
            style="font-size:.82rem;color:var(--text-secondary);display:flex;flex-direction:column;gap:.15rem"
          >
            <span style={`${NOWRAP};font-weight:700;color:var(--text-primary)`}>{t(`${P}dialog.whatTitle`)}</span>
            {(['what1', 'what2', 'what3', 'what4', 'what5'] as const).map((key) => (
              <p key={key} style={`margin:0;${NOWRAP}`}>
                {t(`${P}dialog.${key}`)}
              </p>
            ))}
          </div>
          <label
            style={`display:flex;align-items:center;gap:.55rem;min-height:44px;cursor:pointer;font-weight:600;color:var(--text-primary);${NOWRAP}`}
          >
            <input
              type="checkbox"
              data-act="ack"
              checked={checked}
              disabled={busy || locked}
              style="width:22px;height:22px;accent-color:var(--danger);margin:0"
              onChange={(event) => setChecked(event.currentTarget.checked)}
            />
            {t(`${P}dialog.check`)}
          </label>
        </div>
        {/* 視窗最高 80vh、內容會捲動：按鈕與錯誤訊息固定在底部，矮螢幕也看得到 */}
        <div
          class="modal-actions"
          style="justify-content:center;flex-wrap:wrap;position:sticky;bottom:-2px;background:var(--bg-card)"
        >
          {alert ? (
            <div
              role="alert"
              data-alert="danger"
              style="border:1px solid var(--danger);border-left-width:4px;border-radius:var(--radius-sm);padding:.5rem .7rem;flex:1 0 100%;font-size:.88rem"
            >
              <span style="color:var(--danger);font-weight:700;white-space:nowrap">{alert}</span>
            </div>
          ) : null}
          <button type="button" class="outline-btn" style={BTN} disabled={busy} onClick={requestClose}>
            {t(`${P}dialog.back`)}
          </button>
          <button
            type="button"
            class="danger-btn"
            data-act="do-confirm"
            style={`${BTN}${disabled && !busy ? ';opacity:.4;cursor:not-allowed' : ''}`}
            disabled={disabled}
            aria-busy={busy || undefined}
            onClick={() => {
              void submit();
            }}
          >
            {busy ? t(`${P}dialog.sending`) : t(`${P}confirmBtn`)}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
