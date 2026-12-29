/**
 * 小組邀請連結資料層：Callable `subgroupInvite` 的包裝、倒數／到期格式、
 * 分享純文字、暫存（sessionStorage）、深連結 sgi 擷取、錯誤碼 → i18n key。
 *
 * 契約：
 * - `subgroupInvite` 是 `action` 區分的聯集請求；回應也是聯集，包裝函式內以 `as` 收斂成明確型別。
 * - 所有 sessionStorage 存取一律 try/catch；讀到壞資料或 teamId 不符立即清除。
 * - 分享／複製行為對齊 legacy TeamInviteQrOverlay：clipboard → textarea fallback → toast（由呼叫端顯示）。
 */
import { withSubmitting } from '@/core/submit-guard';
import { callFn, CallableError } from '@/data/callables';
import type { SubgroupInviteItem } from '@/data/contract/callables';
import type { TeamDoc } from './types';
import type { SubgroupT } from '../subgroups-i18n';

export type { SubgroupInviteItem } from '@/data/contract/callables';

export const SGI_PENDING_KEY = 'fcb:sgi-pending';
export const SGI_PENDING_TTL_MS = 600000; // 10 分鐘
export const PERMANENT_EXPIRES_MS = 4102444800000; // 2100-01-01T00:00:00Z
export const SGI_RE = /^[A-Za-z0-9]{20}\.[A-Za-z0-9_-]{22}$/;

export type InviteDays = 3 | 7 | 15 | 30 | null;

export interface CreatedInvite {
  ivId: string;
  sgi: string;
  sgId: string;
  expiresAtMs: number;
  days: number | null;
  url: string;
}

export type PeekResult =
  | { status: 'OK'; ivId: string; teamId: string; teamName: string; sgId: string; sgName: string; expiresAtMs: number }
  | { status: 'ALREADY_MEMBER' | 'FULL'; teamName: string; sgName: string }
  | { status: 'INVALID' | 'NOT_MEMBER' | 'REVOKED' | 'EXPIRED' | 'SUBGROUP_DELETED' };

export interface JoinedResult {
  status: 'JOINED';
  sgId: string;
  sgName: string;
  teamId: string;
  teamName: string;
  memberCount: number;
}

export type AcceptResult =
  | JoinedResult
  | { status: 'ALREADY_MEMBER'; sgId: string; sgName: string; teamId: string; teamName: string };

// ── Callable 包裝 ─────────────────────────────────────

export async function createInvite(teamId: string, sgId: string, days: InviteDays): Promise<CreatedInvite> {
  const res = await callFn('subgroupInvite', { action: 'create', teamId, sgId, days });
  return res as CreatedInvite;
}

export async function listInvites(teamId: string, sgId: string): Promise<SubgroupInviteItem[]> {
  const res = await callFn('subgroupInvite', { action: 'list', teamId, sgId });
  return (res as { items: SubgroupInviteItem[] }).items;
}

export async function revokeInvite(teamId: string, ivId: string): Promise<void> {
  await withSubmitting('club-save', () => callFn('subgroupInvite', { action: 'revoke', teamId, ivId }));
}

export async function peekInvite(teamId: string, sgi: string): Promise<PeekResult> {
  const res = await callFn('subgroupInvite', { action: 'peek', teamId, sgi });
  return res as PeekResult;
}

export async function acceptInvite(teamId: string, sgi: string): Promise<AcceptResult> {
  const res = await withSubmitting('club-save', () => callFn('subgroupInvite', { action: 'accept', teamId, sgi }));
  return res as AcceptResult;
}

// ── 顯示格式（純函式） ───────────────────────────────

