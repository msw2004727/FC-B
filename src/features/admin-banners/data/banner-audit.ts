/**
 * Banner 後台的操作紀錄。
 *
 * 1. 操作日誌 `operationLogs`（顧問 2026-10-27 裁定）：儲存／下架／上架／刪除（清空）每次成功都寫一筆，
 *    惰性狀態轉換**每一筆**成功轉換也寫一筆；轉換 0 寫入（已經正確、別人先轉過）時不寫。
 *    經 B 既有的 `writeOpLog`（`src/data/op-log.ts`，欄位 `{type, typeName, content, actorUid, operator}`，
 *    `actorUid` ＝操作者 UID＝auth.uid；沒有 `uid` 欄位——原資料契約 A63／S01 的衝突是文件 drift）。
 *    對象（廣告位）只放在 content。
 *    人工操作（儲存、上下架、刪除）的紀錄和橫幅同一批寫入，紀錄寫不進去就不存（顧問 2026-12-30，取代 10-27「紀錄失敗不影響主結果」，
 *    因為站長要在日誌中心查得到每次改動）。自動切換（`banner_auto`）維持失敗只 `console.warn`；旗標 `ENABLE_BANNER_OPLOG` 只管它。
 *    A 的 `js/modules/ad-manage/*` 沒有任何橫幅 `_writeOpLog`，所以下面四種 type 都是 B 新增，
 *    命名沿用 A 日誌中心的 `*_edit`／`*_toggle`／`*_delete` 風格（`ann_toggle` 公告上下架、`ach_delete` 刪除成就…）。
 * 2. 稽核日誌 `writeAuditLog` Callable（只用於惰性轉換，best-effort，**旗標預設關閉**，Opus 一審 F3）：
 *    `functions/index.js` 的 `ALLOWED_AUDIT_ACTIONS` 白名單沒有橫幅動作，送白名單外的 action 伺服器會 `invalid-argument`；
 *    借用 `admin_user_edit` 會把橫幅轉換混進「管理員編輯用戶」的稽核軌跡，所以在 Functions 新增專用 action 之前先關掉。
 *    顧問條件「每筆轉換留紀錄」已由上面的 `operationLogs`（`banner_auto`）滿足。Functions 補上專用 action 後，
 *    改 `BANNER_AUDIT_ACTION` 並把 `ENABLE_BANNER_AUDIT_LOG` 打開即可（測試覆蓋開／關兩態）。
 */
import type { BannerSaveWrite, BannerSlot, BannerTransition } from './banner-model';

/** 旗標：true 時另寫 `operationLogs`（顧問裁定預設開；保留旗標，測試覆蓋開／關兩態）。 */
export const ENABLE_BANNER_OPLOG = true;
/** 旗標：true 時惰性轉換另呼叫 `writeAuditLog`（預設關閉，見上方說明）。 */
export const ENABLE_BANNER_AUDIT_LOG = false;
/** 暫借的白名單內 action；專用 action 上線後改這一行。 */
export const BANNER_AUDIT_ACTION = 'admin_user_edit' as const;
export const BANNER_AUDIT_REASON = 'banner_status_transition';

// ── writeAuditLog（只用於惰性轉換）────────────────────────

export interface BannerAuditDeps {
  /** 覆寫 `ENABLE_BANNER_AUDIT_LOG`（測試用）。 */
  enabled?: boolean;
  callFn?: typeof import('@/data/callables').callFn;
  warn?: (...args: unknown[]) => void;
}

export async function recordBannerTransitionAudit(
  transition: BannerTransition,
  deps: BannerAuditDeps = {},
): Promise<void> {
  if (!(deps.enabled ?? ENABLE_BANNER_AUDIT_LOG)) return;
  const warn = deps.warn ?? ((...args: unknown[]) => console.warn(...args));
  try {
    const callFn = deps.callFn ?? (await import('@/data/callables')).callFn;
    await callFn('writeAuditLog', {
      action: BANNER_AUDIT_ACTION,
      targetType: 'system',
      targetId: transition.docId,
      targetLabel: `banner:${transition.id}`,
      result: 'success',
      source: 'web',
      meta: {
        reasonCode: BANNER_AUDIT_REASON,
        statusFrom: transition.from,
        statusTo: transition.to,
      },
    });
  } catch (err) {
    warn('[banners] writeAuditLog failed', err);
  }
}

// ── operationLogs ───────────────────────────────────────

export interface BannerOpLogEntry {
  type: string;
  typeName: string;
  content: string;
}

/** 聲明文字（locales 的 inApp.*）有改就換這個日期。 */
export const IN_APP_CONSENT_VERSION = '2026-12-30';

export const BANNER_OPLOG_TYPES = {
  edit: { type: 'banner_edit', typeName: '編輯 Banner' },
  toggle: { type: 'banner_toggle', typeName: 'Banner 上下架' },
  consent: { type: 'banner_consent', typeName: '同意 App 內開啟' },
  delete: { type: 'banner_delete', typeName: '刪除 Banner' },
  auto: { type: 'banner_auto', typeName: 'Banner 自動切換' },
} as const;

