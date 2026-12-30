// 伺服器寫入時擋下的文字（私訊、群組、建立俱樂部）：只看 details.code，不比對訊息文字，也不看 textCheck 開關。
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { getCurrentLocale, useT } from '@/i18n/i18n';

import { FALLBACK_DICT, loadDict, loadedDict } from './dict';

export type ServerHoldCode = 'blocked' | 'revise';

/** 字典等太久就先用繁中，不讓送出中的畫面一直鎖著。 */
export const SERVER_HOLD_TEXT_TIMEOUT_MS = 3000;

export function serverHoldCode(error: unknown): ServerHoldCode | null {
  const code = (error as { details?: { code?: unknown } | null } | null | undefined)?.details?.code;
  if (code === 'CONTENT_BLOCKED') return 'blocked';
  return code === 'CONTENT_REVISE' ? 'revise' : null;
}

/** 目前語言的提示；字典載不到或太慢用繁中，不會丟錯。 */
export async function serverHoldText(code: ServerHoldCode): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof FALLBACK_DICT>((resolve) => {
    timer = setTimeout(() => resolve(FALLBACK_DICT), SERVER_HOLD_TEXT_TIMEOUT_MS);
  });
  try {
    return (await Promise.race([loadDict(getCurrentLocale()), timeout]))[code];
  } catch {
    return FALLBACK_DICT[code];
  } finally {
    clearTimeout(timer);
  }
}

/** 失敗泡泡裡的提示；換語言會跟著換。 */
export function ServerHoldText({ code }: { code: ServerHoldCode }): JSX.Element {
  useT();
  const locale = getCurrentLocale();
  const [text, setText] = useState(() => loadedDict(locale)?.[code] ?? '');
  useEffect(() => {
    let alive = true;
    void serverHoldText(code).then((next) => { if (alive) setText(next); });
    return () => { alive = false; };
  }, [code, locale]);
  return <span>{text}</span>;
}
