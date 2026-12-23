import { callFn, registerMock } from '@/data/callables';
import type { SocialActionRequest, SocialActionResponse } from '@/data/contract/callables';

/**
 * 好友／關注 Callable `socialAction` 的前端包裝（2026-12-08 build-spec C.2、C.3）。
 * - 只送白名單鍵；回傳形狀檢查不過一律當 INTERNAL。
 * - 錯誤一律轉 SocialCallError，code 取伺服器 details.code（REQ_TODAY、GRAPH_FULL…），
 *   逾時（10 秒）為 TIMEOUT，其餘為 INTERNAL。前端依 code 選文案（social-messages.ts）。
 */

export const SOCIAL_CALL_TIMEOUT_MS = 10_000;

export type SocialAction = SocialActionRequest['action'];
export type SocialEntry = NonNullable<SocialActionResponse['entry']>;
export type SocialResult = SocialActionResponse;

export const SOCIAL_ERROR_CODES = [
  'REQ_TODAY',
  'RATE_MINUTE',
  'RATE_DAY',
  'GRAPH_FULL',
  'SOCIAL_DISABLED',
  'PEER_UNAVAILABLE',
  'CALLER_RESTRICTED',
  'CALLER_NO_PROFILE',
  'EXPIRED',
  'NOT_PENDING',
  'NO_ENTRY',
  'BLOCK_LIST_FULL',
  'BLOCKED_BY_YOU',
  'UNAUTHENTICATED',
  'TIMEOUT',
  'INTERNAL',
] as const;

export type SocialErrorCode = (typeof SOCIAL_ERROR_CODES)[number];

export class SocialCallError extends Error {
  readonly code: SocialErrorCode;

  constructor(code: SocialErrorCode) {
    super(code);
    this.name = 'SocialCallError';
    this.code = code;
  }
}

export function toSocialCallError(err: unknown): SocialCallError {
  if (err instanceof SocialCallError) return err;
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; details?: unknown };
    const detail = e.details && typeof e.details === 'object' ? (e.details as { code?: unknown }).code : undefined;
    if (typeof detail === 'string') {
      const hit = SOCIAL_ERROR_CODES.find((c) => c === detail);
      if (hit) return new SocialCallError(hit);
    }
    const raw = typeof e.code === 'string' ? e.code.replace(/^functions\//, '') : '';
    if (raw === 'unauthenticated') return new SocialCallError('UNAUTHENTICATED');
    if (raw === 'deadline-exceeded') return new SocialCallError('TIMEOUT');
  }
  return new SocialCallError('INTERNAL');
}

function newOpId(): string {
  return `op_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function whitelist(req: SocialActionRequest): SocialActionRequest {
  const out: SocialActionRequest = { action: req.action, opId: req.opId ?? newOpId() };
  if (req.peerUid) out.peerUid = req.peerUid;
  if (req.prefs) {
    const prefs: { openNotify?: boolean; mute?: boolean } = {};
    if (typeof req.prefs.openNotify === 'boolean') prefs.openNotify = req.prefs.openNotify;
    if (typeof req.prefs.mute === 'boolean') prefs.mute = req.prefs.mute;
    out.prefs = prefs;
  }
  return out;
}

function isEntry(value: unknown): value is SocialEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  return typeof e.f === 'boolean' && typeof e.fr === 'boolean';
}

export function validateSocialResult(data: unknown): SocialResult {
  if (!data || typeof data !== 'object') throw new SocialCallError('INTERNAL');
  const d = data as Record<string, unknown>;
  const counts = d.counts as Record<string, unknown> | undefined;
  if (
    d.ok !== true
    || (d.entry !== null && !isEntry(d.entry))
    || typeof d.pendingOut !== 'boolean'
    || typeof d.pendingIn !== 'boolean'
    || !counts
    || typeof counts.following !== 'number'
    || typeof counts.friends !== 'number'
  ) {
    throw new SocialCallError('INTERNAL');
  }
  return {
    ok: true,
    entry: d.entry === null ? null : { ...(d.entry as SocialEntry) },
    pendingOut: d.pendingOut,
    pendingIn: d.pendingIn,
    counts: { following: counts.following, friends: counts.friends },
    ...(typeof d.blocked === 'boolean' ? { blocked: d.blocked } : {}),
    ...(typeof d.blockCount === 'number' ? { blockCount: d.blockCount } : {}),
  };
}

export async function callSocialAction(req: SocialActionRequest): Promise<SocialResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SocialCallError('TIMEOUT')), SOCIAL_CALL_TIMEOUT_MS);
  });
  try {
    const raw = await Promise.race([
      callFn('socialAction', whitelist(req), { timeout: SOCIAL_CALL_TIMEOUT_MS }),
      timeout,
    ]);
    return validateSocialResult(raw);
  } catch (err) {
    throw toSocialCallError(err);
  } finally {
    clearTimeout(timer);
  }
}

export type SocialMockHandler = (req: SocialActionRequest) => SocialResult | Promise<SocialResult>;

/** 截圖台與測試用：VITE_CALLABLE_MODE=mock 時由 callFn 呼叫。 */
export function registerSocialMock(handler: SocialMockHandler): void {
  registerMock('socialAction', async (req) => handler(req as SocialActionRequest));
}
