import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { isIosApp } from '@/core/android-app';
import { openExternal } from '@/core/open-external';
import { ActionRingButton, useActionRingControl, type ActionRingControl } from '@/ui/action-ring';
import type { UserRole } from '@/ui/Avatar';
import { UserTag } from '@/ui/UserTag';
import { STATUS_CONFIG } from './TimelineEventCard';
import { effectiveEventStatus } from '../../data/my-activities-model';
import {
  canCancelOwnActivity,
  canDeleteActivity,
  canEditOwnActivityBasic,
  canManageAllActivities,
  canManageEvent,
  canReopenOrRelistActivity,
  type OperateContext,
} from '../../data/operate-permissions';
import { getEventParticipantStats, presetCountOf, withPreset } from '../../data/participant-stats';
import { publicEventHref } from '../../data/presentation';
import { SPORTS, eventSportTag, sportSymbol } from '../../data/sports';
import type { EventDoc } from '../../data/types';
import {
  getEventRecordedFeeAmount,
  loadManageFeeSummary,
  type ManageFeeSummary,
} from '../../data/manage-fee-summary';

export type LifecycleKind = 'cancel' | 'reopen' | 'relist';

export interface MyActivityCardProps {
  event: EventDoc;
  nowMs: number;
  operateCtx: OperateContext;
  creatorRole?: UserRole;
  onEdit: (event: EventDoc) => void;
  /** ring＝這張卡取消／重新開放／上架按鈕的進度環，交給生命週期流程在確認後 start。 */
  onLifecycle: (kind: LifecycleKind, event: EventDoc, ring: ActionRingControl) => void;
  onDelete: (event: EventDoc) => void;
  onPin: (event: EventDoc) => void;
  onUnavailable: () => void;
  onNavigate: (href: string) => void;
  /** A：總管（super_admin）才看得到卡片右下角的費用摘要。 */
  showFeeSummary?: boolean;
}

const BTN_STYLE = 'font-size:.72rem;padding:.2rem .5rem';

export function getEventCreatorUid(e: EventDoc): string {
  return String(
    e.creatorUid
    ?? e.ownerUid
    ?? e.captainUid
    ?? e.createdByUid
    ?? e.creatorId
    ?? e.ownerId
    ?? e.organizerUid
    ?? '',
  ).trim();
}

export function getEventCreatorName(e: EventDoc): string {
  return String(
    e.creator
    ?? e.creatorName
    ?? e.ownerName
    ?? e.organizer
    ?? e.organizerDisplay
    ?? '',
  ).trim();
}

