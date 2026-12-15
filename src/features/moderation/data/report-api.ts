import { callFn } from '@/data/callables';
import {
  REPORT_REASONS_CONTENT,
  REPORT_REASONS_PEOPLE,
  type ReportReason,
  type ReportTargetType,
  type SubmitReportRequest,
} from '@/data/contract/callables';
import { isReviewerMode, showReviewerDemo } from '@/data/reviewer-mode';

export type ReportTarget =
  | { targetType: 'user'; uid: string }
  | { targetType: 'pmPeer'; uid: string }
  | { targetType: 'comment'; eventId: string; commentId: string }
  | { targetType: 'reply'; eventId: string; commentId: string; replyId: string }
  | { targetType: 'event'; eventId: string }
  | { targetType: 'team'; teamId: string };

export function reasonsFor(targetType: ReportTargetType): readonly ReportReason[] {
  return targetType === 'event' || targetType === 'team' ? REPORT_REASONS_CONTENT : REPORT_REASONS_PEOPLE;
}

export const REPORT_DETAIL_MAX = 300;

export function detailLength(s: string): number {
  return Array.from(s).length;
}

export function canSubmitReport(reason: ReportReason | null, detail: string): boolean {
  if (!reason) return false;
  const trimmed = detail.trim();
  if (detailLength(trimmed) > REPORT_DETAIL_MAX) return false;
  if (reason === 'other' && !trimmed) return false;
  return true;
}

export type ReportErrorCode =
  | 'REPORT_INVALID'
  | 'REPORT_TARGET_NOT_FOUND'
  | 'REPORT_SELF'
  | 'REPORT_RATE_LIMITED'
  | 'REPORTS_PAUSED'
  | 'TIMEOUT'
  | 'UNAUTHENTICATED'
  | 'INTERNAL';

export class ReportError extends Error {
  readonly code: ReportErrorCode;

  constructor(code: ReportErrorCode) {
    super(code);
    this.name = 'ReportError';
    this.code = code;
  }
}

const REPORT_ERROR_CODES: ReportErrorCode[] = [
  'REPORT_INVALID',
  'REPORT_TARGET_NOT_FOUND',
  'REPORT_SELF',
  'REPORT_RATE_LIMITED',
  'REPORTS_PAUSED',
];

export function toReportError(err: unknown): ReportError {
  if (err instanceof ReportError) return err;
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; details?: unknown };
    const detail = e.details && typeof e.details === 'object' ? (e.details as { code?: unknown }).code : undefined;
    if (typeof detail === 'string') {
      const hit = REPORT_ERROR_CODES.find((c) => c === detail);
      if (hit) return new ReportError(hit);
    }
    const raw = typeof e.code === 'string' ? e.code.replace(/^functions\//, '') : '';
    if (raw === 'unauthenticated') return new ReportError('UNAUTHENTICATED');
    if (raw === 'deadline-exceeded') return new ReportError('TIMEOUT');
  }
  return new ReportError('INTERNAL');
}

export function buildReportRequest(target: ReportTarget, reason: ReportReason, detail: string): SubmitReportRequest {
  const out: SubmitReportRequest = { targetType: target.targetType, reason };
  switch (target.targetType) {
    case 'user':
    case 'pmPeer':
      out.uid = target.uid;
      break;
    case 'comment':
      out.eventId = target.eventId;
      out.commentId = target.commentId;
      break;
    case 'reply':
      out.eventId = target.eventId;
      out.commentId = target.commentId;
      out.replyId = target.replyId;
      break;
    case 'event':
      out.eventId = target.eventId;
      break;
    case 'team':
      out.teamId = target.teamId;
      break;
  }
  const d = detail.trim();
  if (d) out.detail = d;
  return out;
}

export function reportErrorKey(code: ReportErrorCode): string {
  switch (code) {
    case 'REPORT_INVALID':
      return 'err.invalid';
    case 'REPORT_TARGET_NOT_FOUND':
      return 'err.notFound';
    case 'REPORT_SELF':
      return 'err.self';
    case 'REPORT_RATE_LIMITED':
      return 'err.rate';
    case 'REPORTS_PAUSED':
      return 'err.paused';
    default:
      return 'err.report';
  }
}

export const REPORT_CALL_TIMEOUT_MS = 10_000;

export async function sendReport(target: ReportTarget, reason: ReportReason, detail: string): Promise<'ok' | 'demo'> {
  if (isReviewerMode()) {
    await showReviewerDemo('report');
    return 'demo';
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ReportError('TIMEOUT')), REPORT_CALL_TIMEOUT_MS);
  });
  try {
    const raw = await Promise.race([
      callFn('submitReport', buildReportRequest(target, reason, detail), { timeout: REPORT_CALL_TIMEOUT_MS }),
      timeout,
    ]);
    if (!raw || typeof raw !== 'object' || (raw as { ok?: unknown }).ok !== true) {
      throw new ReportError('INTERNAL');
    }
    return 'ok';
  } catch (err) {
    throw toReportError(err);
  } finally {
    clearTimeout(timer);
  }
}
