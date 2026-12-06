// 退回籌備（cpHost unpublish）：確認框＋處理中卡（詳情頁，主辦與管理員）。
// 確認框用共用 AckSheet（沒勾不能送、主按鈕紅框）；名單已鎖定時只說請先解鎖，主按鈕改成帶去報隊管理（後端 ROSTERS_LOCKED）。
// 回傳 job.done:false 時自動續跑（withdraw-progress，最多 5 次），之後留「繼續處理」鈕；重新整理後只要根文件還有
// withdrawJob（cause unpublished）也畫同一張卡。重送續跑時 entries 是 0，進度數字只用第一次回傳的報隊數。
// 客戶端逾時重送、第一次其實已完成：後端回 STATUS_TRANSITION（from draft），當成功處理（Opus 審 P3-5）。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '@/ui/Button';
import { toast } from '@/ui/Toast';
import type { CpActions } from '../actions';
import type { CompetitionsT } from '../i18n';
import type { UnpublishAccess } from '../unpublish-access';
import { AckSheet } from './ack-sheet';
import { errorOf, reasonText } from './feedback';
import { CpCard } from './shell';
import { runWithdrawProgress } from './withdraw-progress';

export interface UnpublishCompetitionProps {
  ct: CompetitionsT;
  cid: string;
  /** 確認框要畫哪一種；null＝不能退回（只剩處理中卡可能出現）。 */
  access: UnpublishAccess;
  /** 目前報隊數（組別 entryCount 加總，+0 讀）。 */
  teams: number;
  /** 根文件上有退回籌備的退件工作（cause unpublished）：畫處理中卡。 */
  running: boolean;
  /** 處理中卡要不要畫（主辦或協辦；後端 continueWithdrawJob 是 hostAccess）。 */
  canContinue: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: Pick<CpActions, 'unpublish' | 'continueWithdrawJob'>;
  /** 名單已鎖定時，主按鈕帶去報隊管理。 */
  onManage: () => void;
  /** 已改成 draft：jobId 有值＝退件還在跑。 */
  onUnpublished: (jobId: string | null) => void;
  /** 退件全部完成（或本來就沒有報隊）：頁面清掉 withdrawJob 並重讀。 */
  onFinished: () => void;
  previewDialog?: { ack?: boolean; error?: string };
  previewProgress?: { processed: number; total: number; auto?: boolean };
}

interface Progress { processed: number; total: number | null }

export function UnpublishCompetition(props: UnpublishCompetitionProps): JSX.Element | null {
  const { ct, cid, access, teams, running, canContinue, open, onOpenChange, actions, previewDialog, previewProgress } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(
    previewDialog?.error ? { reason: previewDialog.error } : null,
  );
  const [progress, setProgress] = useState<Progress | null>(
    previewProgress ? { processed: previewProgress.processed, total: previewProgress.total } : null,
  );
  const [auto, setAuto] = useState(previewProgress?.auto === true);
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  function close(): void {
    if (busy) return;
    setError(null);
    onOpenChange(false);
  }

  function finished(hadTeams: boolean): void {
    setProgress(null);
    toast.show({ message: ct(hadTeams ? 'unpublishDone' : 'unpublishDoneEmpty'), tone: 'success' });
    props.onFinished();
  }

  async function submit(): Promise<void> {
    if (lock.current || access !== 'ok') return;
    lock.current = true;
    setBusy(true);
    setError(null);
    let result: Awaited<ReturnType<CpActions['unpublish']>>;
    try {
      result = await actions.unpublish({ cid, ack: true });
    } catch (err) {
      const info = errorOf(err);
      lock.current = false;
      if (!alive.current) return;
      setBusy(false);
      if (info.reason === 'STATUS_TRANSITION' && info.params.from === 'draft') {
        // 上一次其實已退回完成（逾時重送）：當成功
        onOpenChange(false);
        props.onUnpublished(null);
        finished(teams > 0);
        return;
      }
      setError(info);
      return;
    }
    lock.current = false;
    if (!alive.current) return;
    setBusy(false);
    onOpenChange(false);
    const job = result.job;
    if (!job || job.done) {
      props.onUnpublished(null);
      finished(result.entries > 0 || job != null);
      return;
    }
    props.onUnpublished(job.id);
    // 重送續跑時 entries 是 0：不知道總數就不畫數字（顧問提醒，只用第一次回傳的報隊數）
    let shown: Progress = { processed: job.processed, total: result.entries > 0 ? result.entries : null };
    setProgress(shown);
    setAuto(true);
    const outcome = await runWithdrawProgress(cid, job, async (c) => {
      const next = await actions.continueWithdrawJob({ cid: c });
      shown = { ...shown, processed: shown.processed + next.processed };
      if (alive.current) setProgress(shown);
      return next;
    }, { isCancelled: () => !alive.current });
    if (!alive.current) return;
    setAuto(false);
    if (outcome.done) {
      finished(true);
      return;
    }
    toast.show({ message: ct('unpublishRunning') });
  }

  /** 「繼續處理」鈕：手動呼叫一次 continueWithdrawJob。 */
  async function continueJob(): Promise<void> {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const next = await actions.continueWithdrawJob({ cid });
      if (!alive.current) return;
      if (next.done) {
        finished(true);
        return;
      }
      setProgress((current) => (current ? { ...current, processed: current.processed + next.processed } : current));
    } catch (err) {
      const info = errorOf(err);
      if (alive.current) toast.show({ message: reasonText(ct, info.reason, info.params), tone: 'error' });
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const showCard = canContinue && (running || progress != null);
  const count = progress?.total != null
    ? ct('unpublishProgress', { done: Math.min(progress.processed, progress.total), total: progress.total })
    : '';

  let sheet: JSX.Element | null = null;
  if (open && access === 'locked') {
    sheet = (
      <AckSheet
        ct={ct}
        title={ct('unpublishTitle')}
        body={ct('unpublishLocked')}
        okText={ct('manageLink')}
        busy={false}
        onOk={() => { onOpenChange(false); props.onManage(); }}
        onClose={close}
      />
    );
  } else if (open && access === 'ok') {
    const lines = teams > 0
      ? [
        ct('unpublishLineHidden'),
        ct('unpublishLineTeams', { n: teams }),
        ct('unpublishLineNotify'),
        ct('unpublishLineFee'),
        ct('unpublishLineRepublish'),
      ]
      : [ct('unpublishLineHidden'), ct('unpublishLineRepublish')];
    sheet = (
      <AckSheet
        ct={ct}
        title={ct('unpublishTitle')}
        lines={lines}
        ackLabel={ct(teams > 0 ? 'unpublishAck' : 'unpublishAckEmpty')}
        okText={ct('unpublishOk')}
        danger
        busy={busy}
        error={error}
        initialAcked={previewDialog?.ack}
        onOk={() => { void submit(); }}
        onClose={close}
      />
    );
  }

  return (
    <>
      {showCard ? (
        <CpCard class="d2-note">
          <p class="cpm-ended" role="status">{ct('unpublishRunning')}</p>
          <p class="cpm-reason">{count}</p>
          <div class="cpm-endact">
            <Button variant="secondary" size="sm" loading={auto || busy} disabled={auto || busy} onClick={() => { void continueJob(); }}>
              {ct('jobContinue')}
            </Button>
          </div>
        </CpCard>
      ) : null}
      {sheet}
    </>
  );
}
