import type { JSX } from 'preact';

import type { ReportEntryRow, ReportTargetRow } from '@/data/contract/callables';
import { Avatar } from '@/ui/Avatar';

import {
  NO_NAME,
  OUTCOME_LABEL,
  SOURCE_LABEL,
  canResetProfile,
  contentLine,
  displayName,
  reasonLabel,
  shortTime,
  sourceSummary,
  stateTag,
  typeLabel,
  type ToolLink,
} from '../model';

export interface EntriesState {
  status: 'loading' | 'ready' | 'error';
  /** 只放本輪各筆。 */
  items: ReportEntryRow[];
  /** 下一頁仍可能有本輪的才留 cursor。 */
  cursor: string | null;
  loadingMore: boolean;
}

export interface ReportDetailProps {
  row: ReportTargetRow;
  entries: EntriesState;
  /** null＝唯讀（有 admin.reports.entry、沒有 admin.reports.resolve），不出「處理」卡。 */
  tools: ToolLink[] | null;
  onRetry: () => void;
  onMore: () => void;
  onTool: (path: string) => void;
  onMark: () => void;
  onReset: () => void;
}

/** 詳情：對象卡 → 檢舉 N 筆（使用者對象附來源統計）→ 處理卡；已處理改顯示結果卡（唯讀）。不顯示檢舉人。 */
export function ReportDetail({ row, entries, tools, onRetry, onMore, onTool, onMark, onReset }: ReportDetailProps): JSX.Element {
  const content = contentLine(row);
  const tag = stateTag(row);
  const resolved = row.status === 'resolved';
  const isUser = row.targetType === 'user';
  const canReset = canResetProfile(row);
  const total = row.count ?? entries.items.length;
  return (
    <>
      <div class="ar-card ar-target">
        <div class="ar-target-top">
          <span class="ar-chip">{typeLabel(row)}</span>
          {tag ? <span class="ar-chip ar-chip--muted">{tag}</span> : null}
          {(row.cycle ?? 1) > 1 ? <span class="ar-chip ar-chip--accent">第 {row.cycle} 輪</span> : null}
        </div>
        <div class="ar-person">
          <Avatar name={row.display.reportedName ?? NO_NAME} pictureUrl={row.display.reportedAvatar} size="md" decorative />
          <span class="ar-person-name" data-no-translate>{displayName(row)}</span>
        </div>
        {content ? <div class="ar-quote" data-no-translate>{content}</div> : null}
      </div>

      <div class="ar-h">
        <span>檢舉 {total} 筆</span>
        {isUser && entries.status === 'ready' && entries.items.length > 0
          ? <span class="ar-h-sub">{sourceSummary(entries.items)}</span>
          : null}
      </div>
      {entries.status === 'loading' ? <div class="reg-loading ar-state ar-state--inline" role="status">載入中…</div> : null}
      {entries.status === 'error' ? (
        <div class="ar-card ar-state ar-state--inline" role="alert">
          <p class="ar-state-text">載入失敗</p>
          <button type="button" class="outline-btn ar-btn" onClick={onRetry}>重試</button>
        </div>
      ) : null}
      {entries.status === 'ready' && entries.items.length > 0 ? (
        <div class="ar-card ar-entries">
          {entries.items.map((e, i) => (
            <div class="ar-entry" key={i}>
              <div class="ar-entry-top">
                <span class="ar-reason">{reasonLabel(e.reason)}</span>
                {isUser && e.source ? <span class="ar-chip ar-chip--muted">{SOURCE_LABEL[e.source] ?? '其他'}</span> : null}
                <span class="ar-time">{shortTime(e.createdAtMs)}</span>
              </div>
              {e.detail ? <div class="ar-detail" data-no-translate>{e.detail}</div> : null}
            </div>
          ))}
        </div>
      ) : null}
      {entries.status === 'ready' && entries.cursor ? (
        <div class="ar-more">
          <button type="button" class="outline-btn ar-btn" disabled={entries.loadingMore} aria-busy={entries.loadingMore || undefined} onClick={onMore}>
            {entries.loadingMore ? '載入中…' : '載入更多'}
          </button>
        </div>
      ) : null}

      {resolved ? (
        <>
          <div class="ar-h"><span>處理結果</span></div>
          <div class="ar-card" data-result-card="">
            <div class="ar-entry-top">
              {row.outcome
                ? <span class={`ar-outcome ar-outcome--${row.outcome}`}>{OUTCOME_LABEL[row.outcome]}</span>
                : <span class="ar-reason">其他管理員已處理</span>}
              <span class="ar-time">{shortTime(row.resolvedAtMs)}</span>
            </div>
            {row.note ? <div class="ar-detail" data-no-translate>{row.note}</div> : null}
          </div>
        </>
      ) : tools ? (
        <>
          <div class="ar-h"><span>處理</span></div>
          <div class="ar-card ar-act">
            {tools.length > 0 || canReset ? (
              <div class="ar-tools">
                {tools.map((t) => (
                  <button
                    key={t.label}
                    type="button"
                    class="outline-btn ar-btn"
                    onClick={() => onTool(t.path)}
                  >
                    {t.label}
                  </button>
                ))}
                {canReset ? (
                  <button type="button" class="outline-btn ar-btn" data-act="reset-profile" onClick={onReset}>重設暱稱與頭像</button>
                ) : null}
              </div>
            ) : null}
            <button type="button" class="primary-btn ar-submit" data-act="mark" onClick={onMark}>標記結果</button>
          </div>
        </>
      ) : null}
    </>
  );
}
