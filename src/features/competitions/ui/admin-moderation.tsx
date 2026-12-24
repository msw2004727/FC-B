// 管理員下架／恢復（K12 moderate）與檢舉紀錄（K12 reviewReport）。後台性質：一般平面卡片，不用液態玻璃。
// 只有管理員會渲染這個區塊；檢舉清單打開「檢舉紀錄」才讀（limit 50），其他人 0 讀。
// 入口都在詳情頁右上「⋮」（站長賽事回饋第 4 項，取代原本頁面最下方的管理員按鈕列）：
// 下架開這裡的對話框、恢復顯示走 restoreHidden（同一個 appConfirm）、檢舉紀錄在頁面最下方開一張卡。
// 檢舉文件的 reporterUid 在 repo 就不讀出來，這裡也沒有任何欄位放它。原因、說明一律 JSX 文字。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { appConfirm } from '@/ui/AppConfirm';
import { Button } from '@/ui/Button';
import { Modal } from '@/ui/Modal';
import { Textarea } from '@/ui/Textarea';
import { openExternal } from '@/core/open-external';
import { toast } from '@/ui/Toast';
import type { CpActions } from '../actions';
import type { CompetitionsRepo } from '../data/cp-repo';
import { boundedReason } from '../data/host-write';
import { sideLabel } from '../data/side-label';
import type { MatchDoc, ReportDoc, ReportReason, ReportReviewStatus } from '../data/types';
import { platformOf } from '../live-link/platforms';
import { formatTaipeiShort } from '../format';
import type { CompetitionsT } from '../i18n';
import { errorOf, reasonText } from './feedback';
import { AlertIcon } from './shell';
import { StatusTag } from './status-tag';

export const MODERATE_REASON_MIN = 2;
export const MODERATE_REASON_MAX = 200;

/** 主辦、共同主辦、管理員打開已下架賽事時的頂部提示。 */
export function HiddenNotice({ ct, reason }: { ct: CompetitionsT; reason: string | null | undefined }): JSX.Element {
  const text = reason && reason.trim()
    ? ct('hiddenByAdmin', { reason: reason.trim() })
    : ct('hiddenByAdminNoReason');
  // 圖示不帶文字節點；那一句維持是一個完整的文字節點（測試用 findByText 找）。
  return <p class="cpa-hidden" role="status"><AlertIcon /><span>{text}</span></p>;
}

export function reportReasonLabel(ct: CompetitionsT, reason: ReportReason): string {
  if (reason === 'impersonation') return ct('reportImpersonation');
  if (reason === 'fake') return ct('reportFake');
  if (reason === 'inappropriate') return ct('reportInappropriate');
  if (reason === 'privacy') return ct('reportPrivacy');
  return ct('reportOther');
}

function statusLabel(ct: CompetitionsT, status: ReportReviewStatus): string {
  if (status === 'resolved') return ct('reportStatusResolved');
  if (status === 'dismissed') return ct('reportStatusDismissed');
  return ct('reportStatusOpen');
}

export function ModerateDialog({
  ct,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  ct: CompetitionsT;
  busy: boolean;
  error: string | null;
  onSubmit: (reason: string) => void;
  onClose: () => void;
}): JSX.Element {
  const [reason, setReason] = useState('');
  return (
    <Modal
      open
      class="d2-panel"
      title={ct('moderateHideTitle')}
      busy={busy}
      error={error ?? undefined}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={(
        <div class="cps-footer">
          <Button variant="secondary" disabled={busy} onClick={onClose}>{ct('cancel')}</Button>
          <Button variant="danger" loading={busy} disabled={busy} onClick={() => onSubmit(reason)}>{ct('moderateHide')}</Button>
        </div>
      )}
    >
      <Textarea
        label={ct('moderateReason')}
        required
        value={reason}
        maxLength={MODERATE_REASON_MAX}
        rows={3}
        variant="fixed"
        onValueChange={setReason}
      />
    </Modal>
  );
}

export interface AdminPanelProps {
  ct: CompetitionsT;
  cid: string;
  hidden: boolean;
  actions: CpActions;
  repo: CompetitionsRepo;
  /** 下架對話框由頁面控制（右上選單打開）。 */
  hideOpen: boolean;
  setHideOpen: (open: boolean) => void;
  onHiddenChange: (hidden: boolean, reason: string | null) => void;
  /** 檢舉紀錄卡開關由頁面控制（右上選單打開／收起）；第一次打開才讀。 */
  reportsOpen: boolean;
  /** 下架與恢復共用的送出鎖（恢復由頁面呼叫 restoreHidden）。 */
  lock: { current: boolean };
}