/** 倒數文字：永久 → forever；<= 0 → expired；≥1 天只顯示天數、不足 1 天顯示小時、不足 1 小時顯示分鐘（窄螢幕不截斷）。 */
export function formatRemaining(st: SubgroupT, expiresAtMs: number, nowMs: number): string {
  if (expiresAtMs >= PERMANENT_EXPIRES_MS) return st('subgroups.invite.forever');
  const diff = expiresAtMs - nowMs;
  if (diff <= 0) return st('subgroups.invite.expired');
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / 1440);
  if (days >= 1) return st('subgroups.invite.remaining', { d: days });
  const hours = Math.floor(totalMinutes / 60);
  if (hours >= 1) return st('subgroups.invite.remainingHours', { h: hours });
  return st('subgroups.invite.remainingMinutes', { m: Math.max(1, totalMinutes) });
}

/** 台灣時間 YYYY/MM/DD HH:mm（固定 UTC+8，不依裝置時區）。 */
export function formatExpiryText(expiresAtMs: number): string {
  const d = new Date(expiresAtMs + 8 * 3600 * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${mi}`;
}

/** 名稱結尾是否已含「俱樂部」；trimEnd 同時處理半形與全形空白（\u3000）。 */
export function clubLabelOf(name: string): string {
  const trimmed = String(name ?? '').replace(/[\s\u3000]+$/, '');
  return trimmed.endsWith('俱樂部') ? trimmed : `${trimmed}俱樂部`;
}

/**
 * 以 uid 在 team 的身分：主席優先，其次經理（leaderUids／舊 leaderUid），再其次教練。
 * 主席只認現任 captainUid；captainUid 為空時才退回 creatorUid／ownerUid（與 functions/team-transfer.js 顧問 §3.1371 同口徑，
 * 轉移過主席的隊建立者／擁有者仍是舊人，不能標成第二位主席）。
 * 職稱改名 A 段：取代原本五欄一律標同一個職稱（會把主席標成經理）。
 */
export function inviterRoleLabel(team: TeamDoc, uid: string): string {
  if (!uid) return '';
  if (String(team.captainUid ?? '').trim()) {
    if (team.captainUid === uid) return '主席';
  } else if (team.creatorUid === uid || team.ownerUid === uid) {
    return '主席';
  }
  if (team.leaderUid === uid) return '經理';
  if (Array.isArray(team.leaderUids)) {
    for (const v of team.leaderUids as unknown[]) if (v === uid) return '經理';
  }
  if (Array.isArray(team.coachUids)) {
    for (const v of team.coachUids as unknown[]) if (v === uid) return '教練';
  }
  return '';
}

/** 分享純文字（含人名；nickname 空白則退回不帶人名版本二）。 */
export function buildInviteShareText(input: {
  clubName: string;
  roleLabel: string;
  nickname: string;
  sgName: string;
  expiresAtMs: number;
  url: string;
}): string {
  const { clubName, roleLabel, nickname, sgName, expiresAtMs, url } = input;
  const clubLabel = clubLabelOf(clubName);
  const expiry = expiresAtMs >= PERMANENT_EXPIRES_MS
    ? '（永久有效）'
    : `（${formatExpiryText(expiresAtMs)}前有效）`;
  const nick = String(nickname ?? '').trim();
  if (!nick) {
    return `${clubLabel}｜邀請您加入「${sgName}」小組，點連結確認加入${expiry}\n${url}`;
  }
  return `${clubLabel}｜${roleLabel}${nick} 邀請您加入「${sgName}」小組，點連結確認加入${expiry}\n${url}`;
}

// ── 分享／複製 ────────────────────────────────────────

function copyTextFallback(text: string): boolean {
  const textarea = document.createElement('textarea');
  const previousFocus = document.activeElement;
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  try {
    document.body.appendChild(textarea);
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
      previousFocus.focus();
    }
  }
}

/** 只複製純文字；clipboard 不可用時退回 textarea。 */
export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 剪貼簿 API 不可用時繼續走 textarea fallback。
  }
  if (typeof document === 'undefined') return false;
  return copyTextFallback(text);
}

/** navigator.share 優先；AbortError → cancelled；不支援或失敗 → 複製整段。 */
export async function shareText(text: string): Promise<'shared' | 'copied' | 'failed' | 'cancelled'> {
  if (!text) return 'failed';
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (error: unknown) {
      if (error && typeof error === 'object' && 'name' in error && (error as { name?: string }).name === 'AbortError') {
        return 'cancelled';
      }
    }
  }
  return (await copyText(text)) ? 'copied' : 'failed';
}

// ── 暫存 sgi（sessionStorage） ────────────────────────

export function writePendingSgi(teamId: string, sgi: string, nowMs: number = Date.now()): void {
  try {
    sessionStorage.setItem(SGI_PENDING_KEY, JSON.stringify({ teamId, sgi, ts: nowMs }));
  } catch {
    // sessionStorage 不可用時靜默略過（深連結流程退化為不自動彈確認）。
  }
}

export function readPendingSgi(teamId: string, nowMs: number = Date.now()): string | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(SGI_PENDING_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    clearPendingSgi();
    return null;
  }
  if (!parsed || typeof parsed !== 'object') {
    clearPendingSgi();
    return null;
  }
  const o = parsed as { teamId?: unknown; sgi?: unknown; ts?: unknown };
  if (typeof o.teamId !== 'string' || typeof o.sgi !== 'string' || typeof o.ts !== 'number') {
    clearPendingSgi();
    return null;
  }
  if (o.teamId !== teamId) {
    clearPendingSgi();
    return null;
  }
  if (nowMs - o.ts > SGI_PENDING_TTL_MS) {
    clearPendingSgi();
    return null;
  }
  return o.sgi;
}

export function clearPendingSgi(): void {
  try {
    sessionStorage.removeItem(SGI_PENDING_KEY);
  } catch {
    // 略過。
  }
}

/**
 * 俱樂部頁 mount 時呼叫：讀 location.search 的 sgi（getAll 恰一個且符合 SGI_RE 才算），
 * 合格就暫存；只要網址有 sgi 參數（無論合格與否）一律 replaceState 去掉。
 */
export function capturePendingSgiFromLocation(teamId: string): boolean {
  if (typeof window === 'undefined') return false;
  const loc = window.location;
  const params = new URLSearchParams(loc.search);
  if (!params.has('sgi')) return false;
  const values = params.getAll('sgi');
  const candidate = values.length === 1 && SGI_RE.test(values[0] as string) ? (values[0] as string) : null;
  params.delete('sgi');
  const nextSearch = params.toString();
  const nextUrl = `${loc.pathname}${nextSearch ? `?${nextSearch}` : ''}${loc.hash}`;
  try {
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // 歷史 API 不可用時不清網址；不影響暫存。
  }
  if (!candidate) return false;
  writePendingSgi(teamId, candidate);
  return true;
}

// ── 錯誤碼 → i18n key ─────────────────────────────────

/** CallableError.message 是伺服器錯誤碼；其他例外一律走通用錯誤。 */
export function inviteErrorKey(error: unknown): string {
  let code = '';
  if (error instanceof CallableError) code = error.message;
  else if (error && typeof error === 'object' && 'message' in error) code = String((error as { message: unknown }).message);
  switch (code) {
    case 'INVITE_LIMIT':
      return 'subgroups.invite.limit';
    case 'CREATE_DAILY_LIMIT':
      return 'subgroups.invite.dailyLimit';
    case 'SUBGROUP_FULL':
      return 'subgroups.invite.full';
    case 'INVITE_REVOKED':
    case 'INVITE_INVALID':
      return 'subgroups.invite.revoked';
    case 'INVITE_EXPIRED':
      return 'subgroups.invite.expiredBody';
    case 'SUBGROUP_DELETED':
      return 'subgroups.invite.deleted';
    case 'NOT_MEMBER':
      return 'subgroups.invite.notMember';
    default:
      return 'subgroups.invite.error';
  }
}
