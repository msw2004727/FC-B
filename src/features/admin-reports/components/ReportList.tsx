import type { JSX } from 'preact';

import type { ReportTargetRow } from '@/data/contract/callables';

import type { ReportStatus } from '../data/reports-data';
import {
  OUTCOME_LABEL,
  contentLine,
  displayName,
  isOverdue,
  reasonLabel,
  shortTime,
  stateTag,
  typeLabel,
} from '../model';

export interface ListState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  rows: ReportTargetRow[];
  cursor: string | null;
  loadingMore: boolean;
}

export const EMPTY_LIST: ListState = { status: 'idle', rows: [], cursor: null, loadingMore: false };

const TABS: readonly { key: ReportStatus; label: string }[] = [
  { key: 'open', label: '待處理' },
  { key: 'resolved', label: '已處理' },
];

function ListRow({ row, nowMs, onOpen }: { row: ReportTargetRow; nowMs: number; onOpen: () => void }): JSX.Element {
  const content = contentLine(row);
  const open = row.status !== 'resolved';
  const tag = open ? stateTag(row) : null;
  return (
    <button type="button" class="ar-row" data-report-row={row.reportTargetId} onClick={onOpen}>
      <span class="ar-row-top">
        <span class="ar-chip">{typeLabel(row)}</span>
        <span class="ar-name" data-no-translate>{displayName(row)}</span>
        {tag ? <span class="ar-chip ar-chip--muted">{tag}</span> : null}
        {open || !row.outcome
          ? <span class="ar-count">{row.count ?? 0} 人</span>
          : <span class={`ar-outcome ar-outcome--${row.outcome}`}>{OUTCOME_LABEL[row.outcome]}</span>}
      </span>
      {content ? <span class="ar-content" data-no-translate>{content}</span> : null}
      <span class="ar-meta">
        {open ? (
          <>
            {isOverdue(row, nowMs) ? <span class="ar-overdue">逾 3 天</span> : null}
            <span>{shortTime(row.firstReportAtMs)} 起</span>
            <span class="ar-dot" aria-hidden="true">・</span>
            <span>{reasonLabel(row.lastReason)}</span>
          </>
        ) : (
          <>
            <span>{shortTime(row.resolvedAtMs)} 處理</span>
            <span class="ar-dot" aria-hidden="true">・</span>
            <span>{row.count ?? 0} 人檢舉</span>
          </>
        )}
      </span>
    </button>
  );
}

export interface ReportListProps {
  tab: ReportStatus;
  list: ListState;
  nowMs: number;
  onTab: (tab: ReportStatus) => void;
  onOpen: (row: ReportTargetRow) => void;
  onRetry: () => void;
  onMore: () => void;
}

/** 列表：待處理／已處理頁籤；排序照伺服器（最近被檢舉的在上）。 */
export function ReportList({ tab, list, nowMs, onTab, onOpen, onRetry, onMore }: ReportListProps): JSX.Element {
  return (
    <>
      <div class="tab-bar ar-tabs" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            class={tab === item.key ? 'tab active' : 'tab'}
            onClick={() => onTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {list.status === 'loading' || list.status === 'idle' ? <div class="reg-loading ar-state" role="status">載入中…</div> : null}
      {list.status === 'error' ? (
        <div class="ar-state" role="alert">
          <p class="ar-state-text">載入失敗</p>
          <button type="button" class="outline-btn ar-btn" onClick={onRetry}>重試</button>
        </div>
      ) : null}
      {list.status === 'ready' && list.rows.length === 0 ? (
        <div class="ar-state" role="status">
          <p class="ar-state-text">{tab === 'open' ? '目前沒有待處理的檢舉' : '還沒有已處理的檢舉'}</p>
        </div>
      ) : null}
      {list.status === 'ready' && list.rows.length > 0 ? (
        <div class="admin-card-list ar-list">
          {list.rows.map((row) => (
            <ListRow key={row.reportTargetId} row={row} nowMs={nowMs} onOpen={() => onOpen(row)} />
          ))}
          {list.cursor ? (
            <div class="ar-more">
              <button type="button" class="outline-btn ar-btn" disabled={list.loadingMore} aria-busy={list.loadingMore || undefined} onClick={onMore}>
                {list.loadingMore ? '載入中…' : '載入更多'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
