// iPhone App 原生掃碼的網頁端（格式以 App 的 ScanPayload.swift 為準）。
// 這裡只做通道與格式檢查；查人、權限、寫入都由開掃碼的那個畫面（features/checkin/ScanSession）處理。
// 每個呼叫都要回得出 tone＋非空 text，或 family。名字與識別碼不記錄。

import type { CheckinTextKey } from '@/features/checkin/useCheckinText';

import { appHas, postApp } from './bridge';

export type ScanMode = 'checkin' | 'checkout';

export interface ScanCount {
  total: number;
  checkin: number;
  checkout: number;
  unreg: number;
}

export type ScanReply =
  | { tone: 'ok' | 'warn' | 'error'; text: string; count?: ScanCount; hold?: boolean }
  | {
    tone?: undefined;
    family: { title: string; members: { id: string; name: string; checked: boolean; disabled: boolean }[] };
    count?: ScanCount;
  };

export interface ScanHost {
  code(text: string, mode: ScanMode): Promise<ScanReply>;
  confirm(ids: readonly string[], mode: ScanMode): Promise<ScanReply>;
  mode(mode: ScanMode): void;
  closed(): void;
  text(key: CheckinTextKey): string;
}

export interface ScanRequest {
  title: string;
  subtitle: string;
  mode: ScanMode;
  count: ScanCount;
  labels: Record<string, string>;
}

/** web＝走網頁相機（App 沒有原生掃碼，或這台裝置用不了）。 */
export type ScanOpenResult = 'opened' | 'web' | 'denied' | 'busy' | 'failed';

let host: ScanHost | null = null;
/** 關閉之後的呼叫仍要有字可回；留最後一場的取字函式（不另外載字典）。 */
let words: ScanHost['text'] | null = null;

/** wanted：掃碼頁是否還要這一場；等待期間離開、登出就不開。 */
export async function openNativeScan(
  next: ScanHost,
  request: ScanRequest,
  wanted: () => boolean,
): Promise<ScanOpenResult> {
  if (!(await appHas('scan'))) return 'web';
  if (!wanted()) return 'failed';
  host = next;
  words = (key) => next.text(key);
  // 不設逾時：第一次要等使用者回答相機權限
  const reply = await postApp({ type: 'scan.open', ...request });
  if (reply?.ok === true) {
    // 等待期間已經離開：把剛開的原生畫面關掉
    if (host !== next) void postApp({ type: 'scan.close' });
    return 'opened';
  }
  if (host === next) host = null;
  if (reply?.reason === 'unavailable') return 'web';
  return reply?.reason === 'denied' || reply?.reason === 'busy' ? reply.reason : 'failed';
}

/** 網頁離開掃碼頁、登出、換帳號時呼叫；之後的呼叫都回「已結束」，不寫入。 */
export function closeNativeScan(current: ScanHost): void {
  if (host !== current) return;
  host = null;
  void postApp({ type: 'scan.close' });
}

const isMode = (value: unknown): value is ScanMode => value === 'checkin' || value === 'checkout';

// 沒開過掃碼就不會有呼叫；萬一有，回一個非空記號
const say = (key: CheckinTextKey): string => words?.(key) ?? '⚠';
const problem = (key: CheckinTextKey): ScanReply => ({ tone: 'error', text: say(key) });

export async function scanCode(text: unknown, mode: unknown): Promise<ScanReply> {
  if (!host) return problem('nativeClosed');
  if (!isMode(mode) || typeof text !== 'string' || !text.trim()) return problem('unknownUser');
  try {
    return await host.code(text.trim(), mode);
  } catch {
    return problem('loadError');
  }
}

export async function scanConfirm(ids: unknown, mode: unknown): Promise<ScanReply> {
  if (!host) return problem('nativeClosed');
  // 格式不對也交給畫面：它會把待確認名單作廢
  const list = isMode(mode) && Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? ids as string[] : [];
  try {
    return await host.confirm(list, isMode(mode) ? mode : 'checkin');
  } catch {
    return { tone: 'error', text: say('writeError'), hold: true };
  }
}

export function scanMode(mode: unknown): void {
  if (isMode(mode)) host?.mode(mode);
}

export function scanClosed(): void {
  const current = host;
  host = null;
  current?.closed();
}
