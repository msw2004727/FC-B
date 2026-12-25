// 公開文字送出前檢查：開關、暖機與「檢查過才寫入」。真正的檢查與字典在 check.tsx，開關開著才下載。
// 開關是 public/runtime-config.json 的 textCheck：沒有、不是 true、讀不到都算關；關著時直接執行原本的寫入。
// 開關在會員第一次點進輸入框時才讀，只看不寫的人不會多一次請求；沒讀成功就按送出（例如套範本），送出時先讀一次。
import type { ComponentType } from 'preact';

import { reportLimitOncePerDay } from '@/core/limit-report';
import { moduleLoadFailedError } from '@/core/module-load-error';
import { withSubmitting } from '@/core/submit-guard';
import { tally } from '@/core/tally';
import type { CheckPublicTextKind } from '@/data/contract/callables';

export const TEXT_CHECK_TIMEOUT_MS = 9000;
export const TEXT_CHECK_FLAG_TIMEOUT_MS = 3000;

/** blocked＝一級、revise＝二級、rate＝檢查太頻繁；三種都不寫入。 */
export type TextHoldCode = 'blocked' | 'revise' | 'rate';

export interface TextHold {
  code: TextHoldCode;
  /** 欄位下方的錯誤文字，跟著 check.tsx 一起下載。 */
  Note: ComponentType<{ id: string; code: TextHoldCode }>;
}

/** 文字被擋下，寫入沒有執行。 */
export class TextHeldError extends Error {
  constructor(readonly hold: TextHold) {
    super('text held');
    this.name = 'TextHeldError';
  }
}

let enabled = false;
/** 讀成功過，這一頁不再讀；讀失敗則下次點進輸入框或送出時再試。 */
let settled = false;
let reading: Promise<void> | null = null;
let warmed = false;

async function readFlag(): Promise<void> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TEXT_CHECK_FLAG_TIMEOUT_MS);
  try {
    const res = await fetch('/runtime-config.json', { cache: 'no-store', credentials: 'same-origin', signal: abort.signal });
    if (!res.ok) return;
    enabled = ((await res.json()) as { textCheck?: unknown } | null)?.textCheck === true;
    settled = true;
  } catch {
    // 讀不到就當關著
  } finally {
    clearTimeout(timer);
  }
}

/** 還沒讀成功就讀一次；正在讀就等同一個請求。 */
async function ensureFlag(): Promise<void> {
  if (!settled) await (reading ??= readFlag().finally(() => { reading = null; }));
}

async function loadCheck(): Promise<typeof import('./check')> {
  const mod = await import('./check');
  // 換版守門攔下載入失敗時會回空值。
  if (!mod) throw moduleLoadFailedError('text-check');
  return mod;
}

async function warm(): Promise<void> {
  await ensureFlag();
  if (!enabled || warmed) return;
  warmed = true;
  try {
    (await loadCheck()).warmPublicText();
  } catch {
    // 暖機失敗不理，送出時會再試
  }
}

/** 輸入框取得焦點時呼叫：讀開關，開著才暖機；同一頁最多暖機一次，不必等它。 */
export function warmTextCheck(): void {
  if (warmed || (settled && !enabled)) return;
  warm().catch(() => undefined);
}

/** 開著，或開關還沒讀成功；false＝確定關著，完全照原本流程，不必多等一輪。 */
export function isTextCheckActive(): boolean {
  return enabled || !settled;
}

/** 擋下一次記一次，只有種類；檢查太頻繁不是文字的問題，不記。 */
function countHeld(kind: CheckPublicTextKind, hold: TextHold): void {
  if (hold.code !== 'rate') tally(`tb_${kind}`);
}

/** 逾時、離線、其他錯誤一律放行（伺服器端還有後續處理），每台裝置每天最多回報一次，不帶內文。 */
async function screen(kind: CheckPublicTextKind, texts: string[]): Promise<TextHold | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (navigator.onLine === false) throw new Error('offline');
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), TEXT_CHECK_TIMEOUT_MS);
    });
    const run = async (): Promise<TextHold | null> => {
      const { checkPublicText, TextCheckNote } = await loadCheck();
      const code = await checkPublicText(kind, texts);
      return code === 'pass' ? null : { code, Note: TextCheckNote };
    };
    return await Promise.race([run(), timeout]);
  } catch {
    reportLimitOncePerDay('public-text-check', 'check unavailable');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 先檢查 texts，放行才執行 write；擋下丟 TextHeldError。texts 與 write 要用按下當時的同一份文字。
 * 確定關著或沒有要檢查的字：直接執行 write。檢查到寫完都算送出中，不會被強制更新打斷。
 */
export function writeWithTextCheck<T>(
  kind: CheckPublicTextKind, texts: readonly string[], write: () => Promise<T>,
): Promise<T> {
  const wanted = texts.filter((text) => text.trim());
  if (!wanted.length || !isTextCheckActive()) return write();
  return withSubmitting('text-check', async () => {
    await ensureFlag();
    const hold = enabled ? await screen(kind, wanted) : null;
    if (hold) {
      countHeld(kind, hold);
      throw new TextHeldError(hold);
    }
    return write();
  });
}

/** 表單裡被擋下的那一欄；text＝送出當時欄位裡的字，欄位值和它不同就不再顯示。 */
export interface HeldField<F extends string = string> {
  field: F;
  text: string;
  hold: TextHold;
}

/** 一次檢查多欄；伺服器不說是哪一欄，擋下而且不只一欄時再各問一次找出來。 */
async function locate<F extends string>(kind: CheckPublicTextKind, fields: { field: F; text: string }[]): Promise<HeldField<F> | null> {
  await ensureFlag();
  if (!enabled) return null;
  const hold = await screen(kind, fields.map((item) => item.text));
  if (!hold) return null;
  countHeld(kind, hold);
  if (fields.length > 1 && hold.code !== 'rate') {
    const each = await Promise.all(fields.map((item) => screen(kind, [item.text])));
    const index = each.findIndex((item) => item !== null && item.code !== 'rate');
    if (index >= 0) return { ...fields[index]!, hold: each[index]! };
  }
  return { ...fields[0]!, hold };
}

/** 給多欄表單：回 null＝不必等（確定關著或沒有要檢查的字），照原本流程寫入；結果 null＝放行。 */
export function findHeldField<F extends string>(
  kind: CheckPublicTextKind, fields: readonly { field: F; text: string }[],
): Promise<HeldField<F> | null> | null {
  const wanted = fields.filter((item) => item.text.trim());
  if (!wanted.length || !isTextCheckActive()) return null;
  return withSubmitting('text-check', () => locate(kind, wanted));
}

/** 被擋欄位的屬性；提示的 id 是欄位 id 加 -held。 */
export function heldFieldAttrs(held: HeldField | null | undefined, field: string, id: string) {
  return held?.field === field ? { 'aria-invalid': true, 'aria-describedby': `${id}-held` } as const : {};
}

/** 測試用。 */
export function _resetTextCheckForTest(): void {
  enabled = false;
  settled = false;
  reading = null;
  warmed = false;
}
