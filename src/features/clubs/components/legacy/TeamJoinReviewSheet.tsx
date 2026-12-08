/**
 * 俱樂部成員頁籤的「加入申請」審核清單（club-unify plan §10.5、§10.8 三／五，站長 12-07 預覽定案）。
 *
 * - 每列：頭像、名字、申請時間、「看資料」、拒絕／同意。伺服器回 APPLICANT_NOT_FOUND（帳號已不存在）：只留「拒絕」（§10.8 三）。
 * - 只讀 users/{uid} 查不到（noProfile）時照常給同意與拒絕、只收掉「看資料」（退修 r2：伺服器還會查舊格式文件）。
 * - 拒絕前先跳紅色確認框（站長 Q2）；處理中整列停用、按下的那顆轉圈。
 * - 成功：該列移除；紅點由呼叫端在 onReview 完成時同步減 1（見 use-join-review.ts）。
 * - 伺服器回「已被其他人處理」：該列改顯示「已由某某同意／拒絕」；回「已是成員」：顯示「已是成員」＋「移出清單」。
 * - 右上 ✕＝下次再審，不改任何狀態。清單一次最多 50 筆，超過顯示「還有 N 筆」＋「載入更多」。
 * - 文案走俱樂部按需字典（joinReview.*，見 subgroups-i18n.ts），由呼叫端傳入 t。
 */
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { useT } from '@/i18n/i18n';
import { Avatar } from '@/ui/Avatar';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';
import type { SubgroupT } from '../../subgroups-i18n';
import { formatRequestedAt } from './join-review-model';
import '../../team-join-review-sheet.css';

export type JoinReviewDecision = 'approve' | 'reject';

/** 列狀態：pending 可審；busy 處理中；approved／rejected 已被別人處理；member 申請人已是成員。 */
export type JoinReviewRowState =
  | { kind: 'pending' }
  | { kind: 'busy'; decision: JoinReviewDecision; fromMember?: boolean }
  | { kind: 'approved'; reviewerName: string }
  | { kind: 'rejected'; reviewerName: string }
  /** settled：伺服器已結案（按同意才得知已是成員），移出清單只在本機移除；false＝載入時比對 teamIds 得知，仍要呼叫伺服器。 */
  | { kind: 'member'; settled: boolean };

export interface JoinReviewItem {
  applicantUid: string;
  name: string;
  pictureUrl?: string | null;
  requestedAtMs: number;
  /** 伺服器已確認申請人帳號不存在：只能拒絕。 */
  missing?: boolean;
  /** users/{uid} 讀不到：不給「看資料」，同意與拒絕照常。 */
  noProfile?: boolean;
  /** 初始狀態（載入時已比對出已是成員）；未給＝pending。 */
  initialState?: JoinReviewRowState;
}

/** reviewTeamJoin 的結果（§10.8 二：alreadyReviewed 帶先到者的決定與 reviewerName）。 */
export type JoinReviewResult =
  | { kind: 'done' }
  | { kind: 'alreadyReviewed'; decision: JoinReviewDecision; reviewerName: string }
  | { kind: 'alreadyMember' };

export interface TeamJoinReviewSheetProps {
  t: SubgroupT;
  status: 'loading' | 'error' | 'ready';
  items: readonly JoinReviewItem[];
  /** 清單之外還有幾筆（>0 顯示「還有 N 筆／載入更多」）。 */
  remaining: number;
  loadingMore?: boolean;
  onReview: (applicantUid: string, decision: JoinReviewDecision) => Promise<JoinReviewResult>;
  onOpenProfile: (applicantUid: string) => void;
  onLoadMore: () => void;
  onRetry: () => void;
  onClose: () => void;
}

