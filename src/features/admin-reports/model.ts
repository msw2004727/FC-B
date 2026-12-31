// 後台檢舉處理的純函式：文字對照、逾期判斷、對象內容、處理工具連結、本輪各筆。後台只做繁中（R-UI-037）。
import { formatTaipei } from '@/core/taipei-time';
import type {
  ReportAdminTargetType,
  ReportEntryRow,
  ReportOutcome,
  ReportTargetRow,
} from '@/data/contract/callables';

export const TYPE_LABEL: Readonly<Record<ReportAdminTargetType, string>> = {
  user: '使用者',
  comment: '留言',
  reply: '回覆',
  event: '活動',
  team: '俱樂部',
};

export const SOURCE_LABEL: Readonly<Record<string, string>> = {
  profile: '名片',
  pm: '私訊',
  comment: '留言',
  event: '活動頁',
  team: '俱樂部頁',
};

export const REASON_LABEL: Readonly<Record<string, string>> = {
  harassment: '騷擾或霸凌',
  spam: '垃圾訊息或詐騙',
  fake: '內容不實',
  inappropriate: '不當內容',
  impersonation: '冒用身分',
  privacy: '侵犯隱私',
  other: '其他',
};

/** 順序即對話框選項順序（伺服器 REPORT_OUTCOMES）。 */
export const OUTCOMES: readonly ReportOutcome[] = ['dismissed', 'content_removed', 'warned', 'restricted'];

export const OUTCOME_LABEL: Readonly<Record<ReportOutcome, string>> = {
  dismissed: '不成立',
  content_removed: '已移除內容',
  warned: '已警告',
  restricted: '已停權',
};

const GOTO_LABEL: Readonly<Record<ReportAdminTargetType, string>> = {
  user: '查看名片',
  comment: '前往留言',
  reply: '前往回覆',
  event: '前往活動',
  team: '前往俱樂部',
};

/** 待處理超過 3 天（從本輪第一次被檢舉起算，日曆天）。 */
export const OVERDUE_MS = 3 * 24 * 60 * 60 * 1000;

export const NO_NAME = '（已刪除的使用者）';

export function isOverdue(row: ReportTargetRow, nowMs: number): boolean {
  return row.status === 'open' && typeof row.firstReportAtMs === 'number' && nowMs - row.firstReportAtMs > OVERDUE_MS;
}

/** 「MM/DD HH:mm」台北時間；沒有時間回「—」。 */
export function shortTime(ms: number | null | undefined): string {
  return typeof ms === 'number' && Number.isFinite(ms) ? formatTaipei(ms).slice(5) : '—';
}

export function typeLabel(row: ReportTargetRow): string {
  return row.targetType ? TYPE_LABEL[row.targetType] : '其他';
}

export function reasonLabel(reason: string | null | undefined): string {
  return (reason && REASON_LABEL[reason]) || '其他';
}

export function displayName(row: ReportTargetRow): string {
  return row.display.reportedName || NO_NAME;
}

/** 對象狀態小標：已刪除／內容已移除／已取消。 */
export function stateTag(row: ReportTargetRow): string | null {
  if (row.targetGone) return '已刪除';
  if (row.display.contentDeleted) return '內容已移除';
  if (row.display.cancelled) return '已取消';
  return null;
}

/** 留言摘錄（加引號）或活動／俱樂部名稱；使用者與已刪除的對象沒有。 */
export function contentLine(row: ReportTargetRow): string | null {
  if (row.targetType === 'user' || row.targetGone) return null;
  if (row.targetType === 'comment' || row.targetType === 'reply') {
    return row.display.excerpt ? `「${row.display.excerpt}」` : null;
  }
  return row.display.title || null;
}

/** 重設後的暱稱（伺服器 moderation-profile-reset.js）。 */
export const RESET_NAME = '新會員';

/** 「重設暱稱與頭像」只給待處理的使用者對象，且伺服器有標可重設；真正的判斷在伺服器。 */
export function canResetProfile(row: ReportTargetRow): boolean {
  return row.status === 'open' && row.targetType === 'user' && row.canResetProfile === true;
}

export interface ToolLink {
  readonly label: string;
  readonly path: string;
  /** 跳頁時把被檢舉的人帶過去。 */
  readonly handoff?: 'restrict' | 'message';
}

export interface ToolAccess {
  /** 停權在用戶管理（admin.users.restrict）。 */
  readonly restrict: boolean;
  /** 站內信管理（admin.messages.compose）。 */
  readonly message: boolean;
}

function enc(value: string | undefined | null): string | null {
  return typeof value === 'string' && value ? encodeURIComponent(value) : null;
}

/** 前往對象的路徑；對象已不存在或少 id 時回 null。 */
export function targetPath(row: ReportTargetRow): string | null {
  if (row.targetGone) return null;
  const ids = row.ids ?? {};
  switch (row.targetType) {
    case 'user': {
      const uid = enc(ids.uid ?? row.reportedUid);
      return uid ? `/profile/${uid}` : null;
    }
    case 'comment':
    case 'reply':
    case 'event': {
      const eventId = enc(ids.eventId);
      return eventId ? `/events/${eventId}` : null;
    }
    case 'team': {
      const teamId = enc(ids.teamId);
      return teamId ? `/teams/${teamId}` : null;
    }
    default:
      return null;
  }
}

/**
 * 「處理」卡的按鈕：都只是跳到既有頁面，本頁不另做處分（設計說明第二節第 4 點），所以名稱一律「前往…」、一般樣式。
 * 刪除留言／回覆在活動頁的留言區操作，用「前往留言／回覆」即可。
 */
export function toolLinks(row: ReportTargetRow, access: ToolAccess): ToolLink[] {
  const type = row.targetType;
  if (!type) return [];
  const out: ToolLink[] = [];
  const goto = targetPath(row);
  if (goto) out.push({ label: GOTO_LABEL[type], path: goto });
  if (access.message) {
    out.push({ label: '前往站內信', path: '/admin/messages', ...(row.reportedUid ? { handoff: 'message' as const } : {}) });
  }
  if (access.restrict && row.reportedUid && (type === 'user' || type === 'comment' || type === 'reply')) {
    out.push({ label: '前往停權', path: '/admin/users', handoff: 'restrict' });
  }
  return out;
}

/** 本輪各筆（伺服器回傳含以前各輪，由新到舊）。 */
export function currentCycleEntries(items: readonly ReportEntryRow[], currentCycle: number | null): ReportEntryRow[] {
  if (currentCycle === null) return [...items];
  return items.filter((e) => e.cycle === null || e.cycle === currentCycle);
}

/** 各筆來源合計（使用者對象：私訊、名片合成同一列，詳情才分），例「私訊 2・名片 1」。 */
export function sourceSummary(entries: readonly ReportEntryRow[]): string {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const key = e.source ?? '';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([s, n]) => `${SOURCE_LABEL[s] ?? '其他'} ${n}`).join('・');
}
