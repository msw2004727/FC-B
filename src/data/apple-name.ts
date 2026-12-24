// Apple 第一次登入時給的姓名，留給首次登入視窗預填。只放記憶體：不寫本機、不進紀錄；重新整理、登出、換帳號就沒有。

import { on } from '@/core/events';

export const APPLE_NAME_MAX = 40;

let held: { uid: string; name: string } | null = null;

/**
 * 暱稱與姓名共用：換行當空白、去控制字元與頭尾空白；超過上限以完整字元截短。沒有內容回 null。
 * 長度用 JS 的 length 算，和 Rules 的 size() 同一種算法（模擬器實測）；這裡最多 40，Rules 上限 80。
 */
export function cleanNickname(value: unknown): string | null {
  const name = typeof value === 'string'
    ? value.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cs}]/gu, '').trim()
    : '';
  const parts = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter().segment(name), (s) => s.segment)
    : Array.from(name);
  let out = '';
  for (const part of parts) {
    if (out.length + part.length > APPLE_NAME_MAX) break;
    out += part;
  }
  return out.trimEnd() || null;
}

export function setAppleName(uid: string, value: unknown): void {
  const name = cleanNickname(value);
  held = name === null ? null : { uid, name };
}

/** 只回傳這個會員代號的那一份。 */
export function readAppleName(uid: string): string | null {
  return held?.uid === uid ? held.name : null;
}

export function clearAppleName(): void {
  held = null;
}

on('auth:changed', ({ uid }) => {
  if (held?.uid !== uid) clearAppleName();
});
