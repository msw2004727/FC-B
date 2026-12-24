// 刪除完成查詢：查詢碼格式、免登入查詢、本機紀錄（fcb:deletion-lookup）。
// 查詢碼只能放在：畫面、送給查詢函式的 { code }、本機紀錄。不得寫進網址、使用次數統計、主控台或錯誤紀錄。
// 本機紀錄刻意不在登出清資料的清單內（data/auth.ts），刪完帳號登出後才看得到結果；任何讀寫失敗都當沒有紀錄。
import { callFn } from '@/data/callables';
import type { DeletionCaseView } from './model';

export const LOOKUP_STORE_KEY = 'fcb:deletion-lookup';

const DAY = 86_400_000;
/** 完成後（或期限後）紀錄保留天數，和伺服器完成紀錄一致。 */
const KEEP_MS = 90 * DAY;
/** 送出滿 7 天（冷靜期內不會開始處理）才自動查。 */
const AUTO_CHECK_AFTER_MS = 7 * DAY;

/** 12 碼；字元沒有 0、1、I、O。回傳去掉分隔的大寫字串，格式不對回 null（案號長度與字元都不合）。 */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.normalize('NFKC').replace(/[\s\p{Pd}]/gu, '').toUpperCase();
  return /^[A-HJ-NP-Z2-9]{12}$/.test(code) ? code : null;
}

export function formatCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-');
}

export function monthDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 本機日期（年-月-日，可直接比大小）。 */
function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export type LookupResult =
  | { kind: 'completed'; at: number }
  | { kind: 'pending'; at: number }
  | { kind: 'overdue' | 'notFound' | 'rateLimited' | 'network' };

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** code 必須是 normalizeCode 的結果。任何失敗都收成一種結果，不往外丟（避免進錯誤紀錄）。 */
export async function lookupStatus(code: string, nowMs: number): Promise<LookupResult> {
  try {
    const res = (await callFn('accountDeletionStatusLookup', { code })) as { status?: unknown; completedAt?: unknown; dueAt?: unknown } | null;
    if (res?.status === 'completed' && isTime(res.completedAt)) return { kind: 'completed', at: res.completedAt };
    if (res?.status === 'pending' && isTime(res.dueAt)) {
      // 回應只到日期：期限當天還不算超過。
      return dayKey(res.dueAt) < dayKey(nowMs) ? { kind: 'overdue' } : { kind: 'pending', at: res.dueAt };
    }
    if (res?.status === 'not_found') return { kind: 'notFound' };
    return { kind: 'network' };
  } catch (err) {
    const detail = (err as { details?: { code?: unknown } | null } | null)?.details?.code;
    if (detail === 'RATE_LIMITED') return { kind: 'rateLimited' };
    if (detail === 'INVALID_ARGUMENT') return { kind: 'notFound' };
    return { kind: 'network' };
  }
}

export interface LookupRecord {
  code: string;
  caseId: string | null;
  dueAt: number | null;
  submittedAt: number;
  /** 上次自動查詢的本機日期。 */
  checkedOn?: string;
  /** 查到已完成後記下，卡片到按「知道了」之前不必再查。 */
  completedAt?: number;
}

function writeRecord(record: LookupRecord): void {
  try {
    localStorage.setItem(LOOKUP_STORE_KEY, JSON.stringify(record));
  } catch {
    /* 儲存空間不可用：之後手動輸入查詢碼 */
  }
}

export function clearRecord(): void {
  try {
    localStorage.removeItem(LOOKUP_STORE_KEY);
  } catch {
    /* 同上 */
  }
}

/** 讀紀錄；壞掉或超過保留期就清掉。 */
export function readRecord(nowMs: number): LookupRecord | null {
  let record: LookupRecord | null = null;
  try {
    const raw = localStorage.getItem(LOOKUP_STORE_KEY);
    if (!raw) return null;
    record = JSON.parse(raw) as LookupRecord;
  } catch {
    record = null;
  }
  if (record && normalizeCode(record.code) === record.code && isTime(record.submittedAt)) {
    const last = record.completedAt ?? record.dueAt ?? record.submittedAt + 30 * DAY;
    if (nowMs < last + KEEP_MS) return record;
  }
  clearRecord();
  return null;
}

/** 本人送出申請或看狀態頁時記下；沒有查詢碼（舊後端、舊申請）或已撤回就不記。 */
export function rememberCase(view: DeletionCaseView, nowMs: number): void {
  const code = normalizeCode(view.statusCode);
  if (!code || view.status === 'none' || view.status === 'withdrawn') return;
  const old = readRecord(nowMs);
  writeRecord({
    ...(old?.code === code ? old : {}),
    code,
    caseId: view.caseId,
    dueAt: view.dueAt,
    submittedAt: view.submittedAt ?? (view.dueAt ? view.dueAt - 30 * DAY : nowMs),
  });
}

/** 撤回後清掉同一案的紀錄（別人登入看到自己的撤回案，不會清掉這支手機上另一個人的紀錄）。 */
export function forgetWithdrawn(caseId: string | null, nowMs: number): void {
  const record = readRecord(nowMs);
  if (record && (!caseId || record.caseId === caseId)) clearRecord();
}

/** 手動查到這支手機自己的那組已經查不到時，清掉紀錄。 */
export function forgetCode(code: string, nowMs: number): void {
  if (readRecord(nowMs)?.code === code) clearRecord();
}

/** 首頁用（呼叫端已確認未登入）：回完成日期就顯示卡片，其他情況回 null。一天最多查一次。 */
export async function checkDeletionNotice(nowMs: number): Promise<number | null> {
  const record = readRecord(nowMs);
  if (!record) return null;
  if (record.completedAt) return record.completedAt;
  const today = dayKey(nowMs);
  if (nowMs - record.submittedAt < AUTO_CHECK_AFTER_MS || record.checkedOn === today) return null;
  writeRecord({ ...record, checkedOn: today });
  const result = await lookupStatus(record.code, nowMs);
  // 查詢途中紀錄可能被換掉（本人登入後又送出一次），只處理同一組。
  if (readRecord(nowMs)?.code !== record.code) return null;
  if (result.kind === 'completed') {
    writeRecord({ ...record, checkedOn: today, completedAt: result.at });
    return result.at;
  }
  if (result.kind === 'notFound') clearRecord();
  return null;
}