export function TeamJoinReviewSheet(props: TeamJoinReviewSheetProps): JSX.Element {
  const { t, status, items, remaining, loadingMore, onReview, onOpenProfile, onLoadMore, onRetry, onClose } = props;
  const gt = useT();
  const [states, setStates] = useState<Record<string, JoinReviewRowState>>({});
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [goneUids, setGoneUids] = useState<ReadonlySet<string>>(() => new Set());
  const [confirming, setConfirming] = useState<{ name: string; settle: (ok: boolean) => void } | null>(null);

  const stateOf = (item: JoinReviewItem): JoinReviewRowState =>
    states[item.applicantUid] ?? item.initialState ?? { kind: 'pending' };
  const setState = (uid: string, next: JoinReviewRowState): void => {
    setStates((prev) => ({ ...prev, [uid]: next }));
  };
  const removeRow = (uid: string): void => {
    setRemoved((prev) => new Set(prev).add(uid));
  };
  const confirmReject = (name: string): Promise<boolean> =>
    new Promise((resolve) => {
      setConfirming({
        name,
        settle: (ok) => {
          setConfirming(null);
          resolve(ok);
        },
      });
    });

  const run = async (item: JoinReviewItem, decision: JoinReviewDecision): Promise<void> => {
    const uid = item.applicantUid;
    const prev = stateOf(item);
    if (prev.kind === 'busy') return;
    if (prev.kind === 'member' && prev.settled) {
      removeRow(uid);
      return;
    }
    if (decision === 'reject' && !(await confirmReject(item.missing ? t('joinReview.unknownApplicant') : item.name))) return;
    setState(uid, { kind: 'busy', decision, fromMember: prev.kind === 'member' });
    try {
      const result = await onReview(uid, decision);
      if (result.kind === 'done' || prev.kind === 'member') {
        removeRow(uid);
      } else if (result.kind === 'alreadyMember') {
        setState(uid, { kind: 'member', settled: true });
      } else {
        setState(uid, {
          kind: result.decision === 'approve' ? 'approved' : 'rejected',
          reviewerName: result.reviewerName,
        });
      }
    } catch (err) {
      setState(uid, prev);
      if (err && typeof err === 'object' && (err as { reason?: unknown }).reason === 'APPLICANT_NOT_FOUND') {
        setGoneUids((p) => new Set(p).add(uid));
      }
      const message = err && typeof err === 'object' && typeof (err as { userMessage?: unknown }).userMessage === 'string'
        ? (err as { userMessage: string }).userMessage
        : '';
      toast.show({ message: message || t('joinReview.failed'), tone: 'error' });
    }
  };

  const visible = items
    .filter((item) => !removed.has(item.applicantUid))
    .map((item) => (goneUids.has(item.applicantUid) ? { ...item, missing: true } : item));

  const renderActions = (item: JoinReviewItem, state: JoinReviewRowState): JSX.Element => {
    if (state.kind === 'approved' || state.kind === 'rejected') {
      const approved = state.kind === 'approved';
      return (
        <span class={`tjr-status is-${state.kind}`}>
          {state.reviewerName
            ? t(approved ? 'joinReview.approvedBy' : 'joinReview.rejectedBy', { name: state.reviewerName })
            : t(approved ? 'joinReview.approved' : 'joinReview.rejected')}
        </span>
      );
    }
    if (state.kind === 'member' || (state.kind === 'busy' && state.fromMember)) {
      const memberBusy = state.kind === 'busy';
      return (
        <>
          <span class="tjr-status is-member">{t('joinReview.alreadyMember')}</span>
          <Button variant="secondary" size="sm" disabled={memberBusy} loading={memberBusy} onClick={() => { void run(item, 'approve'); }}>
            {t('joinReview.removeFromList')}
          </Button>
        </>
      );
    }
    const busy = state.kind === 'busy';
    return (
      <>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          loading={busy && state.decision === 'reject'}
          onClick={() => { void run(item, 'reject'); }}
        >
          {t('joinReview.reject')}
        </Button>
        {!item.missing && (
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            loading={busy && state.decision === 'approve'}
            onClick={() => { void run(item, 'approve'); }}
          >
            {t('joinReview.approve')}
          </Button>
        )}
      </>
    );
  };

  const renderBody = (): JSX.Element => {
    if (status === 'loading') return <PageSpinner />;
    if (status === 'error') {
      return (
        <div class="tjr-empty" role="alert">
          <p class="tjr-error-text">{t('joinReview.loadError')}</p>
          <Button variant="secondary" size="sm" onClick={onRetry}>{gt('common.retry')}</Button>
        </div>
      );
    }
    if (visible.length === 0) return <p class="tjr-empty">{t('joinReview.empty')}</p>;
    return (
      <ul class="tjr-list">
        {visible.map((item) => {
          const state = stateOf(item);
          const busy = state.kind === 'busy';
          const name = item.missing ? t('joinReview.unknownApplicant') : item.name;
          return (
            <li
              key={item.applicantUid}
              class={`tjr-row${busy ? ' is-busy' : ''}`}
              data-applicant-uid={item.applicantUid}
              aria-busy={busy ? 'true' : undefined}
            >
              <Avatar name={name} pictureUrl={item.pictureUrl ?? null} size="lg" decorative />
              <div class="tjr-info">
                <span class="tjr-name">{name}</span>
                <span class="tjr-sub">
                  <span class="tjr-time">{formatRequestedAt(item.requestedAtMs)}</span>
                  {!item.missing && !item.noProfile && (
                    <button
                      type="button"
                      class="tjr-profile"
                      disabled={busy}
                      onClick={() => onOpenProfile(item.applicantUid)}
                    >
                      {t('joinReview.viewProfile')}
                    </button>
                  )}
                </span>
              </div>
              <div class="tjr-actions">{renderActions(item, state)}</div>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <BottomSheet open class="tjr-sheet" title={t('joinReview.title')} onClose={onClose}>
      {renderBody()}
      {status === 'ready' && remaining > 0 && (
        <div class="tjr-more">
          <span class="tjr-more-count">{t('joinReview.remaining', { count: remaining })}</span>
          <Button variant="secondary" size="sm" loading={!!loadingMore} disabled={!!loadingMore} onClick={onLoadMore}>
            {t('joinReview.loadMore')}
          </Button>
        </div>
      )}
      {confirming && <JoinRejectConfirm t={t} name={confirming.name} onSettle={confirming.settle} />}
    </BottomSheet>
  );
}

/** 拒絕確認框：確認鈕紅底（站長 Q2）。同小組刪除確認：掛進最上層 dialog、Esc／返回鍵視為取消。 */
function JoinRejectConfirm({ t, name, onSettle }: { t: SubgroupT; name: string; onSettle: (ok: boolean) => void }): JSX.Element | null {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const settleRef = useRef(onSettle);
  settleRef.current = onSettle;

  useLayoutEffect(() => {
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      settleRef.current(false);
    };
    const releaseBack = pushOverlay(() => {
      settleRef.current(false);
      return true;
    });
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      releaseBack();
    };
  }, []);

  if (typeof document === 'undefined') return null;
  const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  const target = (dialogs.length > 0 ? dialogs[dialogs.length - 1] : null) ?? document.body;
  return createPortal(
    <div id="tjr-reject-confirm" class="app-confirm-overlay open">
      <div class="app-confirm-box" role="alertdialog" aria-modal="true" aria-labelledby="tjr-reject-title">
        <div class="app-confirm-msg">
          <span id="tjr-reject-title">{t('joinReview.rejectConfirm', { name })}</span>
        </div>
        <div class="app-confirm-btns">
          <button type="button" class="app-confirm-cancel" ref={cancelRef} onClick={() => settleRef.current(false)}>
            {t('joinReview.cancel')}
          </button>
          <button type="button" class="app-confirm-ok" onClick={() => settleRef.current(true)}>
            {t('joinReview.reject')}
          </button>
        </div>
      </div>
    </div>,
    target,
  );
}