/** 恢復顯示：先 appConfirm，確定才送 moderate {cid, hidden:false}。鎖由呼叫端給，與下架共用。 */
export async function restoreHidden(input: {
  ct: CompetitionsT;
  cid: string;
  moderate: CpActions['moderate'];
  lock: { current: boolean };
  onHiddenChange: (hidden: boolean, reason: string | null) => void;
}): Promise<void> {
  const { ct, lock } = input;
  if (lock.current) return;
  lock.current = true;
  try {
    const ok = await appConfirm(ct('moderateRestoreConfirm'), { okText: ct('moderateRestore') });
    if (!ok) return;
    const run = input.moderate;
    await run({ cid: input.cid, hidden: false });
    input.onHiddenChange(false, null);
    toast.show({ message: ct('moderateRestored'), tone: 'success' });
  } catch (err) {
    const info = errorOf(err);
    toast.show({ message: reasonText(ct, info.reason, info.params), tone: 'error' });
  } finally {
    lock.current = false;
  }
}

export function AdminPanel(props: AdminPanelProps): JSX.Element | null {
  const { ct, cid, lock, reportsOpen } = props;
  const [busy, setBusy] = useState(false);
  const [hideError, setHideError] = useState<string | null>(null);
  const [reports, setReports] = useState<ReportDoc[] | null>(null);
  const [reportsFailed, setReportsFailed] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  // 送出中的是那一列按下的哪一顆狀態鈕（rowBusy 只負責停用）
  const [rowAction, setRowAction] = useState<ReportReviewStatus | null>(null);
  // 觀眾直播的檢舉要認得出哪一場：清單讀到後，每個場次讀一次
  const [fanMatches, setFanMatches] = useState<Record<string, MatchDoc | null>>({});
  const loading = useRef(false);
  const headRef = useRef<HTMLHeadingElement>(null);

  async function loadReports(): Promise<void> {
    if (loading.current) return;
    loading.current = true;
    setReportsFailed(false);
    try {
      const rows = await props.repo.listReports(cid);
      setReports(rows);
      for (const mtId of new Set(rows.flatMap((row) => (row.mtId ? [row.mtId] : [])))) {
        props.repo.getMatch(cid, mtId).then(
          (match) => setFanMatches((prev) => ({ ...prev, [mtId]: match })),
          () => {},
        );
      }
    } catch {
      setReportsFailed(true);
    } finally {
      loading.current = false;
    }
  }

  // 打開檢舉紀錄卡才讀，讀過就留著（收起再打開不重讀）。卡在頁面最下方：打開時焦點移到卡片標題（會捲到那裡）。
  useEffect(() => {
    if (!reportsOpen) return;
    headRef.current?.focus();
    if (reports == null) void loadReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportsOpen]);

  async function hide(reason: string): Promise<void> {
    const problem = boundedReason(reason, MODERATE_REASON_MIN, MODERATE_REASON_MAX);
    if (problem) {
      setHideError(reasonText(ct, problem, problem === 'FIELD_LENGTH' ? { min: MODERATE_REASON_MIN, max: MODERATE_REASON_MAX } : undefined));
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setHideError(null);
    try {
      const run = props.actions.moderate;
      const trimmed = reason.trim();
      await run({ cid, hidden: true, reason: trimmed });
      props.onHiddenChange(true, trimmed);
      props.setHideOpen(false);
      toast.show({ message: ct('moderateHidden'), tone: 'success' });
    } catch (err) {
      const info = errorOf(err);
      setHideError(reasonText(ct, info.reason, info.params));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function review(reportId: string, status: ReportReviewStatus): Promise<void> {
    if (rowBusy) return;
    setRowBusy(reportId);
    setRowAction(status);
    try {
      const run = props.actions.reviewReport;
      await run({ cid, reportId, status });
      // 成功只改畫面那一列（+0 讀）。伺服器同時清掉 reopened。
      setReports((prev) => prev?.map((row) => (row.id === reportId ? { ...row, status, reopened: false } : row)) ?? prev);
    } catch (err) {
      const info = errorOf(err);
      toast.show({ message: reasonText(ct, info.reason, info.params), tone: 'error' });
    } finally {
      setRowBusy(null);
      setRowAction(null);
    }
  }

  const dialog = props.hideOpen ? (
    <ModerateDialog
      ct={ct}
      busy={busy}
      error={hideError}
      onSubmit={(reason) => { void hide(reason); }}
      onClose={() => {
        if (busy) return;
        setHideError(null);
        props.setHideOpen(false);
      }}
    />
  ) : null;
  /** 觀眾直播檢舉：哪一場、當時暱稱、那支影片。舊檢舉不畫。 */
  function fanRow(row: ReportDoc): JSX.Element | null {
    if (row.kind !== 'fanLive') return null;
    const match = row.mtId ? fanMatches[row.mtId] : null;
    const vid = row.vid;
    return (
      <>
        <p class="cpa-detail">
          {[
            ct('fanTitle'),
            match ? `${sideLabel(match.home, ct)} vs ${sideLabel(match.away, ct)}${match.kickoffAt != null ? ` ${formatTaipeiShort(match.kickoffAt)}` : ''}`
              : match === null ? ct('reason.MATCH_NOT_FOUND') : null,
            row.nick,
          ].filter(Boolean).join(' · ')}
        </p>
        {vid ? (
          <div class="cpa-btns">
            <Button variant="secondary" size="sm" onClick={() => { openExternal(platformOf('youtube')!.openUrl(vid)); }}>{ct('fanOpenVideo')}</Button>
          </div>
        ) : null}
      </>
    );
  }

  if (!reportsOpen) return dialog;
  return (
    <section class="cpa-panel" data-admin-panel>
      <div class="cpa-head">
        <h2 class="cpm-h" tabIndex={-1} ref={headRef}>{ct('reportsTitle')}</h2>
        {props.hidden ? <StatusTag kind="cancelled" label={ct('moderateHidden')} /> : null}
      </div>
      <div data-reports>
        {reportsFailed ? (
          <div class="cpa-retry">
            <p class="cps-note cps-warn" role="alert">{ct('loadFailed')}</p>
            <Button variant="secondary" size="sm" onClick={() => { void loadReports(); }}>{ct('retry')}</Button>
          </div>
        ) : reports == null ? (
          <p class="cps-note cps-nowrap">{ct('reportsLoading')}</p>
        ) : reports.length === 0 ? (
          <p class="cps-note cps-nowrap">{ct('reportsEmpty')}</p>
        ) : (
          <ul class="cps-list">
            {reports.map((row) => {
              const actionable = row.status === 'open' || row.reopened;
              return (
                <li key={row.id} class="cpa-li" data-report={row.id}>
                  <div class="cpa-li__top">
                    <span class="cpa-reason">{reportReasonLabel(ct, row.reason)}</span>
                    <StatusTag kind="neutral" label={statusLabel(ct, row.status)} />
                    {row.reopened ? <StatusTag kind="neutral" label={ct('reportReopened')} /> : null}
                  </div>
                  {fanRow(row)}
                  {row.detail ? <p class="cpa-detail">{row.detail}</p> : null}
                  <p class="cpa-meta">
                    <span class="cps-nowrap">{ct('reportCount', { n: row.count })}</span>
                    {row.lastAt != null ? <span class="cps-nowrap">{ct('reportLastAt', { date: formatTaipeiShort(row.lastAt) })}</span> : null}
                  </p>
                  <div class="cpa-btns">
                    {actionable ? (
                      <>
                        <Button variant="secondary" size="sm" disabled={rowBusy != null} loading={rowBusy === row.id && rowAction === 'resolved'} onClick={() => { void review(row.id, 'resolved'); }}>{ct('reportMarkResolved')}</Button>
                        <Button variant="ghost" size="sm" disabled={rowBusy != null} loading={rowBusy === row.id && rowAction === 'dismissed'} onClick={() => { void review(row.id, 'dismissed'); }}>{ct('reportMarkDismissed')}</Button>
                      </>
                    ) : (
                      <Button variant="ghost" size="sm" disabled={rowBusy != null} loading={rowBusy === row.id && rowAction === 'open'} onClick={() => { void review(row.id, 'open'); }}>{ct('reportReopen')}</Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {dialog}
    </section>
  );
}