export function MyActivityCard({
  event: e,
  nowMs,
  operateCtx,
  creatorRole,
  onEdit,
  onLifecycle,
  onDelete,
  onPin,
  onUnavailable,
  onNavigate,
  showFeeSummary = false,
}: MyActivityCardProps): JSX.Element {
  const ext = e as EventDoc & { pinned?: unknown };
  const isPinned = Boolean(ext.pinned);
  const isExternal = e.type === 'external';
  const effStatus = effectiveEventStatus(e, nowMs);
  const statusConf = STATUS_CONFIG[effStatus] ?? STATUS_CONFIG.open!;

  const canManage = canManageEvent(operateCtx, e);
  // A `_canEditExternalActivity(e)`：有活動時就是 `_canEditOwnActivityBasic(e)`（event-list-helpers.js，已核對）。
  const canEdit = canEditOwnActivityBasic(operateCtx, e);
  const canCancel = canCancelOwnActivity(operateCtx, e);
  const canReopenRelist = canReopenOrRelistActivity(operateCtx, e);
  const canDelete = canDeleteActivity(operateCtx, e);
  // 置頂與外部活動分享還沒做：iPhone App 內不顯示。
  const hidePending = isIosApp();
  const canPin = !hidePending && canManageAllActivities(operateCtx) && canManage;
  // 一張卡同時只會有一顆生命週期按鈕（取消／重新開放／上架），共用一個進度環。
  const lifecycleRing = useActionRingControl();

  type ActionBtn = {
    key: string;
    label: string;
    style: string;
    title?: string;
    /** 有值＝生命週期按鈕，套進度環；值為環期間的 aria-label。 */
    busyLabel?: string;
    onClick: (ev: MouseEvent) => void;
  };

  const actionBtns: ActionBtn[] = [];

  if (isExternal) {
    if (canEdit) {
      actionBtns.push({
        key: 'edit-ext',
        label: '編輯',
        style: BTN_STYLE,
        onClick: (ev) => {
          ev.stopPropagation();
          onEdit(e);
        },
      });
    }
    if (effStatus !== 'cancelled' && canCancel) {
      actionBtns.push({
        key: 'cancel',
        label: '取消',
        style: `${BTN_STYLE};color:var(--danger)`,
        busyLabel: '取消中...',
        onClick: (ev) => {
          ev.stopPropagation();
          onLifecycle('cancel', e, lifecycleRing);
        },
      });
    } else if (effStatus === 'cancelled' && canReopenRelist) {
      actionBtns.push({
        key: 'reopen',
        label: '重新開放',
        style: `${BTN_STYLE};color:var(--success)`,
        busyLabel: '重新開放中...',
        onClick: (ev) => {
          ev.stopPropagation();
          onLifecycle('reopen', e, lifecycleRing);
        },
      });
    }
    if (canDelete) {
      actionBtns.push({
        key: 'delete',
        label: '刪除',
        style: `${BTN_STYLE};color:var(--danger)`,
        onClick: (ev) => {
          ev.stopPropagation();
          onDelete(e);
        },
      });
    }
    if (canManage && !hidePending) {
      actionBtns.push({
        key: 'share',
        label: '分享',
        style: `${BTN_STYLE};margin-left:auto;color:var(--accent)`,
        onClick: (ev) => {
          ev.stopPropagation();
          // 下一批補：外部活動分享（shareExternalEvent）
          onUnavailable();
        },
      });
    }
  } else if (effStatus === 'upcoming' || effStatus === 'open' || effStatus === 'full') {
    if (canEdit) {
      actionBtns.push({
        key: 'edit',
        label: '編輯',
        style: BTN_STYLE,
        onClick: (ev) => {
          ev.stopPropagation();
          onEdit(e);
        },
      });
    }
    if (canCancel) {
      actionBtns.push({
        key: 'cancel',
        label: '取消',
        style: `${BTN_STYLE};color:var(--danger)`,
        busyLabel: '取消中...',
        onClick: (ev) => {
          ev.stopPropagation();
          onLifecycle('cancel', e, lifecycleRing);
        },
      });
    }
  } else if (effStatus === 'ended') {
    if (canEdit) {
      actionBtns.push({
        key: 'edit',
        label: '編輯',
        style: BTN_STYLE,
        onClick: (ev) => {
          ev.stopPropagation();
          onEdit(e);
        },
      });
    }
    if (canReopenRelist) {
      actionBtns.push({
        key: 'relist',
        label: '上架',
        style: `${BTN_STYLE};color:var(--success)`,
        busyLabel: '上架中...',
        onClick: (ev) => {
          ev.stopPropagation();
          onLifecycle('relist', e, lifecycleRing);
        },
      });
    }
    if (canDelete) {
      actionBtns.push({
        key: 'delete',
        label: '刪除',
        style: `${BTN_STYLE};color:var(--danger)`,
        onClick: (ev) => {
          ev.stopPropagation();
          onDelete(e);
        },
      });
    }
  } else if (effStatus === 'cancelled') {
    if (canReopenRelist) {
      actionBtns.push({
        key: 'reopen',
        label: '重新開放',
        style: `${BTN_STYLE};color:var(--success)`,
        busyLabel: '重新開放中...',
        onClick: (ev) => {
          ev.stopPropagation();
          onLifecycle('reopen', e, lifecycleRing);
        },
      });
    }
    if (canDelete) {
      actionBtns.push({
        key: 'delete',
        label: '刪除',
        style: `${BTN_STYLE};color:var(--danger)`,
        onClick: (ev) => {
          ev.stopPropagation();
          onDelete(e);
        },
      });
    }
  }

  // 照 A：canPin 且有至少一顆動作鈕時，置頂按鈕插在第一顆按鈕後面
  if (canPin && actionBtns.length > 0) {
    actionBtns.splice(1, 0, {
      key: 'pin',
      label: isPinned ? '已置頂' : '置頂',
      style: `${BTN_STYLE};opacity:.6;cursor:not-allowed`,
      title: '功能未開放',
      onClick: (ev) => {
        ev.stopPropagation();
        // 下一批補：置頂（toggleMyActivityPin）
        onPin(e);
      },
    });
  }

  const stats = getEventParticipantStats(e, []);
  const confirmedDisplay = stats.confirmedCount;
  const waitlistDisplay = stats.waitlistCount;
  const maxCount = stats.maxCount;
  const progressPct = maxCount > 0 ? Math.min(100, Math.round((confirmedDisplay / maxCount) * 100)) : 0;
  const preset = presetCountOf(e);
  const shown = withPreset(preset, confirmedDisplay, maxCount);
  const presetPct = shown.max > 0 ? Math.round((preset / shown.max) * 100) : 0;
  const joinedPct = shown.max > 0 ? Math.min(100 - presetPct, Math.round((confirmedDisplay / shown.max) * 100)) : 0;
  // 橘→綠染色漸層（同活動列表計量條）：前後各最多占整條 6%，經過中間色避免混成髒灰。
  const blend = Math.min(6, presetPct / 2, joinedPct / 2);
  const presetStop = (at: number): string => `${Math.round((at / (presetPct + joinedPct)) * 10000) / 100}%`;
  const presetFill = joinedPct > 0
    ? `linear-gradient(90deg,var(--bar-preset) ${presetStop(presetPct - blend)},var(--bar-preset-mix) ${presetStop(presetPct)},var(--success) ${presetStop(presetPct + blend)})`
    : 'var(--bar-preset)';
  const progressColor =
    progressPct >= 100 ? 'var(--danger)' : progressPct >= 70 ? 'var(--warning)' : 'var(--success)';

  const sportTag = eventSportTag(e) || 'football';
  const sportObj = SPORTS.find((s) => s.sportTag === sportTag);
  const sportLabel = sportObj?.label ?? '足球';
  const symbol = sportSymbol(sportTag);

  const creatorUid = getEventCreatorUid(e);
  const creatorName = getEventCreatorName(e);

  const pinCardStyle = isPinned
    ? ';border:1px solid var(--warning);box-shadow:0 0 0 1px rgba(245,158,11,.15)'
    : '';

  function handleCardClick(ev: JSX.TargetedMouseEvent<HTMLDivElement>): void {
    // 進度環期間按鈕被 clip-path 裁成小圓，裁掉的區域點擊會落到卡片上；處理中不開詳情／外部網址。
    if (lifecycleRing.ring.phase !== 'idle') return;
    const target = ev.target as HTMLElement | null;
    if (target?.closest('button') || target?.closest('.user-capsule') || target?.closest('.ui-user-tag')) {
      return;
    }
    if (isExternal) {
      openExternal(e.externalUrl || '');
      return;
    }
    const href = publicEventHref(e);
    if (href) {
      onNavigate(href);
    }
  }


  return (
    <div
      class="msg-manage-card"
      data-event-id={e.id ?? ''}
      style={`margin-bottom:.5rem;cursor:pointer${pinCardStyle}`}
      onClick={handleCardClick}
    >
      <div style="display:flex;align-items:center;gap:.4rem;margin-bottom:.2rem">
        <span
          class="msg-manage-title"
          style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
        >
          {e.title ?? ''}
          {e.teamOnly && (
            <span class="tl-teamonly-badge" style="margin-left:.3rem">
              限定
            </span>
          )}
        </span>
        {isPinned && (
          <span style="font-size:.68rem;color:var(--warning);font-weight:700;border:1px solid var(--warning);border-radius:999px;padding:.05rem .35rem">
            置頂
          </span>
        )}
        <UserTag
          uid={creatorUid}
          name={creatorName}
          role={creatorRole}
          disabled={!creatorUid}
          onOpenProfile={(uid) => {
            if (uid) onNavigate(`/profile/${encodeURIComponent(uid)}`);
          }}
        />
        <span class={`banner-manage-status status-${statusConf.css}`}>
          {statusConf.label}
        </span>
      </div>

      <div style="font-size:.75rem;color:var(--text-muted)">
        {`${e.location || ''} ・ ${e.date || ''}`}
      </div>

      {isExternal ? (
        <div style="font-size:.72rem;color:var(--info);margin-top:.3rem">
          🔗 外部活動連結
        </div>
      ) : (
        <div style="display:flex;align-items:center;gap:.5rem;margin-top:.3rem">
          <div style="flex:1;height:6px;background:var(--border);border-radius:3px;overflow:hidden">
            <div
              style={`width:${preset > 0 ? presetPct + joinedPct : progressPct}%;height:100%;background:${preset > 0 ? presetFill : progressColor};border-radius:3px;transition:width .3s`}
            />
          </div>
          <span style="font-size:.72rem;color:var(--text-muted);white-space:nowrap">
            {`${shown.joined}/${shown.max} 人${preset > 0 ? `（已約 ${preset}）` : ''}${waitlistDisplay > 0 ? ' ・ 候補 ' + waitlistDisplay : ''}`}
          </span>
        </div>
      )}

      <div style="display:flex;gap:.3rem;margin-top:.4rem;flex-wrap:wrap;align-items:center">
        <span
          class="event-sport-icon my-event-sport-icon"
          title={sportLabel}
          aria-label={sportLabel}
        >
          <span class="sport-emoji">{symbol}</span>
        </span>
        {actionBtns.map((btn) => (btn.busyLabel ? (
          <ActionRingButton
            key={btn.key}
            control={lifecycleRing}
            busyLabel={btn.busyLabel}
            type="button"
            class="outline-btn"
            style={btn.style}
            title={btn.title}
            onClick={btn.onClick}
          >
            {btn.label}
          </ActionRingButton>
        ) : (
          <button
            key={btn.key}
            type="button"
            class="outline-btn"
            style={btn.style}
            title={btn.title}
            onClick={btn.onClick}
          >
            {btn.label}
          </button>
        )))}
        {showFeeSummary && !isExternal && (
          <ManageFeeBox event={e} confirmedDisplay={confirmedDisplay} />
        )}
      </div>
    </div>
  );
}