export type BannerOpLogInput =
  | { kind: 'edit'; label: string; id: string; changes: readonly string[] }
  | { kind: 'consent'; label: string; id: string; url: string }
  | { kind: 'delist' | 'relist' | 'delete'; label: string; id: string }
  | { kind: 'auto'; label: string; id: string; to: 'active' | 'expired' };

/** 日誌登入會員都讀得到：網址只寫主機名與路徑，不寫 ? 與 # 後面的內容，也不寫帳密。 */
function logUrl(raw: string | undefined): string {
  if (!raw) return '無';
  try {
    const url = new URL(raw);
    return `${url.host}${url.pathname}`.slice(0, 200);
  } catch {
    return '格式不符的連結';
  }
}

/** 這次儲存改了哪些；沒改的不列。before 是開啟編輯時的內容。 */
export function describeBannerChanges(before: Partial<BannerSlot>, write: BannerSaveWrite): string[] {
  const changes: string[] = [];
  const differs = (a: string | null | undefined, b: string | null | undefined): boolean => (a ?? '') !== (b ?? '');
  if (differs(before.slotName, write.slotName)) changes.push('廣告位名稱');
  if (differs(before.image, write.image)) changes.push(write.image ? '上傳新圖' : '移除圖片');
  if (differs(before.title, write.title)) changes.push('大標題');
  if (differs(before.subtitle, write.subtitle)) changes.push('小標題');
  if (differs(before.titleColor, write.titleColor) || differs(before.subtitleColor, write.subtitleColor)) changes.push('字色');
  if (differs(before.linkUrl, write.linkUrl)) {
    const [from, to] = [logUrl(before.linkUrl), logUrl(write.linkUrl)];
    changes.push(from === to ? `連結 ${to} 的參數` : `連結 ${from} → ${to}`);
  }
  const wasInApp = !!before.inAppUrl && before.inAppUrl === before.linkUrl;
  if (wasInApp !== !!write.inAppUrl) changes.push(`在 App 內開啟：${write.inAppUrl ? '開' : '關'}`);
  // 「立即啟用」每次儲存都會把啟用時間寫成現在，原本就啟用中的不算改排程。
  if (write.status === 'scheduled') {
    if (before.status !== 'scheduled' || differs(before.publishAt, write.publishAt)) changes.push(`預約 ${write.publishAt} 啟用`);
  } else if (before.status !== 'active') changes.push('立即啟用');
  if (differs(before.unpublishAt, write.unpublishAt)) changes.push(write.unpublishAt ? `結束時間 ${write.unpublishAt}` : '取消結束時間');
  return changes;
}

/** content 只放廣告位（名稱＋公開 id）與動作；不放 UID。 */
export function buildBannerOpLogEntry(input: BannerOpLogInput): BannerOpLogEntry {
  const target = `「${input.label}」(${input.id})`;
  switch (input.kind) {
    case 'edit':
      return {
        ...BANNER_OPLOG_TYPES.edit,
        content: `編輯${target}：${input.changes.join('、') || '沒有變更'}`,
      };
    case 'consent':
      return { ...BANNER_OPLOG_TYPES.consent, content: `同意${target}在 App 內開啟 ${logUrl(input.url)}（聲明 ${IN_APP_CONSENT_VERSION}）` };
    case 'delist':
      return { ...BANNER_OPLOG_TYPES.toggle, content: `下架${target}` };
    case 'relist':
      return { ...BANNER_OPLOG_TYPES.toggle, content: `上架${target}` };
    case 'delete':
      return { ...BANNER_OPLOG_TYPES.delete, content: `刪除${target}，已清空設定` };
    case 'auto':
      return {
        ...BANNER_OPLOG_TYPES.auto,
        content:
          input.to === 'active'
            ? `${target}預約時間已到，自動啟用`
            : `${target}結束時間已到，自動下架`,
      };
  }
}

export interface BannerOpLogActor {
  uid: string | null;
  displayName?: string | null;
}

export interface BannerOpLogDeps {
  opLogEnabled?: boolean;
  writeOpLog?: (input: {
    type: string;
    typeName: string;
    content: string;
    actorUid: string | null;
    operator: string;
  }) => Promise<void>;
  warn?: (...args: unknown[]) => void;
}

/** 寫一筆操作日誌（best-effort）：`actorUid` ＝呼叫者 UID；`operator` ＝顯示名稱，沒有就「系統」（同 B 其他呼叫端）。 */
export async function recordBannerOpLog(
  entry: BannerOpLogEntry,
  actor: BannerOpLogActor,
  deps: BannerOpLogDeps = {},
): Promise<void> {
  if (!(deps.opLogEnabled ?? ENABLE_BANNER_OPLOG)) return;
  const warn = deps.warn ?? ((...args: unknown[]) => console.warn(...args));
  try {
    const writeOpLog = deps.writeOpLog ?? (await import('@/data/op-log')).writeOpLog;
    await writeOpLog({
      type: entry.type,
      typeName: entry.typeName,
      content: entry.content,
      actorUid: actor.uid,
      operator: actor.displayName?.trim() || '系統',
    });
  } catch (err) {
    warn('[banners] writeOpLog failed', err);
  }
}