/**
 * A `renderMyActivities` 的 feeBox（應收／實收／短收）。只在有記錄費用時讀該活動的報名與簽到。
 * 讀取失敗就不顯示（A 快取沒有資料時也只是顯示 0，這裡不顯示錯誤數字）。
 */
function ManageFeeBox({ event, confirmedDisplay }: { event: EventDoc; confirmedDisplay: number }): JSX.Element | null {
  const [summary, setSummary] = useState<ManageFeeSummary | null>(null);
  const fee = getEventRecordedFeeAmount(event);
  const docId = event._docId || event.docId || event.id || '';
  useEffect(() => {
    if (fee <= 0 || !docId) return undefined;
    let alive = true;
    loadManageFeeSummary(event, docId, confirmedDisplay).then(
      (next) => { if (alive) setSummary(next); },
      () => { if (alive) setSummary(null); },
    );
    return () => { alive = false; };
    // 以活動與人數為準重算；event 物件本身每次 render 都可能是新參考。
  }, [docId, fee, confirmedDisplay]);
  if (!summary) return null;
  return (
    <div style="margin-left:auto;padding:.2rem .45rem;border:1px solid var(--border);border-radius:var(--radius-sm);font-size:.68rem;color:var(--text-secondary);display:inline-flex;gap:.5rem;background:var(--bg-elevated);white-space:nowrap">
      <span>應收<b style="color:var(--text-primary)">{`$${summary.expected}`}</b></span>
      <span>實收<b style="color:var(--success)">{`$${summary.actual}`}</b></span>
      <span>短收<b style={`color:${summary.short > 0 ? 'var(--danger)' : 'var(--success)'}`}>{`$${summary.short}`}</b></span>
    </div>
  );
}
